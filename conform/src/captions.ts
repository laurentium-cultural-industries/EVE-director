import { z } from 'zod'
import { Clock, hash, partition } from './clock.ts'

const frame = z.int().min(0).max(216000)
const text = z
  .string()
  .min(1)
  .max(320)
  .regex(/^[^\u0000-\u001f\u007f]*$/)
  .refine((s) => s.trim().length > 0)
const word = z.strictObject({ text, start: frame, end: frame })
const cue = z.strictObject({ start: frame, end: frame, phrase: text, words: z.array(word).min(1).max(64) })
export const Captions = z.strictObject({ clock: Clock, cues: z.array(cue).min(1).max(512) })

export async function checkCaptions(input: unknown) {
  const { clock, cues } = Captions.parse(input)
  const t = await partition(clock)
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const cells = (str: string) => Array.from(segmenter.segment(str)).length
  let previous = 0,
    wordCount = 0
  const rows = cues.map((cue, n) => {
    if (cue.start < previous || cue.end <= cue.start || cue.end > t.frames)
      throw Error('Overlapping or out-of-cut cue ' + (n + 1))
    if (cue.words.map((w) => w.text.trim()).join(' ') !== cue.phrase)
      throw Error('Phrase and aligned words differ at cue ' + (n + 1))
    let cursor = cue.start
    for (const w of cue.words) {
      if (w.start < cursor || w.end <= w.start || w.end > cue.end)
        throw Error('Word overlaps or leaves cue ' + (n + 1))
      cursor = w.end
    }
    previous = cue.end
    wordCount += cue.words.length
    const cps = (cells(cue.phrase) * t.fps) / (cue.end - cue.start)
    const cuts = t.shots.map((s) => s.first).filter((f) => f > cue.start && f < cue.end)
    return {
      cue: n + 1,
      first: cue.start,
      end: cue.end,
      readingRate: Math.round(cps * 10) / 10,
      lead: cue.words[0].start - cue.start,
      tail: cue.end - cursor,
      checkSpeed: cps > 20,
      checkDuration: cue.end - cue.start < t.fps,
      cuts,
      midWordCuts: cuts.filter((f) => cue.words.some((w) => w.start < f && w.end > f)),
    }
  })
  return {
    clockHash: t.clockHash,
    cueHash: await hash(cues),
    wordCount,
    inspect: [
      ...new Set(rows.flatMap((r) => [r.first, r.end - 1, ...r.cuts.flatMap((f) => [f - 1, f])])),
    ].sort((x, y) => x - y),
    rows,
  }
}
