// Offline one-shot execution through the SDK's temporary local world. No remote delivery endpoint.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  buildWorkflowTests,
  setupWorkflowTests,
  teardownWorkflowTests,
  getWorkflowRef,
} from '@workflow/vitest'
import { start } from 'workflow/api'
import { Delivery, collect } from '../src/receipts.ts'
import { reserve, submit } from '../src/coordinator.ts'
import { hash } from '../src/clock.ts'
import { json } from '../src/media.ts'

const [input, output, ...extra] = process.argv.slice(2)
if (!input || !output || extra.length) throw Error('Expected DELIVERY.json NEW-SELECTION.json')
const { clock, receipts } = Delivery.parse(await json(resolve(input)))
const expected = await collect({ clock, receipts })
if (expected.missing.length || expected.ordered.length !== receipts.length)
  throw Error('Rehearsal requires one declared shot file for each shot')
const ticket = reserve(
  clock,
  clock.shots.map((s) => ({ shot: s.id, owner: 'local/' + s.id })),
)
const host = resolve(import.meta.dirname, '..')
const options = { cwd: join(host, 'src'), rootDir: await mkdtemp(join(host, '.workflow-rehearsal-')) }
try {
  await buildWorkflowTests(options)
  await setupWorkflowTests(options)
  try {
    const run = await start(getWorkflowRef('collectShots'), [ticket.clock, ticket.token], {
      hook: { token: ticket.token, metadata: { assignmentHash: await hash(ticket) }, minRetention: '3h' },
    })
    for (const row of receipts.slice().reverse()) await submit(ticket, 'local/' + row.id, row)
    const actual = await run.returnValue
    if (!isDeepStrictEqual(expected, actual)) throw Error('Workflow and synchronous collection disagree')
    await writeFile(resolve(output), JSON.stringify(actual, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    console.log(
      JSON.stringify({
        local: true,
        shots: receipts.length,
        state: expected.state,
        clockHash: expected.clockHash,
      }),
    )
  } finally {
    await teardownWorkflowTests()
  }
} finally {
  await rm(options.rootDir, { recursive: true, force: true })
}
