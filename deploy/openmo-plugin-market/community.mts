import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  parseGetPluginResponse,
  parseListPluginsResponse,
  parsePluginCatalogPage,
  parsePluginDownloadResponse,
  parsePluginReviewsPage,
  PLUGIN_API_SCHEMA_VERSION,
  type PluginIconMetadata,
  type VisiblePluginSummary,
} from '@cindy/plugin-protocol';

const origins = ['https://plugin.cindy.com.cn', 'https://plugin.cindy.app'];
const objectOrigins = new Set([
  'https://cindy-prod-private.oss-cn-shanghai.aliyuncs.com',
  'https://cindy-sgp-prod-private.oss-ap-southeast-1.aliyuncs.com',
]);
const REFRESH_MS = 3 * 60_000;
const MAX_AGE_MS = 24 * 60 * 60_000;
const MAX_ROWS = 10_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export class CommunityError extends Error {
  constructor(readonly status = 502) {
    super('Community metadata unavailable');
  }
}

function validate(condition: unknown): asserts condition {
  if (!condition) throw new CommunityError();
}

function isCommunity(p: VisiblePluginSummary) {
  return p.scope === 'public' && p.publisherKind === 'personal' && p.namespace === null &&
    p.organizationId === null && !p.organizationAdopted;
}

function validObjectUrl(url: string) {
  return objectOrigins.has(new URL(url).origin);
}

function activeIcon(icon: PluginIconMetadata | null, now: number) {
  return icon && Date.parse(icon.expiresAt) > now + 5000 && validObjectUrl(icon.url) &&
    (!icon.thumbnailUrl || validObjectUrl(icon.thumbnailUrl)) ? icon : null;
}

function publicRow(row: VisiblePluginSummary, now: number): VisiblePluginSummary {
  const icon = activeIcon(row.currentRelease.icon, now);
  return { ...row, defaultInstall: false, currentRelease: { ...row.currentRelease, icon } };
}

function uniqueRows(rows: VisiblePluginSummary[]) {
  validate(rows.length <= MAX_ROWS && new Set(rows.map(p => p.ghostId)).size === rows.length &&
    new Set(rows.map(p => p.id)).size === rows.length);
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === 404 || response.status === 410) throw new CommunityError(404);
  validate(response.ok && response.body);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      validate(size <= MAX_RESPONSE_BYTES);
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

interface IndexOptions {
  dataDir: string;
  request?: typeof fetch;
  now?: () => number;
}

export class CommunityIndex {
  private readonly file: string;
  private readonly request: typeof fetch;
  private readonly now: () => number;
  private plugins: VisiblePluginSummary[] = [];
  private updatedAt = 0;
  private source = origins[0]!;
  private running?: Promise<boolean>;
  private timer?: NodeJS.Timeout;
  private failed = false;

  constructor(options: IndexOptions) {
    this.file = path.join(options.dataDir, 'community-index.v1.json');
    this.request = options.request ?? fetch;
    this.now = options.now ?? Date.now;
    if (!fs.existsSync(this.file)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const rows = parseListPluginsResponse(saved).plugins;
      validate(Number.isSafeInteger(saved.updatedAt) && saved.updatedAt <= this.now() && rows.every(isCommunity));
      uniqueRows(rows);
      this.plugins = rows.map(row => publicRow(row, Infinity));
      this.updatedAt = saved.updatedAt;
    } catch {
      this.failed = true;
    }
  }

  private async requestJson(origin: string, suffix: string) {
    const response = await this.request(origin + '/api/plugins' + suffix, {
      headers: { 'x-cindy-version': '0.2.12', 'x-cindy-plugin-migrations': 'simulator-id-v1' },
      signal: AbortSignal.timeout(12_000), redirect: 'error', credentials: 'omit',
    });
    return readJson(response);
  }

  private async load(origin: string) {
    const rows: VisiblePluginSummary[] = [];
    const cursors = new Set<string>();
    const query = new URLSearchParams({
      scope: 'public', limit: '100', counts: 'true', usage: 'none',
      organizationAdopted: 'include', usageMetric: 'calls-v3',
    });
    let total: number | undefined;
    let count: number | undefined;
    for (;;) {
      const page = parsePluginCatalogPage(await this.requestJson(origin, '/catalog?' + query));
      validate(page.counts && page.counts.community != null && page.currentOrganization === null);
      total ??= page.counts.public;
      count ??= page.counts.community;
      validate(total === page.counts.public && count === page.counts.community && total <= MAX_ROWS);
      rows.push(...page.plugins);
      validate(rows.length <= total);
      if (!page.nextCursor) break;
      validate(page.plugins.length && !cursors.has(page.nextCursor) && cursors.size < 150);
      cursors.add(page.nextCursor);
      query.set('cursor', page.nextCursor);
    }
    uniqueRows(rows);
    const community = rows.filter(isCommunity);
    validate(rows.length === total && community.length === count && count > 0);
    return community;
  }

  private async sync(): Promise<boolean> {
    for (const origin of origins) {
      try {
        const rows = await this.load(origin);
        const updatedAt = this.now();
        const persisted = {
          schemaVersion: PLUGIN_API_SCHEMA_VERSION, updatedAt, currentOrganization: null,
          plugins: rows.map(p => publicRow(p, Infinity)), nextCursor: null, removals: [],
        };
        const next = this.file + '.' + randomUUID() + '.tmp';
        fs.writeFileSync(next, JSON.stringify(persisted), { flag: 'wx', mode: 0o600 });
        fs.renameSync(next, this.file);
        this.plugins = rows;
        this.updatedAt = updatedAt;
        this.source = origin;
        this.failed = false;
        return true;
      } catch {
        continue;
      }
    }
    if (!this.failed) process.stderr.write('openmo-plugin-market: COMMUNITY_REFRESH_FAILED\n');
    this.failed = true;
    return false;
  }

  refresh() {
    this.running ??= this.sync().finally(() => { this.running = undefined; });
    return this.running;
  }

  start() {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  status() {
    return {
      updatedAt: this.updatedAt ? new Date(this.updatedAt).toISOString() : null,
      state: this.failed ? 'degraded' : !this.updatedAt ? 'loading' : 'ready',
    };
  }

  list() {
    const now = this.now();
    if (now - this.updatedAt > MAX_AGE_MS) return [];
    return this.plugins.map(row => publicRow(row, now));
  }

  private async get(suffix: string): Promise<unknown> {
    try {
      return await this.requestJson(this.source, suffix);
    } catch (err) {
      if (err instanceof CommunityError && err.status === 404) throw err;
      const fallback = origins.find(o => o !== this.source)!;
      try {
        return await this.requestJson(fallback, suffix);
      } catch (error) {
        throw error instanceof CommunityError ? error : new CommunityError();
      }
    }
  }

  async detail(row: VisiblePluginSummary, locale: string | null, updates: boolean) {
    const query = new URLSearchParams({ usage: 'none', includeUpdates: String(updates) });
    if (locale && /^[\w-]{1,32}$/.test(locale)) query.set('readmeLocale', locale);
    const data = await this.get('/' + row.id + '?' + query);
    const { plugin } = parseGetPluginResponse(data);
    const release = plugin.currentRelease;
    const expected = row.currentRelease;
    validate(isCommunity(plugin) && row.id === plugin.id && row.ghostId === plugin.ghostId &&
      release.id === expected.id && release.version === expected.version &&
      release.sha256 === expected.sha256 && release.sizeBytes === expected.sizeBytes);
    if (plugin.readme) {
      plugin.readme.images = plugin.readme.images.filter(i => activeIcon(i, this.now()));
    }
    const raw = data as { plugin: { currentRelease: { manifest: unknown } }; updates?: unknown };
    const notes = updates && Array.isArray(raw.updates) ? raw.updates.slice(0, 30).flatMap(entry => {
      if (typeof entry?.version !== 'string' || typeof entry?.publishedAt !== 'string' ||
          typeof entry?.releaseNotes !== 'string' || entry.releaseNotes.length > 16384) return [];
      return [{ version: entry.version, publishedAt: entry.publishedAt, releaseNotes: entry.releaseNotes }];
    }) : [];
    return {
      schemaVersion: PLUGIN_API_SCHEMA_VERSION,
      plugin: {
        ...plugin, defaultInstall: false,
        currentRelease: { ...release, icon: activeIcon(release.icon, this.now()), manifest: raw.plugin.currentRelease.manifest },
      },
      ...(updates ? { updates: notes } : {}),
    };
  }

  async download(row: VisiblePluginSummary) {
    const release = row.currentRelease;
    validate(/^[a-zA-Z0-9_-]+$/.test(release.id));
    const data = await this.get('/' + row.id + '/releases/' + release.id + '/download');
    const dl = parsePluginDownloadResponse(data);
    validate(dl.pluginId === row.id && dl.ghostId === row.ghostId && dl.namespace === null &&
      dl.releaseId === release.id && dl.sha256 === release.sha256 && dl.sizeBytes === release.sizeBytes &&
      validObjectUrl(dl.url) && Date.parse(dl.expiresAt) > this.now() + 5000);
    return dl;
  }

  async reviews(row: VisiblePluginSummary, params: URLSearchParams) {
    const query = new URLSearchParams();
    for (const key of ['limit', 'cursor', 'textOnly', 'unreplied', 'sort']) {
      const v = params.get(key);
      if (v && v.length <= 512) query.set(key, v);
    }
    return parsePluginReviewsPage(await this.get('/' + row.id + '/reviews?' + query));
  }
}
