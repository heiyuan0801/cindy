import { openMoDialogActions, useOpenMoAccount } from '@/hooks/useOpenMoAccount';
import { OpenMoAuthorizeDialog } from './OpenMoAuthorizeDialog';

export function OpenMoAuthorizationHost() {
  const { authorization } = useOpenMoAccount();
  return authorization ? <OpenMoAuthorizeDialog state={authorization} {...openMoDialogActions} /> : null;
}
