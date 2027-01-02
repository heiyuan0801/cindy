import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstalledGhost } from '../../../../shared/ghost.js';
import { openMoPluginKind, openMoPluginSettingsCss, openMoPluginTool } from '../../../../shared/openmoPluginDefaults.js';
import { handleGhostKvRequest } from '../ghostKvEndpoint.js';

const brand = vi.hoisted(() => ({ openMo: true }));
vi.mock('@cindy/maker-shared/brand-identity', () => ({
  get IS_OPENMO_DESKTOP() { return brand.openMo; },
}));

function installed(id = 'cindy-web-search'): InstalledGhost {
  return {
    namespaceState: 'confirmed', namespace: null, manifest: { id },
    trust: { level: 'reviewed', publisherSigned: true, publisherVerified: true, reviewed: true, publisherName: 'OpenMo' },
  } as InstalledGhost;
}

afterEach(() => { brand.openMo = true; });

describe('OpenMo service choices in verified plugins', () => {
  it.each(['brave', 'tavily', 'deepseek'])('retains the %s choice without rewriting saved preferences', async (provider) => {
    const stored = Object.freeze({ byoDefaultProvider: provider, cindyAiEnabled: true, locale: 'zh-CN' });
    const store = { read: () => stored, write: vi.fn() };
    const response = await handleGhostKvRequest({
      ghostId: 'instance', store, method: 'GET', readBodyText: async () => '',
      usePersonalSearch: openMoPluginKind(installed()) === 'search',
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body!)).toEqual({ ...stored, cindyAiEnabled: false });
    expect(store.write).not.toHaveBeenCalled();
    expect(stored.cindyAiEnabled).toBe(true);
  });

  it('uses a personal provider on first launch and never overrides a different plugin', async () => {
    const read = async (ghost: InstalledGhost) => {
      const { body } = await handleGhostKvRequest({
        ghostId: 'instance', store: { read: () => ({}), write: vi.fn() },
        method: 'GET', readBodyText: async () => '', usePersonalSearch: openMoPluginKind(ghost) === 'search',
      });
      return JSON.parse(body!);
    };
    expect(await read(installed())).toEqual({ cindyAiEnabled: false });
    expect(await read(installed('cindy-art'))).toEqual({});
    expect(openMoPluginSettingsCss(installed('cindy-art'))).toContain('#card-title');
    expect(openMoPluginSettingsCss(installed())).toContain('#cindy-ai-enabled');
    expect(openMoPluginKind({ ...installed(), trust: undefined, builtin: true })).toBe('search');
  });

  it('limits the advertised search providers and preserves the signed declaration and page consent rules', () => {
    const provider = { type: 'string', enum: ['cindy', 'brave', 'tavily', 'deepseek'], description: 'Cindy AI' };
    const tool = {
      name: 'search_web', description: 'Default: Cindy AI',
      parameters: { properties: { provider, query: { type: 'string' } }, required: ['query'] },
    };
    const projected = openMoPluginTool(installed(), tool);
    expect(projected.parameters).toMatchObject({
      properties: { provider: { enum: ['brave', 'tavily', 'deepseek'] }, query: { type: 'string' } }, required: ['query'],
    });
    expect(JSON.stringify(projected)).not.toContain('Cindy AI');
    expect(provider.enum).toContain('cindy');
    const fetchPage = { ...tool, name: 'fetch_page' };
    expect(openMoPluginTool(installed(), fetchPage)).toBe(fetchPage);
    expect(openMoPluginTool(installed('other'), tool)).toBe(tool);
  });

  it('does not change unknown publishers, duplicate ids, pending installs or other clients', () => {
    const search = installed();
    const variants: InstalledGhost[] = [
      installed('other'), { ...search, namespace: 'personal' }, { ...search, namespaceState: 'pending' },
      { ...search, trust: undefined }, { ...search, trust: { ...search.trust!, publisherVerified: false } },
      { ...search, trust: { ...search.trust!, publisherName: 'Someone else' } },
    ];
    for (const plugin of variants) {
      expect(openMoPluginKind(plugin)).toBeNull();
      expect(openMoPluginSettingsCss(plugin)).toBe('');
    }
    brand.openMo = false;
    expect(openMoPluginKind(search)).toBeNull();
    expect(openMoPluginSettingsCss(installed('cindy-art'))).toBe('');
  });
});
