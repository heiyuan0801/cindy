import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import JSZip from 'jszip';
import {
  parseGetPluginResponse,
  parsePluginCatalogPage,
  parsePluginDownloadResponse,
  parsePluginResolveResponse,
  type VisiblePluginSummary,
} from '@cindy/plugin-protocol';
import { CommunityIndex } from './community.mts';
import { createOpenMoPluginMarketServer } from './server.mts';

const epoch = Date.parse('2027-01-01T01:00:00Z');
const validUntil = new Date(epoch + 300_000).toISOString();
const objectUrl = 'https://cindy-prod-private.oss-cn-shanghai.aliyuncs.com/object?temporary=sample';

function item(ghostId: string, suffix: string): VisiblePluginSummary {
  return {
    id: 'c' + suffix.repeat(24), ghostId, name: ghostId, author: 'Community author',
    displayAuthor: 'Contributor', description: 'Public plugin', scope: 'public', namespace: null,
    organizationId: null, publisherKind: 'personal', defaultInstall: true,
    currentRelease: {
      id: 'r' + suffix.repeat(24), publishedAt: new Date(epoch).toISOString(), version: '1.0.0',
      sha256: 'a'.repeat(64), sizeBytes: 100, icon: {
        url: objectUrl, sha256: 'b'.repeat(64), sizeBytes: 50, mimeType: 'image/png', expiresAt: validUntil,
      },
    },
  };
}

const first = item('first', '1');
const second = item('second', '2');
const official = { ...item('official', '3'), publisherKind: 'official' as const };

function page(plugins: VisiblePluginSummary[], cursor: string | null = null, total = plugins.length, official = 0) {
  return {
    schemaVersion: 2, nextCursor: cursor, currentOrganization: null, plugins,
    counts: { all: total, public: total, community: total - official, official, organization: 0, personal: 0 },
  };
}

function fixture(t: TestContext) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-index-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const state = {
    now: epoch,
    reply: (url: URL): Response => Response.json(url.searchParams.has('cursor')
      ? page([second], null, 3, 1) : page([first, official], 'page2', 3, 1)),
    calls: [] as URL[],
  };
  const request: typeof fetch = async (url, init) => {
    const u = new URL(String(url));
    state.calls.push(u);
    assert(['plugin.cindy.com.cn', 'plugin.cindy.app'].includes(u.host));
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, 'error');
    assert.deepEqual([...new Headers(init?.headers).keys()].sort(), ['x-cindy-plugin-migrations', 'x-cindy-version']);
    return state.reply(u);
  };
  const create = () => new CommunityIndex({ dataDir, request, now: () => state.now });
  const index = create();
  const market = createOpenMoPluginMarketServer({ dataDir, publicOrigin: 'https://openmo.invalid', community: index });
  const start = async () => {
    market.server.listen(0, '127.0.0.1');
    await once(market.server, 'listening');
    t.after(() => new Promise<void>(resolve => market.server.close(() => resolve())));
    const addr = market.server.address();
    assert(addr && typeof addr === 'object');
    return (url: string, init?: RequestInit) => fetch('http://127.0.0.1:' + addr.port + '/api/plugins' + url, {
      ...init, headers: { connection: 'close', authorization: 'test value', cookie: 'test=1' },
    });
  };
  return { state, index, dataDir, create, start, store: market.store };
}

test('atomically joins all pages, strips default installation and never persists temporary URLs', async t => {
  const { state, index, create, dataDir } = fixture(t);
  assert.deepEqual(await Promise.all([index.refresh(), index.refresh()]), [true, true]);
  assert.equal(state.calls.length, 2);
  assert.deepEqual(index.list().map(p => p.ghostId), ['first', 'second']);
  assert(index.list().every(p => !p.defaultInstall));
  assert(!fs.readFileSync(path.join(dataDir, 'community-index.v1.json'), 'utf8').includes('temporary='));
  assert.equal(create().list().length, 2);
  assert.equal(index.list()[0]!.currentRelease.icon?.url, objectUrl);
  state.now += 300_000;
  assert.equal(index.list()[0]!.currentRelease.icon, null);
  state.reply = () => Response.json(page([first, first]));
  assert.equal(await index.refresh(), false);
  assert.equal(index.status().state, 'degraded');
  assert.equal(index.list().length, 2);
  state.reply = () => Response.json(page([first], 'loop', 3));
  assert.equal(await index.refresh(), false);
  assert.equal(create().list().length, 2);
  state.reply = () => Response.json(page([first], null, 2));
  assert.equal(await index.refresh(), false);
  state.reply = () => Response.json(page([{ ...first, scope: 'personal' }]));
  assert.equal(await index.refresh(), false);
  state.now += 86_400_000;
  assert.deepEqual(index.list(), []);
});

test('local IDs win in search, listings and resolve, and upstream withdrawals never issue a device purge', async t => {
  const { state, index, start, store } = fixture(t);
  assert(await index.refresh());
  const zip = new JSZip();
  zip.file('ghost.json', JSON.stringify({
    schemaVersion: 3, minCindyVersion: '0.1.0', version: '2.0.0',
    id: 'first', name: 'Own plugin', entry: 'main.js',
  }));
  zip.file('main.js', 'void 0;');
  const own = await store.publishArchive(await zip.generateAsync({ type: 'nodebuffer' }), { publisherKind: 'official', defaultInstall: false });
  const get = await start();
  const catalog = parsePluginCatalogPage(await (await get('/catalog')).json());
  assert.equal(catalog.counts?.official, 1);
  assert.equal(catalog.counts?.community, 1);
  assert.equal(catalog.plugins[0]!.id, own.id);
  assert.equal((await get('/' + first.id)).status, 404);
  const targets = [{ key: 'first', namespace: null, ghostId: 'first' }, { key: 'second', pluginId: second.id }];
  const resolve = async () => parsePluginResolveResponse(await (await get('/resolve', {
    method: 'POST', body: JSON.stringify({ targets }),
  })).json(), targets);
  const before = await resolve();
  assert.equal(before.results[0]?.status === 'available' && before.results[0].plugin.id, own.id);
  assert.equal(before.results[1]?.status, 'available');
  const search = parsePluginCatalogPage(await (await get('/catalog?query=Contributor')).json());
  assert.deepEqual(search.plugins.map(i => i.ghostId), ['second']);
  assert.deepEqual((await (await get('/defaults')).json()).plugins, []);
  assert.deepEqual((await (await get('/recommendations')).json()).plugins.map((p: VisiblePluginSummary) => p.ghostId), ['first']);
  state.reply = () => Response.json(page([first]));
  assert(await index.refresh());
  const after = await resolve();
  assert.deepEqual(after.removals, []);
  assert.equal(after.results[1]?.status, 'unavailable');
  await store.removePlugin('first', true);
  assert.equal((await get('/' + first.id)).status, 404);
});

test('changes versions as a complete snapshot on regional fallback and rejects the prior release URL', async t => {
  const { index, state, start } = fixture(t);
  assert(await index.refresh());
  const get = await start();
  const newer = { ...first, currentRelease: {
    ...first.currentRelease, version: '1.1.0', id: 'r' + '4'.repeat(24), sha256: 'd'.repeat(64),
  } };
  state.reply = url => url.hostname === 'plugin.cindy.com.cn'
    ? new Response(null, { status: 503 }) : Response.json(page([newer, second]));
  assert(await index.refresh());
  const catalog = parsePluginCatalogPage(await (await get('/catalog?query=first')).json());
  assert.equal(catalog.plugins[0]?.currentRelease.sha256, newer.currentRelease.sha256);
  const count = state.calls.length;
  assert.equal((await get('/' + first.id + '/releases/' + first.currentRelease.id + '/download')).status, 404);
  assert.equal(state.calls.length, count);
});

test('forwards only public, version-matched metadata and pinned HTTPS download links', async t => {
  const { state, index, start } = fixture(t);
  assert(await index.refresh());
  const get = await start();
  const release = first.currentRelease;
  const url = '/' + first.id + '/releases/' + release.id + '/download';
  const descriptor = {
    pluginId: first.id, ghostId: first.ghostId, namespace: null, releaseId: release.id,
    sizeBytes: release.sizeBytes, sha256: release.sha256, expiresAt: validUntil, url: objectUrl,
  };
  const detail = { schemaVersion: 2, plugin: { ...first, currentRelease: { ...release, manifest: {
    schemaVersion: 3, minCindyVersion: '0.1.0', id: first.ghostId, name: first.name, description: first.description,
    author: first.author, version: release.version, namespace: null, entry: 'main.js',
  } } } };
  state.reply = () => Response.json(detail);
  const plugin = parseGetPluginResponse(await (await get('/' + first.id + '?readmeLocale=zh-CN&private=1')).json()).plugin;
  assert.equal(plugin.defaultInstall, false);
  assert.equal(plugin.author, first.author);
  assert(!state.calls.at(-1)?.searchParams.has('private'));
  state.reply = () => Response.json({ ...detail, plugin: { ...detail.plugin, publisherKind: 'official' } });
  assert.equal((await get('/' + first.id)).status, 502);
  state.reply = () => Response.json(descriptor);
  assert.equal(parsePluginDownloadResponse(await (await get(url)).json()).sha256, release.sha256);
  for (const invalid of [{ sha256: 'b'.repeat(64) }, { ghostId: 'third' }, { releaseId: 'stale' },
    { url: 'https://other.invalid/file' }, { expiresAt: new Date(epoch).toISOString() }]) {
    state.reply = () => Response.json({ ...descriptor, ...invalid });
    assert.equal((await get(url)).status, 502);
  }
  state.reply = () => new Response(null, { status: 404 });
  assert.equal((await get(url)).status, 404);
});
