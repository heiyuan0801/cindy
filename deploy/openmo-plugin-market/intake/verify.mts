import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import {
  parseGetPluginResponse,
  parsePluginCatalogPage,
  parsePluginDownloadResponse,
  parsePluginReadPage,
  parsePluginResolveResponse,
  PLUGIN_MEMBER_UPLOAD_MAX_ARCHIVE_BYTES,
} from '@cindy/plugin-protocol';
import { sanitizeNavIconFile } from '@cindy/plugin-protocol/nav-icon';
import { GhostManager } from '../../../apps/desktop/src/main/cindy-brain/GhostManager.ts';
import { createOpenMoPluginMarketServer } from '../server.mts';
import { prepareBatch, validatePackage } from './convert.mts';
import { type Files, requiredFile } from './sources.mts';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function verifyContents(bytes: Buffer, files: Files) {
  assert(bytes.length <= PLUGIN_MEMBER_UPLOAD_MAX_ARCHIVE_BYTES);
  const manifest = validatePackage(files);
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files).filter(f => !f.dir);
  assert.equal(entries.length, files.size);
  for (const entry of entries) {
    assert.equal(entry.unsafeOriginalName, entry.name);
    let expected = requiredFile(files, entry.name);
    if (entry.name === manifest.mainView?.navIcon) {
      const result = sanitizeNavIconFile(expected, entry.name);
      assert(result.ok);
      expected = Buffer.from(result.svg);
    }
    assert((await entry.async('nodebuffer')).equals(expected), 'Changed file: ' + entry.name);
  }
  return manifest;
}

export async function verifyMarket(batch: Map<string, Files>, packages: string) {
  assert(batch.size > 0 && batch.size <= 100);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-market-preview-'));
  const publishToken = randomBytes(32).toString('hex');
  const publicOrigin = 'https://preview.openmo.invalid';
  const create = () => createOpenMoPluginMarketServer({ dataDir: tmp, publicOrigin, publishToken }).server;
  let server = create();
  const listen = async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address === 'object');
    return 'http://127.0.0.1:' + address.port;
  };
  const close = () => new Promise<void>(resolve => server.close(() => resolve()));
  const results = [];
  try {
    let local = await listen();
    const request = async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set('connection', 'close');
      const response = await fetch(local + url, { ...init, headers, redirect: 'error', signal: AbortSignal.timeout(10_000) });
      assert.equal(response.status, 200, 'Failed local request: ' + url);
      return response;
    };
    const api = async (suffix: string, init?: RequestInit) => (await request('/api/plugins' + suffix, init)).json();
    const inspectors = ['zh-CN', 'en'].map(locale => new GhostManager({
      getRootDir: () => path.join(tmp, 'inspect'), getLocale: () => locale,
    }));
    for (const [id, files] of batch) {
      const { version, skill } = validatePackage(files);
      const filename = id + '-' + version + '.cindy';
      const packagePath = path.resolve(packages, filename);
      const bytes = fs.readFileSync(packagePath);
      assert.equal((await verifyContents(bytes, files)).id, id);
      const names: string[] = [];
      for (const inspector of inspectors) {
        const probe = await inspector.inspect(packagePath, 'stored-release');
        if ('rejection' in probe) throw new Error(id + ': ' + probe.rejection.code);
        assert.equal(probe.packageSha256, sha256(bytes));
        assert.equal(probe.manifest.id, id);
        assert.equal(probe.trust.level, 'unverified');
        assert.deepEqual(probe.unsupportedLegacySlots, []);
        names.push(probe.manifest.name);
      }
      await api('/internal/publish', {
        method: 'POST', body: new Uint8Array(bytes),
        headers: { authorization: 'Bearer ' + publishToken, 'x-openmo-publisher-kind': 'personal' },
      });
      const detail = JSON.parse(requiredFile(files, 'OPENMO-SOURCE.json').toString());
      results.push({
        id, version, filename, size: bytes.length, sha256: sha256(bytes), files: files.size, names,
        skills: skill?.items.map(i => i.name) ?? [], source: detail,
      });
    }
    await close();
    server = create();
    local = await listen();
    const catalog = parsePluginCatalogPage(await api('/catalog?scope=public&limit=100&counts=true'));
    assert.equal(catalog.counts?.community, batch.size);
    assert.equal(catalog.counts?.official, 0);
    assert.deepEqual(catalog.plugins.map(p => p.ghostId).sort(), [...batch.keys()].sort());
    assert.equal(parsePluginReadPage(await api('/defaults?limit=100')).plugins.length, 0);
    for (const item of results) {
      for (const term of new Set([...item.names, ...item.skills])) {
        const found = parsePluginCatalogPage(await api('/catalog?limit=100&query=' + encodeURIComponent(term)));
        assert(found.plugins.some(p => p.ghostId === item.id), 'Not searchable: ' + item.id);
      }
      const targets = [{ key: item.id, ghostId: item.id, namespace: null }];
      const resolved = parsePluginResolveResponse(await api('/resolve', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targets }),
      }), targets).results[0];
      assert(resolved?.status === 'available');
      const p = resolved.plugin;
      assert.equal(p.ghostId, item.id);
      assert.equal(p.currentRelease.version, item.version);
      assert.equal(p.publisherKind, 'personal');
      assert.equal(p.defaultInstall, false);
      const details = parseGetPluginResponse(await api('/' + p.id + '?readmeLocale=zh-CN'));
      assert.equal(details.plugin.ghostId, item.id);
      assert(details.plugin.readme?.path);
      const dl = parsePluginDownloadResponse(await api('/' + p.id + '/releases/' + p.currentRelease.id + '/download'));
      assert.equal(dl.url, publicOrigin + '/plugin-objects/' + item.sha256);
      assert.equal(dl.sha256, item.sha256);
      assert.equal(dl.sizeBytes, item.size);
      const download = Buffer.from(await (await request(new URL(dl.url).pathname)).arrayBuffer());
      assert.equal(sha256(download), item.sha256);
    }
    return results;
  } finally {
    if (server.listening) await close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inputs, packages] = process.argv.slice(2);
  if (!inputs || !packages) throw new Error('Expected input and package directories');
  const results = await verifyMarket(prepareBatch(inputs), packages);
  process.stdout.write(JSON.stringify(results, null, 2) + '\n');
}
