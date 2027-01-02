import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { createMarketServer, tokenFrom } from './server.mts';
import { pack, sha } from './intake/content.mts';
import { readSkill } from './intake/pack.mts';
import { hashFolderManifest } from '../../apps/desktop/src/main/skillhub/folderHash.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const license = fs.readFileSync(path.join(root, '../../LICENSE'), 'utf8');
const skills = path.join(root, 'skills');
const rows = JSON.parse(fs.readFileSync(path.join(root, 'intake/catalog.json'), 'utf8'));
const example = readSkill(skills, rows[0], license);
const slug = example.info.slug;

test('packs identical bytes, compatible hashes and strictly limited text entries', async () => {
  for (const row of rows) {
    const release = readSkill(skills, row, license);
    assert.deepEqual(release.zip, pack(JSON.parse(JSON.stringify(release.input))).zip);
    const zip = await JSZip.loadAsync(release.zip, { checkCRC32: true });
    assert.equal(await zip.file('SKILL.md')!.async('string'), release.input.files['SKILL.md']);
    assert.equal(hashFolderManifest(release.entries), release.info.folderHash);
  }
  for (const name of ['../escape', 'sub\\..\\out', 'references/con.md', '/abs', 'execute.sh', '.env', 'nested.zip']) {
    assert.throws(() => pack({ ...example.input, files: { ...example.input.files, [name]: 'text' } }));
  }
  for (const name of ['bad', '../file', 'openmo--test', 'openmo-x/y', 'openmo-%%']) {
    assert.throws(() => pack({ ...example.input, slug: name }));
  }
  for (const content of ['no frontmatter', 'x'.repeat(65537), example.input.files['SKILL.md'].replace(slug, 'other')]) {
    assert.throws(() => pack({ ...example.input, files: { ...example.input.files, 'SKILL.md': content } }));
  }
  for (const prop of [{ license: 'unknown' }, { source: 'unknown' }, { version: '1.00.01' }]) {
    assert.throws(() => pack({ ...example.input, ...prop }));
  }
});

test('rejects linked input and a world-readable admin token', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'market-check-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmp, slug));
  const token = path.join(tmp, 'secret');
  const expected = randomBytes(32).toString('hex');
  fs.writeFileSync(token, expected, { mode: 0o600 });
  assert.equal(tokenFrom(token), expected);
  fs.chmodSync(token, 0o644);
  assert.throws(() => tokenFrom(token));
  fs.symlinkSync(path.join(skills, slug, 'SKILL.md'), path.join(tmp, slug, 'SKILL.md'));
  assert.throws(() => readSkill(tmp, rows[0], license));
});

test('admin-only intake, public reads, version pinning, persistence and withdrawal', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'market-service-'));
  const token = randomBytes(32).toString('hex');
  let server = createMarketServer(dir, token);
  let base = '';
  const start = async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    base = 'http://127.0.0.1:' + address.port;
  };
  const close = async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  };
  t.after(async () => {
    await close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await start();
  const request = async (route: string, status = 200, method = 'GET', body?: unknown, admin = false) => {
    const response = await fetch(base + '/api/skills-hub/' + route, {
      method, body: body ? JSON.stringify(body) : undefined, redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(admin ? { Authorization: 'Bearer ' + token } : {}) },
    });
    const data = await response.json();
    assert.equal(response.status, status, route);
    return data;
  };
  const publish = (skill: typeof example, code = 200) => request('internal/publish', code, 'POST',
    { skill: skill.input, zipSha256: skill.zipSha256 }, true);
  assert.equal((await request('health')).skillCount, 0);
  await request('internal/publish', 401, 'POST', {});
  await request('internal/publish', 400, 'POST', { skill: example.input, zipSha256: 'bad' }, true);
  await request('internal/publish', 400, 'POST', { skill: { ...example.input, slug: '../bad' } }, true);
  await request('skills/list', 413, 'POST', { data: 'x'.repeat(131073) });
  await request('skills/batch-detail', 400, 'POST', { slugs: Array(101).fill(slug) });
  for (const row of rows) await publish(readSkill(skills, row, license));
  await publish(example);
  assert.equal((await request('health')).skillCount, rows.length);
  assert.equal((await request('skills?pageSize=1&page=2')).items.length, 1);
  assert.equal((await request('skills?q=' + encodeURIComponent('会议'))).total, 1);
  assert.equal((await request('skills?category=office')).items[0].slug, slug);
  assert.equal((await request('categories')).length, 3);
  await request('skills?page=-1', 400);
  await request('skills?scope=team', 403);
  const missing = await request('skills/list?scope=market', 200, 'POST', { installedSkills: [{ slug, version: '1.0.0' }] });
  assert.equal(missing.total, rows.length - 1);
  assert(!missing.items.some((item: any) => item.slug === slug));
  const batch = await request('skills/batch-detail', 200, 'POST', { slugs: [slug, 'missing'] });
  assert.equal(batch.items.length, 1);
  assert.equal(batch.items[0].owner.slug, 'openmo');
  const url = 'skills/' + slug;
  assert.equal((await request(url)).version, '1.0.0');
  assert.deepEqual((await request(url + '/files?includeHashes=1')).files, example.entries);
  assert.equal((await request(url + '/file?path=SKILL.md')).content, example.input.files['SKILL.md']);
  await request(url + '/file?path=../index.json', 404);
  await request(url + '/file?path=__proto__', 404);
  const info = await request(url + '/download?version=1.0.0');
  assert.equal(info.url, 'https://relay.openmo.dev/skill-objects/' + example.zipSha256 + '.zip');
  const download = () => fetch(base + new URL(info.url).pathname, { redirect: 'error' });
  const response = await download();
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(sha(bytes), info.zipSha256);
  assert.equal(bytes.length, info.fileSize);
  const next = pack({ ...example.input, version: '1.0.1', files: {
    ...example.input.files, 'references/changes.md': 'Fixture',
  } });
  await publish(next);
  await publish(example, 409);
  await request(url + '/download?version=1.1.0', 404);
  for (const [route, method] of [['users/published', 'GET'], [url, 'DELETE'], [url, 'PATCH'],
    ['skills/publish/init', 'POST'], ['skills/publish/commit', 'POST'], ['skills/auto-install', 'GET'],
    [url + '/unpublish', 'POST'], [url + '/set-visibility', 'POST']]) {
    assert.equal((await request(route, 403, method)).code, 'UNSUPPORTED_CAPABILITY');
  }
  await close();
  server = createMarketServer(dir, token);
  await start();
  assert.equal((await request(url + '/versions')).length, 2);
  assert.equal((await request(url + '/download')).zipSha256, next.zipSha256);
  assert.equal((await request(url + '/download?version=1.0.0')).zipSha256, example.zipSha256);
  await request('internal/' + url, 401, 'DELETE');
  await request('internal/' + url, 200, 'DELETE', undefined, true);
  await request(url, 404);
  assert.equal((await download()).status, 404);
  await publish(example);
  assert.equal((await download()).status, 200);
  fs.writeFileSync(path.join(dir, 'objects', example.zipSha256 + '.zip'), 'corrupt');
  assert.throws(() => createMarketServer(dir, token));
});
