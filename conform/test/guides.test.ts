import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { catalog, guides } from '../src/guides.ts'

test('points to installed guide lines, pins their hashes and emits a paired reading list', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'guide-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const out = join(dir, 'catalog')
  const list = await catalog(out)
  assert.ok(Object.values(list.byPackage).every((n) => n > 0))
  const rows = await guides('resumeHook')
  const doc = rows.find((row) => row.path.endsWith('resume-hook.mdx'))
  assert.ok(doc)
  const file = new URL('../node_modules/' + doc.path, import.meta.url)
  assert.match((await readFile(file, 'utf8')).split(/\r?\n/)[doc.line - 1], /resumeHook/i)
  for (const name of ['guides.json', 'guides.md'])
    assert.ok((await readFile(join(out, name), 'utf8')).includes(doc.sha256))
  await assert.rejects(guides(''))
})
