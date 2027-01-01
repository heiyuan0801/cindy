import { expect, it, vi } from 'vitest';

const netRequest = vi.hoisted(() => vi.fn());
const showMessageBoxSync = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({
  app: { isPackaged: true },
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

it('starts packaged OpenMo without fetching configuration, including both session realms', async () => {
  vi.stubGlobal('__OPENMO_DESKTOP__', true);
  vi.stubEnv('XDT_ENDPOINTS_CDN', '1');
  vi.stubEnv('XDT_ENDPOINT_MANIFEST_FILE', '/not/a/valid/profile');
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
      expect(loaded.cdnBaseUrl).toMatch(/^https:\/\//);
      expect(loaded.pluginApiBaseUrl).toBe('https://relay.openmo.dev');
      expect(loaded.githubApiBaseUrl).toMatch(/^https:\/\//);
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
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
