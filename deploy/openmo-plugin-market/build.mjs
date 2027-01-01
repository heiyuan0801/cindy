import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fromRelay = createRequire(new URL('../../packages/device-link-relay/package.json', import.meta.url));
const { build } = fromRelay('esbuild');
const outFile = fileURLToPath(new URL('./dist/serve.mjs', import.meta.url));
fs.mkdirSync(path.dirname(outFile), { recursive: true });

await build({
  entryPoints: [fileURLToPath(new URL('./server.mts', import.meta.url))],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: outFile,
  banner: {
    js: "import { createRequire as __openMoRequire } from 'node:module'; const require = __openMoRequire(import.meta.url);",
  },
  legalComments: 'none',
});
