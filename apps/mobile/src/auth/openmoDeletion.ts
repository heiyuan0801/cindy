import type { AccountDeletionStatus } from '@cindy/auth-client';
import {
  accountDate, accountRequest, actionPattern, MobileAccountError, website, type AccountRequest,
} from '@/api/openmoAccount';
import { getMobileAuthOwner, isMobileAuthOwnerCurrent, type MobileAuthOwnerGeneration } from './authOwnerGeneration';

const callback = 'openmo://auth';
const deadline = 300_000;
export const openMoReceiptKey = 'openmo.mobile.account-deletion.v1';

export type OpenMoDeletionProof = {
  ticket: string;
  idempotencyKey: string;
  owner: MobileAuthOwnerGeneration;
  expires: number;
};

export type AccountDeletionInput = OpenMoDeletionProof | { challengeId: string; receiptToken: string; code: string };

export interface ReceiptNotice {
  requestId: string;
  manual: boolean;
  retention: string;
  cleanupWarning: boolean;
  status: AccountDeletionStatus;
}

export function deletionCallback(raw: string, state: string) {
  if (typeof raw !== 'string' || !raw.startsWith(callback + '?') || raw.length > 512 || raw.includes('#')) {
    throw new MobileAccountError('invalid');
  }
  const params = new URLSearchParams(raw.slice(callback.length + 1));
  const keys: string[] = [];
  params.forEach((_, key) => keys.push(key));
  if (keys.length !== 3 || new Set(keys).size !== 3 || !actionPattern.test(state)
    || params.get('action') !== 'delete_reauth' || params.get('state') !== state) throw new MobileAccountError('invalid');
  if (params.get('error') === 'access_denied') throw new MobileAccountError('cancelled');
  const ticket = params.get('reauth_ticket');
  if (!ticket || !actionPattern.test(ticket)) throw new MobileAccountError('invalid');
  return ticket;
}

export async function requestDeletionReauth(api: AccountRequest, clientId: 'openmo-ios' | 'openmo-android', ports: {
  browser(url: string, redirect: string): Promise<{ type: string; url?: string }>;
  dismiss(): void;
  key(): string;
}): Promise<OpenMoDeletionProof> {
  const owner = getMobileAuthOwner();
  if (!owner.accountKey || owner.switching) throw new MobileAccountError('unauthorized');
  const start = await accountRequest(api, '/account/deletion/start', {});
  const state = start.state;
  if (!isMobileAuthOwnerCurrent(owner) || start.client_id !== clientId || typeof state !== 'string' || !actionPattern.test(state)) {
    throw new MobileAccountError('invalid');
  }
  const params = new URLSearchParams({ action: 'delete_reauth', state, client_id: clientId, redirect_uri: callback });
  const ms = Math.min(deadline, Date.parse(accountDate(start.expires_at)) - Date.now());
  if (ms <= 0) throw new MobileAccountError('expired');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new MobileAccountError('expired')); ports.dismiss(); }, ms);
  });
  try {
    const response = await Promise.race([ports.browser(website + '/oauth/authorize?' + params.toString(), callback), timeout]);
    if (response.type !== 'success' || !response.url || !isMobileAuthOwnerCurrent(owner)) throw new MobileAccountError('cancelled');
    return { ticket: deletionCallback(response.url, state), owner, idempotencyKey: ports.key(), expires: Date.now() + deadline };
  } finally {
    clearTimeout(timer);
  }
}

const receiptID = /^[a-f0-9]{32}$/;
const statusToken = /^[a-f0-9]{64}$/;

function receiptNotice(data: Record<string, unknown>): ReceiptNotice {
  if (typeof data.request_id !== 'string' || !receiptID.test(data.request_id) || data.status !== 'completed'
    || typeof data.manual_apple_revocation_required !== 'boolean' || typeof data.retention_notice !== 'string'
    || !data.retention_notice || data.retention_notice.length > 1024) throw new MobileAccountError('invalid');
  const requestedAt = new Date(accountDate(data.scheduled_at)).toISOString();
  const completedAt = new Date(accountDate(data.completed_at)).toISOString();
  return {
    requestId: data.request_id, retention: data.retention_notice, manual: data.manual_apple_revocation_required,
    cleanupWarning: false, status: { status: 'completed', requestedAt, deleteAfter: completedAt, completedAt },
  };
}

export function restoreReceipt(raw: string | null) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    const notice = receiptNotice(data);
    if (typeof data.status_token !== 'string' || !statusToken.test(data.status_token)
      || Date.now() - Date.parse(notice.status.completedAt!) >= 86_400_000) return null;
    return { notice, token: data.status_token as string };
  } catch { return null; }
}

export async function readDeletionStatus(raw: string | null, request: typeof fetch = fetch) {
  const receipt = restoreReceipt(raw);
  if (!receipt) return null;
  const url = website + '/api/v1/mobile/account/deletion/' + receipt.notice.requestId;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await request(url, { method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + receipt.token }, signal: controller.signal });
    if (response.redirected || (response.url && response.url !== url) || !response.ok) throw new MobileAccountError('unavailable');
    const notice = receiptNotice(await response.json());
    if (notice.requestId !== receipt.notice.requestId) throw new MobileAccountError('invalid');
    return notice.status;
  } finally { clearTimeout(timer); }
}

export async function deleteVerifiedAccount(api: AccountRequest, input: OpenMoDeletionProof, ports: {
  save(receipt: string): Promise<void>;
  logout(): Promise<void>;
  completed(notice: ReceiptNotice): void;
}) {
  if (!isMobileAuthOwnerCurrent(input.owner) || !input.owner.accountId || Date.now() >= input.expires
    || !actionPattern.test(input.ticket) || !/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) {
    throw new MobileAccountError('expired');
  }
  const data = await accountRequest(api, '/account/deletion', { confirm: true, reauth_ticket: input.ticket }, input.idempotencyKey);
  if (!isMobileAuthOwnerCurrent(input.owner)) throw new MobileAccountError('cancelled');
  const notice = receiptNotice(data);
  try {
    if (typeof data.status_token !== 'string' || !statusToken.test(data.status_token)) throw new Error('MISSING_RECEIPT');
    await ports.save(JSON.stringify({
      request_id: notice.requestId, status: 'completed', scheduled_at: notice.status.requestedAt,
      completed_at: notice.status.completedAt, retention_notice: notice.retention,
      manual_apple_revocation_required: notice.manual, status_token: data.status_token,
    }));
  } catch { notice.cleanupWarning = true; }
  if (!isMobileAuthOwnerCurrent(input.owner)) throw new MobileAccountError('cancelled');
  try { await ports.logout(); } catch { notice.cleanupWarning = true; }
  if (!getMobileAuthOwner().accountKey) ports.completed(notice);
  return notice.status;
}
