import type { AuthContextValue } from '@/auth/AuthContext';
import { openMo } from '@/config/openmo';

export type AccountRequest = AuthContextValue['apiFetch'];
type AccountFailure = 'unsupported' | 'unavailable' | 'notConfigured' | 'conflict' | 'lastMethod' | 'cancelled'
  | 'expired' | 'blocked' | 'unauthorized' | 'invalid';
export class MobileAccountError extends Error {
  constructor(readonly reason: AccountFailure) { super(reason); }
}
export function ownerError(error: unknown) {
  if (error instanceof MobileAccountError) return error;
  const issue = error as { status?: number; code?: string; reason?: string } | null;
  if (issue?.code === 'ERR_REQUEST_CANCELED' || issue?.code === 'ERR_CANCELED') return new MobileAccountError('cancelled');
  if (issue?.status === 404 || issue?.status === 501) return new MobileAccountError('unsupported');
  if (issue?.code === 'APPLE_AUTH_NOT_CONFIGURED') return new MobileAccountError('notConfigured');
  if (issue?.code === 'APPLE_ALREADY_BOUND') return new MobileAccountError('conflict');
  if (issue?.code === 'LAST_LOGIN_METHOD') return new MobileAccountError('lastMethod');
  if (issue?.code === 'INVALID_PROOF') return new MobileAccountError('expired');
  if (issue?.status === 409) return new MobileAccountError('blocked');
  if (issue?.status === 401 || issue?.status === 403 || issue?.reason === 'expired') return new MobileAccountError('unauthorized');
  return new MobileAccountError('unavailable');
}

export const website = 'https://openmo.dev';
export const actionPattern = /^[A-Za-z0-9_-]{43}$/;
function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new MobileAccountError('invalid');
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new MobileAccountError('invalid');
  return value;
}
function flag(value: unknown) {
  if (typeof value !== 'boolean') throw new MobileAccountError('invalid');
  return value;
}
export function accountDate(value: unknown) {
  const raw = text(value, 48).replace(/\.(\d{3})\d+/, '.$1');
  if (!/^\d{4}-\d\d-\d\dT/.test(raw) || !Number.isFinite(Date.parse(raw))) throw new MobileAccountError('invalid');
  return raw;
}

export async function accountRequest(api: AccountRequest, path: '/account' | '/apple/challenge' | '/apple/bind'
  | '/apple/unbind' | '/account/deletion/start' | '/account/deletion', body?: object, idempotencyKey?: string) {
  if (openMo?.origin !== website) throw new MobileAccountError('unsupported');
  try {
    return object(await api('/api/v1/mobile' + path, {
      baseUrl: website, method: body ? 'POST' : 'GET', cache: 'no-store', body,
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey }, timeoutMs: 45_000 } : {}),
    }));
  } catch (error) { throw ownerError(error); }
}

export async function readOpenMoAccount(api: AccountRequest, expectedId: string) {
  const data = await accountRequest(api, '/account');
  const user = object(data.user);
  const apple = object(object(data.identities).apple);
  const deletion = object(data.deletion);
  if (user.id !== expectedId || user.sub !== expectedId || user.account_status !== 'active'
    || !Array.isArray(deletion.blockers) || !deletion.blockers.every(value => typeof value === 'string')) {
    throw new MobileAccountError('invalid');
  }
  return {
    id: expectedId, username: text(user.username), email: user.email == null ? null : text(user.email),
    apple: { bound: flag(apple.bound), enabled: flag(apple.enabled), canUnbind: flag(apple.can_unbind),
      maskedEmail: apple.masked_email == null ? null : text(apple.masked_email),
      boundAt: apple.bound_at == null ? null : accountDate(apple.bound_at) },
    deletion: { available: flag(deletion.available) && deletion.blockers.length === 0,
      blockers: deletion.blockers as string[], retention: text(deletion.retention_notice, 1024) },
  };
}
export type OpenMoAccount = Awaited<ReturnType<typeof readOpenMoAccount>>;

export function canManageApple(platform: string, account: OpenMoAccount) {
  return platform === 'ios' && openMo?.appleSignIn === true && account.apple.enabled;
}

async function nativeAppleProof(nonce: string, state: string) {
  const [Apple, Crypto] = await Promise.all([import('expo-apple-authentication'), import('expo-crypto')]);
  if (!(await Apple.isAvailableAsync())) throw new MobileAccountError('notConfigured');
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce);
  return Apple.signInAsync({ nonce: hash, state, requestedScopes: [Apple.AppleAuthenticationScope.EMAIL] });
}

type AppleProof = (nonce: string, state: string) => Promise<{
  state: string | null;
  identityToken: string | null;
  authorizationCode: string | null;
}>;

export async function linkApple(api: AccountRequest, stillCurrent: () => boolean, prove: AppleProof = nativeAppleProof) {
  const challenge = await accountRequest(api, '/apple/challenge', {});
  const nonce = text(challenge.nonce);
  const state = text(challenge.challenge_id);
  if (!actionPattern.test(nonce) || !actionPattern.test(state)) throw new MobileAccountError('invalid');
  const expires = Date.parse(accountDate(challenge.expires_at));
  if (!stillCurrent() || Date.now() >= expires) throw new MobileAccountError('expired');
  try {
    const proof = await prove(nonce, state);
    if (!stillCurrent() || Date.now() >= expires) throw new MobileAccountError('expired');
    if (proof.state !== state) throw new MobileAccountError('invalid');
    const result = await accountRequest(api, '/apple/bind', {
      challenge_id: state, identity_token: text(proof.identityToken, 8192),
      authorization_code: text(proof.authorizationCode, 2048),
    });
    if (result.bound !== true) throw new MobileAccountError('invalid');
  } catch (error) { throw ownerError(error); }
}

export async function unlinkApple(api: AccountRequest) {
  const data = await accountRequest(api, '/apple/unbind', {});
  if (data.bound !== false) throw new MobileAccountError('invalid');
  return flag(data.manual_apple_revocation_required);
}
