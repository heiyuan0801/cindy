import fs from 'node:fs';
import path from 'node:path';

import {
  TinyAsrManager, tinyAsrHeaders, tinyAsrLanguages, tinyAsrPack, tinyAsrRawUrl, tinyAsrUrl, tinyAsrVad,
  type TinyAsrAction, type TinyAsrAsset,
} from '@cindy/voice-input-core';
import { createDownloader, DownloadError, type DownloadOptions } from '../../downloader/service.js';
import type { LocalAsrModelSpec } from './localAsrWorkerProtocol.js';

export function parseTinyAsrAction(value: unknown): TinyAsrAction {
  if (value && typeof value === 'object' && 'type' in value) {
    if (value.type === 'cancel') return { type: 'cancel' };
    if ('language' in value) {
      if (value.type === 'select' && value.language === null) return { type: 'select', language: null };
      if (typeof value.language === 'string' && tinyAsrLanguages.includes(value.language) &&
        (value.type === 'download' || value.type === 'select' || value.type === 'remove')) {
        return { type: value.type, language: value.language };
      }
    }
  }
  throw new Error('TINY_ASR_INVALID_ACTION');
}

export function desktopTinyAsrStore(dir: string, changed: () => void, request: NonNullable<DownloadOptions['request']>) {
  const selection = path.join(dir, 'language');
  const file = (asset: TinyAsrAsset) => path.join(dir, asset.sha256 + '.gz');
  const fetchAsset = createDownloader();
  function installed(asset: TinyAsrAsset) {
    const stat = fs.lstatSync(file(asset), { throwIfNoEntry: false });
    return stat?.isFile() === true && stat.size === asset.bytes;
  }
  const manager = new TinyAsrManager({
    changed,
    installed,
    select(language) {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = selection + '.tmp';
      fs.writeFileSync(tmp, language ?? '', 'utf8');
      fs.renameSync(tmp, selection);
    },
    remove(asset) {
      fs.rmSync(file(asset), { force: true });
    },
    async download(asset, signal, onProgress) {
      fs.mkdirSync(dir, { recursive: true });
      for (const url of [tinyAsrUrl(asset), tinyAsrRawUrl(asset)]) {
        try {
          await fetchAsset({
            url, signal, targetPath: file(asset), sha256: asset.sha256, expectedSize: asset.bytes, maxBytes: asset.bytes,
            redirect: 'error', isUrlAllowed: target => target === url,
            request: (target, init) => {
              const headers = new Headers(init.headers);
              if (target === tinyAsrUrl(asset)) headers.set('Accept', tinyAsrHeaders.Accept);
              return request(target, { ...init, headers });
            },
            onProgress: progress => onProgress(progress.loaded),
          });
          return;
        } catch (e) {
          if (signal.aborted || url === tinyAsrRawUrl(asset) || !(e instanceof DownloadError) ||
            !['NETWORK', 'HTTP_4XX', 'HTTP_5XX', 'TIMEOUT'].includes(e.code)) throw e;
        }
      }
    },
  }, fs.existsSync(selection) ? fs.readFileSync(selection, 'utf8') : null);
  return {
    manager,
    spec(): LocalAsrModelSpec | null {
      const language = manager.language;
      if (!language || !manager.ready) return null;
      return { model: file(tinyAsrPack(language)), vad: file(tinyAsrVad), tinyLanguage: language };
    },
  };
}
