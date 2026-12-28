import { createHook, FatalError, sleep } from 'workflow'
import { z } from 'zod'
import { Clock } from './clock.ts'
import { Receipt, collect } from './receipts.ts'

async function initialize(input: unknown, token: string) {
  'use step'
  try {
    z.string()
      .regex(/^conform:[a-zA-Z0-9_-]{32,96}$/)
      .parse(token)
    return Clock.parse(input)
  } catch {
    throw new FatalError('Use a valid clock and a fresh private hook token')
  }
}
async function receive(clock: Clock, previous: Receipt[], value: unknown) {
  'use step'
  try {
    const receipt = Receipt.parse(value)
    const result = await collect({ clock, receipts: previous.concat(receipt) })
    console.log('Conform deliveries', result.ordered.length, 'of', clock.shots.length)
    return result
  } catch {
    throw new FatalError('Delivery rejected. Resolve the disputed revision and start a fresh collection.')
  }
}

// One protected token receives all shots in any order. Duplicate identical receipts are harmless.
export async function collectShots(input: Clock, token: string) {
  'use workflow'
  const clock = await initialize(input, token)
  using inbox = createHook<unknown>({ token })
  if (await inbox.getConflict()) throw new FatalError('Another collection owns the token')
  const timeout = sleep('2h').then(() => ({ expired: true as const }))
  let previous: Receipt[] = []
  for (let attempts = 0; attempts < 64; attempts++) {
    const next = await Promise.race([
      timeout,
      Promise.resolve(inbox).then((value) => ({ expired: false as const, value })),
    ])
    if (next.expired) break
    const progress = await receive(clock, previous, next.value)
    if (progress.state === 'ready-to-conform') return progress
    previous = progress.ordered
  }
  return {
    state: 'incomplete' as const,
    ordered: previous,
    missing: clock.shots.filter((s) => !previous.some((p) => p.id === s.id)).map((s) => s.id),
  }
}
