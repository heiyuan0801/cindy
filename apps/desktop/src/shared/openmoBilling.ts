export type OpenMoAgent = 'pi' | 'claude-code' | 'codex';

export interface OpenMoBillingScope {
  agent: OpenMoAgent;
  providerId: string;
  authMode: 'openmo-authorized' | 'openmo-api-key';
  scopeKey: string;
}

export interface OpenMoBillingItem {
  clientRequestId: string;
  model: string;
  totalCost: number;
  actualCost: number;
  cacheReadCost: number;
  cacheCreationCost: number;
  rateMultiplier: number;
  billingType: 'balance' | 'subscription';
}

export interface OpenMoBilling extends OpenMoBillingScope {
  status: 'pending' | 'settled' | 'unavailable';
  recordedAt: number;
  requestIds: string[];
  settledRequestIds: string[];
  items: OpenMoBillingItem[];
  recordedActualUsd: number;
  originalUsd: number;
  cacheReadCostUsd: number;
  cacheCreationCostUsd: number;
  rateMultiplier: number | null;
  incomplete?: true;
}

export interface OpenMoBalance {
  scope: 'user_balance' | 'key_quota' | 'subscription';
  remaining: number | null;
  quota: number | null;
  quotaUsed: number | null;
}

export function isOpenMoRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{8,128}$/.test(value) && !/^(omk\.|sk-)/i.test(value);
}

export function isBillingAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1e12;
}

export function openMoBillingItem(value: unknown): OpenMoBillingItem | null {
  if (!value || typeof value !== 'object') return null;
  const { clientRequestId, model, actualCost, totalCost, cacheReadCost, cacheCreationCost, rateMultiplier, billingType } = value as OpenMoBillingItem;
  if (!isOpenMoRequestId(clientRequestId) || typeof model !== 'string' || !model.trim() ||
      model.length > 256 || /^(omk\.|sk-)/i.test(model) || !isBillingAmount(actualCost) ||
      !isBillingAmount(totalCost) || !isBillingAmount(cacheReadCost) || !isBillingAmount(cacheCreationCost) ||
      !isBillingAmount(rateMultiplier) || (billingType !== 'balance' && billingType !== 'subscription')) return null;
  return { clientRequestId, model, actualCost, totalCost, cacheReadCost, cacheCreationCost, rateMultiplier, billingType };
}

export function normalizeOpenMoBilling(value: unknown): OpenMoBilling | undefined {
  if (!value || typeof value !== 'object') return;
  const b = value as OpenMoBilling;
  const { status, authMode, agent, providerId, scopeKey, recordedAt, recordedActualUsd } = b;
  if (!['pending', 'settled', 'unavailable'].includes(status) ||
      !['openmo-authorized', 'openmo-api-key'].includes(authMode) ||
      !['pi', 'claude-code', 'codex'].includes(agent) ||
      typeof providerId !== 'string' || !providerId || providerId.length > 256 || /^(omk\.|sk-)/i.test(providerId) ||
      typeof scopeKey !== 'string' || !/^[a-f0-9]{64}$/.test(scopeKey) ||
      !Number.isSafeInteger(recordedAt) || recordedAt <= 0 || !isBillingAmount(recordedActualUsd) ||
      !Array.isArray(b.requestIds) || !b.requestIds.every(isOpenMoRequestId) ||
      !Array.isArray(b.items) || b.items.length > b.requestIds.length) return;
  const requestIds = [...new Set(b.requestIds)];
  const remaining = new Set(requestIds);
  const items: OpenMoBillingItem[] = [];
  for (const item of b.items) {
    const parsed = openMoBillingItem(item);
    if (!parsed || !remaining.delete(parsed.clientRequestId)) return;
    items.push(parsed);
  }
  const actual = items.reduce((n, row) => n + row.actualCost, 0);
  if (Math.abs(actual - recordedActualUsd) > 1e-9 || (status === 'settled' && (!items.length || remaining.size || b.incomplete))) return;
  const originalUsd = items.reduce((n, row) => n + row.totalCost, 0);
  return {
    status, authMode, agent, providerId, scopeKey, recordedAt, requestIds, recordedActualUsd, originalUsd,
    items, settledRequestIds: items.map(row => row.clientRequestId),
    cacheReadCostUsd: items.reduce((n, row) => n + row.cacheReadCost, 0),
    cacheCreationCostUsd: items.reduce((n, row) => n + row.cacheCreationCost, 0),
    rateMultiplier: items.length && items.every(row => row.rateMultiplier === items[0]!.rateMultiplier)
      ? items[0]!.rateMultiplier : originalUsd > 0 ? actual / originalUsd : null,
    ...(b.incomplete === true && { incomplete: true }),
  };
}
