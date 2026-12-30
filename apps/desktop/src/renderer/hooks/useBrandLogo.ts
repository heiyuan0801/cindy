import { useIsDarkMode } from '@/components/markdown/useIsDarkMode';

import logoLight from '@/assets/openmo/wordmark.svg';
import logoDark from '@/assets/openmo/wordmark-dark.svg';

export { logoLight, logoDark };

export function useBrandLogo(): string {
  return useIsDarkMode() ? logoDark : logoLight;
}
