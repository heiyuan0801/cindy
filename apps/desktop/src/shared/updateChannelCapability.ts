import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';

export function supportsBetaUpdateChannel(platform: string, arch: string): boolean {
  if (IS_OPENMO_DESKTOP) return false;
  return platform !== 'linux' || arch === 'x64' || arch === 'arm64';
}
