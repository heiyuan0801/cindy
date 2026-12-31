import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { list } from 'tar';

const [mirror, upstream] = process.argv.slice(2);
if (!mirror || !upstream) throw new Error('Expected OpenMo engine mirror and directory of <platform>.tar.gz packages');
const json = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const pins = json('../src/main/openmo-engines.json');
const codex = json('../../../tools/codex-package/latest.json');
const platforms = {};
for (const [platform, asset] of Object.entries(codex.runtimeAssets)) {
  const dist = pins[platform]?.codexPackage;
  if (dist && dist.version !== codex.version) throw new Error('Expected matching Codex versions');
  const file = dist ? join(mirror, dist.file) : join(upstream, platform + '.tar.gz');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== (dist ?? asset).sha256) throw new Error('Untrusted archive for ' + platform);
  const files = new Map();
  await list({ file, strict: true, onReadEntry(entry) {
    if (entry.type === 'Directory') return;
    const name = entry.path;
    if (entry.type !== 'File' || !/^(?:bin\/|codex-resources\/|codex-path\/rg(?:\.exe)?$|codex-package\.json$)/.test(name)
        || name.includes('\\') || name.split('/').some(part => !part || part === '.' || part === '..') || files.has(name)) {
      throw new Error('Unexpected Codex component: ' + name);
    }
    const sha = createHash('sha256');
    entry.on('data', data => sha.update(data));
    entry.on('end', () => files.set(name, [entry.size, sha.digest('hex'), Boolean(entry.mode & 0o111)]));
  } });
  if (!files.has(asset.entrypoint) || !files.has('codex-package.json')) throw new Error('Incomplete ' + platform);
  platforms[platform] = Object.fromEntries([...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}
const contents = JSON.stringify({ version: codex.version, platforms }, null, 2)
  .replace(/\[\s+(\d+),\s+("[a-f0-9]{64}"),\s+(true|false)\s+\]/g, '[$1, $2, $3]');
writeFileSync(new URL('../src/main/agent-binaries/openmo-runtime-files.json', import.meta.url), contents + '\n');
