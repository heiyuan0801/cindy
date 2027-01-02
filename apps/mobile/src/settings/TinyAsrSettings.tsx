import { useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  preferredTinyAsrLanguage, tinyAsrChoices, tinyAsrDownloadSize, tinyAsrLanguageName, tinyAsrPack,
  type TinyAsrAction, type TinyAsrStatus,
} from '@cindy/voice-input-core';

import { TextInput } from '@/components/AppText';
import { ActionInfoRow, ChoicePickerRow, InfoRow, SettingsGroup } from '@/session/SettingsGroupRows';
import { getMobileTinyAsr, subscribeTinyAsr, tinyAsrSnapshot } from '@/session/mobileTinyAsr';
import { spacing, textStyles, useTheme, useThemedStyles, type ThemeColors } from '@/theme';

export function TinyAsrSettings() {
  const status = useSyncExternalStore(subscribeTinyAsr, tinyAsrSnapshot);
  return status ? <LanguagePacks status={status} /> : null;
}

function LanguagePacks({ status }: { status: TinyAsrStatus }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { colors } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [choice, setChoice] = useState(() => status.progress?.language ?? status.language ?? preferredTinyAsrLanguage(locale));
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState('');
  const pack = tinyAsrPack(choice);
  const remaining = tinyAsrDownloadSize(pack, status);
  const active = status.language === choice;
  const progress = status.progress;
  const name = (value: string) => tinyAsrLanguageName(value, locale);
  const { language, installed, hasVad } = status;
  const choices = useMemo(() => tinyAsrChoices(locale, { language, installed, hasVad }), [locale, language, installed, hasVad]);
  const matching = choices.filter(item =>
    (item.label + ' ' + item.language).toLowerCase().includes(filter.trim().toLowerCase()));
  const run = (action: TinyAsrAction) => {
    try {
      getMobileTinyAsr()?.manager.run(action);
    } catch {
      Alert.alert(t('settings.tinyAsr.error'));
    }
  };
  const included = pack.languages.map(name).join(' · ');
  const remove = () => Alert.alert(t('settings.tinyAsr.confirmRemove'), included, [
    { text: t('settings.tinyAsr.cancel'), style: 'cancel' },
    { text: t('settings.tinyAsr.remove'), style: 'destructive', onPress: () => run({ type: 'remove', language: choice }) },
  ]);
  const footer = [t('settings.tinyAsr.hint')];
  if (pack.languages.length > 1) footer.push(t('settings.tinyAsr.includes') + ' · ' + included);
  if (status.failed === pack.file || (active && remaining > 0 && !progress)) footer.push(t('settings.tinyAsr.error'));
  return (
    <SettingsGroup title={'TinyASR · ' + t('settings.tinyAsr.title')} footer={footer.join('\n')} testID="settings.voice.tinyAsr">
      {status.language ? (
        <InfoRow label={tinyAsrDownloadSize(tinyAsrPack(status.language), status) === 0
          ? t('settings.tinyAsr.active') : t('settings.tinyAsr.missing')} value={name(status.language)} />
      ) : null}
      {progress ? (
        <ActionInfoRow accessibilityLabel={t('settings.tinyAsr.cancel')} label={t('settings.tinyAsr.cancel')}
          value={Math.floor(progress.loaded / progress.total * 100) + '%'} chevron={false}
          onPress={() => run({ type: 'cancel' })} />
      ) : null}
      {!progress ? (
        <ChoicePickerRow expanded={expanded} label={t('settings.tinyAsr.language')} value={name(choice)}
          onPress={() => { setFilter(''); setExpanded(!expanded); }} />
      ) : null}
      {expanded ? (
        <TextInput value={filter} onChangeText={setFilter} style={styles.input} autoCorrect={false}
          accessibilityLabel={t('settings.tinyAsr.search')} placeholder={t('settings.tinyAsr.search')}
          placeholderTextColor={colors.textPlaceholder} />
      ) : null}
      {expanded ? matching.map(item => (
        <ActionInfoRow key={item.language} accessibilityLabel={item.label} label={item.label} chevron={false}
          selected={item.language === choice} value={item.installed ? t('settings.tinyAsr.installed') : ''}
          onPress={() => { setChoice(item.language); setExpanded(false); }} />
      )) : null}
      {!expanded && !progress && remaining > 0 ? (
        <ActionInfoRow accessibilityLabel={t('settings.tinyAsr.download')} label={t('settings.tinyAsr.download')}
          value={(remaining / 1048576).toFixed(1) + ' MiB'} chevron={false}
          onPress={() => run({ type: 'download', language: choice })} />
      ) : null}
      {!expanded && !progress && remaining === 0 && !active ? (
        <ActionInfoRow accessibilityLabel={t('settings.tinyAsr.use')} label={t('settings.tinyAsr.use')} chevron={false}
          onPress={() => run({ type: 'select', language: choice })} />
      ) : null}
      {!expanded && !progress && status.language ? (
        <ActionInfoRow accessibilityLabel={t('settings.tinyAsr.disable')} label={t('settings.tinyAsr.disable')} chevron={false}
          onPress={() => run({ type: 'select', language: null })} />
      ) : null}
      {!expanded && !progress && status.installed.includes(pack.file) && !pack.languages.includes(status.language ?? '') ? (
        <ActionInfoRow accessibilityLabel={t('settings.tinyAsr.remove')} label={t('settings.tinyAsr.remove')}
          destructive chevron={false} onPress={remove} />
      ) : null}
    </SettingsGroup>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  input: {
    ...textStyles.body, color: colors.textPrimary, minHeight: 44,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
  },
});
