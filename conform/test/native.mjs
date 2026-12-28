import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'

const root = resolve(import.meta.dirname, '../..')
const local = createRequire(join(root, '.runtime/package.json'))
const load = (key) => import(pathToFileURL(local.resolve(key)).href)
export async function native(port, names) {
  const url = 'http://127.0.0.1:' + port + '/eve/v1/mcp'
  const home = await mkdtemp(join(tmpdir(), 'director-probe-'))
  try {
    // Read the configuration through Director's own adapter. Supply an isolated home and no provider credentials.
    const python = [
      'import json,native,os,studio',
      'from pathlib import Path',
      'row=next(x for x in json.loads(studio.extra_patch(True).split("- insert: ")[1]) if x["id"]=="mcp-eve-native")',
      'assert row["config"]["url"]==os.environ["DIRECTOR_EVE_MCP_URL"]',
      'health=native.validate(Path(os.environ["DIRECTOR_STATE"]),None)',
      'assert health["validated"] and not health["api_key_available"]',
      'print(json.dumps({"version":health["dsh"],"config":row["config"]}))',
    ].join('\n')
    const check = await promisify(execFile)('python3', ['-B', '-c', python], {
      cwd: root,
      timeout: 120000,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        SystemRoot: process.env.SystemRoot,
        DIRECTOR_STATE: home,
        DIRECTOR_EVE_MCP_URL: url,
        DSH_TELEMETRY_DISABLED: '1',
      },
    })
    const { version, config } = JSON.parse(check.stdout)
    const { Context } = await load('@deepseek-ai/cordis')
    const { McpClientHost } = await load('@deepseek-ai/dsh-mcp-client')
    const ctx = new Context()
    try {
      const host = new McpClientHost(ctx)
      const result = await host.probe(host.validate(config, ['eve-native']), { timeoutMs: 20000 })
      assert.equal(result.ok, true, result.message)
      assert.deepEqual(result.toolNames.sort(), names)
      console.log(
        JSON.stringify({
          dsh: version,
          profile: 'headless',
          server: config.serverName,
          transport: config.transport,
          discovered: result.toolNames,
          modelUsed: false,
        }),
      )
    } finally {
      await ctx.fiber.dispose()
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
