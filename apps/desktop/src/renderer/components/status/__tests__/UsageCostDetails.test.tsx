// @vitest-environment jsdom
import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OpenMoCost, UsageCostRow } from '@cindy/maker-shared/usage-cost-details';
import { openMoBalanceText } from '../OpenMoCost';
import type { TFunction } from 'i18next';
import { UsageCostDetails } from '../UsageCostDetails';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

const summary: OpenMoCost = {
  status: 'settled', authMode: 'openmo-authorized', actualUsd: 1, originalUsd: 2,
  rateMultiplier: 0.5, cacheReadCostUsd: 0.1234, cacheCreationCostUsd: 0.25,
  requestCount: 1, settledCount: 1, billingType: 'balance',
};
function row(openmo?: OpenMoCost): UsageCostRow {
  return {
    providerId: 'openmo', providerName: 'OpenMo · Standard', billingSource: 'provider', category: 'conversation',
    model: 'flash', money: { currency: 'USD', kind: 'actual-cost', approximate: false, amount: openmo?.actualUsd ?? 3 },
    openmo,
  };
}

it('distinguishes account balance, limited key and subscription without inventing remaining quota', () => {
  const t = ((label: string) => label) as TFunction;
  const key = { scope: 'key_quota' as const, remaining: 0, quota: 5, quotaUsed: 5 };
  expect(openMoBalanceText(key, t)).toBe('usageCost.openmo.remaining $0.00 · usageCost.openmo.used $5.00');
  expect(openMoBalanceText({ ...key, remaining: null, quota: 0 }, t)).toBeNull();
  expect(openMoBalanceText({ ...key, scope: 'user_balance', remaining: 1.2 }, t)).toBe('usageCost.openmo.balance $1.20');
  expect(openMoBalanceText({ ...key, scope: 'subscription', remaining: null }, t)).toBe('usageCost.openmo.subscription');
});

it.each(['pending', 'unavailable'] as const)('shows %s without a misleading zero or an estimate', status => {
  const { container } = render(<UsageCostDetails rows={[row({ ...summary, status, settledCount: 0, actualUsd: 0 })]} />);
  expect(container.textContent).toContain('usageCost.openmo.' + status);
  expect(container.textContent).not.toContain('$0.00');
  expect(container.textContent).not.toContain('usageCost.openmo.original');
});

it('distinguishes settled, free, partial, and other provider charges', () => {
  const { container, rerender } = render(<UsageCostDetails rows={[row(summary)]} />);
  expect(container.textContent).toContain('usageCost.openmo.account · Standard');
  expect(container.textContent).toContain('usageCost.openmo.original $2.00');
  expect(container.textContent).toContain('usageCost.openmo.multiplier ×0.50');
  expect(container.textContent).toContain('usageCost.openmo.cacheRead $0.1234');
  expect(container.textContent).toContain('usageCost.openmo.cacheWrite $0.25');
  rerender(<UsageCostDetails rows={[row({ ...summary, status: 'pending', requestCount: 2 })]} />);
  expect(container.textContent).toContain('$1.00 · usageCost.openmo.pending');
  rerender(<UsageCostDetails rows={[row({ ...summary, billingType: 'subscription', authMode: 'openmo-api-key', actualUsd: 0 })]} />);
  expect(container.textContent).toContain('usageCost.openmo.key');
  expect(container.textContent).toContain('usageCost.openmo.subscription');
  expect(container.textContent).toContain('$0.00');
  rerender(<UsageCostDetails rows={[row()]} />);
  expect(container.textContent).toContain('usageCost.source.provider');
  expect(container.textContent).not.toContain('usageCost.openmo');
});
