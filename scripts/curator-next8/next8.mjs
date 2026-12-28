// Run the same isolated fixture with the independent Next.8 compiler plugin.
// The bundle lives in memory only. No package output or host is loaded.
import { build } from 'esbuild'
import { next8 } from '../next8/edition.mjs'
import { fileURLToPath } from 'node:url'

const source = process.argv[2] === 'test' ? 'study.test.ts' : 'demo.ts'
const built = await build({
  entryPoints: [fileURLToPath(new URL(source, import.meta.url))],
  write:false, platform:'node', format:'esm', bundle:true, plugins:[next8()], charset:'utf8',
})
await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64'))
