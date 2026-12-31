import { useEffect } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { MainWindowActionButton } from '@/components/MobilePrimitives';
import { MobileLoginHandoffStage } from '@/components/MobileLoginHandoffStage';
import { Text } from '@/components/AppText';
import { LEGAL_LINKS } from '@/config/legalLinks';
import { useTheme } from '@/theme';
import { spacing, typeScale } from '@/theme/tokens';
import { useAuth } from './AuthContext';
import { getAuthLocale, loginText } from './loginMessages';
import { useLoginHandoffOptional } from './MobileLoginHandoffContext';

const messages = {
  'zh-CN': {
    signIn: '使用 OpenMo 官网账号登录', waiting: '请在浏览器中完成登录',
    terms: '服务条款', privacy: '隐私政策',
    cancelled: '已取消登录。', denied: '你拒绝了授权，可重新登录。',
    timeout: '登录超时，请重试。', invalid: '无法验证登录信息，请重新登录。',
    expired: '登录已失效，请重新登录。', unavailable: '无法完成登录，请稍后重试。',
  },
  en: {
    signIn: 'Sign in with your OpenMo account', waiting: 'Continue in your browser',
    terms: 'Terms of Service', privacy: 'Privacy Policy',
    cancelled: 'Sign-in cancelled.', denied: 'Access denied. Sign in again to continue.',
    timeout: 'Sign-in timed out. Try again.', invalid: 'Could not verify this sign-in. Try again.',
    expired: 'Your session expired. Sign in again.', unavailable: 'Could not sign in. Try again later.',
  },
};

export function OpenMoLogin() {
  const auth = useAuth();
  const { t } = useTranslation();
  const receipt = auth.openMoReceipt;
  const dispatch = useLoginHandoffOptional()?.dispatch;
  useEffect(() => { dispatch?.({ type: 'panel-mounted' }); }, [dispatch]);
  const copy = messages[getAuthLocale()];
  const { colors } = useTheme();
  const reason = auth.authError as keyof typeof copy;
  if (receipt) return (
    <MobileLoginHandoffStage testID="openmo.deletionReceipt">
      <View style={[styles.body, { paddingTop: 0 }]}>
        <Text style={[styles.message, { color: colors.textPrimary }]} accessibilityRole="header">
          {t('settings.openmoAccount.completed')}
        </Text>
        <Text style={[styles.message, { color: colors.textSecondary }]}>{t('settings.openmoAccount.retention')}</Text>
        {receipt.manual && <Text style={[styles.message, { color: colors.textPrimary }]}>{t('settings.openmoAccount.manual')}</Text>}
        {receipt.cleanupWarning && <Text style={[styles.message, { color: colors.textPrimary }]}>{t('settings.openmoAccount.cleanup')}</Text>}
        <MainWindowActionButton action={{
          testID: 'openmo.clearReceipt', tone: 'primary', label: t('devices.common.done'),
          onPress: () => { void auth.clearAccountDeletionReceipt().catch(() => Alert.alert(t('settings.openmoAccount.cleanup'))); },
        }} />
      </View>
    </MobileLoginHandoffStage>
  );
  return (
    <MobileLoginHandoffStage testID="openmo.login">
      <View style={styles.body}>
        <Text accessibilityLiveRegion="polite" style={[styles.message, { color: colors.textSecondary }]}>
          {auth.isBusy ? copy.waiting : reason ? copy[reason] ?? copy.unavailable : 'openmo.dev'}
        </Text>
        <MainWindowActionButton action={{
          testID: 'openmo.authorize', tone: 'primary',
          label: auth.isBusy ? loginText('cancel') : copy.signIn,
          onPress: () => { void auth.dispatchLoginAction({ type: auth.isBusy ? 'reset' : 'initialize' }); },
        }} />
        <View style={styles.links}>
          <Text accessibilityRole="link" style={{ color: colors.textSecondary }}
            onPress={() => void Linking.openURL(LEGAL_LINKS.termsOfService).catch(() => undefined)}>{copy.terms}</Text>
          <Text accessibilityRole="link" style={{ color: colors.textSecondary }}
            onPress={() => void Linking.openURL(LEGAL_LINKS.privacyPolicy).catch(() => undefined)}>{copy.privacy}</Text>
        </View>
      </View>
    </MobileLoginHandoffStage>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing.xl, paddingTop: '45%', gap: spacing.lg,
    width: '100%', maxWidth: 450, alignSelf: 'center' },
  message: { textAlign: 'center', fontSize: typeScale.body },
  links: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: spacing.lg },
});
