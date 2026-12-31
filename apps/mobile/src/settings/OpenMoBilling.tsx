import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { billingRate, billingUSD, type BillingDays, type BillingItem } from '@/api/openmoBilling';
import { useAuth } from '@/auth/AuthContext';
import { Text } from '@/components/AppText';
import { ActionInfoRow, SettingsCardFill, SettingsGroup } from '@/session/SettingsGroupRows';
import { fontWeight, lineHeight, radius, spacing, typeScale, useThemedStyles, type ThemeColors } from '@/theme';
import { SettingsSubpage } from './SettingsSubpage';
import { currentBillingOwner, openMoBillingStore as store } from './openmoBillingStore';

function useBilling(entry: 'summary' | 'refresh') {
  const { user, accountGeneration, apiFetch } = useAuth();
  const owner = currentBillingOwner(user?.id, accountGeneration);
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const load = useCallback((action: 'summary' | 'refresh' | 'more', days?: BillingDays) => {
    if (owner) void store.load(owner, apiFetch, action, days);
  }, [apiFetch, owner]);
  useFocusEffect(useCallback(() => { load(entry); }, [entry, load]));
  return { data: owner ? snapshot : null, load };
}

export function OpenMoBillingRow(props: { onPress(): void; selected?: boolean; chevron?: boolean }) {
  const { data } = useBilling('summary');
  const { t } = useTranslation();
  const title = t('settings.openmoBilling.title');
  const balance = data?.summary ? billingUSD(data.summary.balance)
    : data?.pending ? t('settings.openmoBilling.loading') : '—';
  return <ActionInfoRow {...props} label={title} value={balance}
    accessibilityLabel={title + ' · ' + balance} testID="settings.billing.row" />;
}

const formats = (language: string) => {
  const locale = language.startsWith('zh-Han') ? (language.includes('Hant') ? 'zh-TW' : 'zh-CN') : language;
  const dates = new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const numbers = new Intl.NumberFormat(locale);
  return { date: (time: string) => dates.format(new Date(time)), count: (n: number) => numbers.format(n) };
};

const ChargeRow = memo(function ChargeRow({ item, format }: { item: BillingItem; format: ReturnType<typeof formats> }) {
  const { t } = useTranslation();
  const styles = useThemedStyles(makeStyles);
  const fill = useContext(SettingsCardFill);
  const tokenCounts = [
    [t('settings.openmoBilling.input'), item.input],
    [t('settings.openmoBilling.output'), item.output],
  ] as const;
  return (
    <View style={[styles.charge, fill && { backgroundColor: fill }]} testID={'settings.billing.record.' + item.id}>
      <View style={styles.row}>
        <Text style={styles.model} numberOfLines={2}>{item.model}</Text>
        <Text style={styles.price}>{billingUSD(item.actualCost)}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.small}>{format.date(item.createdAt)}</Text>
        <Text style={styles.small}>{item.billingType === 'subscription'
          ? t('settings.openmoBilling.subscription') : t('settings.openmoBilling.charged')}</Text>
      </View>
      <Text style={styles.detail}>
        {t('settings.openmoBilling.original') + ' ' + billingUSD(item.totalCost) + '  ·  ' +
          t('settings.openmoBilling.rate') + ' ' + billingRate(item.rate)}
      </Text>
      <Text style={styles.small}>
        {'Token  ·  ' + tokenCounts.map(([key, value]) => key + ' ' + format.count(value)).join('  ·  ')}
      </Text>
      {item.cacheRead || item.cacheReadCost ? (
        <Text style={styles.small}>{t('settings.openmoBilling.cacheRead') + ' ' + format.count(item.cacheRead)
          + '  ·  ' + t('settings.openmoBilling.original') + ' ' + billingUSD(item.cacheReadCost)}</Text>
      ) : null}
      {item.cacheWrite || item.cacheWriteCost ? (
        <Text style={styles.small}>{t('settings.openmoBilling.cacheWrite') + ' ' + format.count(item.cacheWrite)
          + '  ·  ' + t('settings.openmoBilling.original') + ' ' + billingUSD(item.cacheWriteCost)}</Text>
      ) : null}
    </View>
  );
});

const ranges = [7, 30, 90] as const;
export function OpenMoBilling() {
  const { t, i18n } = useTranslation();
  const { data, load } = useBilling('refresh');
  const format = useMemo(() => formats(i18n.language), [i18n.language]);
  const styles = useThemedStyles(makeStyles);
  const summary = data?.summary;
  const retry = data?.state === 'failed' || data?.state === 'unauthorized' || data?.state === 'unsupported';
  const more = data?.more && data.page > 0;
  const actionLabel = retry ? t('settings.openmoBilling.retry') : t('settings.openmoBilling.more');
  const loading = data?.pending === 'refresh' || data?.pending === 'more';
  const status = !data || data.state === 'unauthorized' ? t('settings.openmoBilling.unauthorized')
    : loading ? t('settings.openmoBilling.loading')
      : data.state === 'unsupported' ? t('settings.openmoBilling.unsupported')
        : data.state === 'failed' ? t('settings.openmoBilling.failed')
          : data.state === 'ready' && !data.items.length ? t('settings.openmoBilling.empty') : null;
  const header = (
    <View style={styles.header}>
      <SettingsGroup>
        <View style={styles.summary} testID="settings.billing.summary">
          <Text style={styles.small}>{t('settings.openmoBilling.balance') + ' · USD'}</Text>
          <Text style={styles.balance} numberOfLines={1} adjustsFontSizeToFit>
            {summary ? billingUSD(summary.balance) : '—'}
          </Text>
          <View style={styles.stats}>
            <View style={styles.metric}>
              <Text style={styles.small}>{t('settings.openmoBilling.todayCost')}</Text>
              <Text style={styles.price}>{summary?.todayCost != null ? billingUSD(summary.todayCost) : '—'}</Text>
            </View>
            <View style={styles.metric}>
              <Text style={styles.small}>{t('settings.openmoBilling.todayRequests')}</Text>
              <Text style={styles.price}>{summary?.todayRequests != null ? format.count(summary.todayRequests) : '—'}</Text>
            </View>
          </View>
          {summary && <Text style={styles.small}>{t('settings.openmoBilling.updated') + ' ' + format.date(summary.updatedAt)}</Text>}
        </View>
      </SettingsGroup>
      <View style={styles.ranges}>
        {ranges.map(days => {
          const selected = days === data?.days;
          return (
            <Pressable key={days} onPress={() => load('refresh', days)} disabled={!data || selected}
              accessibilityRole="button" accessibilityState={{ selected }} testID={'settings.billing.days.' + days}
              style={[styles.range, selected && styles.selected]}>
              <Text style={[styles.rangeText, selected && styles.activeText]}>
                {t('settings.openmoBilling.days', { days })}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
  const footer = (
    <View style={styles.footer}>
      {status && <Text style={styles.note} accessibilityLiveRegion="polite">{status}</Text>}
      {data && (more || retry) && !loading ? (
        <SettingsGroup>
          <ActionInfoRow label={actionLabel} accessibilityLabel={actionLabel}
            chevron={false} onPress={() => load(more && (!retry || data.retryMore) ? 'more' : 'refresh')}
            testID="settings.billing.next" />
        </SettingsGroup>
      ) : null}
    </View>
  );
  return (
    <SettingsSubpage testID="settings.billing" title={t('settings.openmoBilling.title')}>
      {props => (
        <FlatList {...props} key={data?.days} contentContainerStyle={[props.contentContainerStyle, styles.list]}
          data={data?.items ?? []} keyExtractor={row => String(row.id)}
          ListHeaderComponent={header} ListFooterComponent={footer}
          refreshing={data?.pending === 'refresh'} onRefresh={() => load('refresh')}
          renderItem={({ item }) => <ChargeRow item={item} format={format} />} />
      )}
    </SettingsSubpage>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  list: { gap: 0 },
  header: { gap: spacing.lg, marginBottom: spacing.md },
  summary: { padding: spacing.lg, gap: spacing.xs },
  balance: { color: colors.textPrimary, fontSize: typeScale.largeTitle, lineHeight: lineHeight.largeTitle,
    fontWeight: fontWeight.semibold, fontVariant: ['tabular-nums'] },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, paddingVertical: spacing.sm },
  metric: { flexBasis: 110, flexGrow: 1, gap: spacing.xs },
  price: { color: colors.textPrimary, fontSize: typeScale.body, fontWeight: fontWeight.semibold, fontVariant: ['tabular-nums'] },
  ranges: { flexDirection: 'row', padding: spacing.xs, backgroundColor: colors.surfaceChip, borderRadius: radius.container },
  range: { flex: 1, minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.xs, borderRadius: radius.control },
  selected: { backgroundColor: colors.surfaceElevated },
  rangeText: { textAlign: 'center', color: colors.textSecondary, fontSize: typeScale.footnote },
  activeText: { color: colors.textPrimary, fontWeight: fontWeight.semibold },
  charge: { padding: spacing.lg, marginBottom: spacing.sm, backgroundColor: colors.surfaceElevated,
    gap: spacing.xs, borderRadius: radius.container },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  model: { color: colors.textPrimary, fontSize: typeScale.body, flexShrink: 1, fontWeight: fontWeight.semibold },
  small: { fontSize: typeScale.footnote, color: colors.textSecondary, lineHeight: lineHeight.bodySmall, fontVariant: ['tabular-nums'] },
  detail: { color: colors.textPrimary, fontSize: typeScale.footnote, fontVariant: ['tabular-nums'], paddingTop: spacing.xs },
  footer: { gap: spacing.md },
  note: { textAlign: 'center', color: colors.textSecondary, paddingVertical: spacing.md, fontSize: typeScale.bodySmall },
});
