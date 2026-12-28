// Offline, versioned reference lookup. A search reads full documents and returns file and line pointers.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const packages = ['eve', 'workflow', 'ai'] as const
const root = resolve(import.meta.dirname, '..', 'node_modules')
const words = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}_]+/gu) ?? []
async function* walk(base: string, path = ''): AsyncGenerator<string> {
  const entries = await readdir(join(base, path), { withFileTypes: true })
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (e.isSymbolicLink()) continue
    const next = path ? path + '/' + e.name : e.name
    if (e.isDirectory()) yield* walk(base, next)
    else if (e.isFile() && /\.mdx?$/.test(e.name)) yield next
  }
}
async function* index() {
  for (const name of packages) {
    const base = join(root, name, 'docs')
    const { version } = JSON.parse(await readFile(join(root, name, 'package.json'), 'utf8')) as {
      version: string
    }
    for await (const path of walk(base)) {
      const bytes = await readFile(join(base, path)),
        text = bytes.toString('utf8')
      const title = (
        text.match(/^title:\s*([^\r\n]+)/m)?.[1] ??
        text.match(/^# ([^\r\n]+)/m)?.[1] ??
        path
      ).replace(/^["']|["']$/g, '')
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      yield {
        doc: { package: name, version, path: name + '/docs/' + path, title, sha256, bytes: bytes.length },
        text,
      }
    }
  }
}

export async function guides(query: string) {
  const search = [...new Set(words(query))]
  if (!search.length || search.length > 16 || query.length > 256) throw Error('Search with 1 to 16 terms')
  const results = []
  for await (const { doc, text } of index()) {
    const target = new Set(words(doc.title + ' ' + doc.path))
    const lines = text.split(/\r?\n/)
    const hits = new Map<string, number>()
    let best = 0,
      at = 0
    for (const [i, line] of lines.entries()) {
      const seen = new Set(words(line))
      const found = search.filter((q) => seen.has(q))
      for (const q of found) hits.set(q, (hits.get(q) ?? 0) + 1)
      if (found.length > best) {
        best = found.length
        at = i + 1
      }
    }
    if (!hits.size) continue
    const score =
      hits.size * 100 +
      best * 12 +
      search.reduce((p, q) => p + (target.has(q) ? 18 : 0) + Math.min(6, hits.get(q) ?? 0), 0)
    results.push({ ...doc, line: at, terms: [...hits.keys()], score })
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 8)
}

export async function catalog(path: string) {
  const docs = []
  const byPackage = { eve: 0, workflow: 0, ai: 0 }
  for await (const { doc } of index()) {
    docs.push(doc)
    byPackage[doc.package]++
  }
  const lines = [
    '# Installed guides',
    '',
    'Paths start inside the conform node_modules directory. Each digest covers the full file.',
    '',
    '| Package | Guide | SHA-256 |',
    '| --- | --- | --- |',
  ]
  for (const d of docs)
    lines.push(
      '| ' + d.package + ' ' + d.version + ' | ' + d.path.replaceAll('|', '\\|') + ' | ' + d.sha256 + ' |',
    )
  await mkdir(path, { mode: 0o700 })
  await writeFile(join(path, 'guides.json'), JSON.stringify(docs, null, 2) + '\n', { flag: 'wx' })
  await writeFile(join(path, 'guides.md'), lines.join('\n') + '\n', { flag: 'wx' })
  return {
    documents: docs.length,
    byPackage,
  }
}
