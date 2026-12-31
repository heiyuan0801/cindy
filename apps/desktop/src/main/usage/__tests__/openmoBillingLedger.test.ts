import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTurnUsageDetails } from '../../../shared/turnUsageDetails.js';
import { normalizeOpenMoBilling } from '../../../shared/openmoBilling.js';
import { getCurrentDbClientSnapshot, type CurrentDbClientSnapshot } from '../../localDb/client/current.js';
import { broadcastTurnCostPayload } from '../../turnCostBroadcasterCore.js';
import { broadcastSessionSpend } from '../../sessionSpendBroadcasterCore.js';
import { rebroadcastTodaySpend } from '../../usageBroadcasterCore.js';
import { readPriorUserRoundCost } from '../../usageBroadcastPorts.js';
import { bindOpenMoBillingTarget, resolveOpenMoTarget } from '../openmoBillingTarget.js';
import { createOpenMoLedger } from '../openmoBillingLedgerCore.js';

vi.mock('../../localDb/client/current.js', () => ({ getCurrentDbClientSnapshot: vi.fn() }));
vi.mock('../../device-link/broadcast-tap.js', () => ({
  captureDataOwnerBroadcastScope: () => ({ ownerStamp: 'current' }),
  isDataOwnerBroadcastScopeCurrent: () => true,
}));
vi.mock('../../usageBroadcastPorts.js', () => ({
  readPriorUserRoundCost: vi.fn(),
  enqueueDurableWrite: (_label: string, op: () => unknown) => op(),
}));
vi.mock('../../scheduler-host/runCostLedger.js', () => ({ applyScheduleRunCostMetaChange: vi.fn(async () => undefined) }));
vi.mock('../../turnCostBroadcasterCore.js', () => ({ broadcastTurnCostPayload: vi.fn() }));
vi.mock('../../sessionSpendBroadcasterCore.js', () => ({ broadcastSessionSpend: vi.fn() }));
vi.mock('../../usageBroadcasterCore.js', () => ({ rebroadcastTodaySpend: vi.fn() }));

describe('OpenMo startup recovery', () => {
  const account = { userId: '8', keyId: 92, token: 'omk.' + 'Z'.repeat(43), upstream: 'http://127.0.0.1:9911/v1',
    signal: new AbortController().signal };
  const target = resolveOpenMoTarget('pi', {
    source: 'user', providerId: 'openmo-account-id', authStrategy: 'api-key-header', upstream: account.upstream, account,
    readKey: () => null,
  })!;
  const query = vi.fn();
  const tx = vi.fn();
  const owner = { client: { query, tx, queryOne: async () => ({ amount: 1, currency: 'USD', legacy: 0 }) } } as unknown as CurrentDbClientSnapshot;
  const update = vi.fn(() => '8');
  const request = vi.fn<typeof fetch>();
  let ledger: ReturnType<typeof createOpenMoLedger>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.stubGlobal('fetch', request);
    bindOpenMoBillingTarget(() => target);
    vi.mocked(getCurrentDbClientSnapshot).mockReturnValue(owner);
    ledger = createOpenMoLedger(owner, update);
  });
  afterEach(() => {
    ledger.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    bindOpenMoBillingTarget(() => null);
  });

  it('only resumes current pending records younger than 24h and refreshes the same owner', async () => {
    const billing = normalizeOpenMoBilling({ ...target.scope, recordedAt: Date.now() - 900,
      requestIds: ['request-123'], status: 'pending', items: [], recordedActualUsd: 0 })!;
    const provided = (changes = {}) => ({
      sessionId: 'task', clientId: 'message', billing: JSON.stringify({ ...billing, ...changes }),
    });
    query.mockResolvedValue([provided({ scopeKey: 'b'.repeat(64), requestIds: ['wrong-key'] }),
      provided({ recordedAt: Date.now() - 86400001, requestIds: ['too-old-id'] }), provided()]);
    request.mockResolvedValueOnce(Response.json({ currency: 'USD',
      items: [{ client_request_id: 'request-123', request_id: 'client:request-123', model: 'deepseek-v4.1-flash',
        total_cost: 2, actual_cost: 1, rate_multiplier: 0.5, billing_type: 'balance', cache_read_cost: 0.1, cache_creation_cost: 0 }],
      balance: { scope: 'user_balance', remaining: 9 } }));
    vi.mocked(readPriorUserRoundCost).mockResolvedValue({ targetUsage: buildTurnUsageDetails({ openmoBilling: billing })!,
      costUsd: 0, hasEstimatedValue: false, money: null });
    tx.mockResolvedValue({ previous: {}, next: {} });
    ledger.refresh();
    await vi.advanceTimersByTimeAsync(500);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ client_request_ids: ['request-123'] }));
    expect(tx).toHaveBeenCalledWith('usage.settleOpenMoBilling', expect.objectContaining({
      patch: expect.objectContaining({ turnCostUsd: 1, userTurnCostUsd: 1, turnCostIsEstimate: false,
        turnUsageDetails: expect.objectContaining({ openmoBilling: expect.objectContaining({ status: 'settled' }) }) }),
    }));
    expect(update).toHaveBeenCalledWith('openmo-account-id', expect.objectContaining({ remaining: 9 }));
    expect(broadcastTurnCostPayload).toHaveBeenCalledWith(expect.objectContaining({
      openmoBalance: expect.objectContaining({ userId: '8', remaining: 9 }), turnCostUsd: 1,
    }), { ownerStamp: 'current' });
    expect(broadcastSessionSpend).toHaveBeenCalledOnce();
    expect(rebroadcastTodaySpend).toHaveBeenCalledOnce();
    expect(JSON.stringify([tx.mock.calls, vi.mocked(broadcastTurnCostPayload).mock.calls])).not.toContain(account.token);
  });

  it('discards the prior database queue after switching local owners', async () => {
    const billing = normalizeOpenMoBilling({ ...target.scope, recordedAt: Date.now(),
      requestIds: ['request-123'], status: 'pending', items: [], recordedActualUsd: 0 })!;
    ledger.enqueue({ sessionId: 'task', clientId: 'message', billing });
    vi.mocked(getCurrentDbClientSnapshot).mockReturnValue(null);
    await vi.advanceTimersByTimeAsync(1000);
    expect(request).not.toHaveBeenCalled();
    expect(tx).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
