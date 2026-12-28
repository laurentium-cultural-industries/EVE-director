import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fromCut, fromPlan, hash, partition, changes, subtitles } from '../src/clock.ts'
import { route } from '../src/route.ts'
import { collect } from '../src/receipts.ts'
import { checkCaptions } from '../src/captions.ts'
import { mountConformTools, type WebTool } from '../src/webmcp.ts'
import { conformTools } from '../src/ai.ts'
import cut from '../fixtures/cut.json' with { type: 'json' }

const clock = await fromCut(cut, 320, 180, 'silent'),
  t = await partition(clock)
const filmHash = 'a'.repeat(64)
const input = {
  clock,
  clockHash: t.clockHash,
  filmHash,
  worker: 'claude',
  notes: {
    format: 'director.frames/1',
    source_sha256: filmHash,
    frames: 24,
    notes: [
      { frame: 8, note: 'Observe the edge.' },
      { frame: 9, note: 'Keep the edge fixed.' },
    ],
  },
}
test('honors actual Director cuts without floating point reconstruction', async () => {
  const source = JSON.parse(
    await readFile(new URL('../../studies/loom/Prism.cut.json', import.meta.url), 'utf8'),
  )
  const plan = await partition(await fromCut(source, 1920, 1080, 'required'))
  assert.deepEqual(
    plan.shots.map((s) => s.end),
    [60, 180, 240],
  )
  await assert.rejects(fromCut({ ...cut, durationInFrames: 23 }, 320, 180, 'silent'))
  await assert.rejects(fromCut({ ...cut, sequences: [cut.sequences[1]] }, 320, 180, 'silent'))
  await assert.rejects(partition({ ...clock, shots: [clock.shots[0], clock.shots[0]] }))
  await assert.rejects(partition({ ...clock, width: 181 }))
  await assert.rejects(partition({ ...clock, shots: [{ id: 'x/../', frames: 2 }] }))
})
test('checks the original film plan hash before adapting the shot data', async () => {
  const data = {
    version: 1,
    id: 'x',
    frames: 24,
    width: t.width,
    height: t.height,
    fps: t.fps,
    audio: t.audio,
    seconds: t.seconds,
    shots: t.shots,
  }
  const plan = { ...data, planHash: await hash(data) }
  assert.deepEqual((await fromPlan(plan)).shots, clock.shots)
  await assert.rejects(fromPlan({ ...plan, width: 1080 }))
  const wrong = { ...data, seconds: 2 }
  await assert.rejects(fromPlan({ ...wrong, planHash: await hash(wrong) }))
})
test('reorders shot receipts, ignores identical retries and rejects conflicting digests', async () => {
  const receipts = t.shots.map((s) => ({
    id: s.id,
    frames: s.frames,
    width: t.width,
    height: t.height,
    fps: t.fps,
    clockHash: t.clockHash,
    sha256: filmHash,
  }))
  const r = await collect({ clock, receipts: [receipts[1], receipts[0], receipts[1]] })
  assert.deepEqual(r.ordered, receipts)
  assert.deepEqual((await collect({ clock, receipts: receipts.slice(1) })).missing, ['s01'])
  await assert.rejects(
    collect({ clock, receipts: [...receipts, { ...receipts[0], sha256: 'b'.repeat(64) }] }),
  )
  await assert.rejects(collect({ clock, receipts: [{ ...receipts[0], frames: 1 }] }))
})
test('partitions frame corrections at the exact boundary and preserves neighboring context', async () => {
  const result = await route(input)
  assert.deepEqual(
    result.jobs.map((j) => j.repairs[0].local),
    [8, 0],
  )
  assert.deepEqual(
    result.jobs.map((j) => j.alsoInspect),
    [[9], [8]],
  )
  assert.equal(result.jobs[0].packet.target, 'shot-s01.mjs')
  assert.deepEqual(result, await route(input))
  for (const patch of [
    { worker: 'con' },
    { clockHash: filmHash },
    { filmHash: '2'.repeat(64) },
    { clock: { ...clock, width: 100 } },
  ])
    await assert.rejects(route({ ...input, ...patch }))
  for (const notes of [
    [input.notes.notes[0], input.notes.notes[0]],
    [{ frame: 24, note: 'Invalid' }],
    [{ frame: 8, note: '猫'.repeat(400) }],
  ])
    await assert.rejects(route({ ...input, notes: { ...input.notes, notes } }))
})
test('accepts the existing Unison notes export without carrying freeform message text into jobs', async () => {
  const notes = JSON.parse(
    await readFile(new URL('../../studies/unison/notes.json', import.meta.url), 'utf8'),
  )
  const project = {
    ...clock,
    shots: [
      { id: 'title', frames: 240 },
      { id: 'product', frames: 480 },
    ],
  }
  const result = await route({
    ...input,
    clock: project,
    clockHash: (await partition(project)).clockHash,
    filmHash: notes.source_sha256,
    notes,
  })
  assert.equal(result.jobs.length, 2)
  assert.equal(Object.hasOwn(result.jobs[0].correction, 'message'), false)
})
test('reports displaced shots, changed duration, caption edits and removed sources', async () => {
  const after = {
    ...clock,
    shots: [
      { ...clock.shots[1], caption: '<water & air>' },
      { id: 'new', frames: 8 },
    ],
  }
  const diff = await changes({ before: clock, after })
  assert.equal(diff.rows[0].offset, -9)
  assert.equal(diff.rows[0].action, 'move')
  assert.equal(diff.rows[0].captionChanged, true)
  assert.equal(diff.rows[1].action, 'new')
  assert.deepEqual(diff.removed, ['s01'])
  assert.equal(diff.audioReview, true)
  assert.equal(diff.requiresFreshScreening, true)
  assert.equal((await changes({ before: clock, after: { ...clock, width: 640 } })).rows[0].action, 'rebuild')
  assert.match(subtitles(await partition(after))!, /00:00:00.625\n&lt;water &amp; air&gt;/)
})
test('maps word-level boundaries, reading speed and cut crossings', async () => {
  const cue = {
    start: 1,
    end: 18,
    phrase: 'Мы растём',
    words: [
      { start: 2, end: 5, text: 'Мы' },
      { start: 8, end: 15, text: 'растём' },
    ],
  }
  const report = await checkCaptions({ clock, cues: [cue] })
  assert.deepEqual(report.rows[0].midWordCuts, [9])
  assert.deepEqual(report.inspect, [1, 8, 9, 17])
  assert.equal(report.wordCount, 2)
  assert.equal(report.rows[0].checkDuration, true)
  for (const cues of [[cue, cue], [{ ...cue, end: 14 }], [{ ...cue, phrase: 'Different' }]])
    await assert.rejects(checkCaptions({ clock, cues }))
})
test('exposes and disposes all WebMCP tools, handles partial registration and invokes an AI SDK tool', async () => {
  const registered: WebTool[] = []
  const registry = {
    async registerTool(tool: WebTool, opts: { signal: AbortSignal }) {
      registered.push(tool)
      opts.signal.addEventListener('abort', () => registered.splice(registered.indexOf(tool), 1))
    },
  }
  const mounted = await mountConformTools(registry)
  assert.equal(mounted.available, true)
  assert.deepEqual(
    registered.map((t) => t.name),
    Object.keys(conformTools),
  )
  const clockTool = registered.find((t) => t.name === 'conform_clock')!
  assert.deepEqual(((await clockTool.execute(clock)) as { structuredContent: unknown }).structuredContent, t)
  assert.equal(((await clockTool.execute({})) as { isError: boolean }).isError, true)
  await assert.rejects(mountConformTools(registry))
  mounted.dispose()
  assert.equal(registered.length, 0)
  await assert.rejects(
    mountConformTools({
      async registerTool(tool, opts) {
        if (registered.length === 1) throw Error('Registration failed')
        await registry.registerTool(tool, opts)
      },
    }),
  )
  assert.equal(registered.length, 0)
  assert.equal((await mountConformTools()).available, false)
  const result = await conformTools.conform_clock.execute!(clock, {
    toolCallId: 'clock-test',
    messages: [],
    context: {},
  })
  assert.deepEqual(result, t)
})
