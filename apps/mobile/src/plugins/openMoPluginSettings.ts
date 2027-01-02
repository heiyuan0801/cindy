import type { ManagedPlugin } from './pluginManagementTypes';

export type OpenMoPluginSetup = 'cindy-web-search' | 'cindy-art';

export function openMoPluginSetup(ghost: ManagedPlugin): OpenMoPluginSetup | undefined {
  if (!ghost.enabled || ghost.namespaceState !== 'confirmed' || ghost.namespace != null || ghost.approval.state !== 'approved') return;
  const id = ghost.manifest.id;
  if (id !== 'cindy-web-search' && id !== 'cindy-art') return;
  if (ghost.builtin) return id;
  const trust = 'trust' in ghost && ghost.trust && typeof ghost.trust === 'object'
    ? ghost.trust as Record<string, unknown> : undefined;
  if (trust?.level === 'cindy-official' || (trust?.level === 'reviewed' && trust.reviewed === true &&
      trust.publisherVerified === true && trust.publisherName === 'OpenMo')) return id;
  return;
}

export function openMoSettingsStyle(setup?: OpenMoPluginSetup): string {
  if (setup === 'cindy-web-search') {
    return '<style>.preference-row:has(#cindy-ai-enabled),[data-i18n="byoHint"],[data-i18n="tavilyPageHint"]{display:none!important}</style>';
  }
  return setup === 'cindy-art' ? '<style>#card-title{display:none!important}</style>' : '';
}
