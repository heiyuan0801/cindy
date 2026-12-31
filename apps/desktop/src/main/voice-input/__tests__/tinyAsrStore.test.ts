import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tinyAsrPack, tinyAsrVad } from '@cindy/voice-input-core';
import { desktopTinyAsrStore, parseTinyAsrAction } from '../local-asr/tinyAsrStoreCore';

vi.mock('../../../../../../packages/voice-input-core/src/tinyAsrCatalog.json', () => {
  const fixture = (size: number, name: string) => ({
    file: name, sha256: createHash('sha256').update(Buffer.alloc(size)).digest('hex'),
    blob: size.toString().repeat(40), bytes: size, expanded: size * 2,
  });
  return { default: {
    vad: fixture(4, 'silero_vad.onnx.gz'),
    packs: [{ ...fixture(8, 'zh.tzf.gz'), languages: ['zh-Hans', 'zh-Hant'] }],
    nativeNames: {},
  } };
});

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tinyasr-test-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('accepts only defined actions and supported languages, never caller paths or URLs', () => {
  for (const input of [null, {}, { type: 'select', language: 'zh-XX' }, { type: 'download', language: '../zh.tzf' },
    { type: 'remove', language: null }, { type: 'install', url: 'https://example.invalid' }]) {
    expect(() => parseTinyAsrAction(input)).toThrow('TINY_ASR_INVALID_ACTION');
  }
  expect(parseTinyAsrAction({ type: 'download', language: 'zh-Hans', path: '/tmp' }))
    .toEqual({ type: 'download', language: 'zh-Hans' });
});

it('installs only verified bytes, remembers an explicit choice and reuses the same package', async () => {
  const request = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('Accept')).toBe('application/vnd.github.raw+json');
    const bytes = url.endsWith(tinyAsrVad.blob) ? 4 : 8;
    return { response: new Response(new Uint8Array(bytes), { headers: { 'Content-Length': String(bytes) } }) };
  });
  const store = desktopTinyAsrStore(dir, vi.fn(), request);
  expect(store.spec()).toBeNull();
  expect(request).not.toHaveBeenCalled();
  store.manager.run({ type: 'download', language: 'zh-Hans' });
  await vi.waitFor(() => expect(store.manager.status().progress).toBeUndefined());
  expect(store.manager.status().failed).toBeUndefined();
  expect(store.spec()).toBeNull();
  store.manager.run({ type: 'select', language: 'zh-Hant' });
  const next = desktopTinyAsrStore(dir, vi.fn(), request);
  expect(next.spec()).toMatchObject({ tinyLanguage: 'zh-Hant' });
  next.manager.run({ type: 'download', language: 'zh-Hant' });
  expect(request).toHaveBeenCalledTimes(2);
  fs.unlinkSync(path.join(dir, tinyAsrPack('zh-Hant').sha256 + '.gz'));
  expect(next.manager.language).toBe('zh-Hant');
  expect(next.spec()).toBeNull();
});

it('rejects mismatched bytes and does not mark the pack available', async () => {
  const store = desktopTinyAsrStore(dir, vi.fn(), async () => ({
    response: new Response(new Uint8Array(4).fill(1), { headers: { 'Content-Length': '4' } }),
  }));
  store.manager.run({ type: 'download', language: 'zh-Hans' });
  await vi.waitFor(() => expect(store.manager.status().failed).toBe('zh.tzf.gz'));
  expect(store.manager.status().hasVad).toBe(false);
  expect(store.spec()).toBeNull();
});
