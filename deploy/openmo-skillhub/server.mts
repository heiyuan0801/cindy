import { isCommunitySlug, isPublicSkillSlug, publishCapability, submissionId } from '../../packages/maker-shared/src/openmoSubmission.ts';
import { Community, type CommunityOptions } from './community.mts';
import { timingSafeEqual } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { categories, record, versionOk } from './intake/content.mts';
import { Market, MarketError } from './store.mts';

const base = '/api/skills-hub/';
const origin = 'https://relay.openmo.dev';
const notFound = () => new MarketError(404, 'NOT_FOUND');
const unsupported = () => new MarketError(403, 'UNSUPPORTED_CAPABILITY');

function check(ok: unknown): asserts ok {
  if (!ok) throw new MarketError(400, 'INVALID_REQUEST');
}

function reply(res: ServerResponse, body: unknown, status = 200) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length });
  res.end(data);
}

async function read(req: IncomingMessage, max = 131072) {
  check(/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''));
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new MarketError(413, 'PAYLOAD_TOO_LARGE');
    chunks.push(chunk);
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    check(record(value));
    return value;
  } catch { throw new MarketError(400, 'INVALID_REQUEST'); }
}

export function tokenFrom(file: string) {
  const stat = lstatSync(file);
  check(stat.isFile() && !(stat.mode & 0o077) && stat.size <= 129);
  const token = readFileSync(file, 'utf8').trim();
  check(/^[A-Za-z0-9_-]{43,128}$/.test(token));
  return token;
}

export function createMarketServer(dir: string, token: string, options?: CommunityOptions) {
  const market = new Market(dir);
  const community = options ? new Community(dir, market, options) : undefined;
  const secret = Buffer.from('Bearer ' + token);
  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const method = req.method;
    const get = method === 'GET' || method === 'HEAD';
    const raw = req.url ?? '';
    const path = raw.split('?')[0];
    check(raw.length <= 8192 && path.startsWith('/') && !path.includes('..') && !/[\\%#]/.test(path));
    const params = new URL(raw, origin).searchParams;
    if ([req.headers.authorization, req.headers['proxy-authorization'], req.headers['x-openmo-skillhub-token']]
      .some(v => typeof v === 'string' && /^(?:Bearer\s+)?om[da]_/i.test(v))) throw new MarketError(401, 'UNAUTHORIZED');
    const object = /^\/skill-objects\/([a-f0-9]{64})\.zip$/.exec(path);
    if (object && get) {
      const zip = market.archive(object[1]);
      if (!zip) throw notFound();
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zip.length,
        'Cache-Control': 'public, max-age=31536000, immutable', ETag: '"' + object[1] + '"' });
      res.end(zip);
      return;
    }
    if (!path.startsWith(base)) throw notFound();
    const route = path.slice(base.length);
    if (route.startsWith('internal/')) {
      const sent = Buffer.from(req.headers.authorization ?? '');
      if (req.socket.remoteAddress !== '127.0.0.1' || sent.length !== secret.length || !timingSafeEqual(sent, secret)) {
        throw new MarketError(401, 'UNAUTHORIZED');
      }
      if (method === 'POST' && route === 'internal/publish') {
        const data = await read(req, 600000);
        return reply(res, market.publish(data.skill, data.zipSha256));
      }
      const review = /^internal\/submissions(?:\/([^/]+)(?:\/(approve|reject))?)?$/.exec(route);
      if (community && review && (!review[1] || submissionId.test(review[1]))) {
        if (get && !review[2]) return reply(res, community.submissions.review(review[1]));
        if (method === 'POST' && review[1] && (review[2] === 'approve' || review[2] === 'reject')) {
          return reply(res, community.submissions.review(review[1], review[2], await read(req, 2048)));
        }
      }
      const slug = route.slice('internal/skills/'.length);
      if (method === 'DELETE' && route.startsWith('internal/skills/') && isPublicSkillSlug(slug)) {
        if (isCommunitySlug(slug)) {
          if (!community) throw unsupported();
          community.submissions.withdrawPublic(slug);
        } else market.withdraw(slug);
        return reply(res, { slug, withdrawn: true });
      }
      throw notFound();
    }
    if (route === 'session' || route === 'session/revoke' || route.startsWith('skills/publish/') ||
      route === 'users/published' || route.startsWith('users/published/')) {
      if (!community) throw unsupported();
      check(!raw.includes('?'));
      return reply(res, await community.request(route, method ?? '', req, () => read(req, 140000)));
    }
    if (route.startsWith('users/') || route.endsWith('auto-install')
      || route.endsWith('/set-visibility') || route.endsWith('/unpublish')) throw unsupported();
    if (!get && !(method === 'POST' && (route === 'skills/list' || route === 'skills/batch-detail'))) throw unsupported();
    const scope = params.get('scope') ?? 'market';
    if (!['market', 'all'].includes(scope)) throw unsupported();
    const items = market.latest();
    if (get && route === 'health') return reply(res, { ok: true, skillCount: items.length, updatedAt: market.updatedAt,
      ...(community ? { capabilities: [publishCapability] } : {}) });
    if (get && route === 'categories') {
      const list = [...categories].map(([name, slug]) => ({ name, slug, source: 'platform',
        skillCount: items.filter(item => item.categories[0].slug === slug).length, mySkillCount: 0 }));
      return reply(res, list.filter(c => c.skillCount || params.get('includeEmpty') !== 'false'));
    }
    if (method === 'POST' && route === 'skills/batch-detail') {
      const { slugs } = await read(req);
      check(Array.isArray(slugs) && slugs.length <= 100 && slugs.every(s => typeof s === 'string' && s.length <= 128));
      const selected = items.filter(item => slugs.includes(item.slug));
      return reply(res, { items: selected, availableCount: items.length - selected.length });
    }
    if ((get && route === 'skills') || (method === 'POST' && route === 'skills/list')) {
      const installed = new Set<string>();
      if (method === 'POST') {
        const { installedSkills } = await read(req);
        check(Array.isArray(installedSkills) && installedSkills.length <= 2000);
        for (const item of installedSkills) {
          check(record(item) && typeof item.slug === 'string' && typeof item.version === 'string');
          installed.add(item.slug);
        }
      }
      const q = (params.get('q') ?? '').trim().toLowerCase();
      const category = params.get('category');
      const page = Number(params.get('page') ?? '1');
      const limit = Number(params.get('pageSize') ?? '24');
      check(Number.isSafeInteger(page) && page > 0 && page <= 1000000 && Number.isInteger(limit)
        && limit >= 1 && limit <= 100 && q.length <= 512);
      const rows = items.filter(item => !installed.has(item.slug) && (!category || category === item.categories[0].slug)
        && [item.slug, item.displayName, item.description, item.categories[0].name, item.owner.name]
          .some(field => field.toLowerCase().includes(q)));
      rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.slug.localeCompare(b.slug));
      return reply(res, { items: rows.slice((page - 1) * limit, page * limit), total: rows.length });
    }
    const match = /^skills\/([^/]+)(?:\/(files|file|versions|download|scan))?$/.exec(route);
    if (!get || !match || !isPublicSkillSlug(match[1])) throw notFound();
    const [, slug, action] = match;
    const history = market.history(slug);
    if (!history) throw notFound();
    if (action === 'versions') return reply(res, history.map(({ info, updatedAt }) => ({
      version: info.version, publishedAt: updatedAt, createdAt: updatedAt, updatedAt, fileHash: info.fileHash,
    })));
    const version = params.get('version');
    check(version === null || versionOk(version));
    const release = version === null ? history[0] : history.find(item => item.info.version === version);
    if (!release) throw notFound();
    const { info, entries, input, updatedAt, zipSha256, zip } = release;
    if (!action) return reply(res, { ...info, updatedAt, marketVersion: history[0].input.version });
    if (action === 'files') return reply(res, { slug, version: info.version, files: entries });
    if (action === 'file') {
      const entry = entries.find(item => item.path === params.get('path'));
      if (!entry) throw notFound();
      return reply(res, { ...entry, content: input.files[entry.path] });
    }
    if (action === 'download') return reply(res, {
      url: origin + '/skill-objects/' + zipSha256 + '.zip', zipSha256, fileSize: zip.length,
      fileHash: info.fileHash, version: info.version,
    });
    throw unsupported();
  }
  return createServer({ requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 8192 }, (req, res) => {
    void handle(req, res).catch(error => {
      if (res.headersSent || res.destroyed) return res.destroy();
      const failure = error instanceof MarketError ? error : error?.message === 'INVALID_SKILL' ||
        error?.name === 'YAMLParseError' ? new MarketError(400, 'INVALID_SKILL') : new MarketError(500, 'INTERNAL');
      reply(res, { code: failure.code, message: failure.code }, failure.status);
    });
  });
}
