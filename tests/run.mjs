import { build } from 'esbuild'
import { Buffer } from 'node:buffer'
import { URL, fileURLToPath } from 'node:url'

const result = await build({
  entryPoints: [fileURLToPath(new URL('./farm.test.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
})

await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
