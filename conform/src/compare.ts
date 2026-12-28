import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { Clock, id, partition, sha } from './clock.ts'
import { digest, json, Ledger } from './media.ts'

const Summary = z.object({
  clock: Clock,
  clockHash: sha,
  filmHash: sha,
  frames: z.int().positive(),
  ledger: Ledger,
})

// One line per complete decoded frame, at the master's dimensions and native pixel format.
async function read(dir: string) {
  const receipt = Summary.parse(await json(join(resolve(dir), 'receipt.json')))
  const t = await partition(receipt.clock)
  if (receipt.clockHash !== t.clockHash || receipt.frames !== t.frames)
    throw Error('Clock differs from screening receipt')
  const path = join(resolve(dir), 'frames.sha256')
  if ((await digest(path, 32 * 1024 * 1024)) !== receipt.ledger.sha256)
    throw Error('Frame list changed after screening')
  const data = await readFile(path, 'ascii')
  const hashes: string[] = []
  for (const line of data.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const fields = line.split(',').map((s) => s.trim())
    if (fields.length !== 6 || fields[0] !== '0' || !/^[a-f0-9]{64}$/.test(fields[5]))
      throw Error('Invalid frame list')
    hashes.push(fields[5])
  }
  if (hashes.length !== t.frames || (await digest(path)) !== receipt.ledger.sha256)
    throw Error('Invalid frame count or revised frame list')
  return { t, hashes, film: receipt.filmHash, ...receipt.ledger }
}

// Compare decoded pixels by shot-local index. A moved, identical shot can be retained.
// Restricting a revision also locks the cut itself. Compare decoded sound and color labels separately.
export async function compare(before: string, after: string, only: string[] = []) {
  const [a, b] = await Promise.all([read(before), read(after)])
  if (
    a.t.width !== b.t.width ||
    a.t.height !== b.t.height ||
    a.t.fps !== b.t.fps ||
    a.pixelFormat !== b.pixelFormat
  )
    throw Error('Compare matching dimensions, frame rates and decoded pixel formats')
  const allowed = new Set(z.array(id).max(16).parse(only))
  if (allowed.size !== only.length || only.some((name) => !b.t.shots.some((s) => s.id === name)))
    throw Error('Choose distinct existing shot IDs')
  if (allowed.size && a.t.clockHash !== b.t.clockHash)
    throw Error('A scoped check requires the same edit clock')
  const rows = b.t.shots.map((s) => {
    const prior = a.t.shots.find((p) => p.id === s.id)
    let changed = 0,
      spanCount = 0,
      start = -1,
      last: number | null = null
    const spans: { first: number; end: number }[] = []
    for (let n = 0; n <= s.frames; n++) {
      const differs =
        n < s.frames && (!prior || n >= prior.frames || a.hashes[prior.first + n] !== b.hashes[s.first + n])
      if (differs) {
        changed++
        last = s.first + n
        if (start < 0) start = s.first + n
      } else if (start >= 0) {
        spanCount++
        if (spans.length < 16) spans.push({ first: start, end: s.first + n })
        start = -1
      }
    }
    return {
      id: s.id,
      priorFirst: prior?.first ?? null,
      priorFrames: prior?.frames ?? 0,
      first: s.first,
      frames: s.frames,
      changed,
      last,
      spanCount,
      spans,
      truncated: spanCount > spans.length,
    }
  })
  const outside = rows.filter((r) => r.changed && allowed.size && !allowed.has(r.id)).map((r) => r.id)
  const soundChanged = JSON.stringify(a.audio) !== JSON.stringify(b.audio)
  const colorChanged = JSON.stringify(a.color) !== JSON.stringify(b.color)
  const removed = a.t.shots.filter((s) => !b.t.shots.some((p) => p.id === s.id)).map((s) => s.id)
  return {
    schema: 'director.compare/1',
    before: a.film,
    after: b.film,
    scope: only,
    outside,
    removed,
    rows,
    changedFrames: rows.reduce((total, s) => total + s.changed, 0),
    sameClock: a.t.clockHash === b.t.clockHash,
    pixelFormat: b.pixelFormat,
    soundChanged,
    colorChanged,
    scopeViolation: Boolean(allowed.size && (outside.length || soundChanged || colorChanged)),
  }
}
