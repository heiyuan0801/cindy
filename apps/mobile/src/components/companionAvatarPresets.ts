import { openMo } from '@/config/openmo';

export const companionAvatarAssets = {
  cindy: openMo ? require('../../../desktop/assets/openmo/icon.png') : require('../../assets/bot-presets/cindy.webp'),
  dash: require('../../assets/bot-presets/dash.webp'),
  lizi: require('../../assets/bot-presets/lizi.webp'),
} as const;

export const companionAvatarPresets: Readonly<Record<string, number>> = {
  'cindy://avatar/preset/cindy': companionAvatarAssets.cindy,
  'cindy://avatar/preset/dash': companionAvatarAssets.dash,
  'cindy://avatar/preset/lizi': companionAvatarAssets.lizi,
};
