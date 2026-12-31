import type { TFunction } from 'i18next';
import type { OpenMoCost, UsageCostRow } from '@cindy/maker-shared/usage-cost-details';
import type { OpenMoBalance, OpenMoBilling } from '../../../shared/openmoBilling';

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 8,
});
const rate = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2, maximumFractionDigits: 6, useGrouping: false,
});

export function openMoStatus(status: OpenMoCost['status'] | undefined, t: TFunction) {
  return status === 'pending' ? t('usageCost.openmo.pending') :
    status === 'unavailable' ? t('usageCost.openmo.unavailable') : '';
}

export function openMoCostText(bill: OpenMoCost, t: TFunction, total?: string | null) {
  const status = openMoStatus(bill.status, t);
  if (!bill.settledCount) return status;
  const amount = total || dollars.format(bill.actualUsd);
  return status ? amount + ' · ' + status : amount;
}

export function sessionOpenMoStatus(rows: readonly UsageCostRow[] | null | undefined, bill?: OpenMoBilling) {
  if (bill?.status === 'pending' || rows?.some(row => row.openmo?.status === 'pending')) return 'pending';
  if (bill?.status === 'unavailable' || rows?.some(row => row.openmo?.status === 'unavailable')) return 'unavailable';
  return bill?.status ?? rows?.find(row => row.openmo)?.openmo?.status;
}

export function openMoBalanceText(balance: OpenMoBalance | undefined, t: TFunction) {
  if (!balance) return null;
  if (balance.scope === 'subscription') return t('usageCost.openmo.subscription');
  if (balance.scope === 'user_balance') return balance.remaining === null ? null :
    t('usageCost.openmo.balance') + ' ' + dollars.format(balance.remaining);
  const entries: string[] = [];
  if (balance.remaining !== null) entries.push(t('usageCost.openmo.remaining') + ' ' + dollars.format(balance.remaining));
  if (balance.quotaUsed !== null && balance.quota !== null && balance.quota > 0) {
    entries.push(t('usageCost.openmo.used') + ' ' + dollars.format(balance.quotaUsed));
  }
  return entries.join(' · ') || null;
}

export function OpenMoBreakdown({ cost, t }: { cost: OpenMoCost; t: TFunction }) {
  if (!cost.settledCount) return null;
  return (
    <div className="space-y-0.5 text-12 tabular-nums text-[var(--text-secondary)]">
      <div className="flex flex-wrap justify-between gap-x-2">
        <span>{t('usageCost.openmo.original')} {dollars.format(cost.originalUsd)}</span>
        {cost.rateMultiplier !== null ? <span>{t('usageCost.openmo.multiplier')} ×{rate.format(cost.rateMultiplier)}</span> : null}
      </div>
      {cost.cacheReadCostUsd > 0 || cost.cacheCreationCostUsd > 0 ? (
        <div className="flex flex-wrap justify-between gap-x-2">
          {cost.cacheReadCostUsd > 0 ? <span>{t('usageCost.openmo.cacheRead')} {dollars.format(cost.cacheReadCostUsd)}</span> : null}
          {cost.cacheCreationCostUsd > 0 ? <span>{t('usageCost.openmo.cacheWrite')} {dollars.format(cost.cacheCreationCostUsd)}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
