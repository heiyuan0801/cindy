import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { OpenMoCrashReporter } from '@cindy/maker-shared/openmo-crash';
import { APP_BINARY_VERSION } from '@/config/env';
import { openMo } from '@/config/openmo';
import { readStoredCrashDiagnostics } from './nativeCrashDiagnostics';
import { mobileCrashSignals, type AppleCrash } from './openmoCrashCore';

interface CrashKit {
  setEnabled(value: boolean): void;
  readCrashes(): AppleCrash[];
  addListener(name: 'updated', callback: () => void): { remove(): void };
}

function optionalModule<T>(name: string): T | null {
  try {
    const { requireOptionalNativeModule } = require('expo-modules-core') as typeof import('expo-modules-core');
    return requireOptionalNativeModule<T>(name);
  } catch {
    return null;
  }
}

let instance: OpenMoCrashReporter | undefined;
let connected = true;
let subscription: { remove(): void } | undefined;

export function mobileOpenMoCrashes(): OpenMoCrashReporter | undefined {
  if (!openMo || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return;
  if (instance) return instance;
  const ios = Platform.OS === 'ios';
  const kit = ios ? optionalModule<CrashKit>('OpenMoCrashKit') : null;
  const android = ios ? null : optionalModule<{ runtimeArch?(): string }>('CindyCrashDiagnostics');
  const release = Platform.OS === 'android' ? Platform.constants.Release : Platform.Version;
  instance = new OpenMoCrashReporter({
    storage: AsyncStorage, platform: ios ? 'ios' : 'android',
    osMajor: Number(String(release).split('.')[0]),
    version: APP_BINARY_VERSION, arch: ios ? 'arm64' : android?.runtimeArch?.() ?? 'other',
    now: Date.now, uuid: () => Crypto.randomUUID(), online: () => connected,
    changed(enabled) {
      if (!kit) return;
      try {
        subscription?.remove();
        subscription = enabled ? kit.addListener('updated', () => { void instance?.resume(); }) : undefined;
        kit.setEnabled(enabled);
      } catch {
        subscription?.remove();
        subscription = undefined;
      }
    },
    async collect() {
      const snapshot = await readStoredCrashDiagnostics();
      return mobileCrashSignals(snapshot, kit?.readCrashes() ?? []);
    },
    async post(url, body, signal) {
      const response = await expoFetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'omit', redirect: 'error', body, signal,
      });
      return { status: response.status, retryAfter: response.headers.get('retry-after') };
    },
  });
  return instance;
}

export function openMoCrashNetwork(online: boolean) {
  const restored = !connected && online;
  connected = online;
  if (restored) void instance?.resume();
}
