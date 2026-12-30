import Constants from 'expo-constants';

export interface OpenMoMobileConfig {
  origin: 'https://openmo.dev';
  relay: string;
  agentNet: boolean;
  push: boolean;
  voice: boolean;
  remoteDesktop: boolean;
  chat: boolean;
}

export const openMo = Constants.expoConfig?.extra?.openmo as OpenMoMobileConfig | undefined;

export const mobileBrand = openMo ? 'OpenMo' : 'Cindy';

export function brandCopy(text: string): string {
  return openMo ? text.replaceAll('Cindy', mobileBrand) : text;
}

export function allowedRelay(base: string): boolean {
  return !openMo || base === openMo.relay;
}
