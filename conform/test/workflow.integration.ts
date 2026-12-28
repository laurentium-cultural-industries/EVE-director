import { it, expect } from 'vitest'
import { start, resumeHook, getRun } from 'workflow/api'
import { waitForHook, waitForSleep } from '@workflow/vitest'
import { randomBytes } from 'node:crypto'
import { collectShots } from '../src/workflow.ts'
import { fromCut, partition } from '../src/clock.ts'
import cut from '../fixtures/cut.json' with { type: 'json' }

const clock = await fromCut(cut, 320, 180, 'silent')
const t = await partition(clock)
const deliveries = t.shots.map((s, i) => ({
  id: s.id,
  frames: s.frames,
  fps: t.fps,
  width: t.width,
  height: t.height,
  clockHash: t.clockHash,
  sha256: String(i + 1).repeat(64),
}))

async function open() {
  const token = 'conform:' + randomBytes(32).toString('base64url')
  const run = await start(collectShots, [clock, token])
  await waitForHook(run, { token })
  return { token, run }
}

it('collects out-of-order deliveries and tolerates identical retries', async () => {
  const { token, run } = await open()
  for (const i of [1, 1, 0]) await resumeHook(token, deliveries[i])
  const done = await run.returnValue
  expect(done.state).toBe('ready-to-conform')
  expect(done.ordered).toEqual(deliveries)
  expect(await run.status).toBe('completed')
})
it('rejects conflicting deliveries instead of replacing a selected shot', async () => {
  const { token, run } = await open()
  await resumeHook(token, deliveries[0])
  await resumeHook(token, { ...deliveries[0], sha256: 'a'.repeat(64) })
  await expect(run.returnValue).rejects.toThrow()
  expect(await run.status).toBe('failed')
})
it('reports missing shots on timeout and never dispatches', async () => {
  const { run } = await open()
  const sleepId = await waitForSleep(run)
  await getRun(run.runId).wakeUp({ correlationIds: [sleepId] })
  expect(await run.returnValue).toEqual({ state: 'incomplete', ordered: [], missing: ['s01', 's02'] })
})

it('admits a collection once, binds its owners and accepts immediate delivery before the worker starts', async () => {
  const { reserve, submit, launch } = await import('../src/coordinator.ts')
  const assignments = [
    { shot: 's01', owner: 'director/alice' },
    { shot: 's02', owner: 'director/bob' },
  ]
  expect(() => reserve(clock, [assignments[0], assignments[0]])).toThrow()
  const ticket = reserve(clock, assignments)
  const run = await launch(ticket)
  const ack = await submit(ticket, assignments[0].owner, deliveries[0])
  expect(ack).toEqual({ runId: run.runId, shot: 's01', clockHash: t.clockHash })
  await expect(launch(ticket)).rejects.toThrow()
  await expect(submit(ticket, null, deliveries[1])).rejects.toThrow()
  await expect(submit(ticket, assignments[0].owner, deliveries[1])).rejects.toThrow(/assignment/)
  const forged = { ...ticket, assignments: [assignments[0], { shot: 's02', owner: 'director/alice' }] }
  await expect(submit(forged, assignments[0].owner, deliveries[1])).rejects.toThrow(/changed/)
  await expect(submit(ticket, assignments[1].owner, { ...deliveries[1], frames: 1 })).rejects.toThrow(
    /inconsistent/,
  )
  await submit(ticket, assignments[1].owner, deliveries[1])
  expect((await run.returnValue).ordered).toEqual(deliveries)
  await expect(submit(ticket, assignments[1].owner, deliveries[1])).rejects.toThrow()
})
