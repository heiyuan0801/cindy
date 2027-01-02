import { openMo } from './openmo';

export function mobileServiceAvailability(config?: { remoteDesktop?: unknown; voice?: unknown }) {
  return {
    remoteDesktopEnabled: !config || config.remoteDesktop === true,
    voiceCallsEnabled: !config || config.voice === true,
  };
}

export const { remoteDesktopEnabled, voiceCallsEnabled } = mobileServiceAvailability(openMo);
