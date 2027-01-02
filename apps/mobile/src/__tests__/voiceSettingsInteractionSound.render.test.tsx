// @vitest-environment jsdom
import React, { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DL_VOICE_CALL_CHANNEL } from '@cindy/device-link';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetMobileVoiceInteractionSoundCacheForTests,
  clearAllMobileVoiceInteractionSounds,
  hydrateMobileVoiceInteractionSounds,
  readCachedMobileVoiceInteractionSound,
  resolveMobileVoiceInteractionSound,
  setMobileVoiceInteractionSoundAccountScope,
} from '@/session/mobileVoiceInteractionSoundStore';
import type { VoiceChoiceSheetContent } from '@/voice-call/VoiceChoiceSheet';
import { resetVoiceSettingsStore } from '@/voice-call/voiceSettingsStore';
import VoiceSettingsScreen from '../../app/settings/voice';

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  openLink: vi.fn(async () => undefined),
  generation: 1,
  calls: true,
  openMo: false,
  speakerFilter: { supported: false },
  storage: new Map<string, string>(),
  devices: ['A', 'B'].map((deviceId) => ({ deviceId, name: deviceId, online: true })),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => { h.storage.set(key, value); },
    removeItem: async (key: string) => { h.storage.delete(key); },
  },
}));
vi.mock('@/config/serviceAvailability', () => ({
  get voiceCallsEnabled() { return h.calls; },
}));
vi.mock('@/config/openmo', () => ({
  get openMo() { return h.openMo ? { voice: h.calls } : undefined; },
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ deviceId: 'A' }),
  useRouter: () => ({}),
}));
vi.mock('react-native', () => ({
  ActivityIndicator: () => <i data-testid="loading" />,
  Alert: { alert: vi.fn() },
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  Pressable: ({ children, onPress, disabled, testID }: {
    children: ReactNode; onPress: () => void; disabled?: boolean; testID?: string;
  }) => <button onClick={onPress} disabled={disabled} data-testid={testID}>{children}</button>,
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/auth/authOwnerGeneration', () => ({ subscribeMobileAuthOwner: () => () => undefined }));
vi.mock('@/device-link/selfHostedRelayRouting', () => ({
  subscribeSelfHostedRelayRoute: () => () => undefined,
}));
vi.mock('@/platform/chrome', () => ({
  NativePullDownMenu: ({ children }: { children: ReactNode }) => children,
  usesNativePullDownMenu: () => false,
}));
vi.mock('@/components/ErrorNotice', () => ({
  ErrorNotice: ({ message, description, actions }: {
    message: string; description?: string; actions?: ReactNode;
  }) => <div>{message}{description}{actions}</div>,
  ErrorNoticeAction: ({ disabled, label, onPress, testID }: {
    disabled: boolean; label: string; onPress(): void; testID: string;
  }) => <button disabled={disabled} onClick={onPress} data-testid={testID}>{label}</button>,
}));
vi.mock('@/voice-call/VoiceChoiceSheet', () => ({
  VoiceChoiceSheet: ({ content, visible, onClose }: {
    content: VoiceChoiceSheetContent | null; visible: boolean; onClose(): void;
  }) => <>{visible && content?.sections.flatMap((section) => section.choices).map((choice) => (
    <button data-testid={`settings.voice.option.${choice.id}`} key={choice.id}
      onClick={() => { content.onSelect(choice.id); onClose(); }}>{choice.title}</button>
  ))}{visible && <p data-testid="footer">{content?.footer}</p>}</>,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string, params?: { device?: string }) => [key, params?.device].filter(Boolean).join(' '),
}) }));
vi.mock('@cindy/maker-shared', () => ({ resolveCindyRealtimePerMinuteRange: () => null }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ accountGeneration: h.generation }) }));
vi.mock('@/config/env', () => ({ getActiveMobileSessionRealm: () => 'global' }));
vi.mock('@/components/AppText', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  TextInput: () => null,
}));
vi.mock('@/device-link/useDeviceLinkActions', () => ({
  useDeviceLinkActions: () => ({ invoke: h.invoke, openLink: h.openLink }),
}));
vi.mock('@/session/mobileSpeakerFilter', () => ({
  getMobileSpeakerFilterSnapshot: () => h.speakerFilter,
  hydrateMobileSpeakerFilter: async () => undefined,
  subscribeMobileSpeakerFilter: () => () => undefined,
}));
vi.mock('@/session/mobileVoiceDictionaryCache', () => ({
  hydrateAllCachedMobileVoiceDictionaries: async () => [],
  readCachedMobileVoiceDictionarySnapshot: () => [],
  subscribeMobileVoiceDictionaryCache: () => () => undefined,
}));
vi.mock('@/session/mobileVoiceDictionaryView', () => ({
  buildMobileVoiceDictionaryEntryViews: () => [],
}));
vi.mock('@/session/settingsDeviceDirectory', () => ({
  useSettingsDeviceDirectory: () => ({ desktopDevices: h.devices }),
}));
vi.mock('@/session/SettingsGroupRows', () => ({
  ActionInfoRow: ({ testID }: { testID?: string }) => <button data-testid={testID} />,
  ChoicePickerRow: ({ disabled, onPress, testID }: { disabled: boolean; onPress(): void; testID: string }) =>
    <button disabled={disabled} data-testid={testID} onClick={onPress} />,
  SettingsGroup: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  SettingsSwitchRow: ({ value, onValueChange, disabled, testID }: {
    value: boolean; onValueChange: (value: boolean) => void; disabled: boolean; testID: string;
  }) => <button role="switch" aria-checked={value} onClick={() => onValueChange(!value)}
    disabled={disabled} data-testid={testID} />,
}));
vi.mock('@/theme', () => ({
  useTheme: () => ({ colors: {} }), useThemedStyles: () => ({}),
  fontWeight: {}, iconSize: {}, iconStroke: {}, radius: {}, spacing: {}, textStyles: {},
}));
vi.mock('@/settings/SettingsSubpage', () => ({
  SettingsSubpage: ({ children, overlays }: { children: ReactNode; overlays: ReactNode }) =>
    <div>{children}{overlays}</div>,
}));

const settings = (enabled: boolean) => ({
  models: [], globalMode: 'speech', playInteractionSound: enabled,
});
const storageKey = 'xdt.mobileVoiceInteractionSound.v1.scope.first';

function deferred() {
  let resolve!: (value: ReturnType<typeof settings>) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<ReturnType<typeof settings>>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

let root: Root | null;
let host: HTMLDivElement;

async function click(id: string) {
  await act(async () => {
    const button = host.querySelector<HTMLButtonElement>(`[data-testid="settings.voice.${id}"]`);
    expect(button?.disabled).toBe(false);
    button?.click();
  });
}

async function selectComputer(id: string) {
  await click('host');
  await click(`option.${id}`);
}

function soundSwitch() {
  return host.querySelector<HTMLButtonElement>('[data-testid="settings.voice.interactionSoundRow"]');
}

async function unmount() {
  await act(async () => root?.unmount());
  root = null;
}

async function renderSettings() {
  await act(async () => root?.render(<VoiceSettingsScreen />));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  h.storage.clear();
  h.generation = 1;
  h.openMo = false;
  h.devices.forEach((device) => { device.online = true; });
  resetVoiceSettingsStore();
  __resetMobileVoiceInteractionSoundCacheForTests();
  setMobileVoiceInteractionSoundAccountScope('first');
  h.invoke.mockReset().mockResolvedValue(settings(true));
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

describe('voice model setup', () => {
  const recheck = () => host.querySelector<HTMLButtonElement>('[data-testid="settings.voice.recheckModels"]');

  it('keeps the original model picker outside OpenMo', async () => {
    await renderSettings();
    await click('speech.model');
    expect(host.querySelector('[data-testid="footer"]')?.textContent).toBe('settings.voice.moreModelsHint A');
    expect(recheck()).toBeNull();
  });

  it('shows the same setup instructions in the picker only after a successful empty read', async () => {
    h.openMo = true;
    const read = deferred();
    h.invoke.mockReturnValueOnce(read.promise);
    await renderSettings();
    expect(host.querySelector('[data-testid="loading"]')).not.toBeNull();
    expect(recheck()).toBeNull();
    await act(async () => read.resolve(settings(true)));
    expect(host.textContent).toContain('settings.voice.openMoSetupHint A');
    expect(recheck()?.disabled).toBe(false);
    await click('speech.model');
    expect(host.textContent).toContain('message.voiceCall.settings.followDefault');
    expect(host.querySelector('[data-testid="footer"]')?.textContent).toBe('settings.voice.openMoSetupHint A');
    h.devices.forEach((device) => { device.online = false; });
    await renderSettings();
    expect(host.textContent).toContain('message.voiceCall.settings.offline A');
    expect(host.textContent).not.toContain('settings.voice.openMoSetupHint');
    expect(recheck()).toBeNull();
    expect(h.invoke).toHaveBeenCalledOnce();
  });

  it('locks the recheck action during reload and gives the read error priority over cached setup', async () => {
    h.openMo = true;
    await renderSettings();
    const read = deferred();
    h.invoke.mockReturnValueOnce(read.promise);
    await click('recheckModels');
    expect(recheck()?.disabled).toBe(true);
    expect(recheck()?.textContent).toBe('settings.voice.checkingModels');
    await act(async () => read.reject(new Error('offline')));
    expect(host.textContent).toContain('message.voiceCall.settings.loadFailed');
    expect(recheck()).toBeNull();
    await click('retry');
    expect(recheck()?.disabled).toBe(false);
  });

  it.each([
    {
      picker: 'realtime.model', name: 'My realtime',
      configured: {
        globalMode: 'realtime',
        models: [{ id: 'live', providerId: 'custom', name: 'My realtime', protocol: 'openai-realtime' }],
      },
    },
    {
      picker: 'speech.model', name: 'My speech',
      configured: { speechModels: [{ id: 'tts', providerId: 'custom', name: 'My speech', protocol: 'elevenlabs' }] },
    },
  ])('rechecks the selected computer and keeps $picker choices available', async ({ picker, name, configured }) => {
    h.openMo = true;
    await renderSettings();
    await selectComputer('B');
    expect(host.textContent).toContain('settings.voice.openMoSetupHint B');
    h.invoke.mockResolvedValueOnce({ ...settings(true), ...configured });
    await click('recheckModels');
    expect(h.invoke).toHaveBeenLastCalledWith('B', DL_VOICE_CALL_CHANNEL, [{ op: 'get-settings' }]);
    expect(recheck()).toBeNull();
    await click(picker);
    expect(host.textContent).not.toContain('settings.voice.openMoSetupHint');
    expect(host.textContent).toContain('message.voiceCall.settings.followDefault');
    expect(host.textContent).toContain(name);
  });
});

describe('voice settings interaction sound', () => {
  beforeEach(renderSettings);

  it('keeps the local dictionary without any voice channel traffic when calls are disabled', async () => {
    await unmount();
    h.calls = false;
    h.invoke.mockClear();
    h.openLink.mockClear();
    resetVoiceSettingsStore();
    try {
      root = createRoot(host);
      await act(async () => root?.render(<VoiceSettingsScreen />));
      expect(host.querySelector('[data-testid="settings.voice.dictionaryRow"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="settings.voice.host"]')).toBeNull();
      expect(soundSwitch()).toBeNull();
      expect(h.invoke).not.toHaveBeenCalled();
      expect(h.openLink).not.toHaveBeenCalled();
    } finally {
      h.calls = true;
    }
  });

  it.each(['switch', 'unmount'] as const)('retains the original computer save after %s', async (exit) => {
    const save = deferred();
    const otherSave = deferred();
    h.invoke.mockReturnValueOnce(save.promise);
    await click('interactionSoundRow');
    expect(h.invoke).toHaveBeenLastCalledWith('A', DL_VOICE_CALL_CHANNEL, [
      { op: 'set-settings', scope: 'global', playInteractionSound: false },
    ]);
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('false');
    if (exit === 'switch') {
      await selectComputer('B');
      expect(soundSwitch()?.getAttribute('aria-checked')).toBe('true');
      h.invoke.mockReturnValueOnce(otherSave.promise);
      await click('interactionSoundRow');
      expect(h.invoke).toHaveBeenLastCalledWith('B', DL_VOICE_CALL_CHANNEL, [
        { op: 'set-settings', scope: 'global', playInteractionSound: false },
      ]);
    } else {
      await unmount();
    }
    await act(async () => save.resolve(settings(false)));
    expect(resolveMobileVoiceInteractionSound('A')).toBe(false);
    if (exit === 'switch') {
      expect(readCachedMobileVoiceInteractionSound('B')).toBe(true);
      await act(async () => otherSave.resolve(settings(false)));
      expect(soundSwitch()?.getAttribute('aria-checked')).toBe('false');
      expect(readCachedMobileVoiceInteractionSound('B')).toBe(false);
    }
    expect(JSON.parse(h.storage.get(storageKey) ?? '{}')).toMatchObject({ A: false });
    await unmount();
    __resetMobileVoiceInteractionSoundCacheForTests();
    setMobileVoiceInteractionSoundAccountScope('first');
    await hydrateMobileVoiceInteractionSounds();
    expect(resolveMobileVoiceInteractionSound('A')).toBe(false);
  });

  it.each(['logout', 'account switch'] as const)('discards the save after %s', async (exit) => {
    const save = deferred();
    h.invoke.mockReturnValueOnce(save.promise);
    await click('interactionSoundRow');
    if (exit === 'logout') {
      await unmount();
      setMobileVoiceInteractionSoundAccountScope('');
      await clearAllMobileVoiceInteractionSounds();
    } else {
      setMobileVoiceInteractionSoundAccountScope('second');
      h.generation++;
      await act(async () => root?.render(<VoiceSettingsScreen />));
    }
    await act(async () => save.resolve(settings(false)));
    if (exit === 'logout') {
      expect(h.storage.has(storageKey)).toBe(false);
      expect(readCachedMobileVoiceInteractionSound('A')).toBeUndefined();
    } else {
      expect(JSON.parse(h.storage.get(storageKey) ?? '{}')).toEqual({ A: true });
      expect(readCachedMobileVoiceInteractionSound('A')).toBe(true);
      expect(soundSwitch()?.getAttribute('aria-checked')).toBe('true');
    }
  });

  it('keeps the confirmed setting when the save fails', async () => {
    const save = deferred();
    h.invoke.mockReturnValueOnce(save.promise);
    await click('interactionSoundRow');
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('false');
    expect(resolveMobileVoiceInteractionSound('A')).toBe(true);
    await act(async () => save.reject(new Error('failed')));
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('true');
    expect(soundSwitch()?.disabled).toBe(false);
    expect(host.textContent).toContain('message.voiceCall.settings.saveFailed');
    expect(resolveMobileVoiceInteractionSound('A')).toBe(true);
    expect(JSON.parse(h.storage.get(storageKey) ?? '{}')).toEqual({ A: true });
  });

  it('keeps a confirmed save when an older read returns last', async () => {
    const save = deferred();
    const read = deferred();
    h.invoke.mockReturnValueOnce(save.promise);
    await click('interactionSoundRow');
    await selectComputer('B');
    h.invoke.mockReturnValueOnce(read.promise);
    await selectComputer('A');
    expect(h.invoke).toHaveBeenLastCalledWith('A', DL_VOICE_CALL_CHANNEL, [{ op: 'get-settings' }]);
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('false');
    await act(async () => save.resolve(settings(false)));
    await act(async () => read.resolve(settings(true)));
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('false');
    expect(resolveMobileVoiceInteractionSound('A')).toBe(false);
    expect(JSON.parse(h.storage.get(storageKey) ?? '{}')).toMatchObject({ A: false });
  });
});
