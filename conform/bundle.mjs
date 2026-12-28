import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
const license = await readFile(new URL('./node_modules/zod/LICENSE', import.meta.url), 'utf8')
await build({
  entryPoints: ['src/browser.ts'],
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: 'dist/conform.mjs',
  banner: { js: '/*! Includes Zod.\n' + license + '\n*/' },
})
