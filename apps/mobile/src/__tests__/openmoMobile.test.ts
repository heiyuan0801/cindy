import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRelayJoinLink } from '@cindy/device-link';

const require = createRequire(import.meta.url);
const build = require('../../app.config.js');
const relay = 'https://relay.openmo.dev';
const origin = 'https://openmo.dev';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { openmo: {
    origin: 'https://openmo.dev', relay: 'https://relay.openmo.dev',
    chat: false, voice: false, remoteDesktop: false, push: false, agentNet: false,
  } } } },
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

describe('OpenMo mobile build', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('isolates app identity, endpoints and optional native services', () => {
    vi.stubEnv('OPENMO_MOBILE', '1');
    vi.stubEnv('OPENMO_MOBILE_VERSION', '1.2.3');
    vi.stubEnv('OPENMO_MOBILE_BUILD', '42');
    vi.stubEnv('EAS_PROJECT_ID', 'upstream');
    vi.stubEnv('EXPO_PUBLIC_XDT_OTA_SELFHOST', '1');
    vi.stubEnv('EXPO_PUBLIC_CINDY_AUTH_REGION', 'cn');
    const config = build();
    expect(config).toMatchObject({
      name: 'OpenMo', scheme: 'openmo', version: '1.2.3',
      ios: { bundleIdentifier: 'dev.openmo.mobile', buildNumber: '42' },
      android: { package: 'dev.openmo.mobile', versionCode: 42 },
      updates: { enabled: false, checkAutomatically: 'NEVER' },
    });
    expect(config.extra).toEqual({ router: {}, openmo: {
      origin, relay, agentNet: false, voice: false, push: false, chat: false, remoteDesktop: false,
    } });
    expect(config.plugins).toEqual(expect.arrayContaining([
      './plugins/with-agent-net-native', ['expo-notifications', { enableRemoteNotifications: false }],
    ]));
    expect(config.plugins).not.toContain('./plugins/with-onnxruntime-pod-mirror');
    expect(config.locales.en.ios.NSCameraUsageDescription).toContain('OpenMo');
    vi.stubEnv('OPENMO_AGENT_NET', '1');
    expect(config.plugins).not.toContain('./plugins/with-communication-notifications');
    expect(config.plugins).not.toContain('./plugins/with-remote-desktop-presentation');
    vi.stubEnv('OPENMO_PUSH', '1');
    vi.stubEnv('OPENMO_REMOTE_DESKTOP', '1');
    expect(build().plugins).toEqual(expect.arrayContaining([
      './plugins/with-communication-notifications', './plugins/with-remote-desktop-presentation',
      ['expo-notifications', { enableRemoteNotifications: true }],
    ]));
    vi.stubEnv('OPENMO_RELAY_ORIGIN', 'https://relay.example.org/');
    expect(build().extra.openmo).toMatchObject({ agentNet: true, push: true, relay: 'https://relay.example.org' });
  });

  it.each(['https://openmo.dev', 'https://device-link.cindy.app', 'https://device-link.cindy.com.cn',
    'http://relay.example.org', 'https://relay.example.org/api', 'https://user@relay.example.org'])(
    'rejects an unsafe relay origin %s', value => {
      vi.stubEnv('OPENMO_MOBILE', '1');
      vi.stubEnv('OPENMO_RELAY_ORIGIN', value);
      expect(() => build()).toThrow('OPENMO_RELAY_ORIGIN');
    },
  );

  it('ignores ambient URLs, CDN discovery, realm refresh and upstream OTA', async () => {
    vi.stubEnv('EXPO_PUBLIC_CINDY_AUTH_BASE_URL', 'https://auth.cindy.app');
    vi.stubEnv('EXPO_PUBLIC_XDT_OTA_SELFHOST', '1');
    vi.stubEnv('EXPO_PUBLIC_CINDY_AUTH_REGION', 'dev');
    vi.stubEnv('EXPO_PUBLIC_OPENMO_MOBILE', '1');
    const env = await import('@/config/env');
    const { runStartupEndpointResolve } = await import('@/config/clientEndpointStartup');
    const fetchManifest = vi.fn();
    expect(await runStartupEndpointResolve({ fetchManifest })).toEqual({ ok: true, source: 'bundled' });
    expect(fetchManifest).not.toHaveBeenCalled();
    env.applyResolvedClientEndpoints({ authApiBaseUrl: 'https://auth.cindy.app', deviceLinkApiBaseUrl: 'https://bad.invalid' });
    expect(env.AUTH_API_BASE_URL).toBe(origin);
    expect(env.resolveDeviceLinkApiBaseUrl('https://device-link.cindy.app')).toBe(relay);
    expect((await import('@/config/devServerEnvironment')).DEV_SERVER_ENVIRONMENT_SWITCH_ENABLED).toBe(false);
    expect((await import('@/session/sessionLinks')).buildMobileSessionDeepLink('id')).toBe('openmo://session/id');
    expect(env.MOBILE_REDIRECT_URL).toBe('openmo://auth');
    expect(env.deviceLinkWsUrl()).toBe('wss://relay.openmo.dev/api/device-link/ws');
    expect(env.ENDPOINT_MANIFEST_BASE_URL).toBe('');
    expect(env.ENDPOINT_MANIFEST_PEER_BASE_URL).toBe('');
    expect(env.IS_OTA_SELFHOST).toBe(false);
    expect(env.OTA_SERVER_BASE_URL).toBe('');
    expect(env.getMobileEndpointRealmConfig().crossRealmOrgLoginEnabled).toBe(false);
    expect(await env.loadMobileEndpointsForRealm('global', { refresh: true })).toMatchObject({
      websiteUrl: origin, modelAccessApiBaseUrl: origin, authApiBaseUrl: origin, deviceLinkApiBaseUrl: relay,
      chatApiBaseUrl: '', voiceApiBaseUrl: '', mobileUpdateBaseUrl: '', agentNetApiBaseUrl: '',
    });
    await expect(env.loadMobileEndpointsForRealm('cn')).rejects.toThrow();
    expect(() => env.setDeviceLinkApiBaseOverride('https://bad.invalid')).toThrow('UNTRUSTED_RELAY');
  });

  it('pins invitation and authorization to the selected relay before and after pairing', async () => {
    const intents = await import('@/device-link/relayJoinIntent');
    const routes = await import('@/device-link/selfHostedRelayRouting');
    const link = buildRelayJoinLink({ app: 'openmo', baseUrl: relay, code: 'A'.repeat(43),
      ownerPublicKey: 'Q'.repeat(43), pairSecret: 'C'.repeat(43) });
    expect(intents.receiveRelayJoinIntent(link)).toBe(true);
    expect(intents.getPendingRelayJoinIntent()?.link?.baseUrl).toBe(relay);
    intents.receiveRelayJoinIntent(link.replace('relay.openmo.dev', 'other.invalid'));
    expect(intents.getPendingRelayJoinIntent()?.link).toBeNull();
    intents.clearRelayJoinIntent();
    expect(routes.selfHostedRelayAuthorizationFor(origin)).toBeNull();
    expect(routes.isSelfHostedRelayBaseUrl(relay)).toBe(true);
    expect(routes.selfHostedRelayAuthorizationFor('https://device-link.cindy.app')).toEqual({ kind: 'blocked' });
    expect(routes.selfHostedRelayAuthorizationFor(relay)).toEqual({ kind: 'blocked' });
    routes.setActiveSelfHostedRelay({ relayId: 'fixture', name: 'fixture', baseUrl: relay, credential: 'fixture', signing: null });
    expect(routes.selfHostedRelayAuthorizationFor(relay)).toEqual({ kind: 'relay', credential: 'fixture' });
    routes.setActiveSelfHostedRelay(null);
    expect(routes.selfHostedRelayAuthorizationFor(relay)).toEqual({ kind: 'blocked' });
  });
});
