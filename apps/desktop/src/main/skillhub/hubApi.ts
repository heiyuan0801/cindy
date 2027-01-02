import { activeOwnerScopeKey, isAppSessionBoundaryPending } from '../appSessionState.js';
import { registryService } from './registry/index.js';
import { isPublicSkillSlug } from '@cindy/maker-shared/openmo-submission';
import { ServerApiError, serverApiFetch, type ApiFetchOptions } from '../serverApiClient.desktop';
import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import { OPENMO_RELAY_ORIGIN } from '@cindy/device-link';
import { getClientEndpoint } from '../clientEndpointsService';

function requireSkillhubApiBaseUrl(): string {
  const baseUrl = getClientEndpoint('cindySkillHubApiBaseUrl');
  if (!baseUrl || (IS_OPENMO_DESKTOP && baseUrl !== OPENMO_RELAY_ORIGIN)) {
    throw new ServerApiError(
      'UNSUPPORTED_CAPABILITY',
      0,
      'Cindy Skill Hub is not configured for this environment',
    );
  }
  return baseUrl;
}

export function hasOpenMoPublicMarket(): boolean {
  return IS_OPENMO_DESKTOP && getClientEndpoint('cindySkillHubApiBaseUrl') === OPENMO_RELAY_ORIGIN;
}

async function publicBody(path: string, method: string, body: unknown) {
  const url = new URL(path, OPENMO_RELAY_ORIGIN);
  const prefix = '/api/skills-hub/';
  const route = url.pathname.slice(prefix.length);
  const blocked = () => new ServerApiError('UNSUPPORTED_CAPABILITY', 403, 'Public skill catalog only');
  if (!path.startsWith(prefix) || url.origin !== OPENMO_RELAY_ORIGIN || url.pathname !== path.split('?')[0]
    || !['market', 'all'].includes(url.searchParams.get('scope') ?? 'market')) throw blocked();
  if (method === 'GET') {
    const match = /^skills\/([^/]+)(?:\/(?:files|file|versions|download))?$/.exec(route);
    if (route === 'skills' || route === 'categories' || (match && isPublicSkillSlug(match[1]))) return undefined;
    throw blocked();
  }
  if (method !== 'POST' || !body || typeof body !== 'object') throw blocked();
  const data = body as Record<string, unknown>;
  if (route !== 'skills/list' && route !== 'skills/batch-detail') throw blocked();
  if (isAppSessionBoundaryPending()) throw blocked();
  const owner = activeOwnerScopeKey();
  const registered = new Set<string>();
  if ((Array.isArray(data.installedSkills) && data.installedSkills.length) ||
      (Array.isArray(data.slugs) && data.slugs.length)) {
    const installs = await registryService.listAllInstalls({ readOnly: true }).catch(() => []);
    if (owner !== activeOwnerScopeKey() || isAppSessionBoundaryPending()) throw blocked();
    for (const { skillName, entry } of installs) {
      if (entry.catalogScope === 'market' && entry.origin === 'installed' && isPublicSkillSlug(skillName)) registered.add(skillName);
    }
  }
  const publicName = (slug: unknown) => typeof slug === 'string' && registered.has(slug);
  if (route === 'skills/batch-detail' && Array.isArray(data.slugs)) {
    return { slugs: data.slugs.filter(publicName) };
  }
  if (route === 'skills/list' && Array.isArray(data.installedSkills)) {
    return { installedSkills: data.installedSkills.filter(item => publicName(item?.slug))
      .map(item => ({ slug: item.slug, version: '' })) };
  }
  throw blocked();
}

export async function skillhubApiFetch<T>(
  apiPath: string,
  opts: Omit<ApiFetchOptions, 'baseUrl'> = {},
): Promise<T> {
  const baseUrl = requireSkillhubApiBaseUrl();
  if (IS_OPENMO_DESKTOP) {
    const method = opts.method ?? 'GET';
    return serverApiFetch<T>(apiPath, {
      baseUrl, method, body: await publicBody(apiPath, method, opts.body), signal: opts.signal,
      token: null, skipAutoRefresh: true, skipSessionInvalidation: true,
      redirect: 'error', credentials: 'omit', cache: 'no-store', timeoutMs: 15000,
      redactErrorDetails: true, logLabel: '/api/skills-hub',
    });
  }
  return serverApiFetch<T>(apiPath, {
    ...opts,
    baseUrl: requireSkillhubApiBaseUrl,
    logLabel: opts.logLabel ?? '/api/skills-hub',
  });
}
