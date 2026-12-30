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
