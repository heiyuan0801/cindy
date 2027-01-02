import { expect, it, vi } from 'vitest';

const appState = vi.hoisted(() => ({ isPackaged: true }));
const netRequest = vi.hoisted(() => vi.fn());
const showMessageBoxSync = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  app: appState,
  dialog: { showMessageBoxSync },
  net: { request: netRequest },
  clipboard: {},
  ipcMain: {},
  netLog: {},
}));
vi.mock('../logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  getLogDir: vi.fn(),
}));

it.each([true, false])('starts OpenMo without fetching configuration in either realm, packaged=%s', async packaged => {
  appState.isPackaged = packaged;
  vi.stubGlobal('__OPENMO_DESKTOP__', true);
  vi.stubEnv('VITE_CINDY_AUTH_REGION', 'dev');
  vi.stubEnv('XDT_ENDPOINTS_CDN', '1');
  vi.stubEnv('XDT_ENDPOINT_MANIFEST_FILE', packaged ? '/not/a/valid/profile' : undefined);
  try {
    const service = await import('../clientEndpointsService');
    await expect(service.initClientEndpoints()).resolves.toBe(true);
    expect(service.isUsingCachedClientEndpoints()).toBe(false);
    expect(service.getBuildClientEndpoint('websiteUrl')).toBe('https://openmo.dev');
    expect(service.getClientEndpointRealmConfig()).toMatchObject({
      crossRealmOrgLoginEnabled: false,
      realmManifestBaseUrls: { cn: '', global: '' },
    });
    expect(service.isCloudInstanceServiceConfigured()).toBe(false);
    for (const region of ['global', 'cn'] as const) {
      const loaded = await service.loadClientEndpointsForRealm(region, 'read-only');
      expect(loaded).toEqual(service.getResolvedClientEndpoints());
      expect(Object.keys(loaded)).toHaveLength(27);
      expect(Object.isFrozen(loaded)).toBe(true);
      expect(Object.fromEntries(Object.entries(loaded).filter(([, url]) => url !== ''))).toEqual({
        websiteUrl: 'https://openmo.dev',
        deviceLinkApiBaseUrl: 'https://relay.openmo.dev',
        pluginApiBaseUrl: 'https://relay.openmo.dev',
        cdnBaseUrl: 'https://relay.openmo.dev/cdn',
        cindySkillHubApiBaseUrl: 'https://relay.openmo.dev',
      });
      expect(loaded.githubApiBaseUrl).toBe('');
      expect(loaded.chatApiBaseUrl).toBe('');
      service.activateClientEndpointRealm(region);
      expect(service.getClientEndpoint('chatApiBaseUrl')).toBe('');
      expect(service.getBuildClientEndpoint('chatApiBaseUrl')).toBe('');
      const { getDesktopChatServerEndpoint } = await import('../maker-ipc/chatServerEndpoint.desktop');
      expect(getDesktopChatServerEndpoint()).toBe('');
      expect(service.getClientEndpoint('websiteUrl')).toBe('https://openmo.dev');
      expect(service.getClientEndpoint('deviceLinkApiBaseUrl')).toBe('https://relay.openmo.dev');
      expect(service.getClientEndpoint('pluginApiBaseUrl')).toBe('https://relay.openmo.dev');
      expect(service.getBuildClientEndpoint('pluginApiBaseUrl')).toBe('https://relay.openmo.dev');
    }
    expect(netRequest).not.toHaveBeenCalled();
    expect(showMessageBoxSync).not.toHaveBeenCalled();
  } finally {
    appState.isPackaged = true;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
