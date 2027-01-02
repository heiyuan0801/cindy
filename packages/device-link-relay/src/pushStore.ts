import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RelayError } from './errors';

export interface PushRegistration {
  platform: 'ios' | 'android';
  token: string;
  apnsEnv?: 'production' | 'sandbox';
  locale: 'zh' | 'en';
  openmoScope?: string;
}

export interface PushBinding extends PushRegistration {
  subject: string;
  deviceId: string;
  expiresAt: number;
  updatedAt: number;
}

const lifetime = 30 * 24 * 60 * 60 * 1000;

export function parsePushRegistration(body: Record<string, unknown>, language?: string): PushRegistration {
  const { token, platform, openmoScope } = body;
  const apnsEnv = body.apnsEnv === 'prod' ? 'production' : body.apnsEnv;
  if ((platform !== 'ios' && platform !== 'android') || typeof token !== 'string' || token.length > 512 ||
    !/^[A-Za-z0-9:._-]{16,512}$/.test(token) ||
    (platform === 'ios' && (apnsEnv !== 'production' && apnsEnv !== 'sandbox' || !/^[0-9a-fA-F]+$/.test(token))) ||
    (platform === 'android' && apnsEnv !== undefined) ||
    (openmoScope !== undefined && (typeof openmoScope !== 'string' || !/^[a-f0-9]{64}$/.test(openmoScope)))) {
    throw new RelayError('BAD_REQUEST', 'invalid notification registration');
  }
  return {
    platform, token: platform === 'ios' ? token.toLowerCase() : token,
    ...(apnsEnv === 'production' || apnsEnv === 'sandbox' ? { apnsEnv } : {}),
    ...(typeof openmoScope === 'string' ? { openmoScope } : {}),
    locale: /^zh\b/i.test(language ?? '') ? 'zh' : 'en',
  };
}

export class PushTokenStore {
  private entries: PushBinding[] = [];
  private index = new Map<string, PushBinding>();

  private replace(rows: PushBinding[]) {
    this.entries = rows;
    this.index = new Map(rows.map(row => [row.platform + ':' + row.token, row]));
  }

  byDigest(digest: string) {
    const row = this.index.get('android:' + digest);
    return row && this.isCurrent(row) ? row : undefined;
  }
  private tail = Promise.resolve();
  private readonly key: Buffer;

  private constructor(private file: string, secret: string, private now: () => number, purpose: 'push' | 'stream') {
    this.key = Buffer.from(hkdfSync('sha256', secret, '', 'openmo/relay/' + purpose + '/v1', 32));
  }

  static async open(folder: string, secret: string, now: () => number, purpose: 'push' | 'stream' = 'push') {
    const store = new PushTokenStore(path.join(folder, purpose === 'push' ? 'push-tokens.json' : 'push-streams.json'), secret, now, purpose);
    try {
      const envelope = JSON.parse(await readFile(store.file, 'utf8'));
      if (envelope.v !== 1) throw new Error();
      const reader = createDecipheriv('aes-256-gcm', store.key, Buffer.from(envelope.iv, 'base64'));
      reader.setAuthTag(Buffer.from(envelope.tag, 'base64'));
      const rows: PushBinding[] = JSON.parse(Buffer.concat([reader.update(Buffer.from(envelope.data, 'base64')), reader.final()]).toString());
      if (!Array.isArray(rows)) throw new Error();
      store.replace(rows);
      await store.sweep();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new RelayError('STATE_INVALID', 'invalid push storage');
    }
    return store;
  }

  private change(update: (active: PushBinding[]) => PushBinding[]) {
    const task = this.tail.then(async () => {
      const next = update(this.entries.filter(item => item.expiresAt > this.now()));
      if (next.length === this.entries.length && next.every((entry, i) => entry === this.entries[i])) return;
      const iv = randomBytes(12);
      const writer = createCipheriv('aes-256-gcm', this.key, iv);
      const data = Buffer.concat([writer.update(JSON.stringify(next)), writer.final()]);
      const envelope = JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: writer.getAuthTag().toString('base64'),
        data: data.toString('base64') });
      const temp = this.file + '.' + randomBytes(10).toString('hex');
      try {
        await writeFile(temp, envelope, { mode: 0o600, flag: 'wx' });
        await rename(temp, this.file);
        this.replace(next);
      } finally { await rm(temp, { force: true }).catch(() => undefined); }
    });
    this.tail = task.catch(() => undefined);
    return task;
  }

  upsert(subject: string, deviceId: string, registration: PushRegistration, current: () => boolean, ttl = lifetime) {
    return this.change(entries => {
      if (!current()) throw new RelayError('RELAY_CREDENTIAL_INVALID', 'notification session expired');
      const existing = entries.find(row => row.subject === subject && row.deviceId === deviceId);
      const updatedAt = this.now();
      if (existing && existing.platform === registration.platform && existing.token === registration.token &&
        existing.apnsEnv === registration.apnsEnv && existing.locale === registration.locale &&
        existing.openmoScope === registration.openmoScope && updatedAt - existing.updatedAt < 3_600_000) return entries;
      const filtered = entries.filter(row => !(row.subject === subject && row.deviceId === deviceId) &&
        !(row.platform === registration.platform && row.token === registration.token));
      if (filtered.length >= 16000 || filtered.filter(row => row.subject === subject).length >= 64) {
        throw new RelayError('QUOTA_EXCEEDED', 'notification device limit reached');
      }
      return [...filtered, { ...registration, deviceId, subject, updatedAt, expiresAt: updatedAt + ttl }];
    });
  }

  remove(subject: string, deviceId?: string, token?: string) {
    return this.change(entries => entries.filter(row => row.subject !== subject ||
      (deviceId !== undefined && deviceId !== row.deviceId) || (token !== undefined && token !== row.token)));
  }

  invalidate(binding: PushBinding) {
    return this.change(entries => entries.filter(row => row !== binding));
  }

  isCurrent(binding: PushBinding) {
    return this.index.get(binding.platform + ':' + binding.token) === binding && binding.expiresAt > this.now();
  }

  targets(subject: string) {
    return this.entries.filter(row => row.subject === subject && row.expiresAt > this.now());
  }

  sweep() { return this.change(entries => entries); }
  flush() { return this.tail; }
}
