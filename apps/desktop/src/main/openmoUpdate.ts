import { app, net, Notification, shell } from 'electron';
import type { Manifest, PlatformAsset } from './manifestService.js';
import { openMoMacCanAutoInstall } from './openmoMacIdentity.js';
import { parseAppUpdateVersion } from './updateVersionPolicy.js';

const repository = 'heiyuan0801/cindy';
const releases = 'https://github.com/' + repository + '/releases';
const api = 'https://api.github.com/repos/' + repository + '/releases';
const officialManifests = new WeakSet<Manifest>();
const missing = Symbol('no release');
const maxMetadataBytes = 4 * 1024 * 1024;
const cachedMetadata = new Map<string, { etag: string; data: unknown }>();
let retryAfter = 0;
const releaseHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);

type Release = { version: string; date: string; body: string; assets: unknown[] };

function stable(version: unknown): version is string {
  return typeof version === 'string' && version !== '0.0.0' && /^\d+\.\d+\.\d+$/.test(version) && parseAppUpdateVersion(version) === version;
}

function parseRelease(value: unknown): Release | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  const version = typeof r.tag_name === 'string' && r.tag_name.startsWith('v') ? r.tag_name.slice(1) : '';
  if (!stable(version) || r.draft !== false || r.prerelease !== false || !Array.isArray(r.assets)
      || r.html_url !== releases + '/tag/v' + version || typeof r.published_at !== 'string'
      || !/^\d{4}-\d\d-\d\dT/.test(r.published_at) || !Number.isFinite(Date.parse(r.published_at))) return null;
  return { version, assets: r.assets, date: r.published_at.slice(0, 10), body: typeof r.body === 'string' ? r.body.trim() : '' };
}

async function metadata(path: string, timeoutMs = 12_000, abort?: AbortSignal): Promise<unknown> {
  if (abort?.aborted || Date.now() < retryAfter) return null;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const cached = cachedMetadata.get(path);
    const response = await net.fetch(api + path, {
      signal: abort ? AbortSignal.any([abort, timeout]) : timeout,
      headers: {
        Accept: 'application/vnd.github+json', 'User-Agent': 'OpenMo-Desktop',
        ...(cached ? { 'If-None-Match': cached.etag } : {}),
      },
      redirect: 'error', credentials: 'omit', cache: 'no-store',
    });
    if (response.status === 304) return cached?.data ?? null;
    if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
      const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
      const delay = Number(response.headers.get('retry-after')) * 1000;
      const now = Date.now();
      const next = Number.isFinite(reset) && reset > now ? reset : now + (Number.isFinite(delay) && delay > 0 ? delay : 60_000);
      retryAfter = Math.min(next, now + 3_600_000);
    }
    if (response.status === 404) cachedMetadata.delete(path);
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxMetadataBytes) {
      await response.body?.cancel();
      return response.status === 404 ? missing : null;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxMetadataBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const etag = response.headers.get('etag');
    cachedMetadata.delete(path);
    if (etag && etag.length < 256) {
      if (cachedMetadata.size >= 8) cachedMetadata.delete(cachedMetadata.keys().next().value!);
      cachedMetadata.set(path, { etag, data });
    }
    return data;
  } catch {
    return null;
  }
}

export function openMoAssetName(version: string, arch = process.arch): string {
  return `OpenMo-${version}-darwin-${arch}.zip`;
}

export function openMoDownloadUrl(version: string, file: string) {
  if (!stable(version) || file !== openMoAssetName(version)) throw new Error('invalid_openmo_asset');
  return releases + '/download/v' + version + '/' + file;
}

export function openMoAssetUrlAllowed(initial: string, candidate: string): boolean {
  if (candidate === initial) return true;
  try {
    const url = new URL(candidate);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      !url.hash && releaseHosts.has(url.hostname) && /^\/github-production-release-asset(?:-[a-f0-9]+)?\//.test(url.pathname);
  } catch {
    return false;
  }
}

function macArchive(release: Release): PlatformAsset | undefined {
  if (process.platform !== 'darwin' || !['x64', 'arm64'].includes(process.arch)) return;
  const file = openMoAssetName(release.version);
  const candidates = release.assets.filter(item => (item as {name?: unknown} | null)?.name === file);
  if (candidates.length !== 1) return;
  const asset = candidates[0] as Record<string, unknown>;
  if (asset.state !== 'uploaded' || asset.browser_download_url !== openMoDownloadUrl(release.version, file)
      || typeof asset.size !== 'number' || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size >= 2 ** 31
      || typeof asset.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest)) return;
  return Object.freeze({ file, sha256: asset.digest.slice(7).toLowerCase(), size: asset.size });
}

export function trustedOpenMoManifest(manifest: Manifest): boolean {
  return officialManifests.has(manifest);
}

export async function fetchOpenMoManifest(timeoutMs?: number, signal?: AbortSignal): Promise<Manifest | null> {
  if (!app.isPackaged || signal?.aborted) return null;
  const data = await metadata('/latest', timeoutMs, signal);
  const release = parseRelease(data);
  if (data !== missing && !release) return null;
  const archive = release && macArchive(release);
  const hotfix = archive && await openMoMacCanAutoInstall() ? archive : undefined;
  if (signal?.aborted) return null;
  const manifest = Object.freeze({
    app: Object.freeze({ version: release?.version ?? app.getVersion(), ...(hotfix ? { hotfix } : {}) }),
  });
  officialManifests.add(manifest);
  return manifest;
}

export async function openMoReleaseNotes(version: string) {
  if (!stable(version)) return null;
  const release = parseRelease(await metadata('/tags/v' + version));
  return release?.version === version && release.body ? { body: release.body, date: release.date } : null;
}

export async function openMoReleaseVersions() {
  const list = await metadata('?per_page=30');
  if (list === missing) return [];
  if (!Array.isArray(list)) return null;
  return list.flatMap(value => {
    const release = parseRelease(value);
    return release ? [release.version] : [];
  });
}

let notified: string | undefined;

export function notifyOpenMoRelease(version: string) {
  if (!stable(version) || notified === version || !Notification.isSupported()) return;
  const notification = new Notification({
    title: 'OpenMo ' + version,
    body: app.getLocale().startsWith('zh') ? '有新版本，点击前往 GitHub 下载。' : 'Update available. Click to download from GitHub.',
  });
  notification.once('click', () => { void shell.openExternal(releases + '/latest').catch(() => undefined); });
  notification.show();
  notified = version;
}
