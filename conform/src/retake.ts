import { constants } from 'node:fs'
import { copyFile, link, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { Clock, partition, sha } from './clock.ts'
import { compare } from './compare.ts'
import { digest, inspectShot, json, run, save, screen, verifySelected } from './media.ts'
import { route } from './route.ts'

const receipt = z.object({ clock: Clock, clockHash: sha, filmHash: sha })
const clip = (id: string) => 'shot-' + id + '.mp4'
const args = ['-nostdin', '-xerror', '-n', '-v', 'error']
const source = ['-protocol_whitelist', 'file', '-f', 'mov', '-i']

async function open(review: string, movie: string) {
  const base = receipt.parse(await json(join(resolve(review), 'receipt.json')))
  const t = await partition(base.clock)
  if (t.clockHash !== base.clockHash || base.filmHash !== (await digest(movie)))
    throw Error('Open the exact movie and matching screening')
  return { base, t }
}

// Split only at independently decodable keyframes. Never silently shift an edit to a nearby frame.
export async function split(review: string, movie: string, output: string) {
  const file = resolve(movie),
    out = resolve(output)
  const { base, t } = await open(review, file)
  if (out.includes('%')) throw Error('Avoid percent signs in a segment directory')
  await mkdir(out, { mode: 0o700 })
  const starts = t.shots.slice(1).map((s) => s.first)
  const cutArgs = starts.length
    ? ['-segment_frames', starts.join(',')]
    : ['-segment_time', String(t.seconds + 2)]
  await run('ffmpeg', [
    ...args,
    ...source,
    file,
    '-map',
    '0:v:0',
    '-c:v',
    'copy',
    '-f',
    'segment',
    '-segment_format',
    'mp4',
    ...cutArgs,
    '-reset_timestamps',
    '1',
    join(out, 'part-%03d.mp4'),
  ])
  const files = await readdir(out)
  if (files.length !== t.shots.length)
    throw Error('Provide keyframes at every edit or use the original shot files')
  const receipts = []
  for (const [i, s] of t.shots.entries()) {
    await rename(join(out, 'part-' + String(i).padStart(3, '0') + '.mp4'), join(out, clip(s.id)))
    receipts.push(await inspectShot(base.clock, out, s.id))
  }
  if (base.filmHash !== (await digest(file))) throw Error('Master changed during split')
  const delivery = { clock: base.clock, receipts }
  await save(out, 'delivery.json', delivery)
  return delivery
}

// Reassemble intrashot edits with packet copy and the original soundtrack. Expose evidence only after comparison.
export async function retake(
  review: string,
  movie: string,
  notes: unknown,
  staged: string,
  selection: unknown,
  output: string,
) {
  const file = resolve(movie),
    dir = resolve(staged),
    out = resolve(output)
  const { base, t } = await open(review, file)
  const dispatch = await route({ ...base, notes, worker: 'editor' })
  const allowed = dispatch.jobs.map((j) => j.shot)
  const chosen = await verifySelected(base.clock, selection)
  await mkdir(out, { mode: 0o700 })
  const work = await mkdtemp(join(out, '.retake-'))
  try {
    const list = ['ffconcat version 1.0']
    for (const s of t.shots) {
      const name = clip(s.id),
        path = join(dir, name)
      if ((await digest(path)) !== chosen.get(s.id)) throw Error('Stage the selected media for ' + s.id)
      await copyFile(path, join(work, name), constants.COPYFILE_EXCL)
      const shot = await inspectShot(base.clock, work, s.id)
      if (shot.sha256 !== chosen.get(s.id)) throw Error('Input changed during transfer')
      list.push('file ' + name)
    }
    const manifest = join(work, 'order.ffconcat')
    await writeFile(manifest, list.join('\n') + '\n', { flag: 'wx' })
    const result = join(work, 'master.mp4')
    await run('ffmpeg', [
      ...args,
      '-protocol_whitelist',
      'file',
      '-f',
      'concat',
      '-safe',
      '1',
      '-i',
      manifest,
      ...source,
      file,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0?',
      '-c',
      'copy',
      '-map_metadata',
      '1',
      '-map_chapters',
      '-1',
      '-movflags',
      '+faststart',
      result,
    ])
    if (base.filmHash !== (await digest(file))) throw Error('Master changed during retake')
    const proof = join(work, 'proof')
    const refreshed = await screen(base.clock, result, proof)
    const changes = await compare(review, proof, allowed)
    if (changes.before !== base.filmHash || changes.after !== refreshed.filmHash)
      throw Error('Screening changed during retake')
    if (changes.scopeViolation) throw Error('Retake changed a protected shot, color tags or audio')
    const unaltered = changes.rows.filter((s) => allowed.includes(s.id) && !s.changed)
    if (unaltered.length) throw Error('Retake left a requested shot unchanged')
    await save(out, 'comparison.json', changes)
    await save(out, 'selection.json', selection)
    await link(result, join(out, 'master.mp4'))
    for (const name of await readdir(proof))
      if (name !== 'receipt.json') await link(join(proof, name), join(out, name))
    await link(join(proof, 'receipt.json'), join(out, 'receipt.json'))
    return {
      before: base.filmHash,
      after: refreshed.filmHash,
      changedFrames: changes.changedFrames,
      shots: allowed,
      reviewFrames: [
        ...new Set(dispatch.jobs.flatMap((j) => [...j.repairs.map((r) => r.master), ...j.alsoInspect])),
      ].sort((a, b) => a - b),
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
