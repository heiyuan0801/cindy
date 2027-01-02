import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pack, slugOk, valid, type Source } from './content.mts';

export function readSkill(base: string, metadata: Omit<Source, 'files'>, license: string) {
  valid(slugOk(metadata.slug) && lstatSync(base).isDirectory());
  const folder = resolve(base, metadata.slug);
  valid(lstatSync(folder).isDirectory());
  const files: Record<string, string> = { 'LICENSE.txt': license };
  function read(relative: string) {
    for (const item of readdirSync(resolve(folder, relative), { withFileTypes: true })) {
      const name = relative + item.name;
      if (item.isDirectory() && name === 'references') {
        read('references/');
        continue;
      }
      valid(item.isFile() && !item.isSymbolicLink() && name !== 'LICENSE.txt' && name !== '__proto__');
      const file = resolve(folder, name);
      const stat = lstatSync(file);
      valid(stat.isFile() && stat.nlink === 1 && stat.size <= 65536);
      files[name] = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)).replaceAll('\r\n', '\n');
    }
  }
  read('');
  return pack({ ...metadata, files });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const license = readFileSync(resolve(root, '../../LICENSE'), 'utf8').replaceAll('\r\n', '\n');
  const rows = JSON.parse(readFileSync(resolve(root, 'intake/catalog.json'), 'utf8'));
  const packages = rows.map((row: Omit<Source, 'files'>) => {
    const result = readSkill(resolve(root, 'skills'), row, license);
    console.info(row.slug, result.zip.length, result.zipSha256);
    return { skill: result.input, zipSha256: result.zipSha256 };
  });
  writeFileSync(process.argv[2], JSON.stringify(packages), { flag: 'wx', mode: 0o600 });
}
