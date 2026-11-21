/**
 * Build both halves.
 *
 * Host half: per-file ESM in lib/, so tests can import one module and the
 * profile can load it as a plain Node package.
 *
 * Browser half: one CJS bundle registered through the DSH client module loader
 * (`window.__ModuleLoader__.load({id, factory})`), which is the only shape the
 * Web shell materializes.
 */
import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'

const PKG = 'dsh-sqlboy'

await mkdir('lib', { recursive: true })

await build({
  entryPoints: ['src/index.ts', 'src/wire.ts', 'src/config.ts',
    'src/domain/statement.ts', 'src/domain/sql-source.ts', 'src/domain/result-set.ts',
    'src/application/execute-sql.ts', 'src/application/list-targets.ts', 'src/application/ports.ts',
    'src/infrastructure/dbx/dbx-sql-gateway.ts', 'src/infrastructure/dbx/markdown-table.ts',
    'src/infrastructure/cordis/tool-invoker.ts', 'src/infrastructure/http/routes.ts',
    // Browser-half modules with no DOM dependency, so tests can import them.
    'src/client/format.ts', 'src/client/i18n.ts', 'src/client/prefs.ts', 'src/client/detect.ts'],
  outdir: 'lib',
  outbase: 'src',
  bundle: false,
  format: 'esm',
  platform: 'node',
  target: ['node22'],
  sourcemap: false,
})

await build({
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  bundle: true,
  minify: true,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome120'],
  banner: {
    js: 'window.__ModuleLoader__.load({id:"' + PKG + '",factory:(require)=>{var module={exports:{}};var exports=module.exports;',
  },
  footer: { js: 'return module.exports;}});' },
})

const bundle = await readFile('lib/client.js', 'utf8')
if (!bundle.startsWith('window.__ModuleLoader__.load({id:"' + PKG + '",')) {
  throw new Error('client bundle does not register the ' + PKG + ' module id')
}
await writeFile('lib/client.js', bundle)
console.log('built lib/index.js and lib/client.js (' + String(bundle.length) + ' bytes of browser code)')
