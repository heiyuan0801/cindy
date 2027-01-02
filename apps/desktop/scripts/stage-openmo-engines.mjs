import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const pins = JSON.parse(await readFile(new URL('../src/main/openmo-engines.json', import.meta.url), 'utf8'));
const source = 'https://relay.openmo.dev/cdn';
const claude = JSON.parse(await readFile(new URL('../../../tools/claude/latest.json', import.meta.url), 'utf8'));

async function stage(asset, platform, directory, input) {
  if (!/^[a-z-]+\/[0-9]+\.[0-9]+\.[0-9]+\/(?:darwin-(?:arm64|x64)|win32-x64|linux-x64)\/(?:codex(?:\.exe)?|(?:pi|codex-package)\.dist\.tar)\.gz$/.test(asset.file)
      || !asset.file.includes('/' + asset.version + '/' + platform + '/')
      || !Number.isSafeInteger(asset.size) || asset.size < 1 || !/^[a-f0-9]{64}$/.test(asset.sha256)) {
    throw new Error('Invalid engine lock entry');
  }
  const file = join(directory, asset.file);
  await mkdir(dirname(file), { recursive: true });
  let stream;
  if (input) {
    stream = createReadStream(join(input, asset.file));
  } else {
    const response = await fetch(source + '/' + asset.file, {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(600_000),
    });
    if (!response.ok || !response.body) throw new Error('Engine download failed: ' + response.status);
    stream = response.body;
  }
  const digest = createHash('sha256');
  let bytes = 0;
  await pipeline(stream, new Transform({
    transform(chunk, _, done) {
      bytes += chunk.length;
      if (bytes > asset.size) return done(new Error('Engine exceeds pinned size'));
      digest.update(chunk);
      done(null, chunk);
    },
  }), createWriteStream(file, { flags: 'wx' }));
  if (bytes !== asset.size || digest.digest('hex') !== asset.sha256) throw new Error('Invalid engine archive: ' + asset.file);
  if (asset.binarySha256) {
    const binaryHash = createHash('sha256');
    await pipeline(createReadStream(file), createGunzip(), binaryHash);
    if (binaryHash.digest('hex') !== asset.binarySha256) throw new Error('Invalid engine executable: ' + asset.file);
  }
  console.log('Verified', asset.file, bytes);
}

const target = process.argv[2] ?? 'all';
const input = process.argv[3];
const platforms = target === 'all' ? Object.keys(pins) : [target];
if (platforms.some(key => !Object.hasOwn(pins, key))) throw new Error('Choose darwin-arm64, darwin-x64, win32-x64, linux-x64 or all');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../artifacts/openmo');
await mkdir(root, { recursive: true });
const work = await mkdtemp(join(root, '.openmo-engine-'));
const destination = join(root, 'openmo-engines-' + target + '-' + Date.now());
try {
  for (const platform of platforms) {
    const { claudeCode, codex, codexPackage, pi } = pins[platform];
    const vendor = claude.runtimeAssets[platform];
    if (vendor.url !== 'https://downloads.claude.ai/' + claudeCode.file || claudeCode.version !== claude.version ||
        vendor.size !== claudeCode.size || vendor.sha256 !== claudeCode.sha256 || vendor.sha256 !== claudeCode.binarySha256) {
      throw new Error('Invalid direct Claude download');
    }
    for (const asset of [codex, codexPackage, pi]) await stage(asset, platform, work, input);
  }
  await rename(work, destination);
  console.log('Verified mirror directory:', destination);
} finally {
  await rm(work, { force: true, recursive: true });
}
