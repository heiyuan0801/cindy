// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { setActiveSelfHostedRelay } from '@/device-link/selfHostedRelayRouting';
import { setAndroidPushAvailability } from '@/notifications/androidPushAvailability';
import { writeChatBackgroundMode } from '@/notifications/chatBackground';
import { openMoPushScope, openMoStreamStatus } from '@/notifications/openmoPush';
import { OpenMoStreamBridge } from '@/notifications/OpenMoStreamBridge';

const state = vi.hoisted(() => ({
  config: { relay: 'https://relay.openmo.dev', push: true, chat: false, androidPushStream: true },
  preferences: undefined as ((out?: boolean) => void) | undefined, enabled: true,
  permission: 'granted', mode: null as string | null, status: undefined as ((value: unknown) => void) | undefined,
  native: {
    configureOpenMoStream: vi.fn(async (_config: { scope: string }) => undefined),
    stopOpenMoStream: vi.fn(async () => undefined),
    isPaused: vi.fn(async () => false), resume: vi.fn(),
    addListener: vi.fn((name: string, handler: (value: unknown) => void) => {
      if (name === 'openMoStreamChanged') state.status = handler;
      return { remove: vi.fn() };
    }),
  },
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' }, AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ initialized: true, isAuthenticated: true, accountGeneration: 1 }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'zh-CN' }, t: (v: string) => v }) }));
vi.mock('@/config/openmo', () => ({ openMo: state.config, allowedRelay: (base: string) => base === state.config.relay }));
vi.mock('@/config/env', () => ({ setDeviceLinkApiBaseOverride: vi.fn() }));
vi.mock('@/session/mobileColdStartCache', () => ({ coldStartRelayKey: vi.fn(), setColdStartRelayRoute: vi.fn() }));
vi.mock('../../modules/cindy-chat-notifications/src', () => ({ default: state.native }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async () => state.mode, setItem: async (_key: string, v: string) => { state.mode = v; },
  removeItem: async () => { state.mode = null; },
} }));
vi.mock('@/notifications/nativeNotifications', () => ({ default: {
  getPermissionsAsync: async () => ({ status: state.permission }),
} }));
vi.mock('@/notifications/pushNotifications', () => ({
  readPushEnabled: async () => state.enabled,
  subscribePushPreferences: (listener: (out?: boolean) => void) => { state.preferences = listener; return () => {}; },
}));

const network = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.clearAllMocks();
  state.config.push = true;
  state.mode = null;
  state.enabled = true;
  state.permission = 'granted';
  setMobileAuthOwner('42');
  setActiveSelfHostedRelay({ official: true, name: 'OpenMo', relayId: 'official', baseUrl: state.config.relay,
    credential: 'c'.repeat(43), signing: { deviceId: 'phone', ownerPublicKey: 'fixture', seed: 'fixture' } });
  setAndroidPushAvailability('unavailable');
  network.mockImplementation(async (_, init) => init?.method === 'POST'
    ? Response.json({ token: 'omps_' + 'a'.repeat(43), expiresAt: Date.now() + 604800000 })
    : new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', network);
});
afterEach(async () => {
  cleanup();
  setMobileAuthOwner(null);
  setActiveSelfHostedRelay(null);
  setAndroidPushAvailability('unknown');
  vi.unstubAllGlobals();
});

it('starts without chat or GMS and stops on FCM recovery unless explicitly enabled', async () => {
  renderHook(OpenMoStreamBridge);
  await waitFor(() => expect(state.native.configureOpenMoStream).toHaveBeenCalledOnce());
  const scope = openMoPushScope();
  expect(openMoStreamStatus()).toBe('connecting');
  state.status?.({ scope, connected: true });
  expect(openMoStreamStatus()).toBe('online');
  act(() => setAndroidPushAvailability('available'));
  await waitFor(() => expect(state.native.stopOpenMoStream).toHaveBeenCalledOnce());
  expect(network.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
  await act(async () => { await writeChatBackgroundMode('on'); });
  await waitFor(() => expect(state.native.configureOpenMoStream).toHaveBeenCalledTimes(2));
  await act(async () => { await writeChatBackgroundMode('off'); });
  await waitFor(() => expect(openMoStreamStatus()).toBe('idle'));
  expect(network.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
});

it.each(['signout', 'switch', 'permission', 'disabled'])('detaches a stream-only build after %s', async mode => {
  state.config.push = false;
  setAndroidPushAvailability('unknown');
  renderHook(OpenMoStreamBridge);
  await waitFor(() => expect(state.native.configureOpenMoStream).toHaveBeenCalledOnce());
  act(() => {
    if (mode === 'signout') state.preferences?.(true);
    else if (mode === 'switch') setMobileAuthOwner('59');
    else {
      if (mode === 'permission') state.permission = 'denied';
      if (mode === 'disabled') state.enabled = false;
      state.preferences?.();
    }
  });
  await waitFor(() => expect(state.native.stopOpenMoStream).toHaveBeenCalledOnce());
  expect(network.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
  expect(openMoStreamStatus()).toBe('idle');
});
