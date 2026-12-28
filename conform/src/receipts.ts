import { z } from 'zod'
import { Clock, partition, id, sha } from './clock.ts'

export const Receipt = z.strictObject({
  id,
  clockHash: sha,
  sha256: sha,
  frames: z.int().positive(),
  fps: z.int().positive(),
  width: z.int().positive(),
  height: z.int().positive(),
})
export type Receipt = z.infer<typeof Receipt>
export const Delivery = z.strictObject({ clock: Clock, receipts: z.array(Receipt).max(16) })
export async function collect(value: unknown) {
  const { clock, receipts } = Delivery.parse(value)
  const t = await partition(clock)
  const accepted = new Map<string, Receipt>()
  for (const r of receipts) {
    const shot = t.shots.find((s) => s.id === r.id)
    if (
      !shot ||
      r.clockHash !== t.clockHash ||
      shot.frames !== r.frames ||
      t.width !== r.width ||
      t.height !== r.height ||
      t.fps !== r.fps
    )
      throw Error('Out-of-date or inconsistent shot receipt')
    const seen = accepted.get(r.id)
    if (seen && seen.sha256 !== r.sha256) throw Error('Conflicting deliveries for one shot')
    accepted.set(r.id, r)
  }
  const missing = t.shots.filter((s) => !accepted.has(s.id)).map((s) => s.id)
  const ordered = t.shots.flatMap((s) => accepted.get(s.id) ?? [])
  return {
    state: missing.length ? ('waiting' as const) : ('ready-to-conform' as const),
    clockHash: t.clockHash,
    missing,
    ordered,
  }
}
