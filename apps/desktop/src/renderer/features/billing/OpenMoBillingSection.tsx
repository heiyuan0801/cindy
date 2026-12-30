import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  ExternalLink,
  History,
  KeyRound,
  RefreshCcw,
  Sparkles,
} from 'lucide-react';
import openMoMarkUrl from '../../../../assets/openmo/mark.svg?url';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import {
  SETTINGS_HINT,
  SETTINGS_PAGE_DIVIDER,
  SettingsCard,
  SettingsPageHeader,
  SettingsSection,
} from '@/components/ui/settings-rows';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  fetchOpenMoBillingCatalog,
  openMoBalance,
  runOpenMoAccount,
  useOpenMoAccount,
} from '@/hooks/useOpenMoAccount';
import type {
  OpenMoBillingCatalog,
  OpenMoBillingGroup,
  OpenMoBillingModel,
} from '../../../shared/openmoAccount';

function formatMultiplier(multiplier: number): string {
  const fixed = Number.isInteger(multiplier) ? String(multiplier) : String(Number(multiplier.toFixed(4)));
  return `${fixed}×`;
}

function formatUsdAmount(value: number, locale: string): string {
  const abs = Math.abs(value);
  const maximumFractionDigits = abs > 0 && abs < 0.01 ? 4 : abs < 1 ? 3 : 2;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits,
  }).format(value);
}

function formatPlatformLabel(platform: string): string {
  const normalized = platform.trim().toLowerCase();
  if (normalized === 'openai') return 'OpenAI';
  if (normalized === 'anthropic') return 'Claude';
  if (normalized === 'gemini') return 'Gemini';
  if (normalized === 'deepseek') return 'DeepSeek';
  if (!platform.trim()) return 'OpenMo';
  return platform.trim();
}

function modelEffectivePriceLabel(
  model: OpenMoBillingModel,
  rateMultiplier: number,
  locale: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null {
  if (model.billingMode === 'per_request') {
    if (model.perRequestPrice == null) return null;
    return t('openmo.billing.perRequestPrice', {
      price: formatUsdAmount(model.perRequestPrice * rateMultiplier, locale),
    });
  }
  if (model.inputPerMillion == null && model.outputPerMillion == null) return null;
  const input =
    model.inputPerMillion != null
      ? formatUsdAmount(model.inputPerMillion * rateMultiplier, locale)
      : '—';
  const output =
    model.outputPerMillion != null
      ? formatUsdAmount(model.outputPerMillion * rateMultiplier, locale)
      : '—';
  return t('openmo.billing.tokenPricePair', { input, output });
}

interface BillingGroupRowProps {
  group: OpenMoBillingGroup;
  locale: string;
  expanded: boolean;
  onToggle: () => void;
}

function BillingGroupRow({ group, locale, expanded, onToggle }: BillingGroupRowProps) {
  const { t } = useTranslation();
  const hasModels = group.models.length > 0;
  return (
    <div className={cn('px-4 py-3.5', SETTINGS_PAGE_DIVIDER)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-14 font-medium text-[var(--text-primary)]">{group.name}</span>
            <Badge tone="neutral">{formatPlatformLabel(group.platform)}</Badge>
            {group.peakRateEnabled && group.peakRateMultiplier != null && (
              <Badge tone="outline">
                <span className="tabular-nums">
                  {t('openmo.billing.peakMultiplier', {
                    multiplier: formatMultiplier(group.peakRateMultiplier),
                  })}
                </span>
              </Badge>
            )}
          </div>
          {group.description ? (
            <p className="mt-1 text-12 leading-[1.45] text-[var(--text-secondary)]">
              {group.description}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="text-right">
            <div className="text-16 font-semibold tabular-nums text-[var(--text-primary)]">
              {formatMultiplier(group.rateMultiplier)}
            </div>
            <div className="text-11 text-[var(--text-tertiary)]">
              {t('openmo.billing.rateMultiplierLabel')}
            </div>
          </div>
          {hasModels ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              compact
              aria-expanded={expanded}
              onClick={onToggle}
            >
              <span>{t('openmo.billing.modelsCount', { count: group.models.length })}</span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>
          ) : null}
        </div>
      </div>

      {expanded && hasModels ? (
        <div className="mt-3 rounded-lg border border-[var(--border-default)] bg-[var(--surface-elevated)] px-3 py-2">
          <div className="mb-1.5 flex items-center justify-between text-11 text-[var(--text-tertiary)]">
            <span>{t('openmo.billing.modelColumn')}</span>
            <span>{t('openmo.billing.effectivePriceColumn')}</span>
          </div>
          <div className="divide-y divide-[var(--border-default)]">
            {group.models.map((model) => {
              const priceLabel = modelEffectivePriceLabel(model, group.rateMultiplier, locale, t);
              return (
                <div
                  key={`${group.id}:${model.name}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-12"
                >
                  <span className="min-w-0 truncate font-mono text-[var(--text-primary)]">
                    {model.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                    {priceLabel ?? t('openmo.billing.priceFollowsSite')}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function OpenMoBillingSection() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en';
  const account = useOpenMoAccount();
  const [catalog, setCatalog] = useState<OpenMoBillingCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Record<number, boolean>>({});

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogFailed(false);
    const next = await fetchOpenMoBillingCatalog();
    if (next) {
      setCatalog(next);
      setCatalogFailed(false);
    } else {
      setCatalogFailed(true);
    }
    setCatalogLoading(false);
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([
      account.profile ? runOpenMoAccount('restore') : Promise.resolve('cancelled'),
      loadCatalog(),
    ]);
  }, [account.profile, loadCatalog]);

  const handleCopyId = useCallback(async () => {
    if (!account.profile) return;
    try {
      await navigator.clipboard.writeText(account.profile.id);
      toast.success(t('settings.userProfile.copyUserId.success'));
    } catch {
      toast.error(t('settings.userProfile.copyUserId.failed'));
    }
  }, [account.profile, t]);

  const toggleGroup = useCallback((groupId: number) => {
    setExpandedGroupIds((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }, []);

  const { subscriptionGroups, paygGroups } = useMemo(() => {
    const groups = catalog?.groups ?? [];
    const subscriptions = groups.filter((group) => group.subscriptionType === 'subscription');
    const standard = groups
      .filter((group) => group.subscriptionType === 'standard')
      .slice()
      .sort((a, b) => a.rateMultiplier - b.rateMultiplier || a.id - b.id);
    return { subscriptionGroups: subscriptions, paygGroups: standard };
  }, [catalog]);

  const profile = account.profile;
  const balanceText = profile ? openMoBalance(profile, locale) : '';
  const rechargeEnabled = catalog ? catalog.balanceRechargeEnabled : true;
  const subscriptionsOpen =
    Boolean(catalog?.subscriptionPurchaseEnabled) || subscriptionGroups.length > 0;

  return (
    <div className="flex flex-col gap-8">
      <SettingsPageHeader
        title={t('openmo.billing.title')}
        description={t('openmo.billing.subtitle')}
        action={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            compact
            disabled={catalogLoading || account.busy}
            onClick={() => void handleRefreshAll()}
          >
            <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {t('openmo.refresh')}
          </Button>
        }
      />

      <SettingsCard className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--settings-profile-card-border)] bg-[var(--surface-elevated)]">
              <img src={openMoMarkUrl} alt="OpenMo" className="h-6 w-6 object-contain" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-16 font-medium text-[var(--text-primary)]">
                  {profile ? profile.name : t('openmo.billing.signedOutTitle')}
                </span>
                <Badge tone="neutral">{t('openmo.billing.paygBadge')}</Badge>
              </div>
              {profile ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-12 text-[var(--text-secondary)]">
                  <button
                    type="button"
                    onClick={() => void handleCopyId()}
                    aria-label={t('openmo.copyId')}
                    title={t('openmo.copyId')}
                    className="inline-flex items-center gap-1 rounded bg-[var(--surface-chip)] px-1.5 py-0.5 text-11 text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <span className="font-mono">ID {profile.id}</span>
                    <Copy className="h-3 w-3 text-[var(--text-secondary)]" aria-hidden="true" />
                  </button>
                  {profile.email && profile.email !== profile.name ? (
                    <span className="truncate">{profile.email}</span>
                  ) : null}
                </div>
              ) : (
                <p className="mt-1 text-12 text-[var(--text-secondary)]">
                  {t('openmo.billing.signedOutDesc')}
                </p>
              )}
            </div>
          </div>

          {profile ? (
            <div className="shrink-0 text-right">
              <div className="text-11 text-[var(--text-tertiary)]">
                {t('openmo.billing.balanceLabel')}
              </div>
              <div className="mt-0.5 text-24 font-semibold tabular-nums text-[var(--text-primary)]">
                {balanceText || '—'}
              </div>
            </div>
          ) : null}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {profile ? (
            <>
              <Button
                type="button"
                size="sm"
                disabled={account.busy || !rechargeEnabled}
                onClick={() => void runOpenMoAccount('recharge')}
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                {t('openmo.billing.topUpOnline')}
                <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                compact
                disabled={account.busy}
                onClick={() => void runOpenMoAccount('usage')}
              >
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                {t('openmo.history')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                compact
                disabled={account.busy}
                onClick={() => void runOpenMoAccount('keys')}
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                {t('settings.providers.wizard.setupLink.apiKey')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                compact
                disabled={account.busy}
                onClick={() => void runOpenMoAccount('login')}
              >
                {t(profile.models ? 'openmo.changeModels' : 'openmo.connectModels')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                disabled={account.busy}
                onClick={() => void runOpenMoAccount('login')}
              >
                {t('login.openmo.cloud')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                compact
                disabled={account.busy || !rechargeEnabled}
                onClick={() => void runOpenMoAccount('recharge')}
              >
                <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                {t('openmo.billing.topUpOnline')}
              </Button>
            </>
          )}
        </div>

        {catalog && !catalog.balanceRechargeEnabled ? (
          <p className={cn('mt-3', SETTINGS_HINT)}>{t('openmo.billing.rechargeDisabledHint')}</p>
        ) : null}
      </SettingsCard>

      <SettingsSection
        title={t('openmo.billing.subscriptionTitle')}
        description={t('openmo.billing.subscriptionSubtitle')}
        action={
          <Badge tone={subscriptionsOpen ? 'accent' : 'neutral'}>
            {t(
              subscriptionsOpen
                ? 'openmo.billing.subscriptionOpenBadge'
                : 'openmo.billing.subscriptionClosedBadge',
            )}
          </Badge>
        }
      >
        <SettingsCard>
          {catalogLoading && !catalog ? (
            <div className="flex items-center gap-2 px-4 py-5 text-13 text-[var(--text-secondary)]">
              <Spinner size={15} />
              <span>{t('ccAgent.common.loading')}</span>
            </div>
          ) : subscriptionsOpen ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-14 font-medium text-[var(--text-primary)]">
                    <Sparkles className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>{t('openmo.billing.subscriptionOpenTitle')}</span>
                  </div>
                  <p className="mt-1 text-12 leading-[1.45] text-[var(--text-secondary)]">
                    {t('openmo.billing.subscriptionOpenDesc')}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={account.busy}
                  onClick={() => void runOpenMoAccount('subscriptions')}
                >
                  {t('openmo.billing.subscribeOnline')}
                  <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
                </Button>
              </div>
              {subscriptionGroups.map((group) => (
                <BillingGroupRow
                  key={group.id}
                  group={group}
                  locale={locale}
                  expanded={Boolean(expandedGroupIds[group.id])}
                  onToggle={() => toggleGroup(group.id)}
                />
              ))}
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
              <div className="min-w-0 flex-1">
                <p className="text-14 font-medium text-[var(--text-primary)]">
                  {t('openmo.billing.subscriptionClosedTitle')}
                </p>
                <p className="mt-1 text-12 leading-[1.45] text-[var(--text-secondary)]">
                  {t('openmo.billing.subscriptionClosedDesc')}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                compact
                disabled={account.busy}
                onClick={() => void runOpenMoAccount('subscriptions')}
              >
                {t('openmo.billing.openSubscriptionsPage')}
                <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
              </Button>
            </div>
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('openmo.billing.paygSectionTitle')}
        count={paygGroups.length > 0 ? paygGroups.length : undefined}
        description={t('openmo.billing.paygSectionSubtitle')}
        caption={t('openmo.billing.rateFootnote')}
      >
        <SettingsCard>
          {catalogLoading && !catalog ? (
            <div className="flex items-center gap-2 px-4 py-5 text-13 text-[var(--text-secondary)]">
              <Spinner size={15} />
              <span>{t('ccAgent.common.loading')}</span>
            </div>
          ) : catalogFailed && paygGroups.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
              <p className="text-13 text-[var(--text-secondary)]">
                {t('openmo.billing.catalogLoadError')}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                compact
                onClick={() => void loadCatalog()}
              >
                {t('openmo.refresh')}
              </Button>
            </div>
          ) : paygGroups.length === 0 ? (
            <div className="px-4 py-4 text-13 text-[var(--text-secondary)]">
              {t('openmo.billing.noPaygGroups')}
            </div>
          ) : (
            paygGroups.map((group) => (
              <BillingGroupRow
                key={group.id}
                group={group}
                locale={locale}
                expanded={Boolean(expandedGroupIds[group.id])}
                onToggle={() => toggleGroup(group.id)}
              />
            ))
          )}
        </SettingsCard>
      </SettingsSection>
    </div>
  );
}
