import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const fromRelay = createRequire(new URL('../../packages/device-link-relay/package.json', import.meta.url));
const { build } = fromRelay('esbuild');
await build({
  entryPoints: [fileURLToPath(new URL('./core.mts', import.meta.url))],
  bundle: true, platform: 'node', target: 'node20', format: 'esm',
  outfile: fileURLToPath(new URL('../../packages/device-link-relay/dist/core.mjs', import.meta.url)),
  banner: { js: "import { createRequire as __openMoRequire } from 'node:module'; const require = __openMoRequire(import.meta.url);" },
  external: ['bufferutil', 'utf-8-validate'], legalComments: 'none',
});
