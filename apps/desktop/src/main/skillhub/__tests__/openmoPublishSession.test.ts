import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishCapability, skillAudience, skillScope, type CommunitySkill } from '@cindy/maker-shared/openmo-submission';
import { createDesktopSubmissions } from '../openmoPublish.desktop';
import { acceptOpenMoRelayResult, bindOpenMoRelayAccess } from '../../device-link/openmoRelayIdentity';
import { OpenMoPublishSession } from '../openmoPublishSession';

const hooks = vi.hoisted(() => ({ callbacks: new Set<() => void>() }));
vi.mock('@cindy/maker-shared/brand-identity', async original => ({
  ...await original<typeof import('@cindy/maker-shared/brand-identity')>(), IS_OPENMO_DESKTOP: true,
}));
vi.mock('../hubApi.js', () => ({ hasOpenMoPublicMarket: () => true }));
vi.mock('../../appSessionState.js', () => ({
  isAppSessionBoundaryPending: () => false,
  onAppSessionInvalidated(callback: () => void) {
    hooks.callbacks.add(callback);
    return () => hooks.callbacks.delete(callback);
  },
}));

const token = 'omd_' + 'd'.repeat(43);
const ticket = 'omst_' + 't'.repeat(43);
const secret = 'omss_' + 's'.repeat(43);
const base = 'https://relay.openmo.dev/api/skills-hub/';
const issue = 'https://openmo.dev/api/v1/skillhub/ticket';
const id = '2b52d218-12be-434a-9f5b-673ce07444ca';
const account = '77';
const identity = { account_id: account, scope: skillScope, audience: skillAudience };
const skill: CommunitySkill = { slug: 'community-test', version: '1.0.0', displayName: 'Test',
  category: 'data', description: 'Compare lists', instructions: 'Compare two lists.', license: 'Apache-2.0' };
const submitted = { id, slug: skill.slug, displayName: skill.displayName, version: skill.version, status: 'pending_review' };
const mine = { action: 'mine', account };
const submit = { action: 'submit', account, skill };

function fixture(override?: (url: string, init: RequestInit) => Response | Promise<Response> | undefined) {
  let now = 10000;
  const fetcher = vi.fn<typeof fetch>(async (input, options) => {
    const url = String(input);
    const special = override?.(url, options!);
    if (special) return special;
    if (url === base + 'health') return Response.json({ ok: true, capabilities: [publishCapability] });
    if (url === issue) return Response.json({ ...identity, ticket, expires_in: 45 });
    if (url === base + 'session') return Response.json({ ...identity, token: secret, expires_in: 300 });
    if (url === base + 'session/revoke') return Response.json({ revoked: true });
    if (url === base + 'users/published') return Response.json({ items: [{ ...submitted, token: secret }] });
    if (url === base + 'skills/publish/init') return Response.json({ uploadId: id });
    if (url === base + 'skills/publish/commit') return Response.json(submitted);
    if (url.startsWith(base + 'users/published/')) return Response.json({ ...submitted, status: 'withdrawn' });
    throw new Error('unexpected destination');
  });
  const session = new OpenMoPublishSession({ fetch: fetcher, access: () => token, account: () => account, now: () => now });
  const calls = (route: string) => fetcher.mock.calls.filter(([url]) => url === route);
  return { session, calls, fetcher, expire() { now += 300000; } };
}

afterEach(() => {
  acceptOpenMoRelayResult({ status: 'signed-out' });
  vi.unstubAllGlobals();
});

describe('OpenMo submission session', () => {
  it('only probes public capabilities before an explicit operation, shares a grant and submits for review', async () => {
    const { session, calls, fetcher, expire } = fixture();
    expect((await session.execute({ account, action: 'available' })).status).toBe('ok');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [a, b] = await Promise.all([session.execute(mine), session.execute(mine)]);
    expect(a).toEqual({ status: 'ok', items: [submitted] });
    expect(a).toEqual(b);
    expect(await session.execute(submit)).toEqual(a);
    expect(calls(issue)).toHaveLength(1);
    expect(calls(base + 'session')).toHaveLength(1);
    expect(JSON.parse(String(calls(base + 'skills/publish/commit')[0]![1]!.body))).toEqual({ uploadId: id, skill });
    expect((await session.execute({ account, action: 'withdraw', id })).status).toEqual('ok');
    expect(await session.execute({ account, action: 'delete', id })).toEqual({ status: 'ok', items: [] });
    expire();
    await session.execute(mine);
    expect(calls(issue)).toHaveLength(2);
    session.invalidate();
    expect(calls(base + 'session/revoke')).toHaveLength(1);
    for (const [url, init] of fetcher.mock.calls) {
      expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
      const headers = new Headers(init!.headers);
      if (url === issue) {
        expect(headers.get('authorization')).toBe('Bearer ' + token);
        continue;
      }
      expect(String(url).startsWith(base)).toBe(true);
      expect(JSON.stringify(init)).not.toContain(token);
      expect(headers.has('authorization')).toBe(false);
      expect(headers.get('x-openmo-skillhub-token')).toBe(url === base + 'health' ? null : url === base + 'session' ? ticket : secret);
    }
  });

  it.each(['scope', 'audience', 'account_id', 'ticket', 'expires_in'])('rejects a mismatched %s before contacting the relay with credentials', async key => {
    const { session, calls } = fixture(url => url === issue ?
      Response.json({ ...identity, ticket, expires_in: 45, [key]: 'wrong' }) : undefined);
    expect((await session.execute(mine)).status).toBe('unavailable');
    expect(calls(base + 'session')).toHaveLength(0);
  });

  it('blocks silent transfer of local fields, secrets, unsupported paths and foreign owners', async () => {
    const { session, fetcher } = fixture();
    for (const input of [{ ...mine, account: '78' }, { action: 'delete', account, id: '../other' },
      { ...submit, absolutePath: '/private' }, { ...submit, skill: { ...skill, slug: 'openmo-test' } },
      { ...submit, skill: { ...skill, instructions: token } }, { ...submit, skill: { ...skill, description: secret } }]) {
      expect((await session.execute(input)).status).not.toBe('ok');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails closed without a capability and remembers a missing website route until the account changes', async () => {
    const reader = fixture(url => url.endsWith('/health') ? Response.json({ ok: true }) : undefined);
    expect((await reader.session.execute(mine)).status).toBe('unavailable');
    expect(reader.calls(issue)).toHaveLength(0);
    const { session, calls } = fixture(url => url === issue ? new Response(null, { status: 404 }) : undefined);
    expect((await session.execute(mine)).status).toBe('unavailable');
    expect((await session.execute({ action: 'available', account })).status).toBe('unavailable');
    expect(calls(base + 'session')).toHaveLength(0);
    session.invalidate();
    expect((await session.execute({ action: 'available', account })).status).toBe('ok');
  });

  it.each(['logout', 'switch', 'owner boundary'])('cancels an in-flight submission on %s and forgets its grant', async action => {
    let begin!: () => void;
    const entered = new Promise<void>(resolve => { begin = resolve; });
    let signal!: AbortSignal;
    const { fetcher, calls } = fixture((url, init) => {
      if (!url.endsWith('/init')) return;
      signal = init.signal!;
      begin();
      return new Promise((_ok, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled'))));
    });
    vi.stubGlobal('fetch', fetcher);
    const login = (id: string) => {
      bindOpenMoRelayAccess(id, token);
      acceptOpenMoRelayResult({ status: 'connected', profile: { id, email: '', name: 'A', balance: null } });
    };
    login(account);
    const desktop = createDesktopSubmissions();
    try {
      const operation = desktop.execute(submit);
      await entered;
      if (action === 'switch') login('89');
      else if (action === 'logout') acceptOpenMoRelayResult({ status: 'signed-out' });
      else for (const callback of hooks.callbacks) callback();
      expect(signal.aborted).toBe(true);
      expect(await operation).toEqual({ status: 'unavailable' });
      expect(calls(base + 'session/revoke')).toHaveLength(1);
      expect(calls(base + 'skills/publish/commit')).toHaveLength(0);
      login(account);
      expect((await desktop.execute(mine)).status).toBe('ok');
      expect(calls(issue)).toHaveLength(2);
    } finally {
      desktop.dispose();
    }
    expect(hooks.callbacks.size).toBe(0);
  });
});
