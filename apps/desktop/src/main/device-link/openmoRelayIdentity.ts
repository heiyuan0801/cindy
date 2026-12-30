import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import type { OpenMoBrowserResult } from '../../shared/openmoAccount.js';

let account: string | null = null;
const subscribers = new Set<() => void>();

export function acceptOpenMoRelayResult(result: OpenMoBrowserResult): void {
  if (!IS_OPENMO_DESKTOP || (result.status !== 'connected' && result.status !== 'signed-out')) return;
  const id = result.status === 'connected' ? result.profile.id : null;
  const next = typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id) ? id : null;
  if (next === account) return;
  account = next;
  for (const notify of subscribers) notify();
}

export function onOpenMoRelayChange(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}

export function relayAccountId(regional?: () => string | null): string | null {
  return IS_OPENMO_DESKTOP ? account : regional?.() ?? null;
}

export function relayScope(scope: string) {
  return IS_OPENMO_DESKTOP ? scope + ':openmo:' + (account ?? 'none') : scope;
}
