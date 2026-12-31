import catalog from './tinyAsrCatalog.json';

export type TinyAsrWord = { text: string; join?: boolean };

export function appendTinyAsrWords(text: string, words: readonly TinyAsrWord[] = []): string {
  for (const word of words) {
    if (!word.text) continue;
    if (text && !word.join && !/\s$/.test(text) && !/^\s/.test(word.text)) text += ' ';
    text += word.text;
  }
  return text;
}

export type TinyAsrAsset = Readonly<typeof catalog.vad>;
export type TinyAsrPack = TinyAsrAsset & { readonly languages: readonly string[] };
export const tinyAsrVad: TinyAsrAsset = catalog.vad;
export const tinyAsrPacks: readonly TinyAsrPack[] = catalog.packs;
export const tinyAsrLanguages = [...new Set(tinyAsrPacks.flatMap(pack => pack.languages))];
export const tinyAsrRevision = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
export const tinyAsrUrl = (asset: TinyAsrAsset) => 'https://api.github.com/repos/dkaraush/tinyasr/git/blobs/' + asset.blob;
export const tinyAsrRawUrl = (asset: TinyAsrAsset) =>
  'https://raw.githubusercontent.com/dkaraush/tinyasr/' + tinyAsrRevision + '/models/' + asset.file;
export const tinyAsrHeaders = { Accept: 'application/vnd.github.raw+json' };

export function tinyAsrPack(language: string): TinyAsrPack {
  const pack = tinyAsrPacks.find(p => p.languages.includes(language));
  if (!pack) throw new Error('TINY_ASR_INVALID_LANGUAGE');
  return pack;
}

const nativeNames = new Map(Object.entries(catalog.nativeNames));
let displayLocale: string | undefined;
let displayNames: Intl.DisplayNames | undefined;

export function tinyAsrLanguageName(language: string, locale: string): string {
  const fallback = nativeNames.get(language) ?? language;
  if (language.startsWith('ku-') || language.startsWith('no-') ||
    language === 'ar-Levantine' || language === 'ar-Gulf' || language === 'uz-Latin-Russian') return fallback;
  if (locale !== displayLocale) {
    displayLocale = locale;
    try {
      displayNames = new Intl.DisplayNames([locale], { type: 'language', languageDisplay: 'standard', fallback: 'none' });
    } catch {
      displayNames = undefined;
    }
  }
  try {
    return displayNames?.of(language.replace('_', '-')) ?? fallback;
  } catch {
    return fallback;
  }
}

export type TinyAsrAction =
  | { type: 'download' | 'remove'; language: string }
  | { type: 'select'; language: string | null }
  | { type: 'cancel' };

export type TinyAsrStatus = {
  language: string | null;
  installed: string[];
  hasVad: boolean;
  progress?: { language: string; loaded: number; total: number };
  failed?: string;
};

export function tinyAsrDownloadSize(pack: TinyAsrPack, status: Pick<TinyAsrStatus, 'installed' | 'hasVad'>): number {
  return (status.installed.includes(pack.file) ? 0 : pack.bytes) + (status.hasVad ? 0 : tinyAsrVad.bytes);
}

export interface TinyAsrStorage {
  installed(asset: TinyAsrAsset): boolean;
  select(language: string | null): void;
  remove(asset: TinyAsrAsset): void;
  download(asset: TinyAsrAsset, signal: AbortSignal, onProgress: (loaded: number) => void): Promise<void>;
  changed(): void;
}

export class TinyAsrManager {
  private controller?: AbortController;
  private progress?: TinyAsrStatus['progress'];
  private failed?: string;
  private downloadingStatus?: Pick<TinyAsrStatus, 'installed' | 'hasVad'>;
  private active: string | null;

  constructor(private readonly storage: TinyAsrStorage, initial: string | null) {
    this.active = initial !== null && tinyAsrLanguages.includes(initial) ? initial : null;
  }

  get language(): string | null {
    return this.active;
  }

  get ready(): boolean {
    return this.active !== null && this.storage.installed(tinyAsrVad) && this.storage.installed(tinyAsrPack(this.active));
  }

  status(): TinyAsrStatus {
    const inventory = this.downloadingStatus ?? {
      installed: tinyAsrPacks.filter(asset => this.storage.installed(asset)).map(asset => asset.file),
      hasVad: this.storage.installed(tinyAsrVad),
    };
    if (this.progress) this.downloadingStatus = inventory;
    return {
      language: this.active,
      ...inventory,
      progress: this.progress,
      failed: this.failed,
    };
  }

  run(action: TinyAsrAction): void {
    if (action.type === 'cancel') {
      this.controller?.abort();
      return;
    }
    if (this.controller) throw new Error('TINY_ASR_BUSY');
    if (action.type === 'select') {
      if (action.language !== null && (!this.storage.installed(tinyAsrPack(action.language)) || !this.storage.installed(tinyAsrVad))) {
        throw new Error('TINY_ASR_MISSING');
      }
      this.storage.select(action.language);
      this.active = action.language;
    } else {
      const pack = tinyAsrPack(action.language);
      if (action.type === 'download') {
        void this.install(pack, action.language);
        return;
      }
      if (action.type !== 'remove') throw new Error('TINY_ASR_INVALID_ACTION');
      if (this.active && tinyAsrPack(this.active) === pack) throw new Error('TINY_ASR_IN_USE');
      this.storage.remove(pack);
      if (!tinyAsrPacks.some(asset => this.storage.installed(asset))) this.storage.remove(tinyAsrVad);
    }
    this.failed = undefined;
    this.storage.changed();
  }

  private async install(pack: TinyAsrPack, language: string): Promise<void> {
    const controller = new AbortController();
    this.controller = controller;
    this.failed = undefined;
    try {
      const pending = [tinyAsrVad, pack].filter(asset => !this.storage.installed(asset));
      if (!pending.length) return;
      const total = pending.reduce((sum, asset) => sum + asset.bytes, 0);
      let finished = 0;
      let reportedAt = 0;
      this.progress = { language, loaded: 0, total };
      this.storage.changed();
      for (const asset of pending) {
        if (controller.signal.aborted) return;
        await this.storage.download(asset, controller.signal, bytes => {
          if (this.controller !== controller || controller.signal.aborted || Date.now() - reportedAt < 150) return;
          reportedAt = Date.now();
          this.progress = { language, loaded: finished + Math.min(bytes, asset.bytes), total };
          this.storage.changed();
        });
        if (controller.signal.aborted) return;
        if (!this.storage.installed(asset)) throw new Error('TINY_ASR_NOT_VERIFIED');
        finished += asset.bytes;
      }
    } catch {
      if (!controller.signal.aborted) this.failed = pack.file;
    } finally {
      this.controller = undefined;
      this.progress = undefined;
      this.downloadingStatus = undefined;
      this.storage.changed();
    }
  }
}

export function preferredTinyAsrLanguage(locale: string): string {
  if (/^zh(-|$)/i.test(locale)) return /-(Hant|TW|HK|MO)\b/i.test(locale) ? 'zh-Hant' : 'zh-Hans';
  const base = locale.split('-')[0];
  return tinyAsrLanguages.includes(base) ? base : 'en';
}

export function tinyAsrChoices(locale: string, status: Pick<TinyAsrStatus, 'installed' | 'hasVad' | 'language'>) {
  return tinyAsrLanguages.map(language => {
    const pack = tinyAsrPack(language);
    return {
      language, label: tinyAsrLanguageName(language, locale),
      installed: tinyAsrDownloadSize(pack, status) === 0,
      active: status.language === language && tinyAsrDownloadSize(pack, status) === 0,
    };
  }).sort((a, b) => Number(b.active) - Number(a.active) || Number(b.installed) - Number(a.installed) ||
    a.label.localeCompare(b.label));
}
