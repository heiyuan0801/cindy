import { sanitizeStructuredDiagnosticEvent } from './diagnosticEventSchema.js';
import type { DiagnosticQueueStorage } from './diagnosticReporter.js';

export const OPENMO_CRASH_ENDPOINT = 'https://relay.openmo.dev/api/crashes/v1';
const STORAGE = 'openmo.crash-consent.v1';
const MAX_AGE = 7 * 86_400_000;
const HOUR = 3_600_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const version = /^(\d{1,5}\.\d{1,5}\.\d{1,5})(?:-(?:alpha|beta|rc|canary|dev|preview|nightly)(?:\.\d{1,14})?)?$/;
const details = new Set(['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError',
  'SIGABRT', 'SIGBUS', 'SIGILL', 'SIGFPE', 'SIGSEGV', 'SIGTRAP', 'SIGKILL', 'SIGTERM',
  'NullPointerException', 'IllegalStateException', 'OutOfMemoryError', 'RuntimeException',
  'SecurityException', 'IllegalArgumentException', 'IndexOutOfBoundsException']);
const reasons = ['js_render', 'js_uncaught', 'main_exception', 'renderer_crash', 'renderer_oom',
  'process_exit', 'abnormal_exit', 'java_crash', 'native_crash', 'anr', 'low_memory',
  'excessive_resource', 'init_failure', 'signaled'] as const;
type Platform = 'ios' | 'android' | 'win32' | 'linux' | 'darwin';
export interface CrashSignal {
  reason: typeof reasons[number];
  time: number;
  version?: string;
  slot?: number;
  detail?: unknown;
  line?: unknown;
  column?: unknown;
}
interface Options {
  storage: DiagnosticQueueStorage;
  platform: Platform;
  version: string;
  arch: string;
  osMajor: number;
  now(): number;
  uuid(): string;
  post(url: string, body: string, signal: AbortSignal): Promise<{ status: number; retryAfter?: string | null }>;
  online(): boolean;
  collect(): Promise<CrashSignal[]>;
  changed?(enabled: boolean): void;
}
interface Pending {
  id: string;
  event: CrashSignal;
}
type Receipt = { scope: string; since: number; pending: Pending[]; seen: string[] };
const coordinate = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 1e8 ? n : 0;

function clean(raw: CrashSignal, options: Options, since: number): CrashSignal | null {
  if (!raw || !reasons.includes(raw.reason) || !Number.isSafeInteger(raw.time) ||
      raw.time <= since || raw.time > options.now() || raw.time < options.now() - MAX_AGE) return null;
  const safe = sanitizeStructuredDiagnosticEvent({
    ts: raw.time, category: 'runtime-error', level: 'error', code: raw.reason.toUpperCase(), message: raw.reason,
  });
  const appVersion = raw.version ?? options.version;
  const baseVersion = typeof appVersion === 'string' ? version.exec(appVersion)?.[1] : undefined;
  if (!safe || !baseVersion) return null;
  return {
    time: safe.ts, reason: raw.reason, version: baseVersion,
    detail: typeof raw.detail === 'string' && details.has(raw.detail) ? raw.detail : 'unknown',
    line: coordinate(raw.line), column: coordinate(raw.column),
  };
}

function payload(options: Options, { id, event }: Pending): string {
  const { platform, arch, osMajor } = options;
  return JSON.stringify({
    id, hour: Math.floor(event.time / HOUR), platform, version: event.version,
    arch: arch === 'x64' || arch === 'arm64' ? arch : 'other',
    osMajor: Number.isInteger(osMajor) && osMajor >= 0 && osMajor <= 999 ? osMajor : 0,
    reason: event.reason, detail: event.detail, line: event.line, column: event.column,
  });
}

function parseReceipt(value: string, options: Options): Receipt {
  if (value.length > 32768) throw new Error('invalid_crash_choice');
  const row = JSON.parse(value) as Receipt;
  if (!row || !/^(?:acct-[0-9a-f]{32}|anonymous)$/.test(row.scope) ||
      !Number.isSafeInteger(row.since) || row.since <= 0 || row.since > options.now() ||
      !Array.isArray(row.pending) || !Array.isArray(row.seen)) throw new Error('invalid_crash_choice');
  const pending: Pending[] = [];
  for (const item of row.pending.slice(-24)) {
    const event = clean(item?.event, options, row.since);
    if (event && typeof item?.id === 'string' && uuid.test(item.id)) pending.push({ id: item.id, event });
  }
  const seen = row.seen.filter(key => typeof key === 'string' && /^\d{10,15}:[a-z_]{2,24}:\d{1,9}$/.test(key)).slice(-96);
  return { scope: row.scope, since: row.since, pending, seen };
}

export class OpenMoCrashReporter {
  private receipt: Receipt | null = null;
  private scope?: string;
  private lastResolved?: string;
  private mustClear = false;
  private revision = 0;
  private ready = false;
  private retry = 0;
  private deadline = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private request?: AbortController;
  private writes = Promise.resolve();
  private snapshot = { ready: false, enabled: false };
  private readonly listeners = new Set<() => void>();
  constructor(private readonly options: Options) {}

  state = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  private notify() {
    const enabled = this.ready && !!this.receipt;
    this.snapshot = { ready: this.ready, enabled };
    this.options.changed?.(enabled);
    for (const listener of this.listeners) listener();
  }

  private stop() {
    this.revision++;
    clearTimeout(this.timer);
    this.request?.abort();
    this.request = undefined;
    this.timer = undefined;
    this.retry = this.deadline = 0;
    this.receipt = null;
    this.ready = false;
    this.notify();
  }

  private persist() {
    const data = this.receipt ? JSON.stringify(this.receipt) : null;
    const write = this.writes.then(() => data === null
      ? this.options.storage.removeItem(STORAGE)
      : this.options.storage.setItem(STORAGE, data));
    this.writes = write.catch(() => undefined);
    return write;
  }

  private async resetChoice(clearStored: boolean) {
    this.stop();
    const epoch = this.revision;
    if (clearStored) {
      this.mustClear = true;
      try {
        await this.persist();
      } catch {
        return;
      }
    }
    if (epoch !== this.revision || !this.scope) return;
    this.mustClear = false;
    this.ready = true;
    this.notify();
  }

  async attach(scope: string | undefined | null) {
    const next = scope === null ? 'anonymous' : scope;
    if (this.ready && next === this.scope) {
      if (this.receipt && this.receipt.since > this.options.now()) await this.resetChoice(true);
      return;
    }
    this.stop();
    this.scope = next;
    if (!next || !/^(?:acct-[0-9a-f]{32}|anonymous)$/.test(next)) return;
    if (this.lastResolved && next !== this.lastResolved) this.mustClear = true;
    this.lastResolved = next;
    const epoch = this.revision;
    try {
      if (this.mustClear) {
        await this.persist();
        if (this.revision !== epoch) return;
        this.mustClear = false;
      }
      await this.writes;
      if (this.revision !== epoch) return;
      const raw = await this.options.storage.getItem(STORAGE);
      if (epoch !== this.revision) return;
      if (raw != null) {
        let saved: Receipt;
        try { saved = parseReceipt(raw, this.options); }
        catch { return this.resetChoice(true); }
        if (saved.scope !== next) return this.resetChoice(true);
        this.receipt = saved;
      }
      if (epoch !== this.revision) return;
      this.ready = true;
      this.notify();
      if (this.receipt) await this.resume();
    } catch {
      if (epoch === this.revision) this.stop();
    }
  }

  async enable(enabled: boolean) {
    if (!this.scope || !this.ready) throw new Error('crash_choice_unavailable');
    if (enabled === !!this.receipt) return;
    this.stop();
    const epoch = this.revision;
    this.mustClear = !enabled;
    if (enabled) this.receipt = { scope: this.scope, since: this.options.now(), pending: [], seen: [] };
    try {
      await this.persist();
      if (epoch !== this.revision) throw new Error('crash_scope_changed');
      this.mustClear = false;
      this.ready = true;
      this.notify();
    } catch {
      if (epoch === this.revision) this.stop();
      throw new Error('crash_choice_write_failed');
    }
  }

  record(input: CrashSignal): boolean {
    const state = this.receipt;
    if (!this.ready || !state) return false;
    if (state.since > this.options.now()) {
      void this.resetChoice(true);
      return false;
    }
    const event = clean(input, this.options, state.since);
    if (!event) return false;
    const key = event.time + ':' + event.reason + ':' + coordinate(input.slot);
    if (state.seen.includes(key) || state.pending.length >= 24) return false;
    const id = this.options.uuid();
    if (!uuid.test(id)) return false;
    state.pending.push({ id, event });
    state.seen = [...state.seen, key].slice(-96);
    void this.persist().catch(() => undefined);
    this.schedule(500);
    return true;
  }

  async resume() {
    if (!this.ready) {
      if (this.scope) await this.attach(this.scope);
      return;
    }
    if (!this.receipt) return;
    if (this.receipt.since > this.options.now()) return this.resetChoice(true);
    const epoch = this.revision;
    const items = await this.options.collect().catch(() => []);
    if (epoch !== this.revision) return;
    for (const item of items) this.record(item);
    clearTimeout(this.timer);
    this.timer = undefined;
    this.schedule(0);
  }

  private schedule(delay: number) {
    if (this.timer || this.request || !this.receipt?.pending.length || !this.ready) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, Math.max(delay, Math.min(86400000, this.deadline - this.options.now())));
  }

  private async flush() {
    const state = this.receipt;
    const row = state?.pending[0];
    if (!this.ready || !state || !row || this.request) return;
    if (!this.options.online()) return this.schedule(60000);
    const request = new AbortController();
    const epoch = this.revision;
    this.request = request;
    const timeout = setTimeout(() => request.abort(), 12000);
    let delay = 1000;
    try {
      await this.writes;
      const stored = await this.options.storage.getItem(STORAGE);
      if (this.revision !== epoch || request.signal.aborted) return;
      if (stored == null) return this.resetChoice(false);
      let consent: Receipt;
      try { consent = parseReceipt(stored, this.options); }
      catch { return this.resetChoice(true); }
      if (consent.scope !== state.scope || consent.since !== state.since) return this.resetChoice(false);
      const event = clean(row.event, this.options, state.since);
      const response = event
        ? await this.options.post(OPENMO_CRASH_ENDPOINT, payload(this.options, { id: row.id, event }), request.signal)
        : { status: 400 };
      if (this.revision !== epoch) return;
      if (response.status === 429 || response.status === 503) {
        const seconds = Number(response.retryAfter);
        delay = (Number.isFinite(seconds) && seconds > 0 ? Math.min(86400, seconds) : 60) * 1000;
        this.deadline = this.options.now() + delay;
      } else if ([204, 400, 413].includes(response.status)) {
        state.pending.shift();
        this.retry = 0;
        await this.persist();
      } else {
        throw new Error('crash_intake_unavailable');
      }
    } catch {
      if (epoch === this.revision) delay = [15000, 60000, 300000][Math.min(2, this.retry++)]!;
    } finally {
      clearTimeout(timeout);
      if (epoch === this.revision) {
        this.request = undefined;
        this.schedule(delay);
      }
    }
  }
}
