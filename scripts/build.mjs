/**
 * Build both halves.
 *
 * Host half: per-file ESM in lib/, so tests can import one module and the
 * profile can load it as a plain Node package. Every module under src/ is
 * emitted except the browser bundle entry, so a new file is never forgotten
 * here.
 *
 * Browser half: one CJS bundle registered through the DSH client module loader
 * (window.__ModuleLoader__.load({id, factory})), which is the only shape the
 * Web shell materializes.
 */
import { build } from 'esbuild'
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const PKG = 'dsh-sqlboy'

/** The one module that is bundled instead of emitted per file. */
const BUNDLE_ENTRY = join('src', 'client', 'index.ts')

/**
 * Every TypeScript module under a directory.
 * @param directory - directory to walk.
 * @returns paths relative to the repository root.
 */
async function modules(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const found = []
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      found.push(...await modules(path))
      continue
    }
    if (/\.tsx?$/.test(entry.name)) found.push(path)
  }
  return found
}

const entryPoints = (await modules('src')).filter(path => path !== BUNDLE_ENTRY).sort()

await mkdir('lib', { recursive: true })

await build({
  entryPoints,
  outdir: 'lib',
  outbase: 'src',
  bundle: false,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  sourcemap: false,
})

await build({
  entryPoints: [BUNDLE_ENTRY],
  outfile: 'lib/client.js',
  bundle: true,
  minify: true,
  format: 'cjs',
  platform: 'browser',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  target: ['chrome120'],
  banner: {
    js: 'window.__ModuleLoader__.load({id:"' + PKG + '",factory:(require)=>{var module={exports:{}};var exports=module.exports;',
  },
  footer: { js: 'return module.exports;}});' },
})

if (process.argv.includes('--harness')) {
  await build({
    stdin: {
      contents: `import * as React from 'react'; import * as JSX from 'react/jsx-runtime';
        import * as DOM from 'react-dom'; import * as Client from 'react-dom/client';
        export const modules = { react: React, 'react/jsx-runtime': JSX, 'react-dom': DOM, 'react-dom/client': Client };`,
      resolveDir: process.cwd(),
    },
    outfile: 'harness/react-platform.js',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'SqlboyHarnessReact',
    minify: true,
  })
}

const bundle = await readFile('lib/client.js', 'utf8')
if (!bundle.startsWith('window.__ModuleLoader__.load({id:"' + PKG + '",')) {
  throw new Error('client bundle does not register the ' + PKG + ' module id')
}
await writeFile('lib/client.js', bundle)
console.log('built ' + String(entryPoints.length) + ' host modules and lib/client.js (' + String(bundle.length) + ' bytes of browser code)')
