import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openMoMirrorUrl, pinnedOpenMoEngines } from '../openmoEngines';

const request = vi.hoisted(() => vi.fn());
const getEndpoint = vi.hoisted(() => vi.fn(() => 'https://assets.example.test'));
vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.2.2' }, net: { request } }));
vi.mock('../clientEndpointsService', () => ({ getClientEndpoint: getEndpoint }));
vi.mock('../canaryFlagStore', () => ({ read: () => true }));
vi.mock('../updateChannelStore', () => ({ isBetaChannelEnabled: () => true }));
vi.mock('../arm64Translation', () => ({ isRunningUnderArm64Translation: () => false }));
vi.mock('../logger', () => ({ createLogger: () => ({ info: vi.fn() }) }));

describe('OpenMo engine delivery', () => {
  beforeEach(() => {
    vi.stubGlobal('__OPENMO_DESKTOP__', true);
    vi.stubGlobal('process', { ...process, platform: 'darwin', arch: 'arm64' });
    vi.stubEnv('XDT_CDN_BASE_URL', 'https://untrusted.example');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('accepts only clean OpenMo HTTPS paths for a build-time mirror', () => {
    expect(openMoMirrorUrl()).toBeNull();
    expect(openMoMirrorUrl('https://openmo.dev/engines/')).toBe('https://openmo.dev/engines');
    expect(openMoMirrorUrl('https://assets.openmo.dev/mac/v1')).toBe('https://assets.openmo.dev/mac/v1');
    for (const value of ['https://openmo.dev.evil.example', 'http://openmo.dev', 'https://otheropenmo.dev',
      'https://openmo.dev:444', 'https://a@openmo.dev', 'https://openmo.dev/a/../b', 'https://openmo.dev/a%2fb',
      'https://openmo.dev/a?token=foo', 'https://openmo.dev/#fragment']) {
      expect(() => openMoMirrorUrl(value)).toThrow();
    }
  });

  it.each(['darwin-arm64', 'darwin-x64'])('pins each engine archive independently on %s', platform => {
    const pins = pinnedOpenMoEngines(platform)!;
    expect(Object.keys(pins).sort()).toEqual(['claudeCode', 'codex', 'codexPackage', 'pi']);
    for (const asset of Object.values(pins)) {
      expect(asset.file).toContain('/' + asset.version + '/' + platform + '/');
      expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(asset.size).toBeGreaterThan(0);
    }
    expect(pinnedOpenMoEngines('linux-x64')).toBeNull();
  });

  it('does not accept remote engine metadata or expose an app installer in the engine manifest', async () => {
    const service = await import('../manifestService');
    service.clearCachedManifest();
    expect(await service.fetchManifest(100, AbortSignal.abort())).toBeNull();
    expect(service.getCachedManifest()).toBeNull();
    const first = await service.fetchManifest();
    expect(first?.app).toEqual({ version: '0.2.2' });
    expect(first?.pi?.version).toBe(pinnedOpenMoEngines('darwin-arm64')?.pi.version);
    expect(service.getCachedManifest()).toEqual(first);
    first!.pi!.file = 'changed';
    expect((await service.fetchManifest())?.pi?.file).not.toBe('changed');
    expect(request).not.toHaveBeenCalled();
    expect(service.getBaseUrl()).toBe('https://assets.example.test');
    vi.stubGlobal('__OPENMO_ENGINE_MIRROR__', 'https://download.openmo.dev/engines');
    expect(service.getBaseUrl()).toBe('https://download.openmo.dev/engines');
  });
});
