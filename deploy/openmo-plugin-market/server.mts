import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import JSZip from 'jszip';
import {
  authorDeclaredNamespaceReason,
  collectGhostReadmeImagePaths,
  GHOST_MANIFEST_SUMMARY_MAX_CHARS,
  GHOST_LOCALE_MAX_BYTES,
  GHOST_README_IMAGE_MAX_BYTES,
  GHOST_README_IMAGES_MAX_TOTAL_BYTES,
  GHOST_README_MAX_BYTES,
  GHOST_README_MAX_IMAGES,
  parsePluginResolveRequest,
  PLUGIN_API_SCHEMA_VERSION,
  PLUGIN_MEMBER_UPLOAD_MAX_ARCHIVE_BYTES,
  selectGhostReadmePath,
  validateStoredGhostManifest,
  type GhostManifest,
  type PluginIconMetadata,
  type PluginReadmeDelivery,
  type PluginReadmeImageMetadata,
  type PluginRemovalNotice,
  type VisiblePluginSummary,
} from '@cindy/plugin-protocol';

import { pluginMarketCategory } from '../../packages/maker-shared/src/pluginMarketCategories.js';
import { CommunityError, CommunityIndex } from './community.mts';

const CATALOG_SCHEMA_VERSION = 1;
const MAX_PUBLISH_BODY_BYTES = PLUGIN_MEMBER_UPLOAD_MAX_ARCHIVE_BYTES + 2 * 1024 * 1024;
const MAX_ICON_BYTES = 512 * 1024;
const MAX_UPDATES_HISTORY = 10;
const OBJECT_EXPIRY_MS = 24 * 60 * 60 * 1000;
const SHA256_RE = /^[a-f0-9]{64}$/;
const CATEGORY_RE = /^[a-z][a-z0-9-]{0,31}$/;
const OFFICIAL_MODEL_FILTER = 'official-model-engines';
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const CURATED_RECOMMENDATION_IDS = [
  'cindy-github',
  'cindy-web-search',
  'cindy-art',
  'cindy-mermaid',
  'agent-desktop',
  'my-browser',
  'cindy-simulator',
  'project-board',
  'prompt-library',
  'agentcompass',
  'google-drive',
  'slack',
] as const;

export interface StoredObjectAsset {
  sha256: string;
  sizeBytes: number;
  mimeType: string;
}

export interface StoredReadmeEntry {
  path: string;
  markdown: string;
  images: Array<StoredObjectAsset & { path: string }>;
}

export interface StoredUpdateEntry {
  version: string;
  publishedAt: string;
  releaseNotes: string;
}

export interface StoredPluginRecord {
  id: string;
  ghostId: string;
  name: string;
  description: string | null;
  whenToUse?: string;
  author: string | null;
  displayAuthor?: string | null;
  marketCategory: string;
  publisherKind: 'official' | 'personal';
  defaultInstall: boolean;
  releaseId: string;
  version: string;
  archiveSha256: string;
  archiveSizeBytes: number;
  publishedAt: string;
  icon: StoredObjectAsset | null;
  manifest: GhostManifest;
  localizedSearch?: string[];
  readmes: Record<string, StoredReadmeEntry>;
  updates: StoredUpdateEntry[];
  downloadCount: number;
}

export interface StoredCatalogData {
  schemaVersion: typeof CATALOG_SCHEMA_VERSION;
  updatedAt: string;
  plugins: Record<string, StoredPluginRecord>;
  removals: PluginRemovalNotice[];
  objectMimeTypes: Record<string, string>;
}

export interface OpenMoPluginMarketOptions {
  community?: CommunityIndex;
  dataDir: string;
  publicOrigin: string;
  publishToken?: string | null;
  host?: string;
  port?: number;
  now?: () => Date;
}

export interface PublishMetadata {
  publisherKind: 'official' | 'personal';
  marketCategory?: string;
  defaultInstall: boolean;
  displayAuthor?: string | null;
  releaseNotes?: string;
  publishedAt?: string;
}

class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function sha256Hex(input: Buffer | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function deterministicPluginId(ghostId: string): string {
  return `c${sha256Hex(`openmo-plugin:${ghostId}`).slice(0, 24)}`;
}

function deterministicReleaseId(ghostId: string, version: string, archiveSha256: string): string {
  return `r${sha256Hex(`${ghostId}:${version}:${archiveSha256}`).slice(0, 24)}`;
}

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

function sanitizeText(value: string | undefined): string {
  return (value ?? '').replace(CONTROL_CHARS_RE, '').trim();
}

async function localizedSearchTerms(zip: JSZip, prefix: string, manifest: GhostManifest) {
  const terms = new Set<string>();
  for (const file of new Set(Object.values(manifest.locales ?? {}))) {
    const entry = file && zip.file(prefix + file);
    if (!entry) continue;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const bytes of new Readable().wrap(entry.nodeStream('nodebuffer'))) {
      size += bytes.length;
      if (size > GHOST_LOCALE_MAX_BYTES) break;
      chunks.push(Buffer.from(bytes));
    }
    if (size > GHOST_LOCALE_MAX_BYTES) continue;
    let resource;
    try {
      resource = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      continue;
    }
    for (const value of [resource?.name, resource?.description, resource?.whenToUse]) {
      if (typeof value === 'string' && value.length <= GHOST_MANIFEST_SUMMARY_MAX_CHARS) {
        terms.add(sanitizeText(value));
      }
    }
  }
  return [...terms];
}

function detectSingleTopFolderPrefix(names: string[]): string {
  let top: string | null = null;
  for (const name of names) {
    const normalized = name.replace(/\\/g, '/');
    if (normalized.startsWith('__MACOSX/')) continue;
    const slash = normalized.indexOf('/');
    if (slash <= 0) return '';
    const first = normalized.slice(0, slash);
    if (top === null) top = first;
    else if (top !== first) return '';
  }
  return top === null ? '' : `${top}/`;
}

function detectImageMimeType(filePath: string, bytes: Buffer): string | null {
  if (bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 6 &&
    (bytes.subarray(0, 6).toString('ascii') === 'GIF87a' || bytes.subarray(0, 6).toString('ascii') === 'GIF89a')) {
    return 'image/gif';
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.svg')) {
    const head = bytes.subarray(0, 512).toString('utf8').trimStart();
    if (head.startsWith('<svg') || head.startsWith('<?xml')) return 'image/svg+xml';
  }
  return null;
}

function safeTimingEqual(actual: string, expected: string): boolean {
  const actualHash = crypto.createHash('sha256').update(actual).digest();
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function isOfficialModelEngine(manifest: GhostManifest): boolean {
  const record = manifest as unknown as Record<string, unknown>;
  const models = record.models;
  const harnesses = record.harnesses;
  return (Array.isArray(models) && models.length > 0) ||
    (Array.isArray(harnesses) && harnesses.length > 0);
}

export function toDeliveryManifest(stored: GhostManifest) {
  const { setup, ...manifest } = stored;
  return {
    ...manifest,
    namespace: null,
    ...(setup ? {
      setup: {
        requires: setup.requires.map(group => ({
          anyOf: group.anyOf.map(item => item.kind === 'kv'
            ? { kv: item.key, label: item.label }
            : item.kind + ':' + item.key),
        })),
      },
    } : {}),
  };
}

function emptyCatalog(nowIso: string): StoredCatalogData {
  return {
    schemaVersion: CATALOG_SCHEMA_VERSION,
    updatedAt: nowIso,
    plugins: {},
    removals: [],
    objectMimeTypes: {},
  };
}

export class OpenMoPluginMarketStore {
  private readonly objectsDir: string;
  private readonly catalogPath: string;
  private data: StoredCatalogData;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly dataDir: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.objectsDir = path.join(dataDir, 'objects');
    this.catalogPath = path.join(dataDir, 'catalog.v1.json');
    fs.mkdirSync(this.objectsDir, { recursive: true, mode: 0o700 });
    this.data = this.loadCatalog();
  }

  private loadCatalog(): StoredCatalogData {
    if (!fs.existsSync(this.catalogPath)) return emptyCatalog(this.now().toISOString());
    try {
      const parsed = JSON.parse(fs.readFileSync(this.catalogPath, 'utf8')) as Partial<StoredCatalogData>;
      if (parsed && parsed.schemaVersion === CATALOG_SCHEMA_VERSION && parsed.plugins && typeof parsed.plugins === 'object') {
        return {
          schemaVersion: CATALOG_SCHEMA_VERSION,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : this.now().toISOString(),
          plugins: parsed.plugins,
          removals: Array.isArray(parsed.removals) ? parsed.removals : [],
          objectMimeTypes: parsed.objectMimeTypes && typeof parsed.objectMimeTypes === 'object' ? parsed.objectMimeTypes : {},
        };
      }
    } catch {
      return emptyCatalog(this.now().toISOString());
    }
    return emptyCatalog(this.now().toISOString());
  }

  private persistCatalog(): void {
    const tmpPath = `${this.catalogPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmpPath, this.catalogPath);
  }

  private writeObject(bytes: Buffer, mimeType: string): StoredObjectAsset {
    const hash = sha256Hex(bytes);
    const target = path.join(this.objectsDir, hash);
    if (!fs.existsSync(target)) {
      const tmpPath = `${target}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(tmpPath, bytes, { mode: 0o600 });
      fs.renameSync(tmpPath, target);
    }
    this.data.objectMimeTypes[hash] = mimeType;
    return { sha256: hash, sizeBytes: bytes.byteLength, mimeType };
  }

  getObjectPath(hash: string): { filePath: string; mimeType: string; sizeBytes: number } | null {
    if (!SHA256_RE.test(hash)) return null;
    const filePath = path.join(this.objectsDir, hash);
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    return {
      filePath,
      mimeType: this.data.objectMimeTypes[hash] ?? 'application/octet-stream',
      sizeBytes: stat.size,
    };
  }

  stats(): { pluginCount: number; updatedAt: string } {
    return { pluginCount: Object.keys(this.data.plugins).length, updatedAt: this.data.updatedAt };
  }

  listRecords(): StoredPluginRecord[] {
    return Object.values(this.data.plugins).sort((a, b) => a.ghostId.localeCompare(b.ghostId));
  }

  listRemovals(): PluginRemovalNotice[] {
    return [...this.data.removals];
  }

  findByPluginId(pluginId: string): StoredPluginRecord | null {
    for (const record of Object.values(this.data.plugins)) {
      if (record.id === pluginId) return record;
    }
    return null;
  }

  findByGhostId(ghostId: string): StoredPluginRecord | null {
    return this.data.plugins[ghostId] ?? null;
  }

  incrementDownload(pluginId: string): void {
    const record = this.findByPluginId(pluginId);
    if (!record) return;
    record.downloadCount = (record.downloadCount ?? 0) + 1;
  }

  async publishArchive(archiveBytes: Buffer, meta: PublishMetadata): Promise<StoredPluginRecord> {
    const task = this.writeQueue.then(() => this.publishArchiveUnsafe(archiveBytes, meta));
    this.writeQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  private async publishArchiveUnsafe(archiveBytes: Buffer, meta: PublishMetadata): Promise<StoredPluginRecord> {
    if (archiveBytes.byteLength === 0 || archiveBytes.byteLength > PLUGIN_MEMBER_UPLOAD_MAX_ARCHIVE_BYTES) {
      throw new HttpError(400, 'INVALID_ARCHIVE_SIZE', 'Archive size is outside allowed bounds');
    }
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(archiveBytes);
    } catch {
      throw new HttpError(400, 'INVALID_ARCHIVE', 'Uploaded file is not a valid ZIP archive');
    }
    const prefix = detectSingleTopFolderPrefix(Object.keys(zip.files));
    const manifestEntry = zip.file(`${prefix}ghost.json`);
    if (!manifestEntry) {
      throw new HttpError(400, 'MANIFEST_MISSING', 'Archive does not contain ghost.json');
    }
    let rawManifest: unknown;
    try {
      rawManifest = JSON.parse(await manifestEntry.async('text'));
    } catch {
      throw new HttpError(400, 'MANIFEST_INVALID_JSON', 'ghost.json is not valid JSON');
    }
    const reservedReason = authorDeclaredNamespaceReason(rawManifest);
    if (reservedReason) {
      throw new HttpError(400, 'MANIFEST_INVALID', reservedReason);
    }
    const validated = validateStoredGhostManifest(rawManifest);
    if (!validated.ok) {
      throw new HttpError(400, 'MANIFEST_INVALID', validated.reason);
    }
    const manifest = validated.manifest;
    const ghostId = manifest.id;
    const pluginId = deterministicPluginId(ghostId);
    const archiveAsset = this.writeObject(archiveBytes, 'application/octet-stream');
    const releaseId = deterministicReleaseId(ghostId, manifest.version, archiveAsset.sha256);

    let iconAsset: StoredObjectAsset | null = null;
    if (typeof manifest.icon === 'string' && manifest.icon.trim().length > 0) {
      const normalizedIconPath = manifest.icon.replace(/^\/+/, '');
      const iconEntry = zip.file(`${prefix}${normalizedIconPath}`);
      if (iconEntry && !iconEntry.dir) {
        const iconBytes = await iconEntry.async('nodebuffer');
        if (iconBytes.byteLength > 0 && iconBytes.byteLength <= MAX_ICON_BYTES) {
          const mimeType = detectImageMimeType(normalizedIconPath, iconBytes);
          if (mimeType) {
            iconAsset = this.writeObject(iconBytes, mimeType);
          }
        }
      }
    }

    const readmes: Record<string, StoredReadmeEntry> = {};
    if (manifest.readme) {
      for (const [locale, relPath] of Object.entries(manifest.readme)) {
        if (typeof relPath !== 'string' || !relPath) continue;
        const readmeEntry = zip.file(`${prefix}${relPath}`);
        if (!readmeEntry || readmeEntry.dir) continue;
        const readmeBytes = await readmeEntry.async('nodebuffer');
        if (readmeBytes.byteLength > GHOST_README_MAX_BYTES) continue;
        const markdown = readmeBytes.toString('utf8');
        const imagePaths = collectGhostReadmeImagePaths(markdown, relPath).slice(0, GHOST_README_MAX_IMAGES);
        const images: Array<StoredObjectAsset & { path: string }> = [];
        let totalImageBytes = 0;
        for (const imagePath of imagePaths) {
          const imageEntry = zip.file(`${prefix}${imagePath}`);
          if (!imageEntry || imageEntry.dir) continue;
          const imageBytes = await imageEntry.async('nodebuffer');
          if (imageBytes.byteLength === 0 || imageBytes.byteLength > GHOST_README_IMAGE_MAX_BYTES) continue;
          if (totalImageBytes + imageBytes.byteLength > GHOST_README_IMAGES_MAX_TOTAL_BYTES) break;
          const mimeType = detectImageMimeType(imagePath, imageBytes);
          if (!mimeType) continue;
          const stored = this.writeObject(imageBytes, mimeType);
          totalImageBytes += imageBytes.byteLength;
          images.push({ ...stored, path: imagePath });
        }
        readmes[locale] = { path: relPath, markdown, images };
      }
    }

    const publishedAt = meta.publishedAt && Number.isFinite(Date.parse(meta.publishedAt))
      ? new Date(meta.publishedAt).toISOString()
      : this.now().toISOString();
    const existing = this.data.plugins[ghostId];
    const updates: StoredUpdateEntry[] = existing?.updates ? [...existing.updates] : [];
    const releaseNotes = sanitizeText(meta.releaseNotes);
    if (releaseNotes) {
      const filtered = updates.filter((entry) => entry.version !== manifest.version);
      filtered.unshift({ version: manifest.version, publishedAt, releaseNotes: releaseNotes.slice(0, 16_384) });
      updates.splice(0, updates.length, ...filtered.slice(0, MAX_UPDATES_HISTORY));
    }

    const rawWhenToUse = sanitizeText(manifest.whenToUse);
    const whenToUse = rawWhenToUse && rawWhenToUse.length <= GHOST_MANIFEST_SUMMARY_MAX_CHARS
      ? rawWhenToUse
      : undefined;

    const resolvedCategory = meta.marketCategory && CATEGORY_RE.test(meta.marketCategory)
      ? meta.marketCategory
      : pluginMarketCategory({ ghostId, scope: 'public', sourceType: 'server' });

    const displayAuthor = meta.displayAuthor === undefined
      ? existing?.displayAuthor
      : meta.displayAuthor === null
        ? null
        : sanitizeText(meta.displayAuthor).slice(0, 100) || null;

    const record: StoredPluginRecord = {
      id: pluginId,
      ghostId,
      name: manifest.name,
      description: manifest.description ?? null,
      ...(whenToUse ? { whenToUse } : {}),
      author: manifest.author ?? null,
      ...(displayAuthor !== undefined ? { displayAuthor } : {}),
      marketCategory: resolvedCategory,
      publisherKind: meta.publisherKind,
      defaultInstall: meta.defaultInstall,
      releaseId,
      version: manifest.version,
      archiveSha256: archiveAsset.sha256,
      archiveSizeBytes: archiveAsset.sizeBytes,
      publishedAt,
      icon: iconAsset,
      manifest,
      localizedSearch: await localizedSearchTerms(zip, prefix, manifest),
      readmes,
      updates,
      downloadCount: existing?.downloadCount ?? 0,
    };

    this.data.plugins[ghostId] = record;
    this.data.removals = this.data.removals.filter((entry) => entry.ghostId !== ghostId);
    this.data.updatedAt = this.now().toISOString();
    this.persistCatalog();
    return record;
  }

  async removePlugin(ghostId: string, purge: boolean): Promise<boolean> {
    const task = this.writeQueue.then(() => {
      const existing = this.data.plugins[ghostId];
      if (!existing) return false;
      delete this.data.plugins[ghostId];
      if (purge) {
        this.data.removals = [
          ...this.data.removals.filter((entry) => entry.ghostId !== ghostId),
          {
            pluginId: existing.id,
            ghostId: existing.ghostId,
            scope: 'public',
            namespace: null,
            organizationId: null,
            action: 'purge',
            removedAt: this.now().toISOString(),
          },
        ];
      }
      this.data.updatedAt = this.now().toISOString();
      this.persistCatalog();
      return true;
    });
    this.writeQueue = task.then(() => undefined, () => undefined);
    return task;
  }
}

function readRequestBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.byteLength;
      if (total > maxBytes) {
        req.destroy();
        fail(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds limit'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (error) => fail(error));
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });
  });
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.byteLength),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

function parseOffsetCursor(cursor: string | null): number {
  if (!cursor) return 0;
  if (!/^\d+$/.test(cursor)) {
    throw new HttpError(400, 'INVALID_PARAMS', 'Invalid pagination cursor');
  }
  const parsed = Number(cursor);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new HttpError(400, 'INVALID_PARAMS', 'Invalid pagination cursor');
  }
  return parsed;
}

function parseLimit(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, 100);
}

type Listing = StoredPluginRecord | VisiblePluginSummary;

function matchesSearchQuery(record: Listing, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  const haystack = [
    record.ghostId,
    record.name,
    record.description ?? '',
    record.whenToUse ?? '',
    record.author ?? '',
    record.displayAuthor ?? '',
    record.marketCategory,
    ...('manifest' in record ? record.localizedSearch ?? [] : []),
    ...('manifest' in record ? record.manifest.skill?.items.map(item => item.name) ?? [] : []),
  ]
    .join(' ')
    .toLocaleLowerCase();
  return haystack.includes(needle);
}

function decodeHeaderReleaseNotes(req: http.IncomingMessage): string | undefined {
  const b64 = req.headers['x-openmo-release-notes-b64'];
  if (typeof b64 === 'string' && b64.trim()) {
    try {
      return Buffer.from(b64.trim(), 'base64').toString('utf8');
    } catch {
      return undefined;
    }
  }
  const plain = req.headers['x-openmo-release-notes'];
  return typeof plain === 'string' && plain.trim() ? plain : undefined;
}

export function createOpenMoPluginMarketServer(options: OpenMoPluginMarketOptions): {
  server: http.Server;
  store: OpenMoPluginMarketStore;
} {
  const publicOrigin = trimTrailingSlashes(options.publicOrigin);
  const now = options.now ?? (() => new Date());
  const store = new OpenMoPluginMarketStore(options.dataDir, now);
  const community = options.community;
  const publishToken = options.publishToken?.trim() || null;

  const objectUrl = (hash: string, query?: string): string =>
    `${publicOrigin}/plugin-objects/${hash}${query ? `?${query}` : ''}`;

  const toIconMetadata = (asset: StoredObjectAsset | null): PluginIconMetadata | null => {
    if (!asset) return null;
    const expiresAt = new Date(now().getTime() + OBJECT_EXPIRY_MS).toISOString();
    return {
      mimeType: asset.mimeType,
      sha256: asset.sha256,
      sizeBytes: asset.sizeBytes,
      url: objectUrl(asset.sha256),
      expiresAt,
    };
  };

  const toSummary = (record: StoredPluginRecord): VisiblePluginSummary => ({
    id: record.id,
    ghostId: record.ghostId,
    name: record.name,
    description: record.description,
    ...(record.whenToUse ? { whenToUse: record.whenToUse } : {}),
    author: record.author,
    ...(record.displayAuthor !== undefined ? { displayAuthor: record.displayAuthor } : {}),
    marketCategory: record.marketCategory,
    publisherKind: record.publisherKind,
    scope: 'public',
    namespace: null,
    organizationId: null,
    defaultInstall: record.defaultInstall,
    currentRelease: {
      id: record.releaseId,
      version: record.version,
      sha256: record.archiveSha256,
      sizeBytes: record.archiveSizeBytes,
      publishedAt: record.publishedAt,
      icon: toIconMetadata(record.icon),
    },
    ...(record.downloadCount > 0 ? {
      downloadStatistics: { requestCount: String(record.downloadCount) },
    } : {}),
  });

  const external = (): VisiblePluginSummary[] => {
    if (!community) return [];
    const locals = store.listRecords();
    const blockedNames = new Set(locals.map(p => p.ghostId));
    const blockedIds = new Set(locals.map(p => p.id));
    for (const removal of store.listRemovals()) {
      blockedNames.add(removal.ghostId);
      blockedIds.add(removal.pluginId);
    }
    return community.list().filter(p => !blockedNames.has(p.ghostId) && !blockedIds.has(p.id));
  };

  const summaryOf = (p: Listing) => 'manifest' in p ? toSummary(p) : p;
  const list = (): Listing[] => [...store.listRecords(), ...external()]
    .sort((a, b) => a.ghostId.localeCompare(b.ghostId));

  const toReadmeDelivery = (
    record: StoredPluginRecord,
    readmeLocale: string | null,
  ): PluginReadmeDelivery | null | undefined => {
    if (!record.manifest.readme) return undefined;
    const selectedPath = selectGhostReadmePath(record.manifest.readme, readmeLocale);
    if (!selectedPath) return null;
    const matched = Object.values(record.readmes).find((entry) => entry.path === selectedPath)
      ?? record.readmes.en
      ?? Object.values(record.readmes)[0];
    if (!matched) return null;
    const expiresAt = new Date(now().getTime() + OBJECT_EXPIRY_MS).toISOString();
    const images: PluginReadmeImageMetadata[] = matched.images.map((image) => ({
      path: image.path,
      mimeType: image.mimeType,
      sha256: image.sha256,
      sizeBytes: image.sizeBytes,
      url: objectUrl(image.sha256),
      expiresAt,
    }));
    return {
      path: matched.path,
      markdown: matched.markdown,
      images,
    };
  };

  const toDetail = (record: StoredPluginRecord, readmeLocale: string | null) => {
    const summary = toSummary(record);
    const readme = toReadmeDelivery(record, readmeLocale);
    return {
      ...summary,
      currentRelease: {
        ...summary.currentRelease,
        manifest: toDeliveryManifest(record.manifest),
      },
      ...(readme !== undefined ? { readme } : {}),
    };
  };

  const requirePublishAuth = (req: http.IncomingMessage): void => {
    if (!publishToken) {
      throw new HttpError(503, 'PUBLISH_DISABLED', 'Plugin publishing is not configured');
    }
    const auth = req.headers.authorization;
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Missing bearer token');
    }
    const supplied = auth.slice('Bearer '.length).trim();
    if (!supplied || !safeTimingEqual(supplied, publishToken)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Invalid publish token');
    }
  };

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    if (method === 'GET' && pathname === '/api/plugins/health') {
      const local = store.stats();
      const count = external().length;
      sendJson(res, 200, {
        ok: true, ...local, pluginCount: local.pluginCount + count,
        ...(community ? { community: { ...community.status(), count } } : {}),
      });
      return;
    }

    if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/plugin-objects/')) {
      const hash = pathname.slice('/plugin-objects/'.length);
      const object = store.getObjectPath(hash);
      if (!object) {
        sendJson(res, 404, { code: 'NOT_FOUND', message: 'Object not found' });
        return;
      }
      res.writeHead(200, {
        'content-type': object.mimeType,
        'content-length': String(object.sizeBytes),
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(object.filePath);
      stream.on('error', () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      stream.pipe(res);
      return;
    }

    if (method === 'POST' && pathname === '/api/plugins/internal/publish') {
      requirePublishAuth(req);
      const body = await readRequestBody(req, MAX_PUBLISH_BODY_BYTES);
      const rawKind = req.headers['x-openmo-publisher-kind'];
      const publisherKind = rawKind === 'personal' ? 'personal' : 'official';
      const rawCategory = req.headers['x-openmo-market-category'];
      const marketCategory = typeof rawCategory === 'string' && CATEGORY_RE.test(rawCategory.trim())
        ? rawCategory.trim()
        : undefined;
      const defaultInstall = req.headers['x-openmo-default-install'] === 'true';
      const rawDisplayAuthor = req.headers['x-openmo-display-author'];
      const displayAuthor = typeof rawDisplayAuthor === 'string'
        ? (rawDisplayAuthor.trim() || null)
        : undefined;
      const rawPublishedAt = req.headers['x-openmo-published-at'];
      const publishedAt = typeof rawPublishedAt === 'string' ? rawPublishedAt.trim() : undefined;
      const releaseNotes = decodeHeaderReleaseNotes(req);
      const record = await store.publishArchive(body, {
        publisherKind,
        marketCategory,
        defaultInstall,
        displayAuthor,
        releaseNotes,
        publishedAt,
      });
      sendJson(res, 200, {
        ok: true,
        pluginId: record.id,
        ghostId: record.ghostId,
        releaseId: record.releaseId,
        version: record.version,
        sha256: record.archiveSha256,
        sizeBytes: record.archiveSizeBytes,
      });
      return;
    }

    if (method === 'DELETE' && pathname.startsWith('/api/plugins/internal/plugins/')) {
      requirePublishAuth(req);
      const ghostId = decodeURIComponent(pathname.slice('/api/plugins/internal/plugins/'.length));
      const purge = url.searchParams.get('purge') === 'true';
      const removed = await store.removePlugin(ghostId, purge);
      if (!removed) {
        sendJson(res, 404, { code: 'NOT_FOUND', message: 'Plugin not found' });
        return;
      }
      sendJson(res, 200, { ok: true, ghostId, purged: purge });
      return;
    }

    if (method === 'GET' && pathname === '/api/plugins/usage/capabilities') {
      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Usage reporting not enabled' });
      return;
    }

    if (method === 'GET' && pathname === '/api/plugins/catalog') {
      const scope = url.searchParams.get('scope') ?? 'all';
      const query = url.searchParams.get('query') ?? '';
      const limit = parseLimit(url.searchParams.get('limit'), 12);
      const offset = parseOffsetCursor(url.searchParams.get('cursor'));
      const includeCounts = url.searchParams.get('counts') !== 'false';
      const filter = url.searchParams.get('filter');
      const sort = url.searchParams.get('sort');

      if (filter && filter !== OFFICIAL_MODEL_FILTER) {
        throw new HttpError(400, 'INVALID_PARAMS', 'Unsupported catalog filter');
      }

      let records = list().filter((record) => matchesSearchQuery(record, query));
      if (filter === OFFICIAL_MODEL_FILTER) {
        records = records.filter((record) =>
          'manifest' in record && record.publisherKind === 'official' && isOfficialModelEngine(record.manifest));
      }
      if (sort === 'latest' || sort === 'updated') {
        const time = (p: Listing) => Date.parse('manifest' in p ? p.publishedAt : p.currentRelease.publishedAt);
        records.sort((a, b) => time(b) - time(a) || a.ghostId.localeCompare(b.ghostId));
      }

      const publicCount = records.length;
      const officialCount = records.filter((record) => record.publisherKind === 'official').length;
      const communityCount = records.filter((record) => record.publisherKind === 'personal').length;

      const scoped = scope === 'all' || scope === 'public' ? records : [];
      const pageRecords = scoped.slice(offset, offset + limit);
      const nextOffset = offset + pageRecords.length;

      sendJson(res, 200, {
        schemaVersion: PLUGIN_API_SCHEMA_VERSION,
        plugins: pageRecords.map(summaryOf),
        nextCursor: nextOffset < scoped.length ? String(nextOffset) : null,
        currentOrganization: null,
        ...(filter === OFFICIAL_MODEL_FILTER ? { filterApplied: OFFICIAL_MODEL_FILTER } : {}),
        counts: includeCounts
          ? {
              all: publicCount,
              public: publicCount,
              organization: 0,
              personal: 0,
              official: officialCount,
              community: communityCount,
            }
          : null,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/plugins/recommendations') {
      const publishers = url.searchParams.get('publishers') === 'public' ? 'public' : 'official';
      const all = list().filter(record =>
        publishers === 'public' || record.publisherKind === 'official').map(summaryOf);
      const byGhost = new Map(all.map((record) => [record.ghostId, record]));
      const chosen: VisiblePluginSummary[] = [];
      const seen = new Set<string>();
      for (const ghostId of CURATED_RECOMMENDATION_IDS) {
        const hit = byGhost.get(ghostId);
        if (hit && !seen.has(hit.ghostId)) {
          seen.add(hit.ghostId);
          chosen.push(hit);
        }
      }
      const remaining = all
        .filter((record) => !seen.has(record.ghostId))
        .sort((a, b) => Date.parse(b.currentRelease.publishedAt) - Date.parse(a.currentRelease.publishedAt) || a.ghostId.localeCompare(b.ghostId));
      for (const record of remaining) {
        if (chosen.length >= 12) break;
        chosen.push(record);
      }
      const endMs = now().getTime();
      const startMs = endMs - 86_400_000;
      sendJson(res, 200, {
        schemaVersion: PLUGIN_API_SCHEMA_VERSION,
        windowStart: new Date(startMs).toISOString(),
        windowEnd: new Date(endMs).toISOString(),
        plugins: chosen.slice(0, 12),
        currentOrganization: null,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/plugins/defaults') {
      const limit = parseLimit(url.searchParams.get('limit'), 100);
      const offset = parseOffsetCursor(url.searchParams.get('cursor'));
      const defaults = store.listRecords().filter((record) => record.defaultInstall);
      const pageRecords = defaults.slice(offset, offset + limit);
      const nextOffset = offset + pageRecords.length;
      sendJson(res, 200, {
        schemaVersion: PLUGIN_API_SCHEMA_VERSION,
        plugins: pageRecords.map(toSummary),
        nextCursor: nextOffset < defaults.length ? String(nextOffset) : null,
        currentOrganization: null,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/plugins/resolve') {
      const rawBody = await readRequestBody(req, 256 * 1024);
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody.toString('utf8'));
      } catch {
        throw new HttpError(400, 'INVALID_PARAMS', 'Request body must be valid JSON');
      }
      let resolveReq;
      try {
        resolveReq = parsePluginResolveRequest(parsedJson);
      } catch (error) {
        throw new HttpError(400, 'INVALID_PARAMS', error instanceof Error ? error.message : 'Invalid resolve request');
      }
      const records = list();
      const byId = new Map(records.map(p => [p.id, p]));
      const byGhost = new Map(records.map(p => [p.ghostId, p]));
      const results = resolveReq.targets.map((target) => {
        const record = target.pluginId
          ? byId.get(target.pluginId)
          : target.namespace === null
            ? byGhost.get(target.ghostId)
            : null;
        if (!record) {
          return { key: target.key, status: 'unavailable' as const };
        }
        return {
          key: target.key,
          status: 'available' as const,
          plugin: summaryOf(record),
          matchesQuery: resolveReq.query ? matchesSearchQuery(record, resolveReq.query) : true,
        };
      });
      const targetRemovals = store.listRemovals().filter((notice) =>
        resolveReq.targets.some((target) =>
          target.pluginId
            ? target.pluginId === notice.pluginId
            : target.ghostId === notice.ghostId && target.namespace === (notice.namespace ?? null)));
      sendJson(res, 200, {
        schemaVersion: PLUGIN_API_SCHEMA_VERSION,
        results,
        removals: targetRemovals,
        currentOrganization: null,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/plugins') {
      const scope = url.searchParams.get('scope') ?? 'all';
      const query = url.searchParams.get('query') ?? '';
      const limit = parseLimit(url.searchParams.get('limit'), 100);
      const offset = parseOffsetCursor(url.searchParams.get('cursor'));
      const records = scope === 'all' || scope === 'public'
        ? list().filter((record) => matchesSearchQuery(record, query))
        : [];
      const pageRecords = records.slice(offset, offset + limit);
      const nextOffset = offset + pageRecords.length;
      sendJson(res, 200, {
        schemaVersion: PLUGIN_API_SCHEMA_VERSION,
        plugins: pageRecords.map(summaryOf),
        nextCursor: nextOffset < records.length ? String(nextOffset) : null,
        removals: offset === 0 ? store.listRemovals() : [],
        currentOrganization: null,
      });
      return;
    }

    const publicRoute = /^\/api\/plugins\/(c[a-z0-9]{24})(?:\/(reviews)|\/releases\/([a-zA-Z0-9_-]+)\/download)?$/.exec(pathname);
    if (method === 'GET' && publicRoute && community) {
      const [, id, reviews, release] = publicRoute;
      const row = external().find(p => p.id === id);
      if (row) {
        if (release && row.currentRelease.id !== release) throw new HttpError(404, 'NOT_FOUND', 'Plugin release not found');
        try {
          const data = release ? await community.download(row)
            : reviews ? await community.reviews(row, url.searchParams)
            : await community.detail(row, url.searchParams.get('readmeLocale'), url.searchParams.get('includeUpdates') === 'true');
          const current = external().find(p => p.id === id);
          if (current?.ghostId !== row.ghostId || current.currentRelease.sha256 !== row.currentRelease.sha256) {
            throw new CommunityError(404);
          }
          sendJson(res, 200, data);
          return;
        } catch (error) {
          if (error instanceof CommunityError && error.status === 404) throw new HttpError(404, 'NOT_FOUND', 'Plugin not found');
          throw new HttpError(502, 'COMMUNITY_UNAVAILABLE', 'Community metadata unavailable');
        }
      }
    }

    const downloadMatch = /^\/api\/plugins\/([^/]+)\/releases\/([^/]+)\/download$/.exec(pathname);
    if (method === 'GET' && downloadMatch) {
      const pluginId = decodeURIComponent(downloadMatch[1]!);
      const releaseId = decodeURIComponent(downloadMatch[2]!);
      const record = store.findByPluginId(pluginId);
      if (!record || record.releaseId !== releaseId) {
        sendJson(res, 404, { code: 'NOT_FOUND', message: 'Plugin release not found' });
        return;
      }
      store.incrementDownload(record.id);
      const expiresAt = new Date(now().getTime() + OBJECT_EXPIRY_MS).toISOString();
      sendJson(res, 200, {
        pluginId: record.id,
        releaseId: record.releaseId,
        ghostId: record.ghostId,
        namespace: null,
        url: objectUrl(record.archiveSha256),
        expiresAt,
        sha256: record.archiveSha256,
        sizeBytes: record.archiveSizeBytes,
      });
      return;
    }

    const reviewsMatch = /^\/api\/plugins\/([^/]+)\/reviews$/.exec(pathname);
    if (method === 'GET' && reviewsMatch) {
      const pluginId = decodeURIComponent(reviewsMatch[1]!);
      if (!store.findByPluginId(pluginId)) {
        sendJson(res, 404, { code: 'NOT_FOUND', message: 'Plugin not found' });
        return;
      }
      sendJson(res, 200, {
        items: [],
        textCount: 0,
        unrepliedCount: 0,
        nextCursor: null,
        summary: {
          average: null,
          count: 0,
          distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
        },
      });
      return;
    }

    const detailMatch = /^\/api\/plugins\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && detailMatch) {
      const pluginId = decodeURIComponent(detailMatch[1]!);
      const record = store.findByPluginId(pluginId);
      if (!record) {
        sendJson(res, 404, { code: 'NOT_FOUND', message: 'Plugin not found' });
        return;
      }
      const readmeLocale = url.searchParams.get('readmeLocale');
      const includeUpdates = url.searchParams.get('includeUpdates') === 'true';
      sendJson(res, 200, {
        schemaVersion: PLUGIN_API_SCHEMA_VERSION,
        plugin: toDetail(record, readmeLocale),
        ...(includeUpdates ? { updates: record.updates } : {}),
      });
      return;
    }

    sendJson(res, 404, { code: 'NOT_FOUND', message: 'Route not found' });
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((error) => {
      if (error instanceof HttpError) {
        sendJson(res, error.statusCode, { code: error.code, message: error.message });
        return;
      }
      sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Internal server error' });
    });
  });

  return { server, store };
}

function resolvePublishTokenFromEnv(): string | null {
  const tokenFile = process.env.OPENMO_PLUGIN_MARKET_PUBLISH_TOKEN_FILE?.trim();
  if (tokenFile) {
    return fs.readFileSync(tokenFile, 'utf8').trim() || null;
  }
  return process.env.OPENMO_PLUGIN_MARKET_PUBLISH_TOKEN?.trim() || null;
}

export function startFromEnv(): http.Server {
  const host = process.env.OPENMO_PLUGIN_MARKET_HOST?.trim() || '127.0.0.1';
  const port = Number(process.env.OPENMO_PLUGIN_MARKET_PORT?.trim() || '47830');
  const publicOrigin = process.env.OPENMO_PLUGIN_MARKET_PUBLIC_ORIGIN?.trim() || 'https://relay.openmo.dev';
  const dataDir = process.env.OPENMO_PLUGIN_MARKET_DATA_DIR?.trim() || '/var/lib/openmo-plugin-market';
  const publishToken = resolvePublishTokenFromEnv();
  const community = process.env.OPENMO_PLUGIN_MARKET_CINDY_COMMUNITY === '1'
    ? new CommunityIndex({ dataDir }) : undefined;
  const { server } = createOpenMoPluginMarketServer({
    community,
    dataDir,
    publicOrigin,
    publishToken,
    host,
    port,
  });
  server.listen(port, host, () => {
    community?.start();
    process.stdout.write(`openmo-plugin-market listening on http://${host}:${port} (public: ${publicOrigin})\n`);
  });
  server.once('close', () => community?.stop());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startFromEnv();
}
