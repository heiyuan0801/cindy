import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const pins = JSON.parse(await readFile(new URL('../src/main/openmo-engines.json', import.meta.url), 'utf8'));
const source = JSON.parse(await readFile(new URL('../../../config/endpoint.global.json', import.meta.url), 'utf8')).cdnBaseUrl;

async function stage(asset, platform, directory, input) {
  if (!/^[a-z-]+\/[0-9]+\.[0-9]+\.[0-9]+\/darwin-(arm64|x64)\/[a-z-]+(?:\.dist\.tar)?\.gz$/.test(asset.file)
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
if (platforms.some(key => !Object.hasOwn(pins, key))) throw new Error('Choose darwin-arm64, darwin-x64 or all');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../artifacts/openmo');
await mkdir(root, { recursive: true });
const work = await mkdtemp(join(root, '.openmo-engine-'));
const destination = join(root, 'openmo-engines-' + target + '-' + Date.now());
try {
  for (const platform of platforms) {
    for (const asset of Object.values(pins[platform])) await stage(asset, platform, work, input);
  }
  await rename(work, destination);
  console.log('Verified mirror directory:', destination);
} finally {
  await rm(work, { force: true, recursive: true });
}
