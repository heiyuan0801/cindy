import { Redirect, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { getMobileAuthOwner, isMobileAuthOwnerCurrent } from '@/auth/authOwnerGeneration';
import { canManageApple, linkApple, ownerError, readOpenMoAccount, unlinkApple, type OpenMoAccount } from '@/api/openmoAccount';
import { openMo } from '@/config/openmo';
import { ActionInfoRow, InfoRow, SettingsGroup } from '@/session/SettingsGroupRows';
import { SettingsSubpage } from '@/settings/SettingsSubpage';
import { dismissStackToRoot } from '@/utils/navigationReset';

export default function AccountSettingsScreen() {
  const auth = useAuth();
  if (!openMo) return <Redirect href="/settings" />;
  if (!auth.user) return <Redirect href="/login" />;
  return <AccountDetails key={auth.accountGeneration} id={auth.user.id} />;
}

function AccountDetails({ id }: { id: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const auth = useAuth();
  const [owner] = useState(getMobileAuthOwner);
  const mounted = useRef(false);
  const working = useRef(false);
  const [account, setAccount] = useState<OpenMoAccount | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  const [reload, setReload] = useState(0);
  const current = () => mounted.current && isMobileAuthOwnerCurrent(owner) && owner.accountId === id;
  const label = (key: string) => t('settings.openmoAccount.' + key);

  useEffect(() => {
    let live = true;
    mounted.current = true;
    setBusy(true);
    setMessage('');
    void readOpenMoAccount(auth.apiFetch, id).then(value => {
      if (live && isMobileAuthOwnerCurrent(owner)) setAccount(value);
    }).catch(error => {
      if (!live) return;
      setAccount(null);
      setMessage(ownerError(error).reason);
    }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; mounted.current = false; };
  }, [auth.apiFetch, id, owner, reload]);

  function confirm(title: string, body: string, action: string) {
    return new Promise<boolean>(resolve => Alert.alert(title, body, [
      { text: t('shared.cancel'), style: 'cancel', onPress: () => resolve(false) },
      { text: action, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: false }));
  }

  async function run(work: () => Promise<void>) {
    if (!current() || busy || working.current) return;
    working.current = true;
    setBusy(true);
    try { await work(); }
    catch (error) {
      if (!current()) return;
      const { reason } = ownerError(error);
      if (reason === 'unauthorized') { setAccount(null); setMessage(reason); }
      else if (reason !== 'cancelled') Alert.alert(label('title'), label(reason));
    } finally {
      working.current = false;
      if (current()) setBusy(false);
    }
  }

  async function apple() {
    if (!account || !canManageApple(Platform.OS, account)) return;
    if (account.apple.bound) {
      if (!account.apple.canUnbind || !await confirm(label('unlink'), label('unlinkHint'), label('unlink')) || !current()) return;
      const manual = await unlinkApple(auth.apiFetch);
      if (manual && current()) Alert.alert(label('unlink'), label('manual'));
    } else {
      await linkApple(auth.apiFetch, current);
    }
    if (current()) setReload(n => n + 1);
  }

  async function remove() {
    if (!account?.deletion.available || !auth.requestAccountDeletionReauth) return;
    const proof = await auth.requestAccountDeletionReauth();
    if (!current()) return;
    const identity = account.email || account.username;
    if (!await confirm(label('delete'), identity + '\n\n' + label('finalWarning'), label('delete')) || !current()) return;
    await auth.confirmAccountDeletion(proof);
    if (mounted.current && !getMobileAuthOwner().accountKey) {
      dismissStackToRoot(router);
      router.replace('/login');
    }
  }

  const appleEnabled = account && canManageApple(Platform.OS, account);
  const blockers = account?.deletion.blockers ?? [];
  const warning = blockers.includes('ADMIN_ACCOUNT_DELETE_FORBIDDEN') ? label('admin')
    : blockers.includes('TEAM_OWNERSHIP_ACTIVE') ? label('team') : label('blocked');
  return (
    <SettingsSubpage testID="settings.account" title={label('title')}>
      {!account ? (
        <SettingsGroup footer={message ? label(message) : undefined}>
          <ActionInfoRow label={busy ? t('settings.openmoBilling.loading') : t('devices.common.retry')}
            accessibilityLabel={t('devices.common.retry')} disabled={busy} chevron={false}
            onPress={() => setReload(n => n + 1)} testID="settings.account.retry" />
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup>
            <InfoRow label="OpenMo ID" value={account.id} />
            <InfoRow label={label('name')} value={account.username} />
            <InfoRow label={label('email')} value={account.email ?? '—'} />
          </SettingsGroup>
          <SettingsGroup footer={!appleEnabled ? label('notConfigured')
            : account.apple.bound && !account.apple.canUnbind ? label('lastMethod') : undefined}>
            <InfoRow label="Apple" value={account.apple.bound ? account.apple.maskedEmail || label('bound') : label('unbound')} />
            {appleEnabled && (!account.apple.bound || account.apple.canUnbind) ? (
              <ActionInfoRow label={label(account.apple.bound ? 'unlink' : 'link')}
                accessibilityLabel={label(account.apple.bound ? 'unlink' : 'link')}
                disabled={busy} chevron={false} onPress={() => void run(apple)} testID="settings.account.apple" />
            ) : null}
          </SettingsGroup>
          <SettingsGroup title={label('delete')} footer={account.deletion.available ? label('retention') : warning}>
            <ActionInfoRow label={label('verify')} accessibilityLabel={label('verify')}
              disabled={!account.deletion.available || busy} destructive onPress={() => void run(remove)}
              testID="settings.account.verifyDeletion" />
          </SettingsGroup>
        </>
      )}
    </SettingsSubpage>
  );
}
