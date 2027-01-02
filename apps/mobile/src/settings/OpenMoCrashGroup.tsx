import { useState, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import { mobileOpenMoCrashes } from '@/debug/openmoCrash';
import { SettingsGroup, SettingsSwitchRow } from '@/session/SettingsGroupRows';
import type { OpenMoCrashReporter } from '@cindy/maker-shared/openmo-crash';

function ConsentSwitch({ reporter }: { reporter: OpenMoCrashReporter }) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(reporter.subscribe, reporter.state);
  const [message, setMessage] = useState('');
  const title = t('settings.autoDiagnostics.openMoCrashLabel');
  const footer = t('settings.autoDiagnostics.openMoCrashConsent');
  const save = async (value: boolean) => {
    if (!state.ready || reporter.state() !== state) return;
    try {
      await reporter.enable(value);
      setMessage(t(value ? 'settings.autoDiagnostics.enabledFeedback' : 'settings.autoDiagnostics.disabledFeedback'));
    } catch {
      setMessage(t('settings.autoDiagnostics.saveFailed'));
    }
  };
  const toggle = (enabled: boolean) => {
    setMessage('');
    if (!enabled) return void save(false);
    Alert.alert(title, footer, [
      { text: t('shared.cancel'), style: 'cancel' },
      { text: t('settings.autoDiagnostics.openMoAllow'), onPress: () => void save(true) },
    ]);
  };
  return (
    <SettingsGroup title={t('settings.autoDiagnostics.sectionTitle')} footer={footer}
      messages={message ? [{ text: message }] : undefined}>
      <SettingsSwitchRow label={title} value={state.enabled} disabled={!state.ready}
        switchTestID="settings.autoDiagnostics.toggle" onValueChange={toggle} />
    </SettingsGroup>
  );
}

export function OpenMoCrashGroup() {
  const reporter = mobileOpenMoCrashes();
  return reporter ? <ConsentSwitch reporter={reporter} /> : null;
}
