import Constants from 'expo-constants';

export interface OpenMoMobileConfig {
  origin: 'https://openmo.dev';
  relay: string;
  agentNet: boolean;
  push: boolean;
  androidPushStream?: boolean;
  voice: boolean;
  remoteDesktop: boolean;
  chat: boolean;
  appleSignIn: boolean;
}

const supplied = Constants.expoConfig?.extra?.openmo as OpenMoMobileConfig | undefined;
export const openMo = supplied ? { ...supplied, chat: false, appleSignIn: supplied.appleSignIn === true } : undefined;

export const mobileBrand = openMo ? 'OpenMo' : 'Cindy';

export function brandCopy(text: string): string {
  return openMo ? text.replaceAll('Cindy', mobileBrand) : text;
}

export function allowedRelay(base: string): boolean {
  if (!openMo) return true;
  try {
    const url = new URL(base);
    return url.protocol === 'https:' && url.origin === base && !url.hostname.endsWith('.')
      && url.hostname !== 'openmo.dev' && !/(^|\.)cindy\.(app|cn|com\.cn)$/.test(url.hostname);
  } catch {
    return false;
  }
}
