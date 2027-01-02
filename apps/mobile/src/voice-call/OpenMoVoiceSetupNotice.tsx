import { useTranslation } from 'react-i18next';
import type { RemoteVoiceCallSettingsResult } from '@cindy/device-link';
import { ErrorNotice, ErrorNoticeAction } from '@/components/ErrorNotice';
import { openMo } from '@/config/openmo';

export function useOpenMoVoiceSetupHint(device: string, settings: RemoteVoiceCallSettingsResult | null) {
  const { t } = useTranslation();
  return openMo?.voice && settings?.models.length === 0 && !settings.speechModels?.length
    ? t('settings.voice.openMoSetupHint', { device })
    : undefined;
}

export function OpenMoVoiceSetupNotice({ hint, loading, reload }: {
  hint: string;
  loading: boolean;
  reload(): void;
}) {
  const { t } = useTranslation();
  return (
    <ErrorNotice
      actions={(
        <ErrorNoticeAction
          busy={loading}
          disabled={loading}
          label={t(loading ? 'settings.voice.checkingModels' : 'settings.voice.recheckModels')}
          onPress={reload}
          testID="settings.voice.recheckModels"
        />
      )}
      description={hint}
      message={t('settings.voice.openMoSetupTitle')}
      tone="neutral"
    />
  );
}
