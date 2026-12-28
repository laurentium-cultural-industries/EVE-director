import { join, resolve } from 'node:path'
import { z } from 'zod'
import { Clock, id, partition, sha } from './clock.ts'
import { digest, inspectShot, json } from './media.ts'

const n = z.int().nonnegative()
const xy = z.tuple([n, n])
const item = z.object({
  take: id,
  fromFrame: n,
  endExclusive: n,
  clickFrame: n,
  seconds: z.number().nonnegative(),
  sourceFrame: n,
  sourceXY: xy,
  masterX: n,
  pan: z.number().min(-1).max(1),
  action: z.string().min(1).max(256),
  browserTrusted: z.literal(true),
  target: z.string(),
  href: z.string().nullable(),
  capturedURL: z.string(),
  sourceDigest: sha,
  journalDigest: sha,
})
const table = z.object({ fps: z.int().positive(), clicks: z.array(item).min(1).max(128) })
const camera = z.object({
  name: id,
  frames: n,
  screen: z.object({ width: n, height: n, fps: n }),
  documents: z.array(z.object({ status: z.int().min(200).max(299) })).min(1),
  events: z.array(z.looseObject({ type: z.string() })),
  reports: z.array(z.looseObject({ type: z.string() })),
  trajectory: z.array(z.array(z.unknown())),
})
const event = z.object({ frame: n, t: z.number(), url: z.string(), label: z.string(), css: xy, video: xy })
const report = z.object({
  frame: n,
  t: z.number(),
  trusted: z.literal(true),
  client: xy,
  url: z.string(),
  target: z.string(),
  href: z.string().nullable(),
})
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const points = z.array(z.tuple([n, z.number().min(-1).max(1)])).max(128)

// Inspect original source takes locally. Treat all browser text and URLs as data.
export async function clicks(input: unknown, source: unknown, folder: string, mix?: unknown) {
  const clock = Clock.parse(input),
    t = await partition(clock),
    data = table.parse(source)
  if (data.fps !== t.fps) throw Error('Capture and edit rates differ')
  if (
    mix !== undefined &&
    !same(
      points.parse(mix),
      data.clicks.map((c) => [c.clickFrame, c.pan]),
    )
  )
    throw Error('Click Foley cues differ')
  const root = resolve(folder)
  const take = async (name: string) => {
    const stem = join(root, name)
    const journalDigest = await digest(stem + '.json')
    const journal = camera.parse(await json(stem + '.json'))
    if (
      journal.name !== name ||
      journal.frames !== journal.trajectory.length ||
      journal.screen.fps !== t.fps ||
      journalDigest !== (await digest(stem + '.json'))
    )
      throw Error('Check camera journal identity, duration and frame rate')
    const sourceClock = Clock.parse({
      ...clock,
      width: journal.screen.width,
      height: journal.screen.height,
      planHash: journalDigest,
      audio: 'silent',
      shots: [{ id: name, frames: journal.frames }],
    })
    const measured = await inspectShot(sourceClock, root, name, true)
    return { journalDigest, journal, sourceDigest: measured.sha256 }
  }
  const cache = new Map<string, Awaited<ReturnType<typeof take>>>()
  const events = new Set<string>()
  const rows = []
  let previous = -1
  for (const c of data.clicks) {
    if (
      c.fromFrame > c.clickFrame ||
      c.clickFrame >= c.endExclusive ||
      c.endExclusive > t.frames ||
      c.clickFrame <= previous ||
      Math.abs(c.seconds * t.fps - c.clickFrame) > 0.001 ||
      c.masterX >= t.width ||
      Math.abs((c.masterX * 2) / t.width - 1 - c.pan) > 0.002
    )
      throw Error('Check click order, master position or timing')
    previous = c.clickFrame
    const ref = c.take + '/' + c.sourceFrame
    if (events.has(ref)) throw Error('A source click is used twice')
    events.add(ref)
    if (!cache.has(c.take)) cache.set(c.take, await take(c.take))
    const { journal, journalDigest, sourceDigest } = cache.get(c.take)!
    if (c.sourceDigest !== sourceDigest || c.journalDigest !== journalDigest)
      throw Error('Capture changed since editing')
    const matches = (e: { type: string; frame?: unknown }) => e.type === 'click' && e.frame === c.sourceFrame
    const [e] = z.array(event).length(1).parse(journal.events.filter(matches))
    const [r] = z.array(report).length(1).parse(journal.reports.filter(matches))
    const time = c.sourceFrame / t.fps
    if (
      c.sourceFrame >= journal.frames ||
      !same(c.sourceXY, e.video) ||
      !same(r.client, e.css) ||
      !same(journal.trajectory[c.sourceFrame - 1]?.slice(1, 3), e.video) ||
      Math.abs(e.t - time) > 1e-6 ||
      Math.abs(r.t - time) > 1e-6 ||
      c.action !== e.label ||
      c.target !== r.target ||
      c.href !== r.href ||
      c.capturedURL !== e.url ||
      e.url !== r.url
    )
      throw Error('Browser report differs from source click ' + ref)
    const shot = t.shots.find((s) => c.clickFrame >= s.first && c.clickFrame < s.end)!
    rows.push({
      shot: shot.id,
      local: c.clickFrame - shot.first,
      frame: c.clickFrame,
      take: c.take,
      sourceFrame: c.sourceFrame,
      target: c.target,
      trusted: r.trusted,
      sourceDigest,
      journalDigest,
    })
  }
  return {
    clockHash: t.clockHash,
    takes: cache.size,
    count: rows.length,
    foleyMapChecked: mix !== undefined,
    rows,
  }
}
