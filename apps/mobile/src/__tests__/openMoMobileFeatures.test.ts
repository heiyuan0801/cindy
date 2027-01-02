import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canStartMobileDictation } from '@/session/openMoDictationPrompt';
import { openMoPluginSetup } from '@/plugins/openMoPluginSettings';
import { prepareSettingsHtml } from '@/plugins/pluginSettingsHtml';
import type { ManagedPlugin } from '@/plugins/pluginManagementTypes';
import notifications from '@/notifications/nativeNotifications.android';

const mocks = vi.hoisted(() => ({
  alert: vi.fn(), native: vi.fn(), selected: vi.fn(), setChannel: vi.fn(), permissions: vi.fn(),
}));
vi.mock('react-native', () => ({ Alert: { alert: mocks.alert } }));
vi.mock('@/i18n', () => ({ i18n: { t: (key: string) => key } }));
vi.mock('@/config/openmo', () => ({ openMo: { voice: true }, mobileBrand: 'OpenMo' }));
vi.mock('@/session/mobileTinyAsr', () => ({ getMobileTinyAsr: mocks.native, usingMobileTinyAsr: mocks.selected }));
vi.mock('expo-notifications', () => ({
  setNotificationChannelAsync: mocks.setChannel,
  requestPermissionsAsync: mocks.permissions,
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
}));

describe('OpenMo mobile device setup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selected.mockReturnValue(false);
    mocks.native.mockReturnValue({});
  });

  it('does not begin recording before the user installs and selects an offline language', () => {
    const navigate = vi.fn();
    expect(canStartMobileDictation(navigate)).toBe(false);
    expect(mocks.alert).toHaveBeenCalledWith('settings.tinyAsr.title', 'settings.tinyAsr.setupHint', [
      expect.objectContaining({ style: 'cancel' }), expect.objectContaining({ text: 'settings.tinyAsr.openSettings' }),
    ]);
    expect(navigate).not.toHaveBeenCalled();
    mocks.alert.mock.calls[0]![2][1].onPress();
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/settings/voice');
    mocks.selected.mockReturnValue(true);
    expect(canStartMobileDictation(navigate)).toBe(true);
    expect(mocks.alert).toHaveBeenCalledTimes(1);
  });

  it('asks for a new build if native dictation is missing instead of offering a broken setting', () => {
    mocks.native.mockReturnValue(null);
    expect(canStartMobileDictation()).toBe(false);
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith('settings.tinyAsr.title', 'settings.tinyAsr.nativeMissing');
  });

  it('keeps Android message notifications private and branded', async () => {
    await notifications.requestPermissionsAsync();
    expect(mocks.setChannel).toHaveBeenCalledExactlyOnceWith('chat-messages', {
      name: 'OpenMo', importance: 4, lockscreenVisibility: 0, showBadge: true,
    });
    expect(mocks.permissions).toHaveBeenCalledTimes(1);
  });
});

describe('OpenMo official mobile plugin preferences', () => {
  const plugin: ManagedPlugin = {
    instanceKey: 'search', namespaceState: 'confirmed', enabled: true,
    approval: { state: 'approved', revision: '1' },
    manifest: { schemaVersion: 3, id: 'cindy-web-search', version: '1', name: 'Search' },
  };
  const signed = { ...plugin, trust: { level: 'reviewed', reviewed: true, publisherVerified: true, publisherName: 'OpenMo' } };
  const settings = (row: ManagedPlugin) => prepareSettingsHtml('<head></head><input type="password">', 'bridge.js', openMoPluginSetup(row));

  it('hides hosted search in signed settings and leaves the API key field and bridge intact', () => {
    expect(settings(signed)).toContain('.preference-row:has(#cindy-ai-enabled)');
    expect(settings(signed)).toContain('<input type="password">');
    expect(settings(signed)).toContain('<script src="/bridge.js"></script>');
    expect(settings({ ...plugin, builtin: true, manifest: { ...plugin.manifest, id: 'cindy-art' } })).toContain('#card-title');
  });

  const untrusted: Array<ManagedPlugin & { trust?: typeof signed.trust }> = [
    plugin, { ...signed, enabled: false }, { ...signed, namespace: 'another' },
    { ...signed, namespaceState: 'pending' as const }, { ...signed, approval: { state: 'legacy-unapproved' as const } },
    { ...signed, trust: { ...signed.trust, publisherVerified: false } },
    { ...signed, trust: { ...signed.trust, reviewed: false } },
    { ...signed, trust: { ...signed.trust, publisherName: 'another' } },
    { ...signed, manifest: { ...plugin.manifest, id: 'other' } },
  ];
  it.each(untrusted)('does not alter custom, unapproved or disabled preferences %#', (row) => {
    expect(openMoPluginSetup(row)).toBeUndefined();
    expect(settings(row)).not.toContain('#cindy-ai-enabled');
    expect(settings(row)).not.toContain('#card-title');
  });
});
