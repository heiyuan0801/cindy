import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { skillAudience, skillScope, publishCapability, type CommunitySkill } from '../../packages/maker-shared/src/openmoSubmission.ts';
import { createMarketServer } from './server.mts';
import { sha } from './intake/content.mts';

const license = readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const skill: CommunitySkill = { slug: 'community-test', version: '1.0.0', category: 'office', displayName: 'Notes',
  license: 'Apache-2.0', description: 'Write a recap', instructions: 'Explain the decision.' };
const key = (prefix: string) => prefix + randomBytes(32).toString('base64url');
const hdr = 'X-OpenMo-SkillHub-Token';
const who = (account_id: string) => ({ account_id, display_name: 'Tester', audience: skillAudience, scope: skillScope });

async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'openmo-review-'));
  const admin = key('admin');
  let time = Date.now();
  const tickets = new Map<string, unknown>();
  let network = 0;
  const remote: typeof fetch = async (url, init) => {
    network++;
    assert.equal(url, 'https://openmo.dev/api/v1/skillhub/redeem');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.method, 'POST');
    assert.ok(init?.signal);
    const ticket = new Headers(init.headers).get('authorization')!.slice(7);
    const identity = tickets.get(ticket);
    tickets.delete(ticket);
    if (identity === 'offline') throw new Error('private backend detail');
    return identity ? Response.json(identity) : new Response(null, { status: 401 });
  };
  const create = () => createMarketServer(dir, admin, { fetch: remote, license, now: () => time });
  let server = create();
  let base = '';
  async function start() {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    base = 'http://127.0.0.1:' + address.port;
  }
  async function close() {
    if (!server.listening) return;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  t.after(async () => { await close(); rmSync(dir, { recursive: true, force: true }); });
  await start();
  const send = async (route: string, method: string, status: number, token?: string, input?: object) => {
    const response = await fetch(base + '/api/skills-hub/' + route, { method, headers: {
      'Content-Type': 'application/json', ...(token === admin ? { Authorization: 'Bearer ' + token } : token ? { [hdr]: token } : {}),
    }, body: input ? JSON.stringify(input) : undefined });
    assert.equal(response.status, status, route);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  const login = async (account: string) => {
    const ticket = key('omst_');
    tickets.set(ticket, who(account));
    const granted = await send('session', 'POST', 200, ticket);
    assert.match(granted.token, /^omss_[\w-]{43}$/);
    assert.equal(granted.account_id, account);
    assert.equal(granted.expires_in, 300);
    await send('session', 'POST', 401, ticket);
    return granted.token as string;
  };
  const submit = async (token: string, input: unknown = skill, status = 200) => {
    const body = await send('skills/publish/init', 'POST', 200, token);
    return send('skills/publish/commit', 'POST', status, token, { uploadId: body.uploadId, skill: input });
  };
  return { send, login, submit, tickets, dir, admin, create, network: () => network, url: () => base,
    tick: (n: number) => { time += n; }, restart: async () => { await close(); server = create(); await start(); } };
}

test('long credentials, inactive sessions, audience and scope mismatches cannot create write sessions', async t => {
  const f = await setup(t);
  for (const prefix of ['omd_', 'oma_', 'omrt_', 'omss_']) {
    await f.send('session', 'POST', 401, key(prefix));
    await f.send('users/published', 'GET', 401, key(prefix));
  }
  const wrong = await fetch(f.url() + '/api/skills-hub/session', { method: 'POST',
    headers: { Authorization: 'Bearer ' + key('omd_'), [hdr]: key('omst_') } });
  assert.equal(wrong.status, 401);
  assert.equal(f.network(), 0);
  for (const bad of [{ audience: 'other' }, { scope: 'devices' }, { account_id: '0' }]) {
    const ticket = key('omst_');
    f.tickets.set(ticket, { ...who('7'), ...bad });
    await f.send('session', 'POST', 401, ticket);
  }
  const expired = await f.login('7');
  f.tick(300000);
  await f.send('users/published', 'GET', 401, expired);
  const active = await f.login('7');
  await f.send('session/revoke', 'POST', 200, active);
  await f.send('users/published', 'GET', 401, active);
  const offline = key('omst_');
  f.tickets.set(offline, 'offline');
  assert.equal((await f.send('session', 'POST', 503, offline)).code, 'SERVICE_UNAVAILABLE');
});

test('manual digest approval is the only public transition and withdrawal keeps ownership', async t => {
  const f = await setup(t);
  const { send, admin } = f;
  const a = await f.login('1');
  const b = await f.login('2');
  assert.deepEqual((await send('health', 'GET', 200)).capabilities, [publishCapability]);
  const row = await f.submit(a);
  assert.equal(row.status, 'pending_review');
  assert.equal(statSync(join(f.dir, 'submissions')).mode & 0o777, 0o700);
  assert.equal(statSync(join(f.dir, 'submissions/ledger.json')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(f.dir, 'objects')), []);
  assert(!readdirSync(f.dir).includes('index.json'));
  assert(!readFileSync(join(f.dir, 'submissions/ledger.json'), 'utf8').includes(a));
  assert.deepEqual((await send('users/published', 'GET', 200, a)).items, [row]);
  assert.deepEqual((await send('users/published', 'GET', 200, b)).items, []);
  await send('users/published', 'GET', 401);
  await send('users/published/' + row.id + '/withdraw', 'POST', 404, b);
  await send('users/published/' + row.id, 'DELETE', 404, b);
  await send('internal/submissions', 'GET', 401, b);
  const review = 'internal/submissions/' + row.id;
  const pending = await send(review, 'GET', 200, admin);
  const digest = { zipSha256: pending.zipSha256 };
  assert.equal((await send('internal/submissions', 'GET', 200, admin)).items.length, 1);
  assert.match(pending.skill.files['SKILL.md'], /Explain the decision/);
  await send(review + '/approve', 'POST', 400, admin, { zipSha256: 'other' });
  await send('internal/publish', 'POST', 400, admin, pending);
  await send('skills/' + skill.slug, 'GET', 404);
  const object = '/skill-objects/' + pending.zipSha256 + '.zip';
  assert.equal((await fetch(f.url() + object)).status, 404);
  assert.equal((await send('skills', 'GET', 200)).total, 0);
  await f.submit(b, { ...skill, version: '2.0.0' }, 409);
  await f.restart();
  await send('users/published', 'GET', 401, a);
  assert.equal((await send(review + '/approve', 'POST', 200, admin, digest)).status, 'approved');
  await send(review + '/approve', 'POST', 404, admin, digest);
  await f.restart();
  const token = await f.login('1');
  const detail = await send('skills/' + skill.slug, 'GET', 200);
  assert.equal(detail.owner.slug, 'community');
  assert.equal(detail.owner.name, 'Community');
  assert(!JSON.stringify(detail).includes('account_id'));
  const zip = await fetch(f.url() + object);
  assert.equal(zip.status, 200);
  assert.equal(sha(Buffer.from(await zip.arrayBuffer())), pending.zipSha256);
  await f.submit(token, skill, 409);
  const update = await f.submit(token, { ...skill, version: '1.0.1' });
  assert.equal((await send('skills/' + skill.slug, 'GET', 200)).version, '1.0.0');
  await send('internal/submissions/' + update.id + '/reject', 'POST', 200, admin, { reason: 'Revise the example' });
  const list = (await send('users/published', 'GET', 200, token)).items;
  assert.equal(list[0].reason, 'Revise the example');
  assert.equal(list[0].status, 'rejected');
  await send('users/published/' + update.id, 'DELETE', 200, token);
  await send('users/published/' + row.id + '/withdraw', 'POST', 200, token);
  await send('users/published/' + row.id, 'DELETE', 200, token);
  await f.restart();
  assert.equal((await fetch(f.url() + object)).status, 404);
  assert.equal((await send('skills', 'GET', 200)).total, 0);
  await f.submit(await f.login('2'), { ...skill, version: '1.0.2' }, 409);
  await f.submit(await f.login('1'), { ...skill, version: '1.0.2' });
});

test('reserved names, unsafe drafts and cross-session commits fail before publication', async t => {
  const f = await setup(t);
  const token = await f.login('41');
  const other = await f.login('42');
  const { uploadId } = await f.send('skills/publish/init', 'POST', 200, token);
  const commit = { uploadId, skill };
  await f.send('skills/publish/commit', 'POST', 401, other, commit);
  await f.send('skills/publish/commit', 'POST', 200, token, commit);
  await f.send('skills/publish/commit', 'POST', 401, token, commit);
  for (const variant of [
    { slug: 'openmo-system' }, { slug: 'community-openmo-test' }, { slug: 'community-../x' },
    { instructions: key('omd_') }, { description: key('oma_') }, { instructions: '-----BEGIN PRIVATE KEY-----' },
    { files: { 'references/aux.md': 'x' } }, { instructions: 'x'.repeat(60001) }, { account_id: '42' },
  ]) await f.submit(token, { ...skill, ...variant }, 400);
  const file = join(f.dir, 'submissions/ledger.json');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  stored[0].draft.instructions = 'changed';
  writeFileSync(file, JSON.stringify(stored));
  assert.throws(f.create, /INVALID_SKILL/);
});

test('per-account pending cap and withdrawal before approval', async t => {
  const f = await setup(t);
  const a = await f.login('3');
  for (let i = 1; i <= 5; i++) await f.submit(a, { ...skill, slug: skill.slug + i });
  await f.submit(await f.login('3'), skill, 429);
  const id = (await f.send('users/published', 'GET', 200, a)).items[0].id;
  await f.send('users/published/' + id + '/withdraw', 'POST', 200, a);
  await f.send('internal/submissions/' + id, 'GET', 404, f.admin);
  await f.submit(a);
});
