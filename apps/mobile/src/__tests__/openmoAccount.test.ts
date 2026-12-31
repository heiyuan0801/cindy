import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMobileAuthOwner, setMobileAuthOwner } from '@/auth/authOwnerGeneration';
import {
  canManageApple, linkApple, readOpenMoAccount, unlinkApple, type AccountRequest,
} from '@/api/openmoAccount';
import {
  deleteVerifiedAccount, deletionCallback, readDeletionStatus, requestDeletionReauth, restoreReceipt,
} from '@/auth/openmoDeletion';

const config = vi.hoisted(() => ({ origin: 'https://openmo.dev', appleSignIn: true }));
vi.mock('@/config/openmo', () => ({ openMo: config }));
const state = 'a'.repeat(43);
const ticket = 'b'.repeat(43);
const callback = 'openmo://auth?action=delete_reauth&state=' + state + '&reauth_ticket=' + ticket;
const future = () => new Date(Date.now() + 180_000).toISOString();
const started = () => ({ state, client_id: 'openmo-ios', expires_at: future() });
const profile = {
  user: { id: '42', sub: '42', username: 'Account', email: null, account_status: 'active' },
  identities: { apple: { bound: false, can_unbind: false, enabled: true } },
  deletion: { available: true, blockers: [], retention_notice: 'retention' },
};
const ok = (data: unknown): AccountRequest => async <T>() => data as T;
const fail = (status: number, code = ''): AccountRequest => async () => { throw { status, code }; };
const ports = () => ({
  browser: vi.fn(async (_url: string, _scheme: string) => ({ type: 'success', url: callback })),
  dismiss: vi.fn(), key: () => 'account-deletion-test-01',
});

describe('OpenMo account management', () => {
  beforeEach(() => { setMobileAuthOwner('42'); config.appleSignIn = true; });
  afterEach(() => { setMobileAuthOwner(null); });

  it('requires an active matching user and both native and server capability', async () => {
    const account = await readOpenMoAccount(ok(profile), '42');
    expect(canManageApple('ios', account)).toBe(true);
    expect(canManageApple('android', account)).toBe(false);
    expect(canManageApple('ios', { ...account, apple: { ...account.apple, enabled: false } })).toBe(false);
    config.appleSignIn = false;
    expect(canManageApple('ios', account)).toBe(false);
    await expect(readOpenMoAccount(ok(profile), '43')).rejects.toMatchObject({ reason: 'invalid' });
    await expect(readOpenMoAccount(fail(404), '42')).rejects.toMatchObject({ reason: 'unsupported' });
    await expect(linkApple(fail(503, 'APPLE_AUTH_NOT_CONFIGURED'), () => true)).rejects.toMatchObject({ reason: 'notConfigured' });
    await expect(unlinkApple(fail(409, 'LAST_LOGIN_METHOD'))).rejects.toMatchObject({ reason: 'lastMethod' });
  });

  it('checks the Apple state and drops proofs after an owner change', async () => {
    const nonce = 'z'.repeat(43);
    const challenge = { challenge_id: state, nonce, expires_at: future() };
    const prove = vi.fn(async () => ({ identityToken: 'identity', authorizationCode: 'authorization', state }));
    let bound = false;
    const request: AccountRequest = async <T>(path: string, options: Parameters<AccountRequest>[1]) => {
      expect(options.baseUrl).toBe(config.origin);
      if (path.endsWith('/challenge')) return challenge as T;
      expect(options.body).toEqual({ challenge_id: state, identity_token: 'identity', authorization_code: 'authorization' });
      bound = true;
      throw { status: 409, code: 'APPLE_ALREADY_BOUND' };
    };
    await expect(linkApple(request, () => true, prove)).rejects.toMatchObject({ reason: 'conflict' });
    expect(prove).toHaveBeenCalledWith(nonce, state);
    expect(bound).toBe(true);
    bound = false;
    await expect(linkApple(request, () => false, prove)).rejects.toMatchObject({ reason: 'expired' });
    expect(bound).toBe(false);
  });

  it('only accepts the exact browser return URL, state and one-time proof', async () => {
    expect(deletionCallback(callback, state)).toBe(ticket);
    for (const link of [callback + '&state=' + state, callback + '#x', callback.replace('auth?', 'auth/path?'),
      callback.replace('openmo:', 'other:'), callback.replace(state, ticket), callback.replace('delete_reauth', 'other')]) {
      expect(() => deletionCallback(link, state)).toThrow();
    }
    const flow = ports();
    const proof = await requestDeletionReauth(ok(started()), 'openmo-ios', flow);
    expect(flow.browser).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/openmo\.dev\/oauth\/authorize\?/), 'openmo://auth');
    expect(proof.ticket).toBe(ticket);
    setMobileAuthOwner('99');
    const called = vi.fn();
    await expect(deleteVerifiedAccount(called as AccountRequest, proof, { save: vi.fn(), logout: vi.fn(), completed: vi.fn() }))
      .rejects.toMatchObject({ reason: 'expired' });
    expect(called).not.toHaveBeenCalled();
  });

  it('uses one idempotency key, stores the receipt and queries status with the receipt token only', async () => {
    const proof = await requestDeletionReauth(ok(started()), 'openmo-ios', ports());
    const now = new Date().toISOString();
    const receipt = { request_id: 'a'.repeat(32), status_token: 'b'.repeat(64), scheduled_at: now, completed_at: now,
      status: 'completed', retention_notice: 'notice', manual_apple_revocation_required: true };
    const api = vi.fn(ok(receipt));
    const save = vi.fn(async (_raw: string) => {});
    const completed = vi.fn();
    const logout = vi.fn(async () => setMobileAuthOwner(null));
    const result = await deleteVerifiedAccount(api as AccountRequest, proof, { save, logout, completed });
    expect(result.status).toBe('completed');
    expect(api).toHaveBeenCalledWith('/api/v1/mobile/account/deletion', expect.objectContaining({
      headers: { 'Idempotency-Key': proof.idempotencyKey }, body: { confirm: true, reauth_ticket: ticket },
    }));
    expect(logout).toHaveBeenCalledOnce();
    expect(getMobileAuthOwner().accountKey).toBe('');
    const raw = save.mock.calls[0]![0];
    expect(restoreReceipt(raw)?.notice.manual).toBe(true);
    expect(JSON.stringify(completed.mock.calls)).not.toContain(receipt.status_token);
    const request = vi.fn<typeof fetch>(async () => Response.json(receipt));
    expect((await readDeletionStatus(raw, request))?.status).toBe('completed');
    expect(request).toHaveBeenCalledWith(config.origin + '/api/v1/mobile/account/deletion/' + receipt.request_id,
      expect.objectContaining({ headers: { Authorization: 'Bearer ' + receipt.status_token }, redirect: 'error' }));
    expect(await readDeletionStatus(JSON.stringify({ ...receipt, status_token: 'oma_invalid' }), request)).toBeNull();
    expect(request).toHaveBeenCalledOnce();
  });
});
