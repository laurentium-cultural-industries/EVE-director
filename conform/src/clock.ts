import { z } from 'zod'

export const sha = z.string().regex(/^[a-f0-9]{64}$/)
export const id = z
  .string()
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const label = (limit: number) =>
  z
    .string()
    .min(1)
    .max(limit)
    .regex(/^[^\u0000-\u001f\u007f]*$/)
    .refine((s) => s.trim().length > 0)
const count = z.int().min(1).max(216000)
const point = z.int().min(0).max(216000)
const fps = z.int().min(1).max(120)
const dim = z.int().min(16).max(8192).multipleOf(2)
const shape = { width: dim, height: dim, audio: z.enum(['required', 'optional', 'silent']) }
const Segment = z.strictObject({ id, frames: count, caption: label(240).optional() })
export const Clock = z
  .strictObject({
    schema: z.literal('director.clock/1'),
    planHash: sha,
    fps,
    ...shape,
    shots: z.array(Segment).min(1).max(16),
  })
  .superRefine(({ shots, fps }, ctx) => {
    if (new Set(shots.map((s) => s.id)).size !== shots.length)
      ctx.addIssue({ code: 'custom', message: 'Shot IDs must be distinct' })
    if (shots.reduce((n, s) => n + s.frames, 0) > fps * 1800)
      ctx.addIssue({ code: 'custom', message: 'Cut exceeds thirty minutes' })
  })
export type Clock = z.infer<typeof Clock>
export const Revision = z.strictObject({ before: Clock, after: Clock })

export async function hash(data: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(data))
  const sum = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function partition(value: unknown) {
  const clock = Clock.parse(value)
  let cursor = 0
  const shots = clock.shots.map((shot) => {
    const first = cursor,
      end = (cursor += shot.frames)
    const samples = [
      ...new Set([0, 0.25, 0.5, 0.75, 1].map((t) => first + Math.round(t * (shot.frames - 1)))),
    ]
    const cautions: string[] = []
    if (shot.caption && [...shot.caption].length * clock.fps > 20 * shot.frames)
      cautions.push('Check reading speed above 20 characters per second.')
    return { ...shot, first, end, samples, cautions }
  })
  return { ...clock, shots, frames: cursor, seconds: cursor / clock.fps, clockHash: await hash(clock) }
}
export type Partition = Awaited<ReturnType<typeof partition>>

// Accept the existing Director planner's exact sequence endpoints, without rounding durations again.
const Beats = z.object({
  schema: z.literal('director.cut/1'),
  fps,
  durationInFrames: count,
  sequences: z
    .array(z.object({ from: point, endExclusive: count, durationInFrames: count }))
    .min(1)
    .max(16),
})
export async function fromCut(value: unknown, width: number, height: number, audio: string) {
  const cut = Beats.parse(value)
  let cursor = 0
  const shots = cut.sequences.map((s, i) => {
    if (s.from !== cursor || (cursor += s.durationInFrames) !== s.endExclusive)
      throw Error('Cut has a gap, overlap or wrong duration')
    return { id: 's' + String(i + 1).padStart(2, '0'), frames: s.durationInFrames }
  })
  if (cursor !== cut.durationInFrames) throw Error('Cut total changed')
  return Clock.parse({
    schema: 'director.clock/1',
    planHash: await hash(value),
    fps: cut.fps,
    width,
    height,
    audio,
    shots,
  })
}

// Preserve the sibling film_timeline revision. Hash before projection since the planner hashes insertion-order JSON.
export async function fromPlan(value: unknown) {
  const record = z.record(z.string(), z.unknown()).parse(value)
  const { planHash, ...data } = record
  if (data.version !== 1 || planHash !== (await hash(data)))
    throw Error('Expected the original version 1 plan with its complete digest')
  const entries = z
    .array(z.object({ id, frames: count, caption: label(240).optional(), first: point, end: count }))
    .max(16)
    .parse(data.shots)
  const clock = Clock.parse({
    schema: 'director.clock/1',
    planHash,
    width: data.width,
    height: data.height,
    fps: data.fps,
    audio: data.audio,
    shots: entries.map(({ id, frames, caption }) => (caption ? { id, frames, caption } : { id, frames })),
  })
  const timeline = await partition(clock)
  if (
    timeline.frames !== data.frames ||
    timeline.seconds !== data.seconds ||
    entries.some((s, i) => s.first !== timeline.shots[i].first || s.end !== timeline.shots[i].end)
  )
    throw Error('Inconsistent film plan')
  return clock
}

export function subtitles(t: Partition) {
  function at(frame: number) {
    const ms = Math.round((frame * 1000) / t.fps)
    const part = (n: number, digits = 2) => String(n).padStart(digits, '0')
    return (
      part(Math.floor(ms / 3600000)) +
      ':' +
      part(Math.floor(ms / 60000) % 60) +
      ':' +
      part(Math.floor(ms / 1000) % 60) +
      '.' +
      part(ms % 1000, 3)
    )
  }
  const cues = t.shots
    .filter((s) => s.caption)
    .map((s) =>
      [
        s.id,
        at(s.first) + ' --> ' + at(s.end),
        s.caption!.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
      ].join('\n'),
    )
  return cues.length ? 'WEBVTT\n\n' + cues.join('\n\n') + '\n' : null
}

// A candidate for reuse still needs the source digest and the supervisor's creative decision.
export async function changes(value: unknown) {
  const both = Revision.parse(value)
  const [a, b] = await Promise.all([partition(both.before), partition(both.after)])
  const sameRaster = a.fps === b.fps && a.width === b.width && a.height === b.height
  const rows = b.shots.map((shot, index) => {
    const n = a.shots.findIndex((s) => s.id === shot.id)
    if (n < 0) return { id: shot.id, action: 'new', review: [shot.first, shot.end - 1] }
    const prior = a.shots[n]
    const action =
      !sameRaster || prior.frames !== shot.frames
        ? 'rebuild'
        : prior.first !== shot.first
          ? 'move'
          : 'same-range'
    const edge = (p: Partition, i: number) => p.shots[i]?.id
    return {
      id: shot.id,
      action,
      offset: shot.first - prior.first,
      captionChanged: shot.caption !== prior.caption,
      neighborsChanged: edge(a, n - 1) !== edge(b, index - 1) || edge(a, n + 1) !== edge(b, index + 1),
      review: [shot.first, shot.end - 1],
    }
  })
  return {
    clockHash: b.clockHash,
    priorClockHash: a.clockHash,
    rows,
    removed: a.shots.filter((s) => !b.shots.some((j) => j.id === s.id)).map((s) => s.id),
    audioReview:
      a.audio !== b.audio ||
      a.frames !== b.frames ||
      a.fps !== b.fps ||
      rows.some((r) => r.action !== 'same-range'),
    requiresFreshScreening: a.clockHash !== b.clockHash,
  }
}
