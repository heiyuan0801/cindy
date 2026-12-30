import { afterEach, expect, it, vi } from 'vitest';
import { OpenMoAuth, openMoCallback, openMoUser } from '../openmoAuth';

const id = '12345678901234567890';
const user = { id, sub: id, username: 'Example', account_status: 'active' };
const ticket = { user, token_type: 'Bearer', access_token: 'temporary', expires_in: 900,
  refresh_token: 'first', refresh_expires_in: 3600 };
const url = 'openmo://auth?state=random&code=once';

function setup(saved: string | null = null) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const browser = vi.fn(async (_url: string, _redirect: string): Promise<{ type: string; url?: string }> => ({ type: 'success', url }));
  const changed = vi.fn(), cleanup = vi.fn(async () => {}), dismiss = vi.fn();
  const manager = new OpenMoAuth({
    client: 'openmo-ios', fetch, browser, changed, cleanup, dismiss,
    deviceId: async () => 'device', state: () => 'random',
    pkce: async () => ({ codeChallenge: 'challenge', codeVerifier: 'verifier' }),
    load: async () => saved, save: async value => { saved = value; },
  });
  return { manager, fetch, browser, changed, cleanup, dismiss, stored: () => saved };
}

afterEach(() => vi.useRealTimers());

it('binds an authorization code to PKCE, rotates on restore, clears on logout', async () => {
  const first = setup();
  first.fetch.mockResolvedValueOnce(Response.json(ticket));
  await first.manager.login();
  const [target, redirect] = first.browser.mock.calls[0];
  const parsed = new URL(target);
  expect(parsed.origin + parsed.pathname).toEqual('https://openmo.dev/oauth/authorize');
  expect(redirect).toBe('openmo://auth');
  expect(Object.fromEntries(parsed.searchParams)).toMatchObject({ client_id: 'openmo-ios', state: 'random',
    code_challenge_method: 'S256', code_challenge: 'challenge', redirect_uri: redirect });
  expect(target).not.toContain('verifier');
  expect(first.fetch).toHaveBeenCalledWith('https://openmo.dev/oauth/token', expect.objectContaining({
    credentials: 'omit', redirect: 'error', body: expect.stringContaining('code_verifier=verifier'),
  }));
  expect(first.changed).toHaveBeenCalledWith(expect.objectContaining({ id, name: 'Example' }), 'device');
  expect(first.stored()).not.toContain('temporary');
  expect(first.stored()).not.toContain('verifier');
  const next = setup(first.stored());
  next.fetch.mockResolvedValueOnce(Response.json({ ...ticket, refresh_token: 'second' }))
    .mockResolvedValueOnce(Response.json({ user })).mockResolvedValueOnce(Response.json({}));
  await Promise.all([next.manager.restore(), next.manager.restore()]);
  expect(next.fetch).toHaveBeenCalledOnce();
  expect(next.stored()).toContain('second');
  await next.manager.validate();
  expect(next.fetch).toHaveBeenCalledWith('https://openmo.dev/api/v1/mobile/me', expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer temporary' }),
  }));
  await next.manager.logout();
  expect(next.fetch).toHaveBeenLastCalledWith('https://openmo.dev/oauth/revoke',
    expect.objectContaining({ body: expect.stringContaining('token=second') }));
  expect(next.cleanup).toHaveBeenCalledOnce();
  expect(next.stored()).toBeNull();
  expect(next.changed).toHaveBeenLastCalledWith(null, 'device');
  expect(await next.manager.access()).toBeNull();
});

it.each([url + '&state=random', url + '&code=second', url + '#fragment', url + '&access_token=no',
  url.replace('random', 'wrong'), url.replace('auth', 'auth.example'), url.replace('openmo:', 'cindy:')])(
  'rejects an untrusted callback %s', input => {
    expect(() => openMoCallback(input, 'random')).toThrow('invalid');
  });

it('requires the active desktop subject and a decimal string', () => {
  for (const value of [5, '001', '0', id + '1', null]) {
    expect(() => openMoUser({ ...user, id: value, sub: value })).toThrow('invalid');
  }
  expect(() => openMoUser({ ...user, sub: '1' })).toThrow('invalid');
  expect(() => openMoUser({ ...user, account_status: 'disabled' })).toThrow('expired');
});

it('stops on refusal, cancellation or timeout before exchange', async () => {
  vi.useFakeTimers();
  const { browser, manager, fetch, dismiss } = setup();
  browser.mockResolvedValueOnce({ type: 'success', url: 'openmo://auth?state=random&error=access_denied' })
    .mockResolvedValueOnce({ type: 'cancel' }).mockImplementationOnce(() => new Promise(() => {}));
  await expect(manager.login()).rejects.toThrow('denied');
  await expect(manager.login()).rejects.toThrow('cancelled');
  const timeout = expect(manager.login()).rejects.toThrow('timeout');
  await vi.advanceTimersByTimeAsync(300000);
  await timeout;
  expect(dismiss).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it('does not restore a signed-out session from an in-flight refresh', async () => {
  const { manager, fetch, stored } = setup();
  let finish!: (value: Response) => void;
  fetch.mockResolvedValueOnce(Response.json(ticket)).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await manager.login();
  const refresh = manager.refresh();
  expect(manager.refresh()).toBe(refresh);
  await manager.logout();
  finish(Response.json({ ...ticket, refresh_token: 'second' }));
  await expect(refresh).rejects.toThrow('cancelled');
  expect(stored()).toBeNull();
  expect(await manager.access()).toBeNull();
});

it.each([
  { ...ticket, refresh_token: 'rotated', user: { ...user, id: '7', sub: '7' } },
  ticket,
  { error: 'invalid_grant' },
])('drops an untrusted or expired refresh result', async result => {
  const { manager, fetch, stored, cleanup } = setup();
  fetch.mockResolvedValueOnce(Response.json(ticket))
    .mockResolvedValueOnce(Response.json(result, { status: 'error' in result ? 400 : 200 }));
  await manager.login();
  await expect(manager.refresh()).rejects.toThrow(/invalid|expired/);
  expect(stored()).toBeNull();
  expect(cleanup).toHaveBeenCalledOnce();
  expect(await manager.access()).toBeNull();
});

it('rejects late native callbacks after cancellation', async () => {
  const { manager, browser, fetch, dismiss } = setup();
  browser.mockImplementationOnce(() => new Promise(() => {}));
  const login = manager.login();
  await vi.waitFor(() => expect(browser).toHaveBeenCalledOnce());
  manager.cancel();
  manager.callback(url);
  await expect(login).rejects.toThrow('cancelled');
  expect(dismiss).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
