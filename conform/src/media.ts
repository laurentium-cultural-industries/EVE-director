import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readFile, writeFile, link, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { Clock, partition, sha, subtitles, type Partition } from './clock.ts'
import { Receipt, collect } from './receipts.ts'

const exec = promisify(execFile)
const timeLimit = 600_000
const opts = ['-v', 'error', '-protocol_whitelist', 'file']
const video = ['-f', 'mov']
const decode = ['-nostdin', '-xerror', '-err_detect', 'explode', '-threads', '2']
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|LANG|LC_ALL|TMP|TEMP|TMPDIR)$/i.test(key)),
)
const probe = z.object({
  streams: z.array(
    z.object({
      codec_type: z.string(),
      pix_fmt: z.string().optional(),
      sample_rate: z.coerce.number().positive().optional(),
      channels: z.int().positive().optional(),
      channel_layout: z.string().optional(),
      color_primaries: z.string().optional(),
      color_transfer: z.string().optional(),
      color_space: z.string().optional(),
      color_range: z.string().optional(),
      width: z.int().optional(),
      height: z.int().optional(),
      sample_aspect_ratio: z.string().optional(),
      avg_frame_rate: z.string().optional(),
      duration: z.coerce.number().optional(),
      start_time: z.coerce.number().optional(),
      side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
    }),
  ),
})
export const Ledger = z.strictObject({
  schema: z.literal('director.framehash/1'),
  sha256: sha,
  pixelFormat: z.string().min(1).max(64),
  color: z.strictObject({
    primaries: z.string(),
    transfer: z.string(),
    space: z.string(),
    range: z.string(),
  }),
  audio: z
    .strictObject({ sha256: sha, rate: z.int().positive(), channels: z.int().positive(), layout: z.string() })
    .nullable(),
})
const frameTimes = z.object({ frames: z.array(z.object({ best_effort_timestamp_time: z.coerce.number() })) })
export const Bindings = z.strictObject({
  clock: Clock,
  receipts: z.array(Receipt).min(1).max(16),
  mix: sha.nullable(),
})
type Bindings = z.infer<typeof Bindings>

export async function run(program: string, args: string[]) {
  try {
    const out = await exec(program, args, { env, timeout: timeLimit, maxBuffer: 24 * 1024 * 1024 })
    if (out.stderr.trim()) throw Error()
    return out.stdout
  } catch {
    throw Error(program + ' failed. Check codecs, available space, the file and the local installation.')
  }
}

async function regular(file: string) {
  const stat = await lstat(file)
  if (!stat.isFile() || !stat.size) throw Error('Use a nonempty regular file')
  return stat
}
export async function json(file: string) {
  if ((await regular(file)).size > 262144) throw Error('JSON must be at most 256 KiB')
  return JSON.parse(await readFile(file, 'utf8')) as unknown
}
export async function digest(file: string, cap = Infinity) {
  const before = await regular(file)
  if (before.size > cap) throw Error('File exceeds size limit')
  const sum = createHash('sha256')
  for await (const chunk of createReadStream(file)) sum.update(chunk)
  const after = await regular(file)
  if (before.size !== after.size || before.ino !== after.ino || before.ctimeMs !== after.ctimeMs)
    throw Error('Input changed during hashing')
  return sum.digest('hex')
}

async function checkMovie(file: string, t: Partition, frames: number, audio: Clock['audio']) {
  const before = await regular(file)
  const args = [...opts, ...video, '-threads', '2', '-of', 'json']
  const streams = probe.parse(JSON.parse(await run('ffprobe', [...args, '-show_streams', file]))).streams
  const pictures = streams.filter((s) => s.codec_type === 'video'),
    audioTracks = streams.filter((s) => s.codec_type === 'audio')
  const v = pictures[0]
  if (
    pictures.length !== 1 ||
    !v.pix_fmt ||
    v.width !== t.width ||
    v.height !== t.height ||
    (v.sample_aspect_ratio && v.sample_aspect_ratio !== '1:1') ||
    v.side_data_list?.some((s) => s.rotation)
  )
    throw Error('Match the planned dimensions, square pixels and display orientation')
  const [num, den] = (v.avg_frame_rate ?? '').split('/').map(Number)
  if (
    !num ||
    !den ||
    Math.abs(num / den - t.fps) > 0.001 ||
    !v.duration ||
    Math.abs(v.duration * t.fps - frames) > 0.05
  )
    throw Error('Unexpected frame rate or duration')
  if (
    (audio === 'required' && !audioTracks.length) ||
    (audio === 'silent' && audioTracks.length) ||
    audioTracks.length > 1
  )
    throw Error('Check the expected mix. Deliver a single track or a silent film as specified.')
  for (const a of audioTracks)
    if (
      !a.sample_rate ||
      !a.channels ||
      !a.duration ||
      Math.abs(a.duration - frames / t.fps) > 0.1 ||
      Math.abs(a.start_time ?? 0) > 1 / t.fps
    )
      throw Error('Soundtrack coverage mismatch')
  const pts = frameTimes.parse(
    JSON.parse(
      await run('ffprobe', [
        ...args,
        '-select_streams',
        'v:0',
        '-show_frames',
        '-show_entries',
        'frame=best_effort_timestamp_time',
        file,
      ]),
    ),
  ).frames
  const maxDrift = pts.reduce(
    (m, row, i) => Math.max(m, Math.abs(row.best_effort_timestamp_time * t.fps - i)),
    0,
  )
  if (pts.length !== frames || maxDrift > 0.05) throw Error('Wrong decoded frame count or presentation clock')
  const after = await regular(file)
  if (before.ino !== after.ino || before.ctimeMs !== after.ctimeMs || before.size !== after.size)
    throw Error('Movie changed during inspection')
  const color = {
    primaries: v.color_primaries ?? '',
    transfer: v.color_transfer ?? '',
    space: v.color_space ?? '',
    range: v.color_range ?? '',
  }
  const track = audioTracks[0]
  const sound = track
    ? { rate: track.sample_rate!, channels: track.channels!, layout: track.channel_layout ?? '' }
    : null
  return {
    pixelFormat: v.pix_fmt,
    color,
    sound,
    bytes: after.size,
    width: t.width,
    height: t.height,
    frames,
    fps: t.fps,
    seconds: v.duration,
    maxDrift,
    audioSeconds: audioTracks.map((a) => a.duration!),
  }
}

const shotPath = (dir: string, name: string) => join(resolve(dir), 'shot-' + name + '.mp4')
const mixPath = (dir: string) => join(resolve(dir), 'mix.wav')
export async function inspectShot(
  clock: unknown,
  dir: string,
  id: string,
  originalTake = false,
): Promise<Receipt> {
  const t = await partition(clock)
  const shot = t.shots.find((s) => s.id === id)
  if (!shot) throw Error('Unknown shot ID')
  const file = originalTake ? join(resolve(dir), shot.id + '.mp4') : shotPath(dir, shot.id)
  const sha256 = await digest(file)
  await checkMovie(file, t, shot.frames, 'silent')
  if (sha256 !== (await digest(file))) throw Error('Shot changed before binding')
  return {
    id,
    sha256,
    clockHash: t.clockHash,
    width: t.width,
    height: t.height,
    fps: t.fps,
    frames: shot.frames,
  }
}
const Selection = z.strictObject({
  state: z.literal('ready-to-conform'),
  clockHash: sha,
  ordered: z.array(Receipt).min(1).max(16),
  missing: z.array(z.never()).length(0),
})

export async function verifySelected(clock: Clock, selection: unknown) {
  const chosen = Selection.parse(selection)
  const { ordered, missing, clockHash } = await collect({ clock, receipts: chosen.ordered })
  if (missing.length || ordered.length !== chosen.ordered.length || chosen.clockHash !== clockHash)
    throw Error('Select one delivery per shot from the active clock')
  return new Map(ordered.map((r) => [r.id, r.sha256]))
}

export async function delivery(input: unknown, dir: string, selection?: unknown) {
  const clock = Clock.parse(input),
    t = await partition(clock)
  const expected =
    selection === undefined ? new Map<string, string>() : await verifySelected(clock, selection)
  const receipts: Receipt[] = []
  for (const s of t.shots) {
    const row = await inspectShot(clock, dir, s.id)
    if (expected.size && row.sha256 !== expected.get(row.id))
      throw Error('Staged media differs from the selected delivery for ' + row.id)
    receipts.push(row)
  }
  return { clock, receipts }
}

export async function bind(input: unknown, dir: string, selection?: unknown) {
  const { clock, receipts } = await delivery(input, dir, selection)
  const t = await partition(clock)
  const mix = mixPath(dir)
  const hasMix = await lstat(mix).then(
    () => true,
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return false
      throw e
    },
  )
  if ((t.audio === 'required' && !hasMix) || (t.audio === 'silent' && hasMix))
    throw Error('Expected mix.wav for a voiced film, no mix for a silent film')
  if (hasMix) {
    await regular(mix)
    const meta = probe.parse(
      JSON.parse(await run('ffprobe', [...opts, '-f', 'wav', '-show_streams', '-of', 'json', mix])),
    )
    const stream = meta.streams[0]
    if (
      meta.streams.length !== 1 ||
      stream.codec_type !== 'audio' ||
      !stream.duration ||
      Math.abs(stream.duration - t.seconds) > 0.001
    )
      throw Error('Provide a full-length WAV, within 1 ms')
  }
  return { clock, receipts, mix: hasMix ? await digest(mix) : null }
}
async function unmodified(plan: Bindings, dir: string) {
  for (const row of plan.receipts)
    if (row.sha256 !== (await digest(shotPath(dir, row.id))))
      throw Error('Shot changed since binding. Inspect and rebind.')
  if (plan.mix && plan.mix !== (await digest(mixPath(dir))))
    throw Error('Mix changed since binding. Inspect and rebind.')
}

export async function save(dir: string, name: string, data: unknown) {
  const pending = join(dir, '.' + name + '.tmp')
  await writeFile(pending, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n', {
    flag: 'wx',
  })
  await link(pending, join(dir, name))
  await unlink(pending)
}

// Decode once into fixed-size RGB previews. Keep five samples per shot and a tiny color-strip for each frame.
async function samples(t: Partition, file: string, out: string, hasAudio: boolean) {
  const width = t.width >= t.height ? 256 : 144,
    height = t.width >= t.height ? 144 : 256,
    bytes = width * height * 3
  const frame = Buffer.alloc(bytes)
  const montage = Buffer.alloc(bytes * 5 * t.shots.length)
  const timeline = Buffer.alloc(t.frames * 3)
  const wanted = new Map<number, number[]>()
  const labels = t.shots.map((s, row) => ({
    shot: s.id,
    frames: [0, 0.25, 0.5, 0.75, 1].map((p, col) => {
      const n = s.first + Math.round(p * (s.frames - 1))
      wanted.set(n, [...(wanted.get(n) ?? []), row * 5 + col])
      return n
    }),
  }))
  const vf =
    'scale=' +
    width +
    ':' +
    height +
    ':force_original_aspect_ratio=decrease:flags=area,pad=' +
    width +
    ':' +
    height +
    ':(ow-iw)/2:(oh-ih)/2,setsar=1'
  const proc = spawn(
    'ffmpeg',
    [
      '-n',
      ...decode,
      ...opts,
      ...video,
      '-i',
      file,
      '-map',
      '0:v:0',
      '-vf',
      vf,
      '-fps_mode',
      'passthrough',
      '-threads',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
      '-map',
      '0:v:0',
      '-fps_mode',
      'passthrough',
      '-threads',
      '1',
      '-f',
      'framehash',
      '-hash',
      'sha256',
      join(out, 'frames.sha256'),
      ...(hasAudio
        ? ['-map', '0:a:0', '-c:a', 'pcm_f32le', '-f', 'hash', '-hash', 'sha256', join(out, 'audio.sha256')]
        : []),
    ],
    { env, timeout: timeLimit, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let errors = false,
    n = 0,
    fill = 0
  const finished = new Promise<boolean>((done) => {
    proc.on('error', () => done(false))
    proc.on('close', (code) => done(code === 0))
  })
  proc.stderr.on('data', () => {
    errors = true
  })
  try {
    for await (const block of proc.stdout) {
      const chunk = block as Buffer
      for (let offset = 0; offset < chunk.length;) {
        const copied = chunk.copy(frame, fill, offset, offset + Math.min(bytes - fill, chunk.length - offset))
        offset += copied
        fill += copied
        if (fill < bytes) continue
        if (n >= t.frames) throw Error('Decoded too many frames')
        for (const slot of wanted.get(n) ?? []) {
          for (let y = 0; y < height; y++) {
            const target = (Math.floor(slot / 5) * height + y) * width * 5 + (slot % 5) * width
            frame.copy(montage, target * 3, y * width * 3, (y + 1) * width * 3)
          }
        }
        let r = 0,
          g = 0,
          b = 0
        for (let p = 0; p < bytes; p += 3) {
          r += frame[p]
          g += frame[p + 1]
          b += frame[p + 2]
        }
        timeline[n * 3] = Math.round(r / (bytes / 3))
        timeline[n * 3 + 1] = Math.round(g / (bytes / 3))
        timeline[n * 3 + 2] = Math.round(b / (bytes / 3))
        n++
        fill = 0
      }
    }
    if (!(await finished) || errors || fill || n !== t.frames) throw Error('Incomplete frame or audio decode')
  } finally {
    if (proc.exitCode === null) proc.kill()
  }
  async function png(name: string, data: Buffer, w: number, h: number, scale: string) {
    const child = spawn(
      'ffmpeg',
      [
        '-n',
        '-nostdin',
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        w + 'x' + h,
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-vf',
        scale,
        '-threads',
        '1',
        join(out, name + '.png'),
      ],
      { env, timeout: 30000, stdio: ['pipe', 'ignore', 'ignore'] },
    )
    child.stdin.on('error', () => {})
    const written = new Promise<boolean>((done) => {
      child.on('error', () => done(false))
      child.on('close', (code) => done(code === 0))
    })
    child.stdin.end(data)
    if (!(await written)) throw Error('Preview image encoding failed')
  }
  await png('contact', montage, width * 5, height * t.shots.length, 'null')
  const stride = Math.ceil(t.frames / 8192)
  const stripe = Buffer.alloc(Math.ceil(t.frames / stride) * 3)
  for (let i = 0; i < t.frames; i += stride) timeline.copy(stripe, (i / stride) * 3, i * 3, i * 3 + 3)
  await png('strip', stripe, stripe.length / 3, 1, 'scale=iw:64:flags=neighbor')
  return { labels, stride }
}

async function measure(clock: Clock, file: string, out: string) {
  const t = await partition(clock)
  const filmHash = await digest(file)
  const report = await checkMovie(file, t, t.frames, t.audio)
  const sheet = await samples(t, file, out, report.sound !== null)
  if (filmHash !== (await digest(file))) throw Error('Master changed while decoding')
  const { pixelFormat, color, sound, ...metadata } = report
  const audio = sound
    ? {
        ...sound,
        sha256: (await readFile(join(out, 'audio.sha256'), 'ascii')).trim().replace(/^SHA256=/, ''),
      }
    : null
  const ledger = Ledger.parse({
    schema: 'director.framehash/1',
    pixelFormat,
    color,
    audio,
    sha256: await digest(join(out, 'frames.sha256')),
  })
  const inspection = { version: 1, planHash: t.planHash, filmHash, ...metadata, status: 'pass', issues: [] }
  const receipt = { clock, clockHash: t.clockHash, filmHash, sheet, ledger, frames: t.frames, inspection }
  await save(out, 'inspection.json', inspection)
  const captions = subtitles(t)
  if (captions) await save(out, 'captions.vtt', captions)
  await save(out, 'receipt.json', receipt)
  return receipt
}
export async function screen(value: unknown, path: string, output: string) {
  const clock = Clock.parse(value)
  const out = resolve(output)
  await mkdir(out, { mode: 0o700 })
  return measure(clock, resolve(path), out)
}

// A directory becomes a deliverable only when receipt.json exists. Never replace an earlier render.
export async function render(value: unknown, dir: string, output: string) {
  const plan = Bindings.parse(value)
  const t = await partition(plan.clock)
  const { missing, ordered } = await collect({ clock: plan.clock, receipts: plan.receipts })
  if (missing.length || ordered.length !== plan.receipts.length)
    throw Error('Supply one matching receipt per shot')
  const fresh = await bind(plan.clock, dir)
  if (fresh.mix !== plan.mix || fresh.receipts.some((r, i) => r.sha256 !== ordered[i].sha256))
    throw Error('Delivery changed. Rebind after reviewing the source.')
  const out = resolve(output),
    file = join(out, 'master.mp4')
  await mkdir(out, { mode: 0o700 })
  const args = ['-n', '-nostdin', '-v', 'error', '-xerror', '-filter_complex_threads', '2']
  const graph: string[] = []
  for (const [i, s] of t.shots.entries()) {
    args.push(
      '-threads',
      '2',
      '-err_detect',
      'explode',
      '-protocol_whitelist',
      'file',
      ...video,
      '-i',
      shotPath(dir, s.id),
    )
    graph.push('[' + i + ':v:0]settb=expr=1/' + t.fps + ',setpts=N,setsar=1,format=yuv420p[v' + i + ']')
  }
  if (plan.mix) args.push('-protocol_whitelist', 'file', '-f', 'wav', '-i', mixPath(dir))
  graph.push(
    t.shots.map((_, i) => '[v' + i + ']').join('') +
      'concat=n=' +
      t.shots.length +
      ':v=1:a=0,settb=expr=1/' +
      t.fps +
      ',setpts=N[picture]',
  )
  args.push(
    '-filter_complex',
    graph.join(';'),
    '-map',
    '[picture]',
    '-r',
    String(t.fps),
    '-fps_mode',
    'cfr',
    '-c:v',
    'libx264',
    '-threads',
    '3',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '16',
    '-preset',
    'medium',
  )
  if (plan.mix) args.push('-map', String(t.shots.length) + ':a:0', '-c:a', 'aac', '-b:a', '256k')
  args.push('-map_metadata', '-1', '-movflags', '+faststart', file)
  await run('ffmpeg', args)
  await unmodified(plan, dir)
  await save(out, 'bindings.json', plan)
  return measure(plan.clock, file, out)
}
