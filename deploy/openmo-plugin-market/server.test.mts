import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import JSZip from 'jszip';
import {
  parseGetPluginResponse,
  parseListPluginsResponse,
  parsePluginCatalogPage,
  parsePluginDownloadResponse,
  parsePluginReadPage,
  parsePluginRecommendations,
  parsePluginResolveResponse,
  parsePluginReviewsPage,
} from '@cindy/plugin-protocol';

import { createOpenMoPluginMarketServer, deterministicPluginId } from './server.mts';

const SAMPLE_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function makeSampleCindyPackage(options: {
  id: string;
  name: string;
  version: string;
  description?: string;
}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    'ghost.json',
    JSON.stringify({
      schemaVersion: 3,
      id: options.id,
      name: options.name,
      version: options.version,
      description: options.description ?? 'Sample plugin for OpenMo market tests',
      author: 'OpenMo',
      minCindyVersion: '0.1.0',
      icon: 'assets/icon.png',
      readme: {
        en: 'README.md',
        'zh-CN': 'README.zh-CN.md',
      },
      entry: 'index.js',
      settingsHtml: 'settings.html',
      locales: { en: 'locales/en.json', 'zh-CN': 'locales/zh-CN.json' },
      network: {
        hosts: ['api.example.com'],
        secrets: [{ key: 'api_key', label: 'API key', inject: { header: 'Authorization', format: 'Bearer {value}' } }],
      },
      setup: {
        requires: [{ anyOf: ['secret:api_key', { kv: 'project', label: 'Project' }] }],
      },
      tools: [
        {
          name: 'ping',
          description: 'Ping test tool',
        },
      ],
    }),
  );
  zip.file('index.js', 'export default { ping: () => "pong" };\n');
  zip.file('settings.html', '<main>Settings</main>');
  zip.file('locales/en.json', JSON.stringify({ name: 'Example' }));
  zip.file('locales/zh-CN.json', JSON.stringify({ name: '本地化示例', description: '检查项目的部署状态' }));
  zip.file('assets/icon.png', SAMPLE_PNG_1X1);
  zip.file('README.md', '# Sample EN\n\n![Shot](assets/shot.png)\n');
  zip.file('README.zh-CN.md', '# 示例中文\n\n![截图](assets/shot.png)\n');
  zip.file('assets/shot.png', SAMPLE_PNG_1X1);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

test('OpenMo plugin market publish, protocol reads, download, and removal work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-plugin-market-test-'));
  const publishToken = 'test-secret-token-32-chars-minimum-ok';
  const fixedNow = new Date('2027-01-01T12:00:00.000Z');
  const { server } = createOpenMoPluginMarketServer({
    dataDir: tmpDir,
    publicOrigin: 'https://relay.openmo.dev',
    publishToken,
    now: () => fixedNow,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const sampleArchive = await makeSampleCindyPackage({
      id: 'openmo-sample',
      name: 'OpenMo Sample',
      version: '1.2.3',
    });

    const unauthRes = await fetch(`${baseUrl}/api/plugins/internal/publish`, {
      method: 'POST',
      body: new Uint8Array(sampleArchive),
    });
    assert.equal(unauthRes.status, 401);

    const publishRes = await fetch(`${baseUrl}/api/plugins/internal/publish`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${publishToken}`,
        'content-type': 'application/octet-stream',
        'x-openmo-publisher-kind': 'official',
        'x-openmo-market-category': 'development',
        'x-openmo-release-notes-b64': Buffer.from('Initial OpenMo release', 'utf8').toString('base64'),
      },
      body: new Uint8Array(sampleArchive),
    });
    assert.equal(publishRes.status, 200);
    const published = (await publishRes.json()) as {
      ok: boolean;
      pluginId: string;
      ghostId: string;
      releaseId: string;
      version: string;
      sha256: string;
      sizeBytes: number;
    };
    assert.equal(published.ok, true);
    assert.equal(published.pluginId, deterministicPluginId('openmo-sample'));
    assert.equal(published.sha256, crypto.createHash('sha256').update(sampleArchive).digest('hex'));

    const catalogRaw = await (await fetch(`${baseUrl}/api/plugins/catalog?scope=all&limit=12&counts=true`)).json();
    const catalog = parsePluginCatalogPage(catalogRaw);
    assert.equal(catalog.plugins.length, 1);
    assert.equal(catalog.plugins[0]!.ghostId, 'openmo-sample');
    assert.equal(catalog.counts?.official, 1);
    assert.equal(catalog.counts?.all, 1);
    const localized = await fetch(baseUrl + '/api/plugins/catalog?query=' + encodeURIComponent('部署状态'));
    assert.deepEqual(parsePluginCatalogPage(await localized.json()).plugins.map(p => p.ghostId), ['openmo-sample']);

    const recsRaw = await (await fetch(`${baseUrl}/api/plugins/recommendations?publishers=official`)).json();
    const recs = parsePluginRecommendations(recsRaw, { publishers: 'official' });
    assert.equal(recs.plugins.length, 1);

    const defaultsRaw = await (await fetch(`${baseUrl}/api/plugins/defaults?limit=100`)).json();
    const defaults = parsePluginReadPage(defaultsRaw);
    assert.equal(defaults.plugins.length, 0);

    const listRaw = await (await fetch(`${baseUrl}/api/plugins?scope=all&limit=100`)).json();
    const list = parseListPluginsResponse(listRaw);
    assert.equal(list.plugins.length, 1);
    assert.equal(list.removals.length, 0);

    const resolveTargets = [
      { key: 'by-id', pluginId: published.pluginId },
      { key: 'by-ghost', ghostId: 'openmo-sample', namespace: null },
      { key: 'missing', ghostId: 'does-not-exist', namespace: null },
    ];
    const resolveRaw = await (
      await fetch(`${baseUrl}/api/plugins/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targets: resolveTargets, query: 'Sample' }),
      })
    ).json();
    const resolved = parsePluginResolveResponse(resolveRaw, resolveTargets);
    assert.equal(resolved.results[0]!.status, 'available');
    assert.equal(resolved.results[1]!.status, 'available');
    assert.equal(resolved.results[2]!.status, 'unavailable');

    const detailRaw = await (
      await fetch(`${baseUrl}/api/plugins/${published.pluginId}?readmeLocale=zh-CN&includeUpdates=true`)
    ).json();
    const detail = parseGetPluginResponse(detailRaw);
    assert.equal(detail.plugin.ghostId, 'openmo-sample');
    assert.deepEqual(detail.plugin.currentRelease.manifest.setup?.requires, [{
      anyOf: [{ kind: 'secret', key: 'api_key' }, { kind: 'kv', key: 'project', label: 'Project' }],
    }]);
    assert.equal(detail.plugin.readme?.path, 'README.zh-CN.md');
    assert.equal(detail.plugin.readme?.images.length, 1);
    assert.equal((detailRaw as { updates: Array<{ version: string }> }).updates[0]!.version, '1.2.3');

    const reviewsRaw = await (await fetch(`${baseUrl}/api/plugins/${published.pluginId}/reviews`)).json();
    const reviews = parsePluginReviewsPage(reviewsRaw);
    assert.equal(reviews.summary.count, 0);

    const downloadRaw = await (
      await fetch(`${baseUrl}/api/plugins/${published.pluginId}/releases/${published.releaseId}/download`)
    ).json();
    const download = parsePluginDownloadResponse(downloadRaw);
    assert.equal(download.sha256, published.sha256);
    assert.equal(download.sizeBytes, sampleArchive.byteLength);
    assert.equal(download.url, `https://relay.openmo.dev/plugin-objects/${published.sha256}`);

    const objRes = await fetch(`${baseUrl}/plugin-objects/${published.sha256}`, { redirect: 'manual' });
    assert.equal(objRes.status, 200);
    const downloadedBytes = Buffer.from(await objRes.arrayBuffer());
    assert.equal(crypto.createHash('sha256').update(downloadedBytes).digest('hex'), published.sha256);

    const removeRes = await fetch(`${baseUrl}/api/plugins/internal/plugins/openmo-sample?purge=true`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${publishToken}` },
    });
    assert.equal(removeRes.status, 200);

    const listAfterRaw = await (await fetch(`${baseUrl}/api/plugins?scope=all&limit=100`)).json();
    const listAfter = parseListPluginsResponse(listAfterRaw);
    assert.equal(listAfter.plugins.length, 0);
    assert.equal(listAfter.removals.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
