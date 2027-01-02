import { Alert } from 'react-native';
import { i18n } from '@/i18n';
import { openMo } from '@/config/openmo';
import { getMobileTinyAsr, usingMobileTinyAsr } from './mobileTinyAsr';

function openVoiceSettings(path: '/settings/voice') {
  const { router } = require('expo-router') as typeof import('expo-router');
  router.push(path);
}

export function canStartMobileDictation(navigate = openVoiceSettings): boolean {
  if (!openMo || usingMobileTinyAsr()) return true;
  const title = i18n.t('settings.tinyAsr.title');
  if (!getMobileTinyAsr()) {
    Alert.alert(title, i18n.t('settings.tinyAsr.nativeMissing'));
    return false;
  }
  Alert.alert(title, i18n.t('settings.tinyAsr.setupHint'), [
    { text: i18n.t('settings.tinyAsr.cancel'), style: 'cancel' },
    { text: i18n.t('settings.tinyAsr.openSettings'), onPress: () => navigate('/settings/voice') },
  ]);
  return false;
}
