import { openMo } from '@/config/openmo';
import { AUTH_REGION } from '@/config/env';

const CN_MOBILE_DOWNLOAD_URL = 'https://cindy.cn/download#ios';
const GLOBAL_MOBILE_DOWNLOAD_URL = 'https://cindy.app/download#ios';

export function resolveMobileDownloadPageUrl(authRegion: string = AUTH_REGION): string {
  if (openMo) return openMo.origin + '/download';
  return authRegion === 'global' ? GLOBAL_MOBILE_DOWNLOAD_URL : CN_MOBILE_DOWNLOAD_URL;
}

export function shouldShowIosBetaWebsiteHint(params: {
  platform: string;
  isReviewMode: boolean;
  isTestFlightBuild: boolean;
}): boolean {
  return !openMo && params.platform === 'ios' && !params.isReviewMode && !params.isTestFlightBuild;
}
