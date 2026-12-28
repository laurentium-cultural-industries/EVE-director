// Server-only. Keep the collection in the host's private store and the principal in its authentication layer.
import { randomBytes } from 'node:crypto'
import { start, getHookByToken, resumeHook } from 'workflow/api'
import { z } from 'zod'
import { Clock, hash, id } from './clock.ts'
import { Receipt, collect } from './receipts.ts'
import { collectShots } from './workflow.ts'

const principal = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9._:@/-]+$/)
const Collection = z
  .strictObject({
    schema: z.literal('director.collection/1'),
    token: z.string().regex(/^conform:[a-zA-Z0-9_-]{43}$/),
    clock: Clock,
    assignments: z
      .array(z.strictObject({ shot: id, owner: principal }))
      .min(1)
      .max(16),
  })
  .superRefine(({ clock, assignments }, ctx) => {
    if (
      clock.shots.length !== assignments.length ||
      clock.shots.some((s) => !assignments.some((a) => a.shot === s.id))
    )
      ctx.addIssue({ code: 'custom', message: 'Assign each shot exactly once' })
  })

// Store before starting. Retry a failed start with the same object so admission remains idempotent.
export function reserve(clock: unknown, assignments: unknown) {
  const token = 'conform:' + randomBytes(32).toString('base64url')
  return Collection.parse({ schema: 'director.collection/1', clock, assignments, token })
}

export async function launch(value: unknown) {
  const collection = Collection.parse(value)
  const { clock, token } = collection
  return start(collectShots, [clock, token], {
    hook: { token, metadata: { assignmentHash: await hash(collection) }, minRetention: '3h' },
  })
}

// Only the receipt comes from the caller. Source the collection and principal independently.
// Reporting a delivery never authorizes a film or launches a subprocess.
export async function submit(value: unknown, authenticatedPrincipal: unknown, payload: unknown) {
  const collection = Collection.parse(value)
  const owner = principal.parse(authenticatedPrincipal)
  const receipt = Receipt.parse(payload)
  if (!collection.assignments.some((a) => a.shot === receipt.id && a.owner === owner))
    throw Error('No matching shot assignment')
  await collect({ clock: collection.clock, receipts: [receipt] })
  const hook = await getHookByToken(collection.token)
  const metadata = z.strictObject({ assignmentHash: z.string() }).parse(await hook.metadata)
  if (metadata.assignmentHash !== (await hash(collection))) throw Error('Assignment changed after launch')
  await resumeHook(hook, receipt)
  return { runId: hook.runId, shot: receipt.id, clockHash: receipt.clockHash }
}
