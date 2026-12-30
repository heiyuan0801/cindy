import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyOpenMoSignatures } from './openmo-signing.mjs';
import { extractFile } from '@electron/asar';

const [version, arch = process.arch] = process.argv.slice(2);
if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(arch) ||
    !/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version) || version === '0.0.0') {
  throw new Error('Usage on macOS: node apps/desktop/scripts/prepare-openmo-release.mjs X.Y.Z [arm64|x64]');
}
const desktop = fileURLToPath(new URL('..', import.meta.url));
const bundle = path.join(desktop, 'out', 'OpenMo-darwin-' + arch, 'OpenMo.app');
const contents = path.join(bundle, 'Contents');
const run = (file, args) => execFileSync(file, args, { encoding: 'utf8' }).trim();
const read = key => run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(contents, 'Info.plist')]);
const asar = JSON.parse(extractFile(path.join(contents, 'Resources/app.asar'), 'package.json').toString());
if (!fs.lstatSync(bundle).isDirectory() || read('CFBundleIdentifier') !== 'dev.openmo.desktop' ||
    read('CFBundleShortVersionString') !== version || read('CFBundleVersion') !== version ||
    read('CFBundleExecutable') !== 'OpenMo' || asar.version !== version || asar.productName !== 'OpenMo') {
  throw new Error('OpenMo identity or version mismatch');
}
const cpu = arch === 'x64' ? 'x86_64' : 'arm64';
if (!run('/usr/bin/lipo', ['-archs', path.join(contents, 'MacOS/OpenMo')]).split(/\s+/).includes(cpu)) {
  throw new Error('OpenMo architecture mismatch');
}
const requirement = '=anchor apple generic and identifier "dev.openmo.desktop" and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', requirement, bundle]);
verifyOpenMoSignatures(contents);
run('/usr/bin/xcrun', ['stapler', 'validate', bundle]);
run('/usr/sbin/spctl', ['--assess', '--type', 'execute', bundle]);
const dest = path.join(desktop, 'out', 'OpenMo-' + version + '-darwin-' + arch + '.zip');
if (fs.existsSync(dest)) throw new Error('Refusing to overwrite an existing release archive');
const tmp = fs.mkdtempSync(path.join(desktop, 'out', '.openmo-release-'));
try {
  const zip = path.join(tmp, 'release.zip');
  run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, zip]);
  run('/usr/bin/unzip', ['-tq', zip]);
  const digest = createHash('sha256');
  for await (const data of fs.createReadStream(zip)) digest.update(data);
  fs.linkSync(zip, dest);
  console.log(JSON.stringify({ repository: 'heiyuan0801/cindy', tag: 'v' + version, asset: path.basename(dest),
    size: fs.statSync(dest).size, digest: 'sha256:' + digest.digest('hex') }, null, 2));
} finally {
  fs.rmSync(tmp, { recursive: true });
}
