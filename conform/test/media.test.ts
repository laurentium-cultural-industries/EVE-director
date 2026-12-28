import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fromCut, partition } from '../src/clock.ts'
import { bind, delivery, inspectShot, render, screen } from '../src/media.ts'
import { collect } from '../src/receipts.ts'
import { compare } from '../src/compare.ts'
import { route } from '../src/route.ts'
import cut from '../fixtures/cut.json' with { type: 'json' }

const clock = await fromCut(cut, 320, 180, 'silent')
const root = resolve(import.meta.dirname, '../..')
function ff(...args: string[]) {
  return execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args])
}
function shot(dir: string, id: string, color: string, frames: number) {
  ff(
    '-f',
    'lavfi',
    '-i',
    'color=' + color + ':s=320x180:r=24',
    '-frames:v',
    String(frames),
    '-an',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-pix_fmt',
    'yuv420p',
    join(dir, 'shot-' + id + '.mp4'),
  )
}
function wav(dir: string, seconds: number) {
  ff(
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-t',
    String(seconds),
    '-c:a',
    'pcm_s16le',
    join(dir, 'mix.wav'),
  )
}
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'conform-'))
  shot(dir, 's01', 'red', 9)
  shot(dir, 's02', 'blue', 15)
  return dir
}
test('renders the edit at the intended frame, produces proof and imports a real correction in Director', async (t) => {
  const dir = await fixture()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const lock = await bind(clock, dir)
  const out = join(dir, 'review')
  const result = await render({ ...lock, receipts: lock.receipts.slice().reverse() }, dir, out)
  assert.equal(result.frames, 24)
  assert.deepEqual(result.inspection.audioSeconds, [])
  assert.equal(result.sheet.labels[0].frames.at(-1), 8)
  assert.equal(result.sheet.labels[1].frames[0], 9)
  assert.ok((await stat(join(out, 'contact.png'))).size > 100)
  const movie = join(out, 'master.mp4')
  const pixels = ff(
    '-i',
    movie,
    '-vf',
    'scale=1:1:flags=area',
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
    'pipe:1',
  )
  assert.equal(pixels.length, 24 * 3)
  for (let f = 0; f < 24; f++) assert.ok(pixels[f * 3 + (f < 9 ? 0 : 2)] > 240)
  const notes = {
    format: 'director.frames/1',
    source_sha256: result.filmHash,
    frames: 24,
    notes: [{ frame: 9, note: 'Adjust the color transition.' }],
  }
  const dispatch = await route({
    clock,
    clockHash: result.clockHash,
    filmHash: result.filmHash,
    notes,
    worker: 'claude',
  })
  assert.equal(dispatch.jobs[0].repairs[0].local, 0)
  const file = join(dir, 'notes.json')
  await writeFile(file, JSON.stringify(dispatch.jobs[0].correction))
  const report = execFileSync('python3', ['-B', 'screening.py', movie, '--notes', file], {
    cwd: root,
    encoding: 'utf8',
  })
  assert.match(report, /F0009  Adjust the color transition/)
  const packet = dispatch.jobs[0].packet
  const state = execFileSync(
    'python3',
    [
      '-B',
      '-c',
      [
        'import agent,sys,json',
        'job=json.load(sys.stdin)',
        'data=agent.call("director_start",job)',
        'assert data["action"]=="edit"',
        'assert data==agent.call("director_start",job)',
        'agent.call("director_deliver",dict(id=job["id"],worker=job["worker"],token=data["token"],source="export function draw(ctx, frame) {}",note="Fixture only"))',
        'print(agent.call("director_check",dict(id=job["id"]))["action"])',
      ].join('\n'),
    ],
    {
      cwd: root,
      encoding: 'utf8',
      input: JSON.stringify(packet),
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        DIRECTOR_STATE: join(dir, 'state'),
        DIRECTOR_AGENT_ROOT: join(dir, 'work'),
      },
    },
  )
  assert.equal(state.trim(), 'open_for_review')
  await assert.rejects(render(lock, dir, out), { code: 'EEXIST' })
})
test('binds a timed audio mix, persists source hashes and screens an existing render', async (t) => {
  const dir = await fixture()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const required = {
    ...clock,
    audio: 'required',
    shots: [{ id: 's01', frames: 9, caption: 'Tide' }, clock.shots[1]],
  }
  await assert.rejects(bind(required, dir), /mix.wav/)
  wav(dir, 0.5)
  await assert.rejects(bind(required, dir), /WAV/)
  wav(dir, 1)
  const lock = await bind(required, dir)
  const review = join(dir, 'render')
  const receipt = await render(lock, dir, review)
  assert.equal(receipt.filmHash.length, 64)
  assert.deepEqual(receipt.inspection.audioSeconds, [1])
  assert.deepEqual(JSON.parse(await readFile(join(review, 'bindings.json'), 'utf8')), lock)
  assert.match(await readFile(join(review, 'captions.vtt'), 'utf8'), /00:00:00.375/)
  const file = join(review, 'master.mp4')
  const next = await screen(required, file, join(dir, 'new'))
  assert.deepEqual(receipt, next)
  assert.equal(receipt.ledger.audio?.rate, 48000)
  assert.equal(receipt.ledger.audio?.channels, 2)
  assert.equal((await compare(review, join(dir, 'new'), ['s01'])).scopeViolation, false)
  const other = join(dir, 'alternate.mp4')
  ff('-i', file, '-map', '0:v:0', '-c:v', 'copy', '-an', other)
  const optional = { ...required, audio: 'optional' }
  await screen(optional, file, join(dir, 'voiced'))
  await screen(optional, other, join(dir, 'mute'))
  const mix = await compare(join(dir, 'voiced'), join(dir, 'mute'), ['s01'])
  assert.equal(mix.changedFrames, 0)
  assert.equal(mix.soundChanged, true)
  assert.equal(mix.scopeViolation, true)
  await assert.rejects(screen(clock, file, join(dir, 'silent')), /mix/)
  await assert.rejects(screen({ ...required, width: 322 }, file, join(dir, 'wide')), /dimensions/)
})
test('refuses stale deliveries, absent shots, incorrect clocks, paths and aliases', async (t) => {
  const dir = await fixture()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const lock = await bind(clock, dir)
  await assert.rejects(
    render({ ...lock, receipts: lock.receipts.slice(1) }, dir, join(dir, 'partial')),
    /matching receipt/,
  )
  const selection = await collect({ clock, receipts: lock.receipts })
  assert.deepEqual(await bind(clock, dir, selection), lock)
  await assert.rejects(bind(clock, dir, { ...selection, state: 'incomplete' }))
  await assert.rejects(
    bind(clock, dir, { ...selection, ordered: selection.ordered.slice(1) }),
    /one delivery/,
  )
  await assert.rejects(inspectShot(clock, dir, '../foo'), /Unknown shot/)
  shot(dir, 's02', 'green', 15)
  await assert.rejects(bind(clock, dir, selection), /selected delivery for s02/)
  await assert.rejects(render(lock, dir, join(dir, 'stale')), /changed/)
  shot(dir, 's02', 'green', 16)
  await assert.rejects(bind(clock, dir), /duration/)
  if (process.platform !== 'win32') {
    const path = join(dir, 'alias.mp4')
    await symlink(join(dir, 'shot-s01.mp4'), path)
    await assert.rejects(screen(clock, path, join(dir, 'alias')), /regular file/)
  }
})
test('one-frame shots have a single required sample', async () => {
  assert.deepEqual((await partition({ ...clock, shots: [{ id: 'cut', frames: 1 }] })).shots[0].samples, [0])
})
test('pins decoded frame hashes to each review and locates changes outside a repair', async (t) => {
  const dir = await fixture()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const a = join(dir, 'a'),
    b = join(dir, 'b'),
    c = join(dir, 'c')
  const movie = join(dir, 'fixture.mp4')
  // Encode independent intra frames to restrict the actual pixel difference to one frame.
  for (const [folder, selected] of [
    [a, 99],
    [b, 9],
    [c, 9],
  ] as const) {
    ff(
      '-f',
      'lavfi',
      '-i',
      'color=red:s=320x180:r=24',
      '-frames:v',
      '24',
      '-an',
      '-vf',
      'drawbox=x=8:y=8:w=16:h=16:color=blue:t=fill:enable=eq(n\\,' + selected + ')',
      '-c:v',
      'libx264',
      '-g',
      '1',
      '-qp',
      '0',
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      movie,
    )
    await screen(
      folder === c
        ? {
            ...clock,
            shots: [
              { id: 's01', frames: 10 },
              { id: 's02', frames: 14 },
            ],
          }
        : clock,
      movie,
      folder,
    )
  }
  const diff = await compare(a, b, ['s01'])
  assert.deepEqual(diff.outside, ['s02'])
  assert.deepEqual(diff.rows[1].spans, [{ first: 9, end: 10 }])
  assert.equal(diff.changedFrames, 1)
  assert.deepEqual((await compare(a, b, ['s02'])).outside, [])
  assert.equal((await compare(a, a)).changedFrames, 0)
  assert.throws(() => execFileSync(process.execPath, ['src/cli.ts', 'compare', a, b, 's01']), { status: 3 })
  await assert.rejects(compare(b, c, ['s01']), /same edit clock/)
  await assert.rejects(compare(a, b, ['s03']), /existing shot/)
  await writeFile(join(b, 'frames.sha256'), 'damaged')
  await assert.rejects(compare(a, b), /changed/)
})

test('splits a keyframed master, patches one shot and rejects changes beyond the note', async (t) => {
  const { split, retake } = await import('../src/retake.ts')
  const dir = await mkdtemp(join(tmpdir(), 'retake-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const original = join(dir, 'original.mp4'),
    review = join(dir, 'review'),
    staged = join(dir, 'split')
  ff(
    '-f',
    'lavfi',
    '-i',
    'color=red:s=320x180:r=24',
    '-frames:v',
    '24',
    '-an',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-g',
    '1',
    '-qp',
    '0',
    '-pix_fmt',
    'yuv420p',
    original,
  )
  const proof = await screen(clock, original, review)
  const splitResult = await split(review, original, staged)
  assert.deepEqual(await delivery(clock, staged), splitResult)
  const notes = {
    format: 'director.frames/1',
    frames: 24,
    source_sha256: proof.filmHash,
    notes: [{ frame: 9, note: 'Change to blue here.' }],
  }
  await assert.rejects(
    retake(review, original, notes, staged, await collect(splitResult), join(dir, 'noop')),
    /unchanged/,
  )
  ff(
    '-f',
    'lavfi',
    '-i',
    'color=blue:s=320x180:r=24',
    '-frames:v',
    '15',
    '-an',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-g',
    '1',
    '-qp',
    '0',
    '-pix_fmt',
    'yuv420p',
    join(staged, 'shot-s02.mp4'),
  )
  await assert.rejects(
    retake(review, original, notes, staged, await collect(splitResult), join(dir, 'stale')),
    /selected media/,
  )
  const choice = await collect({
    clock,
    receipts: [splitResult.receipts[0], await inspectShot(clock, staged, 's02')],
  })
  const fresh = await retake(review, original, notes, staged, choice, join(dir, 'applied'))
  assert.equal(fresh.changedFrames, 15)
  assert.deepEqual(fresh.reviewFrames, [8, 9])
  const wrong = { ...notes, notes: [{ frame: 8, note: 'Change only the first shot.' }] }
  const refused = join(dir, 'refused')
  await assert.rejects(retake(review, original, wrong, staged, choice, refused), /protected/)
  await assert.rejects(stat(join(refused, 'receipt.json')), { code: 'ENOENT' })
  await assert.rejects(stat(join(refused, 'master.mp4')), { code: 'ENOENT' })
})

test('cross-checks capture journals against browser reports, source files and Foley timing', async (t) => {
  const { clicks } = await import('../src/clicks.ts')
  const { digest } = await import('../src/media.ts')
  const { rename } = await import('node:fs/promises')
  const dir = await fixture()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const journal = join(dir, 'take.json'),
    source = join(dir, 'take.mp4')
  await rename(join(dir, 'shot-s01.mp4'), source)
  const point = [12, 50],
    url = 'https://example.org/',
    target = 'BUTTON'
  const event = { type: 'click', frame: 2, t: 2 / 24, url }
  const proof = {
    name: 'take',
    frames: 9,
    screen: { width: 320, height: 180, fps: 24 },
    documents: [{ status: 200 }],
    trajectory: Array.from({ length: 9 }, (_, i) => [i, ...point]),
    events: [{ ...event, label: 'Show', css: point, video: point }],
    reports: [{ ...event, target, trusted: true, client: point, href: null }],
  }
  await writeFile(journal, JSON.stringify(proof))
  const note = {
    take: 'take',
    fromFrame: 0,
    endExclusive: 9,
    clickFrame: 2,
    seconds: 2 / 24,
    sourceFrame: 2,
    sourceXY: point,
    masterX: 160,
    pan: 0,
    action: 'Show',
    browserTrusted: true,
    target,
    href: null,
    capturedURL: url,
    sourceDigest: await digest(source),
    journalDigest: await digest(journal),
  }
  const links = { fps: 24, clicks: [note] }
  const result = await clicks(clock, links, dir, [[2, 0]])
  assert.equal(result.count, 1)
  assert.equal(result.rows[0].shot, 's01')
  await assert.rejects(clicks(clock, links, dir, [[3, 0]]), /Foley/)
  await assert.rejects(clicks(clock, { ...links, clicks: [{ ...note, browserTrusted: false }] }, dir))
  await assert.rejects(
    clicks(clock, { ...links, clicks: [{ ...note, sourceXY: [1, 1] }] }, dir),
    /report differs/,
  )
  await writeFile(journal, JSON.stringify({ ...proof, reports: [{ ...proof.reports[0], trusted: false }] }))
  await assert.rejects(clicks(clock, links, dir), /changed/)
})
