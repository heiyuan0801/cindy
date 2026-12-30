import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button, type ButtonProps } from '@/components/ui/button';
import { toast } from '@/lib/toast';
import { OPENMO_DOCS_URL, OPENMO_SUPPORT_URL, OPENMO_TICKETS_URL } from '../../../shared/openmo';

const destinations = {
  docs: { url: OPENMO_DOCS_URL, label: 'openmo.docs' },
  support: { url: OPENMO_SUPPORT_URL, label: 'openmo.support' },
  tickets: { url: OPENMO_TICKETS_URL, label: 'openmo.tickets' },
} as const;

interface OpenMoSupportButtonProps extends Pick<ButtonProps, 'variant' | 'size' | 'palette'> {
  destination: keyof typeof destinations;
  settingId?: string;
}

export function OpenMoSupportButton({ destination, settingId, ...props }: OpenMoSupportButtonProps) {
  const { t } = useTranslation();
  const { url, label } = destinations[destination];
  const open = async () => {
    const result = await window.electronAPI.openExternal(url).catch(() => null);
    if (!result?.success) toast.error(t('settings.about.social.openFailed'));
  };
  return (
    <Button
      data-setting-id={settingId}
      variant="secondary"
      size="md"
      compact
      type="button"
      onClick={() => void open()}
      {...props}
    >
      {t(label)}
      <ExternalLink size={13} aria-hidden />
    </Button>
  );
}
