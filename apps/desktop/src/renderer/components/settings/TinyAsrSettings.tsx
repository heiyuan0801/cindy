import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  preferredTinyAsrLanguage, tinyAsrChoices, tinyAsrDownloadSize, tinyAsrLanguageName, tinyAsrPack,
  type TinyAsrAction, type TinyAsrStatus,
} from '@cindy/voice-input-core';
import { Button } from '@/components/ui/button';
import { DownloadMeter } from '@/components/ui/download-meter';
import { Select } from '@/components/ui/select';
import { SettingsBlock } from '@/components/ui/settings-rows';

export function TinyAsrSettings({ status, run }: {
  status: TinyAsrStatus;
  run: (action: TinyAsrAction) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [choice, setChoice] = useState(() => status.progress?.language ?? status.language ?? preferredTinyAsrLanguage(locale));
  const [confirm, setConfirm] = useState(false);
  const pack = tinyAsrPack(choice);
  const remaining = tinyAsrDownloadSize(pack, status);
  const active = status.language === choice;
  const available = status.language && tinyAsrDownloadSize(tinyAsrPack(status.language), status) === 0;
  const busy = status.progress;
  const options = useMemo(() => tinyAsrChoices(locale, status).map(row => ({
    value: row.language, label: row.label,
    description: row.active ? t('settings.voiceInput.tinyAsr.active')
      : row.installed ? t('settings.voiceInput.tinyAsr.installed') : undefined,
  })), [locale, status, t]);
  const language = t('settings.voiceInput.tinyAsr.language');
  const included = pack.languages.map(value => tinyAsrLanguageName(value, locale)).join(' · ');
  return (
    <SettingsBlock className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-13 text-[var(--settings-section-title)]">
        <span>TinyASR · {language}</span>
        {status.language ? <span>{available ? t('settings.voiceInput.tinyAsr.active') : t('settings.voiceInput.tinyAsr.missing')} · {tinyAsrLanguageName(status.language, locale)}</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_160px]">
          <Select label={language} value={choice} options={options} width="full" disabled={!!busy}
            data-settings-search-action="Choose an offline dictation language pack"
            onValueChange={value => { setConfirm(false); setChoice(value); }} />
        </div>
        {!busy && !confirm && remaining > 0 ? (
          <Button compact variant="secondary" type="button" data-settings-search-action="Download this language pack"
            onClick={() => run({ type: 'download', language: choice })}>
            {t('settings.voiceInput.tinyAsr.download')} · {(remaining / 1048576).toFixed(1)} MiB
          </Button>
        ) : !busy && !confirm && !active ? (
          <Button compact variant="secondary" type="button" data-settings-search-action="Activate this language pack"
            onClick={() => run({ type: 'select', language: choice })}>{t('settings.voiceInput.tinyAsr.use')}</Button>
        ) : null}
      </div>
      {pack.languages.length > 1 ? (
        <span className="text-12 text-[var(--settings-section-sublabel)]">{t('settings.voiceInput.tinyAsr.includes')} · {included}</span>
      ) : null}
      {status.failed === pack.file || (active && remaining > 0 && !busy) ? (
        <span role="alert" className="text-12 text-[var(--error-fg)]">{t('settings.voiceInput.tinyAsr.error')}</span>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {busy ? (
          <>
            <div className="min-w-0 flex-1">
              <DownloadMeter label={language} progress={{
                loaded: busy.loaded, total: busy.total, speedBps: 0, etaSeconds: null,
                phase: busy.loaded === busy.total ? 'verifying' : 'downloading',
                percent: 100 * busy.loaded / busy.total,
              }} />
            </div>
            <Button compact variant="secondary" type="button" data-settings-search-action="Cancel this language pack download"
              onClick={() => run({ type: 'cancel' })}>{t('settings.voiceInput.tinyAsr.cancel')}</Button>
          </>
        ) : confirm ? (
          <>
            <span className="text-13">{t('settings.voiceInput.tinyAsr.confirmRemove')}</span>
            <Button compact variant="secondary" type="button" data-settings-search-action="Keep this pack"
              onClick={() => setConfirm(false)}>{t('settings.voiceInput.tinyAsr.cancel')}</Button>
            <Button compact variant="secondary" type="button" data-settings-search-action="Confirm removal of this language pack"
              onClick={() => { setConfirm(false); run({ type: 'remove', language: choice }); }}>{t('settings.voiceInput.tinyAsr.remove')}</Button>
          </>
        ) : (
          <>
            {status.language ? (
              <Button compact variant="secondary" type="button" data-settings-search-action="Restore previous recognition service"
                onClick={() => run({ type: 'select', language: null })}>{t('settings.voiceInput.tinyAsr.restore')}</Button>
            ) : null}
            {status.installed.includes(pack.file) && !pack.languages.includes(status.language ?? '') ? (
              <Button compact variant="secondary" type="button" data-settings-search-action="Remove this language pack"
                onClick={() => setConfirm(true)}>{t('settings.voiceInput.tinyAsr.remove')}</Button>
            ) : null}
          </>
        )}
      </div>
    </SettingsBlock>
  );
}
