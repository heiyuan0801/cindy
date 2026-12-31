import { describe, expect, it, vi } from 'vitest';
import {
  appendTinyAsrWords, preferredTinyAsrLanguage, tinyAsrChoices, tinyAsrDownloadSize, tinyAsrLanguages,
  TinyAsrManager, tinyAsrPack, tinyAsrPacks, tinyAsrRawUrl, tinyAsrUrl, tinyAsrVad, type TinyAsrStorage,
} from '../tinyAsr';

const make = (initial: string | null = null, override?: TinyAsrStorage['download']) => {
  const disk = new Set<string>();
  const select = vi.fn();
  const download = vi.fn<TinyAsrStorage['download']>(override ?? (async (asset, _, progress) => {
    progress(asset.bytes);
    disk.add(asset.file);
  }));
  const manager = new TinyAsrManager({
    installed: asset => disk.has(asset.file),
    remove: asset => disk.delete(asset.file),
    select, download, changed: vi.fn(),
  }, initial);
  const get = async (language: string) => {
    manager.run({ type: 'download', language });
    await vi.waitFor(() => expect(manager.status().progress).toBeUndefined());
  };
  return { manager, select, download, disk, get };
};

describe('TinyASR offline packs', () => {
  it('only resolves supported locales and pins compressed files to size, revision and digest', () => {
    expect(tinyAsrPacks).toHaveLength(37);
    expect(tinyAsrLanguages).toHaveLength(tinyAsrPacks.flatMap(pack => pack.languages).length);
    for (const asset of [...tinyAsrPacks, tinyAsrVad]) {
      expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(asset.blob).toMatch(/^[a-f0-9]{40}$/);
      expect(asset.file).toMatch(/^[a-z0-9_-]+\.(onnx|tzf)\.gz$/);
      expect(asset.bytes).toBeGreaterThan(0);
      expect(asset.expanded).toBeGreaterThan(asset.bytes);
      expect(asset.expanded).toBeLessThan(64 * 1024 * 1024);
      expect(new URL(tinyAsrUrl(asset)).hostname).toBe('api.github.com');
      expect(tinyAsrRawUrl(asset)).toMatch(/^https:\/\/raw\.githubusercontent\.com\/dkaraush\/tinyasr\/[a-f0-9]{40}\/models\//);
    }
    expect(() => tinyAsrPack('../invalid')).toThrow();
    expect(preferredTinyAsrLanguage('zh-TW')).toBe('zh-Hant');
    expect(preferredTinyAsrLanguage('zh-CN')).toBe('zh-Hans');
    expect(preferredTinyAsrLanguage('fr-FR')).toBe('fr');
    expect(tinyAsrChoices('zh-CN', make().manager.status()).every(row => row.label.length > 0)).toBe(true);
  });

  it('requires an explicit download and activation, deduplicates packs and keeps the active pack', async () => {
    const { manager, select, download, disk, get } = make();
    const zh = tinyAsrPack('zh-Hans');
    expect(tinyAsrDownloadSize(zh, manager.status())).toBe(zh.bytes + tinyAsrVad.bytes);
    expect(() => manager.run({ type: 'select', language: 'zh-Hans' })).toThrow();
    expect(download).not.toHaveBeenCalled();
    await get('zh-Hans');
    expect(select).not.toHaveBeenCalled();
    await get('zh-Hant');
    expect(download).toHaveBeenCalledTimes(2);
    expect(tinyAsrDownloadSize(tinyAsrPack('yue'), manager.status())).toBe(tinyAsrPack('yue').bytes);
    manager.run({ type: 'select', language: 'zh-Hant' });
    expect(manager.ready).toBe(true);
    expect(select).toHaveBeenLastCalledWith('zh-Hant');
    expect(() => manager.run({ type: 'remove', language: 'zh-Hans' })).toThrow();
    await get('en');
    manager.run({ type: 'remove', language: 'en' });
    expect(manager.ready).toBe(true);
    manager.run({ type: 'select', language: null });
    manager.run({ type: 'remove', language: 'zh-Hans' });
    expect(disk.size).toBe(0);
    expect(select).toHaveBeenLastCalledWith(null);
  });

  it('keeps an offline preference when caches disappear and never retries without a click', async () => {
    const { manager, get, download } = make('zh-Hans', async () => { throw new Error('invalid checksum'); });
    expect(manager.ready).toBe(false);
    expect(manager.language).toBe('zh-Hans');
    expect(tinyAsrChoices('zh-CN', manager.status()).some(row => row.active)).toBe(false);
    expect(download).not.toHaveBeenCalled();
    await get('zh-Hans');
    expect(manager.status().failed).toBe(tinyAsrPack('zh-Hans').file);
    expect(manager.ready).toBe(false);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('cancels an in-flight download, ignores late progress and refuses concurrent changes', async () => {
    let progress: (loaded: number) => void = () => {};
    const { manager, download } = make(null, (_, signal, report) => new Promise<void>((resolve) => {
      progress = report;
      signal.addEventListener('abort', () => resolve(), { once: true });
    }));
    manager.run({ type: 'download', language: 'zh-Hans' });
    progress(100);
    expect(manager.status().progress?.language).toBe('zh-Hans');
    expect(manager.language).toBeNull();
    expect(manager.status().progress?.loaded).toBe(100);
    expect(() => manager.run({ type: 'download', language: 'ko' })).toThrow();
    manager.run({ type: 'cancel' });
    await vi.waitFor(() => expect(manager.status().progress).toBeUndefined());
    progress(200);
    expect(manager.status().failed).toBeUndefined();
    expect(manager.status().progress).toBeUndefined();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('preserves spaces across English chunks and joined Chinese tokens', () => {
    const first = appendTinyAsrWords('', [{ text: 'Open' }, { text: 'Mo', join: true }]);
    expect(appendTinyAsrWords(first, [{ text: 'is' }, { text: 'ready.' }])).toBe('OpenMo is ready.');
    expect(appendTinyAsrWords('明', [{ text: '天', join: true }, { text: '见。', join: true }])).toBe('明天见。');
  });
});
