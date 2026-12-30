import { BRAND_NAME, BRAND_SOURCE_URL } from '@cindy/maker-shared/branding';
import { toast } from '@/lib/toast';

export const openMoReleases = BRAND_NAME === 'OpenMo' ? `${BRAND_SOURCE_URL}/releases` : null;

export async function openAppDownload(t: (key: string) => string): Promise<void> {
  if (!openMoReleases) {
    window.open(window.electronAPI.clientEndpoints.websiteUrl, '_blank');
    return;
  }
  const result = await window.electronAPI.openExternal(`${openMoReleases}/latest`).catch(() => null);
  if (!result?.success) toast.error(t('settings.about.legal.openFailed'));
}
