import { appendTinyAsrWords, type TinyAsrWord, type AsrEvent, type AsrProvider } from '@cindy/voice-input-core';
import { encodeArrayBufferToBase64 } from './mobileOnDeviceAsrProvider';
import type { mobileTinyAsrSelection } from './mobileTinyAsr';

let nextSession = 0;

type Selection = NonNullable<ReturnType<typeof mobileTinyAsrSelection>>;
type Update = { type: string; words?: TinyAsrWord[]; open?: TinyAsrWord[]; tail?: TinyAsrWord[] };

export class TinyAsrProvider implements AsrProvider {
  readonly activeProviderKind = 'tinyasr';
  private readonly listeners: Array<(event: AsrEvent) => void> = [];
  private key = '';
  private stable = '';
  private previous = '';
  private pending = Promise.resolve();
  private failed = false;
  private queuedBytes = 0;

  constructor(private readonly selection: Selection) {}

  onEvent(callback: (event: AsrEvent) => void) {
    this.listeners.push(callback);
  }

  private emit(event: AsrEvent) {
    this.listeners.forEach(fn => fn(event));
  }

  async start(options?: { signal?: AbortSignal }) {
    if (options?.signal?.aborted) throw new Error('TINY_ASR_CANCELLED');
    const key = String(++nextSession);
    this.key = key;
    this.stable = '';
    this.previous = '';
    this.failed = false;
    const { native, language, model, vad } = this.selection;
    try {
      await native.start(key, model, vad, language);
      if (this.key !== key || options?.signal?.aborted) throw new Error('TINY_ASR_CANCELLED');
      this.emit({ type: 'connected', at: Date.now() });
    } catch {
      await native.stop(key).catch(() => undefined);
      if (this.key === key) this.key = '';
      throw new Error('TINY_ASR_UNAVAILABLE');
    }
  }

  private accept(result: string) {
    const events = JSON.parse(result) as Update[];
    let changed = false;
    let partial: TinyAsrWord[] = [];
    for (const event of events) {
      if (event.type === 'commit' || event.type === 'replace') {
        this.stable = appendTinyAsrWords(event.type === 'commit' ? this.stable : '', event.words);
        partial = [];
      } else if (event.type === 'partial') {
        partial = [...event.open ?? [], ...event.tail ?? []];
      } else {
        continue;
      }
      changed = true;
    }
    const text = appendTinyAsrWords(this.stable, partial).trim();
    if (changed && text && text !== this.previous) {
      this.previous = text;
      this.emit({ type: 'partial', text, at: Date.now() });
    }
  }

  private fail(key: string) {
    if (this.key !== key || this.failed) return;
    this.failed = true;
    this.emit({ type: 'error', message: 'TINY_ASR_UNAVAILABLE', at: Date.now() });
  }

  appendAudio(chunk: ArrayBuffer) {
    const key = this.key;
    if (!key || this.failed || !chunk.byteLength) return;
    if (chunk.byteLength % 2 || this.queuedBytes + chunk.byteLength > 16_000 * 2 * 30) return this.fail(key);
    const audio = chunk.slice(0);
    this.queuedBytes += audio.byteLength;
    this.pending = this.pending.then(async () => {
      for (let offset = 0; offset < audio.byteLength; offset += 32_000) {
        if (this.key !== key || this.failed) return;
        const pcm = encodeArrayBufferToBase64(audio.slice(offset, offset + 32_000));
        const result = await this.selection.native.push(key, pcm);
        if (key === this.key) this.accept(result);
      }
    }).catch(() => this.fail(key)).finally(() => { this.queuedBytes -= audio.byteLength; });
  }

  async flushAudio() {
    const key = this.key;
    await this.pending;
    if (!key || key !== this.key) return;
    if (this.failed) throw new Error('TINY_ASR_UNAVAILABLE');
    const result = await this.selection.native.push(key, '');
    if (this.key !== key) return;
    this.accept(result);
    const text = this.stable.trim();
    if (text) this.emit({ type: 'stable', text, at: Date.now() });
  }

  async stop() {
    const key = this.key;
    if (!key) return;
    this.key = '';
    await this.selection.native.stop(key).catch(() => undefined);
    this.emit({ type: 'disconnected', at: Date.now() });
  }
}
