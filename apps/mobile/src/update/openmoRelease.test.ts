import { afterEach, expect, it, vi } from 'vitest';
import { checkOpenMoRelease, openMoReleasePage, selectOpenMoRelease } from './openmoRelease';

function release(version: string, platform = 'android', tag = 'openmo-mobile-v' + version) {
  const name = 'OpenMo-' + version + '-' + platform + '-release.' + (platform === 'ios' ? 'ipa' : 'apk');
  return { tag_name: tag, draft: false, prerelease: false, assets: [{
    name, state: 'uploaded', size: 100, browser_download_url: openMoReleasePage + '/download/' + tag + '/' + name,
  }] };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('selects the highest stable mobile version with the expected uploaded asset for this platform', () => {
  const rows = [release('0.2.9'), release('0.2.11', 'ios', 'openmo-ios-v0.2.11'), release('0.2.10'),
    { ...release('1.0.0'), draft: true }, { ...release('1.0.1'), prerelease: true },
    release('2.0.0', 'android', 'v2.0.0'), release('1.2.3-rc.1'), release('0.2.8', 'ios')];
  expect(selectOpenMoRelease(rows, 'android', '0.2.9')).toEqual({
    version: '0.2.10', available: true, page: openMoReleasePage + '/tag/openmo-mobile-v0.2.10',
  });
  expect(selectOpenMoRelease(rows, 'ios', '0.2.11')).toMatchObject({ version: '0.2.11', available: false });
  expect(selectOpenMoRelease([release('0.2.8', 'ios')], 'ios', '0.2.9')?.available).toBe(false);
});

it('rejects mismatched repositories, test builds, missing uploads and invalid tags', () => {
  for (const change of [{ state: 'new' }, { size: 0 }, { name: 'OpenMo-2.0.0-android-test.apk' },
    { browser_download_url: 'https://example.org/other.apk' }]) {
    const row = release('2.0.0');
    Object.assign(row.assets[0]!, change);
    expect(selectOpenMoRelease([row], 'android', '0.1.0')).toBeNull();
  }
  expect(selectOpenMoRelease([null, {}, release('02.2.1'), release('1.0.0', 'android', 'openmo-ios-v1.0.0')],
    'android', '0.2.0')).toBeNull();
});

it('queries only the public releases API and follows pagination without session credentials', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(Array(30).fill({ tag_name: 'v0.2.13' })))
    .mockResolvedValueOnce(Response.json([release('0.2.9')]));
  vi.stubGlobal('fetch', request);
  expect((await checkOpenMoRelease('android', '0.2.8', new AbortController())).available).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  for (const [i, [url, opts]] of request.mock.calls.entries()) {
    expect(url).toBe('https://api.github.com/repos/heiyuan0801/cindy/releases?per_page=30&page=' + (i + 1));
    expect(opts).toMatchObject({ credentials: 'omit', redirect: 'error' });
    expect(new Headers(opts?.headers).has('authorization')).toBe(false);
  }
});

it('distinguishes a rate limit or empty catalog from an up-to-date response', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('', { status: 403 }))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal('fetch', request);
  for (let i = 0; i < 2; i++) await expect(checkOpenMoRelease('ios', '0.2.9', new AbortController())).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});

it('bounds a stalled check and cleans up the timer', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn<typeof fetch>((_url, init) => new Promise((_ok, fail) => {
    init?.signal?.addEventListener('abort', () => fail(new Error('timeout')));
  })));
  const check = expect(checkOpenMoRelease('ios', '1.0.0', new AbortController())).rejects.toThrow('timeout');
  await vi.advanceTimersByTimeAsync(12000);
  await check;
  expect(vi.getTimerCount()).toBe(0);
});
