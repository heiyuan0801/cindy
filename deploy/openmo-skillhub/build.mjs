import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const result = await build({
  metafile: true,
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: { serve: 'serve.mts', admin: 'intake/admin.mts' },
  bundle: true,
  splitting: true,
  minify: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  banner: { js: "import { createRequire as createNodeRequire } from 'node:module'; const require = createNodeRequire(import.meta.url);" },
});
const sums = Object.keys(result.metafile.outputs).sort().map(name => {
  const bytes = readFileSync(new URL(name, import.meta.url));
  return createHash('sha256').update(bytes).digest('hex') + '  ' + basename(name);
});
const license = readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
writeFileSync(new URL('dist/LICENSE.txt', import.meta.url), license);
sums.push(createHash('sha256').update(license).digest('hex') + '  LICENSE.txt');
writeFileSync(new URL('dist/SHA256SUMS', import.meta.url), sums.join('\n') + '\n');
