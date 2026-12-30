import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  fetch: vi.fn(), signed: vi.fn(), upstream: vi.fn(), show: vi.fn(), open: vi.fn(), click: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '0.2.0', getLocale: () => 'zh-CN' },
  net: { fetch: mock.fetch, request: mock.upstream },
  shell: { openExternal: mock.open },
  Notification: class {
    static isSupported = () => true;
    once = mock.click;
    show = mock.show;
  },
}));
vi.mock('../openmoMacIdentity', () => ({ openMoMacCanAutoInstall: mock.signed }));
vi.mock('../clientEndpointsService', () => ({ getClientEndpoint: mock.upstream }));
vi.mock('../updateChannelStore', () => ({ isBetaChannelEnabled: () => true }));
vi.mock('../canaryFlagStore', () => ({ read: () => true }));
vi.mock('../arm64Translation', () => ({ isRunningUnderArm64Translation: () => false }));
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn() }) }));

const platform = process.platform;
const arch = process.arch;
const releases = 'https://github.com/heiyuan0801/cindy/releases';
const api = 'https://api.github.com/repos/heiyuan0801/cindy/releases';
const name = 'OpenMo-0.2.1-darwin-arm64.zip';
const url = releases + '/download/v0.2.1/' + name;
const asset = { name, size: 4096, state: 'uploaded', browser_download_url: url, digest: 'sha256:' + 'b'.repeat(64) };
const release = {
  tag_name: 'v0.2.1', html_url: releases + '/tag/v0.2.1', body: 'Update notes', published_at: '2026-01-02T00:00:00Z',
  assets: [asset], draft: false, prerelease: false,
};

describe('OpenMo release source', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubGlobal('__OPENMO_DESKTOP__', true);
    vi.stubEnv('XDT_CDN_BASE_URL', 'https://example.invalid');
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    Object.defineProperty(process, 'arch', { value: 'arm64', configurable: true });
    mock.signed.mockResolvedValue(true);
  });
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    Object.defineProperty(process, 'arch', { value: arch, configurable: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
    expect(mock.upstream).not.toHaveBeenCalled();
  });

  it('ignores legacy CDN and channel settings without publishing an engine manifest', async () => {
    const m = await import('../manifestService');
    const engine = vi.fn();
    m.onManifestFetched(engine);
    mock.fetch.mockResolvedValueOnce(Response.json(release));
    const result = await m.fetchAppUpdateManifest();
    expect(mock.fetch).toHaveBeenCalledWith(api + '/latest', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
    expect(result?.app).toEqual({ version: '0.2.1', hotfix: { file: name, sha256: 'b'.repeat(64), size: 4096 } });
    expect(engine).not.toHaveBeenCalled();
    expect(await m.probeBetaManifest()).toBe(false);
    const { trustedOpenMoManifest } = await import('../openmoUpdate');
    expect(trustedOpenMoManifest(result!)).toBe(true);
    expect(trustedOpenMoManifest({ ...result! })).toBe(false);
  });

  it('treats a repository without releases as current and transport failures as unavailable', async () => {
    const { fetchOpenMoManifest } = await import('../openmoUpdate');
    mock.fetch.mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response('not json'))
      .mockResolvedValueOnce(Response.json(release, { headers: { 'content-length': '5000000' } }));
    expect(await fetchOpenMoManifest()).toEqual({ app: { version: '0.2.0' } });
    for (let i = 0; i < 4; i++) expect(await fetchOpenMoManifest()).toBeNull();
    expect(await fetchOpenMoManifest(100, AbortSignal.abort())).toBeNull();
    expect(mock.fetch).toHaveBeenCalledTimes(5);
  });

  it('uses conditional requests and only reuses metadata on a confirmed 304', async () => {
    const { fetchOpenMoManifest } = await import('../openmoUpdate');
    const upper = { ...release, assets: [{ ...asset, digest: asset.digest.toUpperCase() }] };
    mock.fetch.mockResolvedValueOnce(Response.json(upper, { headers: { etag: '"openmo-test"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    const first = await fetchOpenMoManifest();
    expect(first?.app.hotfix?.sha256).toBe('b'.repeat(64));
    expect(await fetchOpenMoManifest()).toEqual(first);
    expect(mock.fetch.mock.calls[1][1].headers['If-None-Match']).toBe('"openmo-test"');
    expect(await fetchOpenMoManifest()).toBeNull();
  });

  it('honors GitHub rate-limit resets without falling back to another server', async () => {
    const { fetchOpenMoManifest } = await import('../openmoUpdate');
    vi.useFakeTimers();
    try {
      const reset = Math.floor(Date.now() / 1000) + 60;
      mock.fetch.mockResolvedValueOnce(new Response(null, { status: 403, headers: {
        'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset),
      } })).mockResolvedValueOnce(Response.json(release));
      expect(await fetchOpenMoManifest()).toBeNull();
      expect(await fetchOpenMoManifest()).toBeNull();
      expect(mock.fetch).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(61_000);
      expect((await fetchOpenMoManifest())?.app.version).toBe('0.2.1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects previews, invalid tags and unrelated GitHub projects', async () => {
    const { fetchOpenMoManifest } = await import('../openmoUpdate');
    for (const invalid of [{ prerelease: true }, { draft: true }, { tag_name: 'v0.2.1-beta' }, { tag_name: '0.2.1' },
      { html_url: 'https://github.com/makecindy/cindy/releases/tag/v0.2.1' }]) {
      mock.fetch.mockResolvedValueOnce(Response.json({ ...release, ...invalid }));
      expect(await fetchOpenMoManifest()).toBeNull();
    }
  });

  it('cannot stage ambiguous, incorrectly named, unsigned or unverified assets', async () => {
    const { fetchOpenMoManifest } = await import('../openmoUpdate');
    for (const assets of [[], [asset, asset], [{ ...asset, name: 'other.zip' }], [{ ...asset, size: 0 }],
      [{ ...asset, digest: null }], [{ ...asset, browser_download_url: url + '?x' }], [{ ...asset, state: 'open' }]]) {
      mock.fetch.mockResolvedValueOnce(Response.json({ ...release, assets }));
      expect((await fetchOpenMoManifest())?.app).toEqual({ version: '0.2.1' });
    }
    mock.fetch.mockImplementation(async () => Response.json(release));
    mock.signed.mockResolvedValue(false);
    expect((await fetchOpenMoManifest())?.app.hotfix).toBeUndefined();
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    expect((await fetchOpenMoManifest())?.app.hotfix).toBeUndefined();
  });

  it('allows the exact release and HTTPS asset hosts only', async () => {
    const { openMoAssetUrlAllowed, openMoDownloadUrl } = await import('../openmoUpdate');
    expect(openMoDownloadUrl('0.2.1', name)).toBe(url);
    expect(() => openMoDownloadUrl('0.2.1', '../app.zip')).toThrow();
    expect(openMoAssetUrlAllowed(url, url)).toBe(true);
    const redirect = 'https://release-assets.githubusercontent.com/github-production-release-asset/1/file?temporary=1';
    expect(openMoAssetUrlAllowed(url, redirect)).toBe(true);
    for (const bad of [url + '/extra', 'invalid', redirect.replace('https:', 'http:'),
      redirect.replace('.com/', '.com.example.org/'), redirect.replace('https://', 'https://user@'), redirect.replace('.com/', '.com:8080/')]) {
      expect(openMoAssetUrlAllowed(url, bad)).toBe(false);
    }
  });

  it('fetches only stable notes and never loads a path supplied as a version', async () => {
    const { openMoReleaseNotes, openMoReleaseVersions } = await import('../openmoUpdate');
    expect(await openMoReleaseNotes('../main')).toBeNull();
    mock.fetch.mockResolvedValueOnce(Response.json(release)).mockResolvedValueOnce(Response.json([release, { ...release, draft: true }]));
    expect(await openMoReleaseNotes('0.2.1')).toEqual({ date: '2026-01-02', body: 'Update notes' });
    expect(await openMoReleaseVersions()).toEqual(['0.2.1']);
    expect(mock.fetch.mock.calls.map(call => call[0])).toEqual([api + '/tags/v0.2.1', api + '?per_page=30']);
  });

  it('opens the release page only after a notification click and notifies once per version', async () => {
    const { notifyOpenMoRelease } = await import('../openmoUpdate');
    mock.open.mockResolvedValue(undefined);
    notifyOpenMoRelease('0.2.1');
    notifyOpenMoRelease('0.2.1');
    expect(mock.show).toHaveBeenCalledOnce();
    expect(mock.open).not.toHaveBeenCalled();
    mock.click.mock.calls[0][1]();
    expect(mock.open).toHaveBeenCalledWith(releases + '/latest');
  });
});
