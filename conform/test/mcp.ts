import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import { fromCut, partition } from '../src/clock.ts'
import cut from '../fixtures/cut.json' with { type: 'json' }

const host = resolve(import.meta.dirname, '..')
const reserve = createServer()
reserve.listen(0, '127.0.0.1')
await once(reserve, 'listening')
const address = reserve.address()
assert(address && typeof address !== 'string')
const port = address.port
reserve.close()
await once(reserve, 'close')
const server = spawn(
  process.execPath,
  [
    resolve(host, 'node_modules/eve/bin/eve.js'),
    'dev',
    '--no-ui',
    '--no-default-extensions',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
  ],
  {
    cwd: host,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: '1', DO_NOT_TRACK: '1' },
  },
)
const exit = once(server, 'exit')
let log = ''
for (const stream of [server.stdout, server.stderr])
  stream.on('data', (s) => {
    log = (log + s).slice(-4096)
  })
let id = 0
const headers: Record<string, string> = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}
async function call(method: string, params: object) {
  const response = await fetch('http://127.0.0.1:' + port + '/eve/v1/mcp', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: method.startsWith('notifications/') ? undefined : ++id,
      method,
      params,
    }),
  })
  assert(response.ok, String(response.status))
  const body = (await response.text()).trim()
  if (!body) return null
  const json = JSON.parse(
    body.startsWith('{')
      ? body
      : body
          .split('\n')
          .findLast((s) => s.startsWith('data:'))!
          .slice(5),
  )
  assert(!json.error, JSON.stringify(json.error))
  return json.result
}
try {
  const expires = Date.now() + 120000
  while (!log.includes('ready at') && server.exitCode === null && Date.now() < expires) await delay(250)
  assert(log.includes('ready at'))
  const hello = await call('initialize', {
    protocolVersion: '2025-11-25',
    clientInfo: { name: 'conform-smoke', version: '1.0' },
    capabilities: {},
  })
  headers['mcp-protocol-version'] = hello.protocolVersion
  await call('notifications/initialized', {})
  const names = (await call('tools/list', {})).tools.map((t: { name: string }) => t.name).sort()
  assert.deepEqual(names, [
    'conform_captions',
    'conform_changes',
    'conform_clock',
    'conform_collect',
    'conform_route',
  ])
  const invoke = async (name: string, data: object) =>
    call('tools/call', { name: 'conform_' + name, arguments: data })
  const clock = await fromCut(cut, 320, 180, 'silent')
  const t = await partition(clock)
  assert.deepEqual((await invoke('clock', clock)).structuredContent, t)
  assert.deepEqual((await invoke('collect', { clock, receipts: [] })).structuredContent.missing, [
    's01',
    's02',
  ])
  assert.equal(
    (await invoke('changes', { before: clock, after: clock })).structuredContent.requiresFreshScreening,
    false,
  )
  const cues = [{ start: 0, end: 12, phrase: 'Test', words: [{ text: 'Test', start: 1, end: 10 }] }]
  assert.deepEqual((await invoke('captions', { clock, cues })).structuredContent.rows[0].midWordCuts, [9])
  const filmHash = 'e'.repeat(64)
  const notes = {
    format: 'director.frames/1',
    source_sha256: filmHash,
    frames: 24,
    notes: [{ frame: 9, note: 'Watch the incoming color.' }],
  }
  const packet = await invoke('route', { clock, clockHash: t.clockHash, filmHash, notes, worker: 'claude' })
  assert.equal(packet.structuredContent.jobs[0].repairs[0].local, 0)
  assert.equal((await invoke('clock', { ...clock, extra: 'refuse' })).isError, true)
  if (process.argv.includes('--native')) {
    const module = './native.mjs'
    const { native } = await import(module)
    await native(port, names)
  }
  console.log(
    JSON.stringify({
      host: 'loopback',
      protocol: hello.protocolVersion,
      names,
      malformedInputRejected: true,
      modelUsed: false,
    }),
  )
} catch (error) {
  console.error(log)
  throw error
} finally {
  if (server.exitCode === null) server.kill()
  await exit
}
