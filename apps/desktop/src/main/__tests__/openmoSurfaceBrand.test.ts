import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('OpenMo desktop labels', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('__OPENMO_DESKTOP__', true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('identifies the desktop fork in all three local engines without renaming tool IDs', async () => {
    const { createAgentRuntimeConfigs, buildPiRuntimeConfig } = await import('../maker-host/runtimeConfigsCore');
    const readMemorySettings = () => ({ maker: true, claudeCode: true, codex: true });
    const configs = createAgentRuntimeConfigs({
      readMemorySettings, ripgrepCandidates: () => [], userDataPath: () => '.', codexBinaryPath: () => undefined,
    });
    const pi = buildPiRuntimeConfig({
      readMemorySettings, ripgrepPath: 'rg', userDataPath: '.', endpoint: () => undefined, remoteEndpoint: () => '',
    });
    for (const config of [configs.buildClaudeRuntimeConfig(() => ''), configs.buildCodexRuntimeConfig(), pi]) {
      expect(config.systemPrompt).toMatch(/^You are OpenMo, an open-source AI assistant\./);
      expect(config.systemPrompt).toContain('https://github.com/heiyuan0801/cindy');
      expect(config.systemPrompt).toContain('working inside OpenMo');
      expect(config.systemPrompt).toContain('cindy_helper');
      expect(config.systemPrompt).not.toContain('You are Cindy');
    }
    expect(configs.buildCodexRuntimeConfig().systemPrompt).toBe(configs.buildCodexRuntimeConfig().systemPrompt);
  });

  it('attributes supported model gateways to OpenMo and respects explicit headers', async () => {
    const { withProviderAppAttribution: headers } = await import('../maker-host/provider-app-attribution');
    for (const url of ['https://openrouter.ai/api/v1', 'https://ai-gateway.vercel.sh', 'https://router.requesty.ai']) {
      const title = url.includes('openrouter') ? 'X-OpenRouter-Title' : 'X-Title';
      expect(headers(url)).toEqual({ 'HTTP-Referer': 'https://openmo.dev', [title]: 'OpenMo' });
      expect(headers(url, { 'x-title': 'Custom' }, {}, ['HTTP-Referer'])).toEqual({ 'x-title': 'Custom' });
    }
    expect(headers('https://openmo.dev/v1')).toEqual({});
  });

  it('uses OpenMo in the app menu and endpoint alerts in every language', async () => {
    const { APPLICATION_MENU_LABELS } = await import('../applicationMenuLabels');
    const { ENDPOINT_MANIFEST_DIALOG_COPY, buildEndpointManifestDiagnosticsText } =
      await import('../endpointManifestDialogCopy');
    for (const labels of Object.values(APPLICATION_MENU_LABELS)) {
      expect(labels.about).toContain('{{appName}}');
      expect(labels.installCliConfirmDetail).toContain('{{appName}}');
      expect(Object.values(labels).join(' ')).not.toContain('Cindy');
    }
    for (const copy of Object.values(ENDPOINT_MANIFEST_DIALOG_COPY)) {
      expect(copy.networkTitle).toContain('OpenMo');
      expect(Object.values(copy).join(' ')).not.toContain('Cindy');
    }
    expect(buildEndpointManifestDiagnosticsText({ kind: 'network', reason: 'timeout' }))
      .toContain('OpenMo startup diagnostics');
  });

  it('keeps stable internal IDs for the default theme and built-in commands', async () => {
    const { BUILTIN_THEME_FAMILIES } = await import('../../shared/themeFamilies');
    const { DesktopCommandRegistry } = await import('../commands/registry');
    expect(BUILTIN_THEME_FAMILIES[0]).toMatchObject({ id: 'cindy', name: 'OpenMo' });
    const commands = new DesktopCommandRegistry();
    commands.register({ name: 'issue', description: 'Send feedback', execute: vi.fn() });
    expect(commands.list()).toMatchObject([{ name: 'issue', meta: 'OpenMo' }]);
  });
});
