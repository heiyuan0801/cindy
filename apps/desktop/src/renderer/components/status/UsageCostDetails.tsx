import { OpenMoBreakdown, openMoCostText, openMoStatus, sessionOpenMoStatus } from './OpenMoCost';
import { useTranslation } from 'react-i18next';
import { usageCostTotals, type UsageCostRow } from '@cindy/maker-shared/usage-cost-details';
import { formatTurnCostMoney } from '@/lib/usageFormat';
import { groupConversationCosts } from '@/lib/turnUsageModels';

const subtotalKinds = ['actual-cost', 'value-estimate'] as const;

function usageCostKindLabel(kind: UsageCostRow['money']['kind'], subscriptionOnly: boolean) {
  if (kind === 'actual-cost') return 'usageCost.charged';
  return subscriptionOnly ? 'usageCost.estimate' : 'usageCost.estimatedCost';
}

function isSubscriptionEstimate(row: UsageCostRow) {
  return row.money.kind === 'value-estimate' && row.billingSource === 'subscription';
}

export function UsageCostDetails({ rows }: { rows: UsageCostRow[] | null | undefined }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3 text-12 text-[var(--text-primary)]" data-testid="usage-cost-details">
      <div className="font-medium">{t('usageCost.title')}</div>
      {rows == null ? (
        <p className="text-[var(--text-secondary)]">
          {t(rows === undefined ? 'usageCost.loading' : 'usageCost.unavailable')}
        </p>
      ) : (
        ['conversation', 'additional'].map((category) => {
          const items = rows.filter((row) => row.category === category);
          const group = category === 'conversation' ? groupConversationCosts(items) : items;
          if (!group.length) return null;
          const status = openMoStatus(sessionOpenMoStatus(items), t);
          return (
            <section key={category} className="space-y-2">
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 font-medium">
                <span>{t(`usageCost.${category}`)}</span>
                <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                  {status ? (
                    <span className="text-[var(--text-secondary)]">{status}</span>
                  ) : null}
                  {subtotalKinds.flatMap((kind) => {
                    const matchingRows = items.filter((row) => row.money.kind === kind && (!row.openmo || row.openmo.settledCount > 0));
                    return usageCostTotals(matchingRows).map((money) => (
                      <span key={`${kind}-${money.currency}`}>
                        {t(usageCostKindLabel(kind, matchingRows
                          .filter((row) => row.money.currency === money.currency)
                          .every(isSubscriptionEstimate)))} {formatTurnCostMoney(money)}
                      </span>
                    ));
                  })}
                </div>
              </div>
              {group.map((row, index) => (
                <div key={index} className="space-y-0.5">
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-0.5">
                    <span className="min-w-0 break-words">
                      {row.model || t('usageCost.unknownModel')}
                    </span>
                    <span className="max-w-full tabular-nums">{row.openmo ? openMoCostText(row.openmo, t) : formatTurnCostMoney(row.money)}</span>
                  </div>
                  {row.openmo ? (
                    <>
                      <div className="break-words text-[var(--text-secondary)]">
                        {row.openmo.authMode === 'openmo-authorized' ? t('usageCost.openmo.account') : t('usageCost.openmo.key')}
                        {row.providerName && row.providerName !== 'OpenMo' ? ' · ' + row.providerName.replace(/^OpenMo · /, '') : ''}
                        {row.openmo.settledCount > 0 ? ' · ' + (row.openmo.billingType === 'subscription'
                          ? t('usageCost.openmo.subscription') : t('usageCost.openmo.charged')) : ''}
                      </div>
                      <OpenMoBreakdown cost={row.openmo} t={t} />
                    </>
                  ) : (
                    <div className="break-words text-[var(--text-secondary)]">
                      {(row.providerName || (row.providerId !== 'xd' ? row.providerId : '')) &&
                      row.providerName !== t(`usageCost.source.${row.billingSource ?? 'unknown'}`)
                        ? `${row.providerName || row.providerId} · `
                        : ''}
                      {t(`usageCost.source.${row.billingSource ?? 'unknown'}`)}
                      {' · '}
                      {t(usageCostKindLabel(row.money.kind, isSubscriptionEstimate(row)))}
                    </div>
                  )}
                </div>
              ))}
            </section>
          );
        })
      )}
      {rows?.length === 0 ? <p>{t('usageCost.unavailable')}</p> : null}
      {rows?.some(isSubscriptionEstimate) ? (
        <p className="text-[var(--text-secondary)]">{t('usageCost.explanation')}</p>
      ) : null}
    </div>
  );
}
