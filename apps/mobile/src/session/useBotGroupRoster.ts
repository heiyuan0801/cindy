import { useChatServerRoster } from '@/chat/useChatServer';
import { openMo } from '@/config/openmo';
import { BOT_GROUP_ASSISTANT_SESSION_LINK_REL, BOT_GROUP_REMOTE_COLLECTION_ID, BOT_GROUP_REMOTE_RESOURCE_KIND } from '@cindy/maker-shared/botGroupChat';
import { useRevokedDevices } from '@/device-link/revokedDevicesStore';
import type { RemoteResourceLink } from '@cindy/device-link';
import type { RemoteResourceHostTarget } from '@/device-link/remoteResources';
import { useRemoteResourceList } from './useRemoteResourceList';

const NO_TARGETS: RemoteResourceHostTarget[] = [];

export function useBotGroupRoster(targets: readonly RemoteResourceHostTarget[], enabled: boolean) {
  const server = useChatServerRoster(enabled && !openMo);
  const revoked = useRevokedDevices();
  const hosts = !openMo && targets.length ? targets : NO_TARGETS;
  const list = useRemoteResourceList(BOT_GROUP_REMOTE_COLLECTION_ID, hosts, enabled && hosts.length > 0);
  const seen = new Set(server.serverIds);
  const serverIds = new Set(server.items.map(row => row.item.ref.id));
  const assistantLinks = new Map<string, Map<string, RemoteResourceLink>>();
  const legacy = list.items.filter((row) => {
    const id = row.item.ref.id;
    if (row.item.ref.kind !== BOT_GROUP_REMOTE_RESOURCE_KIND || !list.isOnline(row.host)
      || revoked.has(row.host.deviceId) || !hosts.some((host) => host.deviceId === row.host.deviceId)) return false;
    if (serverIds.has(id)) {
      const links = assistantLinks.get(id) ?? new Map<string, RemoteResourceLink>();
      for (const link of row.item.links ?? []) {
        if (link.rel !== BOT_GROUP_ASSISTANT_SESSION_LINK_REL || link.target.kind !== 'session' || !link.target.sessionId) continue;
        const sessionId = link.target.sessionId.includes('::') ? link.target.sessionId : `${row.host.deviceId}::${link.target.sessionId}`;
        links.set(sessionId, { ...link, target: { ...link.target, sessionId } });
      }
      assistantLinks.set(id, links);
      return false;
    }
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const serverRows = server.items.map(row => {
    const links = assistantLinks.get(row.item.ref.id);
    return links?.size ? { ...row, item: { ...row.item, links: [...row.item.links, ...links.values()] } } : row;
  });
  return {
    items: openMo ? [] : [...serverRows, ...legacy],
    loading: !openMo && (server.loading || (hosts.length > 0 && list.loading)),
    refreshing: !openMo && (server.refreshing || list.refreshing),
    error: openMo ? null : server.error ?? (hosts.length ? list.error : null),
    supported: !openMo,
    isOnline: (host: RemoteResourceHostTarget) => !openMo && (!host.deviceId || (!revoked.has(host.deviceId) && list.isOnline(host))),
    refresh: async () => {
      if (!openMo) await Promise.all([server.refresh(), ...(hosts.length ? [list.refresh()] : [])]);
    },
  };
}
