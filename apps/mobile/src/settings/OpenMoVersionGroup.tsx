import { useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ActionInfoRow, InfoRow, SettingsGroup } from '@/session/SettingsGroupRows';
import { checkOpenMoRelease, openMoReleasePage, type OpenMoMobileRelease } from '@/update/openmoRelease';

export function OpenMoVersionGroup({ version, review }: { version: string; review: boolean }) {
  const { t } = useTranslation();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [release, setRelease] = useState<OpenMoMobileRelease | null>(null);
  const android = Platform.OS === 'android';
  const enabled = !review && (android || Platform.OS === 'ios');
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function check() {
    if (!enabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setRelease(null);
    setFailed(false);
    try {
      const next = await checkOpenMoRelease(Platform.OS, version, controller);
      if (active.current === controller) setRelease(next);
    } catch {
      if (active.current === controller) setFailed(true);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  const status = busy ? t('settings.version.checking') : release
    ? release.available ? 'v' + release.version : t('settings.version.upToDate')
    : '';
  const destination = release?.page ?? (android ? 'https://openmo.dev/download' : openMoReleasePage);
  const action = release || !android ? t('settings.version.openMoRelease') : t('settings.version.openMoDownload');
  return (
    <SettingsGroup
      title={t('settings.version.sectionTitle')}
      testID="settings.version"
      footer={enabled ? t(android ? 'settings.version.openMoAndroid' : 'settings.version.openMoIos') : undefined}
      messages={[failed ? { text: t('settings.version.checkFailed'), testID: 'settings.updateMessage' } : null]}
    >
      <InfoRow label={t('settings.version.currentLabel')} value={version} testID="settings.appVersion" />
      {enabled ? (
        <ActionInfoRow
          label={t('settings.version.checkAction')}
          accessibilityLabel={busy ? t('settings.version.checkingAccessibility') : t('settings.version.checkAction')}
          testID="settings.checkUpdateButton"
          disabled={busy}
          chevron={false}
          value={status}
          onPress={() => void check()}
        />
      ) : null}
      {enabled ? (
        <ActionInfoRow
          label={action}
          accessibilityLabel={action}
          testID="settings.openMoRelease"
          value={release?.available ? t('settings.version.bundleUpdateFound') : ''}
          onPress={() => void Linking.openURL(destination).catch(() => setFailed(true))}
        />
      ) : null}
    </SettingsGroup>
  );
}
