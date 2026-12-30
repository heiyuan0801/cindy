import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const root = path.dirname(fileURLToPath(import.meta.url));
const [output] = process.argv.slice(2);
if (!output || !path.isAbsolute(output)) throw new Error('Absolute output directory required');
fs.mkdirSync(output, { recursive: true });
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120000 });
  if (result.status !== 0) throw new Error(result.stderr || String(result.error));
  return result.stdout.trim();
}
const version = run('pkg-config', ['--modversion', 'hyprland']);
if (version !== '0.56.2') throw new Error('Unsupported Hyprland headers');
const flags = run('pkg-config', ['--cflags', 'hyprland']).split(/\s+/);
const digest = createHash('sha256');
for (const name of ['main.cpp', 'gate.hpp', 'build.mjs'])
  digest.update(fs.readFileSync(path.join(root, name)));
const icon = fs.readFileSync(path.join(root, '../../../assets/openmo/icon.png'));
digest.update(icon);
fs.writeFileSync(
  path.join(output, 'privacy-artwork.hpp'),
  `static const unsigned char heroPng[] = {${Array.from(icon).join(',')}};`,
);
const source = digest.digest('hex');
const temporary = path.join(output, `privacy-${process.pid}.so`);
run('c++', [
  '-std=c++26',
  '-shared',
  '-fPIC',
  '-O2',
  '-Wall',
  '-Wextra',
  `-DCINDY_PRIVACY_SOURCE="${source}"`,
  '-Wno-unused-parameter',
  '-Wno-missing-field-initializers',
  ...flags,
  '-I',
  output,
  path.join(root, 'main.cpp'),
  '-ljson-c',
  '-o',
  temporary,
]);
fs.renameSync(temporary, path.join(output, 'cindy-hyprland-privacy.so'));
const header = fs.readFileSync('/usr/include/hyprland/src/version.h', 'utf8');
const hash = header.match(/#define GIT_COMMIT_HASH\s+"([a-f0-9]+)"/)?.[1];
if (!hash) throw new Error('Missing Hyprland build identity');
fs.writeFileSync(
  path.join(output, 'cindy-hyprland-privacy.json'),
  JSON.stringify({ version, hash, source }),
);
