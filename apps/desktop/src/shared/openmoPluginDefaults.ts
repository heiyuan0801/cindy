import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import type { GhostToolDecl, InstalledGhost } from './ghost.js';

export function openMoPluginKind(ghost: InstalledGhost): 'search' | 'art' | null {
  if (!IS_OPENMO_DESKTOP || ghost.namespace != null || ghost.namespaceState !== 'confirmed') return null;
  const trust = ghost.trust;
  if (!ghost.builtin && trust?.level !== 'cindy-official' &&
    !(trust?.reviewed && trust.publisherVerified && trust.publisherName === 'OpenMo')) return null;
  if (ghost.manifest.id === 'cindy-web-search') return 'search';
  if (ghost.manifest.id === 'cindy-art') return 'art';
  return null;
}

export function openMoPluginTool(ghost: InstalledGhost, tool: GhostToolDecl): GhostToolDecl {
  if (tool.name !== 'search_web' || openMoPluginKind(ghost) !== 'search') return tool;
  const properties = tool.parameters?.properties;
  if (!properties || typeof properties !== 'object' || !('provider' in properties)) return tool;
  const provider = properties.provider;
  if (!provider || typeof provider !== 'object' || !('enum' in provider) || !Array.isArray(provider.enum)) return tool;
  const sources = provider.enum.filter(value => value !== 'cindy');
  if (!sources.length) return tool;
  return {
    ...tool,
    description: '搜索公网并返回 provider 与 results（title、url、snippet）。使用用户已配置的搜索源，查询最多 2000 字符，DeepSeek 最多 128 字符，可能按请求计费。失败时转告返回的 message，不自动重试或切换搜索源。读取网页正文需另行确认。',
    parameters: {
      ...tool.parameters,
      properties: {
        ...properties,
        provider: { ...provider, enum: sources, description: '通常省略以使用用户选择的搜索源。' },
      },
    },
  };
}

export function openMoPluginSettingsCss(ghost: InstalledGhost): string {
  switch (openMoPluginKind(ghost)) {
    case 'search':
      return '.preference-row:has(#cindy-ai-enabled),[data-i18n="byoHint"],[data-i18n="tavilyPageHint"]{display:none!important}';
    case 'art':
      return '#card-title{display:none!important}';
    default:
      return '';
  }
}
