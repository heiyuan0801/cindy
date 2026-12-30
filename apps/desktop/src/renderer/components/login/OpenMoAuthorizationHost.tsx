import { useEffect } from 'react';
import { openMoDialogActions, refreshOpenMoAccount, useOpenMoAccount } from '@/hooks/useOpenMoAccount';
import { OpenMoAuthorizeDialog } from './OpenMoAuthorizeDialog';

export function OpenMoAuthorizationHost() {
  const { authorization } = useOpenMoAccount();
  useEffect(() => {
    if (window.electronAPI?.hostClientMode) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') timer = setTimeout(() => void refreshOpenMoAccount(), 600);
    };
    const interval = setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return authorization ? <OpenMoAuthorizeDialog state={authorization} {...openMoDialogActions} /> : null;
}
