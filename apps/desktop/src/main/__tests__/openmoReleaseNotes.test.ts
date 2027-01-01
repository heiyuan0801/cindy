import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  notes: vi.fn(),
  versions: vi.fn(),
  cdn: vi.fn(),
  request: vi.fn(),
  download: vi.fn(),
}));
vi.mock('electron', () => ({ net: { request: api.request } }));
vi.mock('../manifestService', () => ({ getBaseUrl: api.cdn, getPlatformKey: () => 'darwin-arm64' }));
vi.mock('../openmoUpdate', () => ({ openMoReleaseNotes: api.notes, openMoReleaseVersions: api.versions }));
vi.mock('../downloader/http', () => ({ requestResponse: api.download }));
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));

describe('OpenMo stable update channel', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('__OPENMO_DESKTOP__', true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    expect(api.cdn).not.toHaveBeenCalled();
    expect(api.request).not.toHaveBeenCalled();
    expect(api.download).not.toHaveBeenCalled();
  });

  it('disables beta capabilities and both ways of reading upstream recovery assets', async () => {
    const { supportsBetaUpdateChannel } = await import('../../shared/updateChannelCapability');
    const { stageBetaRelease, verifyBetaRelease } = await import('../betaRelease');
    for (const platform of ['darwin', 'win32', 'linux']) {
      for (const arch of ['arm64', 'x64']) expect(supportsBetaUpdateChannel(platform, arch)).toBe(false);
    }
    await expect(stageBetaRelease('unused')).rejects.toThrow('release_unsupported');
    await expect(verifyBetaRelease({
      version: '1.2.3', url: '', file: '', size: 0, schema: 1, sha256: '',
    })).rejects.toThrow('release_unsupported');
  });

  it('identifies the GitHub release body and reuses successful requests', async () => {
    const { fetchReleaseNotes } = await import('../releaseNotesService');
    const body = 'OpenMo 更新\n<img src="https://example.invalid/a.png">';
    api.notes.mockResolvedValue({ body, date: '2026-12-02' });
    const [a, b] = await Promise.all([fetchReleaseNotes('1.5.0'), fetchReleaseNotes('1.5.0')]);
    expect(a).toEqual({
      version: '1.5.0',
      date: '2026-12-02',
      topics: [{ id: 'openmo-github-release', title: 'OpenMo', text: body }],
    });
    expect(b).toBe(a);
    expect(await fetchReleaseNotes('1.5.0')).toBe(a);
    expect(api.notes).toHaveBeenCalledExactlyOnceWith('1.5.0');
  });

  it('ignores non-stable versions, sorts historical versions numerically and removes duplicates', async () => {
    const { fetchReleaseNotesIndex, fetchReleaseNotes } = await import('../releaseNotesService');
    const invalid = ['0.0.0', '1.2.3-beta.1', 'v0.2.1', '2.0.0+build', '../release', 'wrong'];
    api.versions.mockResolvedValue(['1.10.1', ...invalid, '1.2.1', '1.10.1', '0.9.0']);
    expect(await fetchReleaseNotesIndex()).toEqual(['0.9.0', '1.2.1', '1.10.1']);
    for (const version of invalid) expect(await fetchReleaseNotes(version)).toBeNull();
    expect(api.notes).not.toHaveBeenCalled();
  });

  it('retries the repository after a transient failure or empty notes without falling back to the CDN', async () => {
    // reset-modules: simulate a cold launch without the previous release index in memory
    vi.resetModules();
    const { fetchReleaseNotesIndex, fetchReleaseNotes } = await import('../releaseNotesService');
    api.versions.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(['1.0.0']);
    api.notes.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ body: '  ', date: '2026-12-02' })
      .mockResolvedValueOnce({ body: 'Stable', date: '2026-12-02' });
    expect(await fetchReleaseNotesIndex()).toBeNull();
    expect(await fetchReleaseNotesIndex()).toEqual(['1.0.0']);
    expect(await fetchReleaseNotes('1.0.0')).toBeNull();
    expect(await fetchReleaseNotes('1.0.0')).toBeNull();
    expect((await fetchReleaseNotes('1.0.0'))?.topics?.[0]?.text).toBe('Stable');
  });
});
