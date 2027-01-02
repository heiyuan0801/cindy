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
    chat: false, voice: true, remoteDesktop: false, push: false, agentNet: false,
  } } } },
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

describe('OpenMo mobile build', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps groups disabled with legacy build flags and rejects remote creation before sending', async () => {
    vi.stubEnv('OPENMO_MOBILE', '1');
    vi.stubEnv('OPENMO_CHAT', '1');
    expect(build().extra.openmo.chat).toBe(false);
    const { isMobileRemoteCollectionSupported, invokeRemoteResourceAction } = await import('@/device-link/remoteResources');
    const invoke = vi.fn();
    expect(isMobileRemoteCollectionSupported('teammates')).toBe(true);
    for (const collectionId of ['bot-groups', 'openmo-shared-groups']) {
      expect(isMobileRemoteCollectionSupported(collectionId)).toBe(false);
      await expect(invokeRemoteResourceAction(invoke, { deviceId: 'mac', deviceName: 'Mac' },
        { collectionId, actionId: 'create' })).rejects.toThrow('Unsupported mobile resource collection');
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it('uses the OpenMo mark for the default companion while preserving other presets', async () => {
    const extensions = ['.png', '.webp'].map(ext => [ext, require.extensions[ext]] as const);
    try {
      for (const [ext] of extensions) require.extensions[ext] = (mod, file) => { mod.exports = file; };
      const { companionAvatarAssets, companionAvatarPresets } = await import('@/components/companionAvatarPresets');
      expect(companionAvatarPresets['cindy://avatar/preset/cindy']).toBe(companionAvatarAssets.cindy);
      expect(String(companionAvatarAssets.cindy)).toMatch(/[\\/]openmo[\\/]icon\.png$/);
      for (const id of ['dash', 'lizi']) {
        expect(String(companionAvatarPresets['cindy://avatar/preset/' + id])).toContain(id + '.webp');
      }
      expect(companionAvatarPresets['cindy-media://custom']).toBeUndefined();
    } finally {
      for (const [ext, previous] of extensions) {
        if (previous) require.extensions[ext] = previous;
        else delete require.extensions[ext];
      }
    }
  });

  it('isolates app identity, endpoints and optional native services', () => {
    vi.stubEnv('OPENMO_MOBILE', '1');
    vi.stubEnv('OPENMO_MOBILE_VERSION', '1.2.3');
    vi.stubEnv('OPENMO_MOBILE_BUILD', '42');
    vi.stubEnv('EAS_PROJECT_ID', 'upstream');
    vi.stubEnv('EXPO_PUBLIC_XDT_OTA_SELFHOST', '1');
    vi.stubEnv('EXPO_PUBLIC_CINDY_AUTH_REGION', 'cn');
    vi.stubEnv('OPENMO_VOICE', '0');
    vi.stubEnv('OPENMO_REMOTE_DESKTOP', '0');
    const config = build();
    expect(config).toMatchObject({
      name: 'OpenMo', scheme: 'openmo', version: '1.2.3',
      ios: { bundleIdentifier: 'dev.openmo.mobile', buildNumber: '42' },
      android: { package: 'dev.openmo.mobile', versionCode: 42 },
      updates: { enabled: false, checkAutomatically: 'NEVER' },
    });
    expect(config.extra).toEqual({ router: {}, openmo: {
      origin, relay, agentNet: false, voice: false, push: false, androidPushStream: true, chat: false, remoteDesktop: false, appleSignIn: false,
    } });
    expect(config.plugins).toEqual(expect.arrayContaining([
      './plugins/with-agent-net-native', ['expo-notifications', { enableRemoteNotifications: false }],
    ]));
    expect(config.plugins).not.toContain('./plugins/with-onnxruntime-pod-mirror');
    expect(config.locales.en.ios.NSCameraUsageDescription).toContain('OpenMo');
    vi.stubEnv('OPENMO_VOICE', '');
    expect(build().extra.openmo.voice).toBe(true);
    vi.stubEnv('OPENMO_AGENT_NET', '1');
    expect(config.plugins).not.toContain('./plugins/with-communication-notifications');
    expect(config.plugins).not.toContain('./plugins/with-remote-desktop-presentation');
    vi.stubEnv('OPENMO_PUSH', '1');
    vi.stubEnv('OPENMO_REMOTE_DESKTOP', '1');
    const standard = build();
    expect(standard.extra.openmo).toMatchObject({ push: true, androidPushStream: true });
    expect(standard.plugins).toContainEqual(['expo-notifications', { enableRemoteNotifications: true }]);
    expect(standard.plugins).not.toContain('./plugins/with-communication-notifications');
    expect(standard.plugins).not.toContain('./plugins/with-notification-content');
    vi.stubEnv('OPENMO_IOS_NOTIFICATION_EXTENSIONS', '1');
    expect(build().plugins).toEqual(expect.arrayContaining([
      './plugins/with-communication-notifications', './plugins/with-notification-content', './plugins/with-remote-desktop-presentation',
      ['expo-notifications', { enableRemoteNotifications: true }],
    ]));
    vi.stubEnv('OPENMO_RELAY_ORIGIN', 'https://relay.example.org/');
    expect(build().extra.openmo).toMatchObject({ agentNet: true, push: true, relay });
  });

  it('defaults to one iOS target while keeping the Android share callback', () => {
    vi.stubEnv('OPENMO_MOBILE', '1');
    const config = build();
    expect(config.ios.usesAppleSignIn).toBe(false);
    expect(config.ios.entitlements).toEqual({});
    expect(config.extra.openmo.appleSignIn).toBe(false);
    expect(config.ios.infoPlist.UIBackgroundModes ?? []).not.toContain('remote-notification');
    expect(config.plugins).toContainEqual(['./plugins/with-openmo-ios', { sharing: false, widgets: false }]);
    expect(config.plugins).toContainEqual(['expo-sharing', { ios: { enabled: false } }]);
    for (const plugin of ['expo-apple-authentication', './plugins/with-usage-widgets',
      './plugins/with-incoming-share-files', './plugins/with-notification-content']) {
      expect(config.plugins).not.toContain(plugin);
    }
    expect(JSON.stringify(config.locales)).not.toContain('Cindy');
    expect(JSON.stringify(config.plugins)).not.toContain('Cindy needs');
  });

  it('enables only the selected iOS capabilities and uses explicit distribution entitlements', () => {
    vi.stubEnv('OPENMO_MOBILE', '1');
    vi.stubEnv('OPENMO_APPLE_SIGNIN', '1');
    vi.stubEnv('OPENMO_IOS_WIDGETS', '1');
    vi.stubEnv('OPENMO_IOS_SHARE_EXTENSION', '1');
    const config = build();
    expect(config.ios.usesAppleSignIn).toBe(true);
    expect(config.extra.openmo.appleSignIn).toBe(true);
    expect(config.plugins).toEqual(expect.arrayContaining([
      'expo-apple-authentication', './plugins/with-usage-widgets', './plugins/with-incoming-share-files',
      ['expo-sharing', { ios: expect.objectContaining({ enabled: true, appGroupId: 'group.dev.openmo.mobile' }) }],
    ]));
    vi.stubEnv('OPENMO_PUSH', '1');
    expect(build().ios.entitlements['aps-environment']).toBe('production');
    vi.stubEnv('OPENMO_IOS_APS_ENV', 'development');
    expect(build().ios.entitlements['aps-environment']).toBe('development');
    vi.stubEnv('OPENMO_IOS_APS_ENV', 'staging');
    expect(() => build()).toThrow('OPENMO_IOS_APS_ENV');
    vi.stubEnv('OPENMO_PUSH', '0');
    expect(build().ios.entitlements).toEqual({});
  });

  it.each(['android', 'ios'])('enables the remote desktop viewer in %s builds and honors a disabled build', os => {
    vi.stubEnv('EXPO_OS', os);
    vi.stubEnv('OPENMO_MOBILE', '1');
    vi.stubEnv('OPENMO_PUSH', '0');
    for (const value of ['', '1', '0']) {
      vi.stubEnv('OPENMO_REMOTE_DESKTOP', value);
      const config = build();
      expect(config.extra.openmo.remoteDesktop).toBe(value !== '0');
      expect(config.plugins.includes('./plugins/with-remote-desktop-presentation')).toBe(value !== '0');
      expect(config.android.blockedPermissions).toEqual(expect.arrayContaining([
        'android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.READ_MEDIA_IMAGES',
      ]));
      expect(config.extra.openmo.chat).toBe(false);
      expect(config.extra.openmo.push).toBe(false);
    }
    vi.stubEnv('OPENMO_REMOTE_DESKTOP', 'yes');
    expect(() => build()).toThrow('OPENMO_REMOTE_DESKTOP');
  });

  it('rejects notification extensions without push', () => {
    vi.stubEnv('OPENMO_MOBILE', '1');
    vi.stubEnv('OPENMO_PUSH', '0');
    vi.stubEnv('OPENMO_IOS_NOTIFICATION_EXTENSIONS', '1');
    expect(() => build()).toThrow('requires OPENMO_PUSH=1');
  });

  it.each(['OPENMO_APPLE_SIGNIN', 'OPENMO_IOS_WIDGETS', 'OPENMO_IOS_SHARE_EXTENSION', 'OPENMO_IOS_NOTIFICATION_EXTENSIONS'])(
    'rejects malformed capability %s', key => {
      vi.stubEnv('OPENMO_MOBILE', '1');
      vi.stubEnv(key, 'true');
      expect(() => build()).toThrow(key);
    },
  );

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
    expect(env.VOICE_API_BASE_URL).toBe('');
    expect(env.OAUTH_BROKER_API_BASE_URL).toBe('');
    expect((await import('@/settings/betaPreviewHint')).resolveMobileDownloadPageUrl()).toBe(origin + '/download');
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
      chatApiBaseUrl: '', voiceApiBaseUrl: '', oauthBrokerApiBaseUrl: '', mobileUpdateBaseUrl: '', agentNetApiBaseUrl: '',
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
    intents.receiveRelayJoinIntent(link.replace('relay.openmo.dev', 'private.example.org'));
    expect(intents.getPendingRelayJoinIntent()?.link?.baseUrl).toBe('https://private.example.org');
    expect(routes.getActiveSelfHostedRelay()).toBeNull();
    for (const target of ['openmo.dev', 'device-link.cindy.app', 'device-link.cindy.com.cn']) {
      intents.receiveRelayJoinIntent(link.replace('relay.openmo.dev', target));
      expect(intents.getPendingRelayJoinIntent()?.link).toBeNull();
    }
    intents.clearRelayJoinIntent();
    expect(routes.selfHostedRelayAuthorizationFor(origin)).toBeNull();
    expect(routes.isSelfHostedRelayBaseUrl(relay)).toBe(true);
    expect(routes.selfHostedRelayAuthorizationFor('https://device-link.cindy.app')).toEqual({ kind: 'blocked' });
    expect(routes.selfHostedRelayAuthorizationFor(relay)).toEqual({ kind: 'blocked' });
    routes.setActiveSelfHostedRelay({ relayId: 'fixture', name: 'fixture', baseUrl: relay, credential: 'fixture', signing: null });
    expect(routes.selfHostedRelayAuthorizationFor(relay)).toEqual({ kind: 'relay', credential: 'fixture' });
    const custom = 'https://private.example.org';
    const env = await import('@/config/env');
    expect(routes.selfHostedRelayAuthorizationFor(custom)).toEqual({ kind: 'blocked' });
    routes.setActiveSelfHostedRelay({ relayId: 'private', name: 'Custom', baseUrl: custom, credential: 'private', signing: null });
    expect(env.deviceLinkWsUrl()).toBe('wss://private.example.org/api/device-link/ws');
    expect(routes.selfHostedRelayAuthorizationFor(custom)).toEqual({ kind: 'relay', credential: 'private' });
    expect(routes.selfHostedRelayAuthorizationFor(relay)).toEqual({ kind: 'blocked' });
    expect(routes.selfHostedRelayAuthorizationFor(origin)).toBeNull();
    routes.setActiveSelfHostedRelay(null);
    expect(env.deviceLinkWsUrl()).toBe('wss://relay.openmo.dev/api/device-link/ws');
    expect(routes.selfHostedRelayAuthorizationFor(custom)).toEqual({ kind: 'blocked' });
    expect(routes.selfHostedRelayAuthorizationFor(relay)).toEqual({ kind: 'blocked' });
  });
});
