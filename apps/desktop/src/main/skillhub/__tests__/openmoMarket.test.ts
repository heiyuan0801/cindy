import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { configureAppDataDir, configureUserDataDir } from '../../userDataPath';
import { beginAppSessionBoundary, commitVolatileAppSession } from '../../appSessionState';
import { acceptOpenMoRelayResult } from '../../device-link/openmoRelayIdentity';
import { createDesktopSkillhubMarketService } from '../marketService.desktop';
import { skillhubApiFetch } from '../hubApi';
import { install } from '../installService.desktop';
import { SkillPublishService } from '../publishService.desktop';
import { registryService } from '../registry';

const state = vi.hoisted(() => ({
  root: '', base: 'https://relay.openmo.dev',
  requests: vi.fn<typeof fetch>(), download: vi.fn<typeof fetch>(),
  auth: { getAccessToken: vi.fn(), refresh: vi.fn(), invalidateSession: vi.fn() },
}));

vi.mock('@cindy/maker-shared/brand-identity', async original => ({
  ...await original<typeof import('@cindy/maker-shared/brand-identity')>(), IS_OPENMO_DESKTOP: true,
}));
vi.mock('../../clientEndpointsService', () => ({ getClientEndpoint: () => state.base }));
vi.mock('../../authManager', () => ({
  getCurrentUserId: () => null, getCurrentDataOwnerId: () => 'local-user', getAuthState: () => ({ mode: 'local' }),
}));
vi.mock('../../appCapabilities.js', () => ({ getAppCapabilities: () => ({ canUseSkillHubCloud: false }) }));
vi.mock('../../serverApiClient.desktop', async () => {
  const api = await import('../../serverApiClient');
  return { ...api, serverApiFetch: api.createServerApiClient({
    fetch: state.requests, locale: () => 'en', auth: state.auth,
    log: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }) };
});
vi.mock('../../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));
vi.mock('electron', () => ({ app: { getPath: () => state.root }, net: { fetch: state.requests }, shell: {} }));
vi.mock('../../downloader/http', () => ({ requestResponse: state.download }));
vi.mock('../../maker-host/shared-global-skills.js', () => ({
  projectWorkingDirFromSkillPath: () => null,
  prepareSharedGlobalSkillLinks: async () => ({ warnings: [] }),
  prepareSharedProjectSkillLinks: async () => ({ warnings: [] }),
  shouldProjectToClaudeSkills: async () => false,
}));

const name = 'openmo-fixture';
const version = '1.0.0';
const content = '---\nname: openmo-fixture\ndescription: Test\n---\nHello';
const item = { slug: name, version, owner: { name: 'OpenMo', slug: 'openmo' }, visibility: 'public' };
const params = () => ({ name, version, catalogScope: 'market' as const, installPath: path.join(state.root, name) });
let meta: { url: string; zipSha256: string; fileSize: number; version: string };

beforeEach(async () => {
  vi.clearAllMocks();
  state.base = 'https://relay.openmo.dev';
  state.root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-skill-test-')));
  configureAppDataDir(state.root);
  configureUserDataDir(state.root);
  commitVolatileAppSession('local');
  const zip = await new JSZip().file('SKILL.md', content).generateAsync({ type: 'uint8array' });
  const zipSha256 = createHash('sha256').update(zip).digest('hex');
  meta = { url: state.base + '/skill-objects/' + zipSha256 + '.zip', fileSize: zip.length, zipSha256, version };
  state.requests.mockImplementation(async url => {
    const route = new URL(String(url)).pathname;
    if (route.endsWith('/download')) return Response.json(meta);
    if (route.endsWith('/file')) return Response.json({ path: 'SKILL.md', content });
    return Response.json({ items: [item], total: 1 });
  });
  state.download.mockImplementation(async () => new Response(Buffer.from(zip), { headers: { 'content-length': String(zip.length) } }));
});

afterEach(() => {
  acceptOpenMoRelayResult({ status: 'signed-out' });
  fs.rmSync(state.root, { recursive: true, force: true });
});

it('browses, reads and installs a public skill without account headers or local installation details', async () => {
  const market = createDesktopSkillhubMarketService();
  const request = { available: true, scope: 'market' as const, installedSkills: [
    { slug: 'private-draft', version: 'sensitive' }, { slug: name, version: 'private-version' },
    { slug: 'community-personal', version: 'secret' }, { slug: 'openmo-personal', version: 'secret' },
  ] };
  const page = await market.listMarket(request);
  expect(page.items[0]?.name).toBe(name);
  expect(JSON.parse(String(state.requests.mock.calls[0]?.[1]?.body))).toEqual({ installedSkills: [] });
  const preview = await market.readPublishedFile({ name, path: 'SKILL.md', version });
  expect(preview.file.content).toBe(content);
  const result = await install(params(), () => {});
  expect(result).toMatchObject({ success: true, name, version });
  expect(fs.readFileSync(path.join(params().installPath, 'SKILL.md'), 'utf8')).toBe(content);
  expect(await registryService.getInstall(name, params().installPath)).toMatchObject({ version, authorId: 'openmo', catalogScope: 'market' });
  await market.listMarket(request);
  expect(JSON.parse(String(state.requests.mock.calls.at(-1)?.[1]?.body))).toEqual({ installedSkills: [{ slug: name, version: '' }] });
  await skillhubApiFetch('/api/skills-hub/skills/batch-detail', { method: 'POST',
    body: { slugs: [name, 'community-personal', 'openmo-personal', 'private-draft'] } });
  expect(JSON.parse(String(state.requests.mock.calls.at(-1)?.[1]?.body))).toEqual({ slugs: [name] });
  expect(state.download).toHaveBeenCalledWith(meta.url, expect.objectContaining({ redirect: 'error' }));
  for (const [url, init] of state.requests.mock.calls) {
    expect(String(url).startsWith('https://relay.openmo.dev/api/skills-hub/')).toBe(true);
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
  }
  expect(state.auth.getAccessToken).not.toHaveBeenCalled();
});

it('retains the installed release on a mismatched digest and updates to a verified release', async () => {
  const first = params();
  expect((await install(first, () => {})).success).toBe(true);
  const next = { ...first, version: '1.1.0', force: true };
  const file = path.join(first.installPath, 'SKILL.md');
  const updated = content + '\nSecond release';
  const zip = await new JSZip().file('SKILL.md', updated).generateAsync({ type: 'uint8array' });
  const zipSha256 = createHash('sha256').update(zip).digest('hex');
  meta = { url: state.base + '/skill-objects/' + zipSha256 + '.zip', fileSize: zip.length, zipSha256, version: next.version };
  const deliver = (data: Uint8Array) => new Response(Buffer.from(data), { headers: { 'content-length': String(data.length) } });
  state.download.mockImplementation(async () => deliver(new Uint8Array(zip.length)));
  expect((await install(next, () => {})).success).toBe(false);
  expect(fs.readFileSync(file, 'utf8')).toBe(content);
  expect((await registryService.getInstall(name, first.installPath))?.version).toBe(version);
  state.download.mockImplementation(async () => deliver(zip));
  expect(await install(next, () => {})).toMatchObject({ success: true, version: next.version });
  expect(fs.readFileSync(file, 'utf8')).toBe(updated);
  expect((await registryService.getInstall(name, first.installPath))?.version).toBe(next.version);
});

it.each(['https://third.example/archive.zip', 'https://relay.openmo.dev/other', 'https://relay.openmo.dev/skill-objects/wrong.zip'])(
  'refuses an off-policy object before writing files at %s', async url => {
    meta.url = url;
    expect(await install(params(), () => {})).toMatchObject({ success: false, errorCode: 'DOWNLOAD_FAILED' });
    expect(state.download).not.toHaveBeenCalled();
    expect(fs.existsSync(params().installPath)).toBe(false);
  },
);

it.each(['account', 'boundary'])('cancels an in-flight public install on a change of %s', async kind => {
  state.download.mockImplementationOnce(async (_url, init) => {
    if (kind === 'account') {
      acceptOpenMoRelayResult({ status: 'connected', profile: { id: '91', email: '', name: 'A', balance: null } });
      acceptOpenMoRelayResult({ status: 'signed-out' });
    } else {
      const end = beginAppSessionBoundary();
      end();
    }
    init?.signal?.throwIfAborted();
    throw new Error('not aborted');
  });
  expect(await install(params(), () => {})).toMatchObject({ success: false, errorCode: 'CANCELLED' });
  expect(state.download).toHaveBeenCalledOnce();
  expect(fs.existsSync(params().installPath)).toBe(false);
});

it('does not refresh or invalidate an account on a failed anonymous read', async () => {
  state.requests.mockResolvedValueOnce(Response.json({ code: 'UNAUTHORIZED' }, { status: 401 }));
  await expect(skillhubApiFetch('/api/skills-hub/skills', { headers: { Authorization: 'unexpected' } })).rejects.toThrow();
  expect(new Headers(state.requests.mock.calls[0]?.[1]?.headers).has('authorization')).toBe(false);
  expect(state.auth.refresh).not.toHaveBeenCalled();
  expect(state.auth.invalidateSession).not.toHaveBeenCalled();
  expect(state.requests).toHaveBeenCalledOnce();
});

it('blocks publication, organization reads, arbitrary API paths and foreign endpoints', async () => {
  const publish = new SkillPublishService();
  expect((await publish.publish({ name, absolutePath: params().installPath, isFirstPublish: true })).success).toBe(false);
  for (const route of ['skills?scope=team', 'users/published', 'internal/publish', '../other']) {
    await expect(skillhubApiFetch('/api/skills-hub/' + route)).rejects.toMatchObject({ code: 'UNSUPPORTED_CAPABILITY' });
  }
  await expect(skillhubApiFetch('/api/skills-hub/skills/publish/init', { method: 'POST' })).rejects.toThrow();
  state.base = 'https://relay.openmo.dev.other.test';
  await expect(skillhubApiFetch('/api/skills-hub/categories')).rejects.toThrow();
  expect(state.requests).not.toHaveBeenCalled();
});
