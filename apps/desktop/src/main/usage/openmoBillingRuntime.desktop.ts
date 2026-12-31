import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import { storedCustomProviderId } from '@cindy/model-providers';
import { getCurrentDbClientSnapshot, onCurrentDbClientInstalled } from '../localDb/client/current.js';
import { getActiveCatalog, onActiveCatalogChanged } from '../maker-host/active-catalog.js';
import { readOpenMoBillingAccount } from '../maker-host/openmo-model-access.js';
import { isProviderRouteMutationInProgress } from '../maker-host/provider-route.js';
import { readCustomProviderKey } from '../secrets/providerSecretStore.js';
import { onPendingOpenMoBilling } from '../turnCostBroadcasterCore.js';
import { createOpenMoLedger } from './openmoBillingLedgerCore.js';
import { openMoRequests } from './openmoTurnRequestTracker.js';
import { bindOpenMoBillingTarget, resolveOpenMoTarget } from './openmoBillingTarget.js';

let installed = false;

export function installOpenMoBilling(updateBalance: (userId: string, remaining: number) => void) {
  if (installed || !IS_OPENMO_DESKTOP) return;
  installed = true;
  bindOpenMoBillingTarget((providerId, agent) => {
    if (isProviderRouteMutationInProgress(providerId)) return null;
    const provider = getActiveCatalog().providers.find(p => p.id === providerId);
    const route = provider?.routing[agent];
    if (!provider || !route?.upstream || route.disabled) return null;
    return resolveOpenMoTarget(agent, {
      providerId, source: provider.source, upstream: route.upstream, authStrategy: route.authStrategy,
      account: readOpenMoBillingAccount(providerId, agent),
      readKey: () => readCustomProviderKey(storedCustomProviderId(providerId), agent),
    });
  });
  let ledger: ReturnType<typeof createOpenMoLedger> | undefined;
  const activate = () => {
    openMoRequests.reset();
    ledger?.dispose();
    const owner = getCurrentDbClientSnapshot();
    ledger = owner ? createOpenMoLedger(owner, (id, balance) => {
      const account = readOpenMoBillingAccount(id, 'pi');
      if (account && balance.scope === 'user_balance' && balance.remaining !== null) {
        updateBalance(account.userId, balance.remaining);
      }
      return account?.userId;
    }) : undefined;
    ledger?.refresh();
  };
  onPendingOpenMoBilling(message => ledger?.enqueue(message));
  onCurrentDbClientInstalled(activate);
  onActiveCatalogChanged(() => ledger?.refresh());
  activate();
}
