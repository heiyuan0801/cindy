import {
  TinyAsrManager, tinyAsrHeaders, tinyAsrPack, tinyAsrRawUrl, tinyAsrUrl, tinyAsrVad,
  type TinyAsrAsset, type TinyAsrStatus,
} from '@cindy/voice-input-core';
import { openMo } from '@/config/openmo';

export interface NativeTinyAsr {
  verify(digest: string): Promise<void>;
  start(key: string, model: string, vad: string, language: string): Promise<void>;
  push(key: string, pcm: string): Promise<string>;
  stop(key: string): Promise<void>;
}

const subscribers = new Set<() => void>();
let snapshot: TinyAsrStatus | null = null;
let service: { manager: TinyAsrManager; native: NativeTinyAsr } | null | undefined;

export function getMobileTinyAsr() {
  if (service !== undefined) return service;
  if (!openMo) return service = null;
  const { requireOptionalNativeModule } = require('expo-modules-core') as typeof import('expo-modules-core');
  const native = requireOptionalNativeModule<NativeTinyAsr>('OpenMoTinyAsr');
  if (!native?.start || !native.verify || !native.push || !native.stop) return service = null;
  const { File, Directory, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const root = new Directory(Paths.cache, 'openmo-tinyasr');
  const preference = new File(Paths.document, 'openmo-tinyasr-language');
  const file = (asset: TinyAsrAsset) => new File(root, asset.sha256 + '.gz');
  const manager = new TinyAsrManager({
    installed(asset) {
      const target = file(asset);
      return target.exists && target.size === asset.bytes;
    },
    select(language) {
      preference.write(language ?? '');
    },
    remove(asset) {
      const target = file(asset);
      if (target.exists) target.delete();
    },
    changed() {
      snapshot = manager.status();
      subscribers.forEach(callback => callback());
    },
    async download(asset, signal, onProgress) {
      const { createDownloadResumable } = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
      root.create({ intermediates: true, idempotent: true });
      const tmp = new File(root, asset.sha256 + '.part');
      for (const url of [tinyAsrUrl(asset), tinyAsrRawUrl(asset)]) {
        if (signal.aborted) return;
        if (tmp.exists) tmp.delete();
        const task = createDownloadResumable(url, tmp.uri, {
          headers: url === tinyAsrUrl(asset) ? tinyAsrHeaders : {},
        }, progress => {
          if (progress.totalBytesWritten > asset.bytes) cancel();
          else onProgress(progress.totalBytesWritten);
        });
        const cancel = () => { void task.cancelAsync().catch(() => undefined); };
        signal.addEventListener('abort', cancel, { once: true });
        try {
          const response = await task.downloadAsync();
          if (signal.aborted) return;
          if (response?.status !== 200 || tmp.size !== asset.bytes) throw new Error('TINY_ASR_DOWNLOAD');
          await native.verify(asset.sha256);
          if (signal.aborted) return;
          const target = file(asset);
          if (target.exists) target.delete();
          tmp.move(target);
          return;
        } catch {
          if (url === tinyAsrRawUrl(asset)) throw new Error('TINY_ASR_DOWNLOAD');
        } finally {
          signal.removeEventListener('abort', cancel);
          const staging = new File(root, asset.sha256 + '.part');
          if (staging.exists) staging.delete();
        }
      }
    },
  }, preference.exists ? preference.textSync() : null);
  service = { manager, native };
  snapshot = manager.status();
  return service;
}

export function tinyAsrSnapshot() {
  getMobileTinyAsr();
  return snapshot;
}

export function subscribeTinyAsr(callback: () => void) {
  const current = getMobileTinyAsr();
  if (current) snapshot = current.manager.status();
  subscribers.add(callback);
  return () => { subscribers.delete(callback); };
}

export function usingMobileTinyAsr(): boolean {
  return Boolean(getMobileTinyAsr()?.manager.language);
}

export function mobileTinyAsrSelection() {
  const current = getMobileTinyAsr();
  const language = current?.manager.language;
  if (!current || !language) return null;
  return { native: current.native, language, model: tinyAsrPack(language).sha256, vad: tinyAsrVad.sha256 };
}
