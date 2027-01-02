import { mkdtemp, readdir, readFile, writeFile, rm, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import JSZip from 'jszip';
import { generate } from './build.mjs';

const output = fileURLToPath(new URL('../../apps/desktop/resources/dist/openmo-coding-tools/', import.meta.url));
await mkdir(output, { recursive: true });
const source = await mkdtemp(path.join(output, '..', '.coding-stage-'));
try {
  for (const dir of await generate(source)) {
    const zip = new JSZip();
    for (const name of (await readdir(dir, { recursive: true })).sort()) {
      if (name === 'locales') continue;
      zip.file(name.split(path.sep).join('/'), await readFile(path.join(dir, name)), {
        date: new Date('2026-01-01T00:00:00Z'), createFolders: false,
      });
    }
    const file = path.basename(dir) + '.cindy';
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    await writeFile(path.join(source, file), bytes, { flag: 'wx' });
    await rename(path.join(source, file), path.join(output, file));
  }
} finally {
  await rm(source, { recursive: true, force: true });
}
