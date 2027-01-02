// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OpenMoCodingTools } from '../OpenMoCodingTools';

const api = vi.hoisted(() => ({ install: vi.fn(), installed: vi.fn((): unknown[] => []), same: vi.fn(() => true) }));
vi.mock('@/cindy-brain/useInstalledGhosts', () => ({ useInstalledGhosts: api.installed }));
vi.mock('@/cindy-brain/installFlow', () => ({ installInspectedGhostFromFile: api.install }));
vi.mock('@/contexts/dataOwnerGeneration', () => ({ getDataOwnerGeneration: () => 1, isDataOwnerGenerationCurrent: api.same }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (s: string) => s }) }));
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn() } }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('searches by command and sends only the selected starter package through the import confirmation', async () => {
  const filePath = 'C:\\Program Files\\OpenMo\\resources\\openmo-coding-tools\\openmo-copilot-acp.cindy';
  const pickFile = vi.fn().mockResolvedValue({ filePath });
  const probe = { manifest: { id: 'openmo-copilot-acp' }, packageSha256: 'a'.repeat(64) };
  const inspect = vi.fn().mockResolvedValue(probe);
  vi.stubGlobal('electronAPI', { ghosts: { pickFile, inspect } });
  const close = vi.fn();
  render(<OpenMoCodingTools query="copilot" onClose={close} />);
  expect(screen.queryByText('JetBrains Junie')).toBeNull();
  fireEvent.click(screen.getByText('GitHub Copilot CLI'));
  await waitFor(() => expect(api.install).toHaveBeenCalledWith(filePath, probe, expect.objectContaining({ alwaysConfirm: true }), 1));
  expect(inspect).toHaveBeenCalledWith(filePath);
  expect(pickFile).toHaveBeenCalledWith('copilot');
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  ['different-tool', 'b'.repeat(64)],
  ['openmo-junie-acp', 'short'],
])('rejects an unexpected bundle identity or digest for %s', async (id, packageSha256) => {
  const pickFile = vi.fn().mockResolvedValue({ filePath: 'bundled.cindy' });
  const inspect = vi.fn().mockResolvedValue({ manifest: { id }, packageSha256 });
  vi.stubGlobal('electronAPI', { ghosts: { pickFile, inspect } });
  const close = vi.fn();
  render(<OpenMoCodingTools query="junie" onClose={close} />);
  fireEvent.click(screen.getByText('JetBrains Junie'));
  await waitFor(() => expect(inspect).toHaveBeenCalledOnce());
  expect(api.install).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('drops file results after the account changed', async () => {
  vi.stubGlobal('electronAPI', { ghosts: { pickFile: vi.fn().mockResolvedValue({ filePath: 'old.cindy' }) } });
  api.same.mockReturnValueOnce(false);
  render(<OpenMoCodingTools query="" onClose={vi.fn()} />);
  fireEvent.click(screen.getByText('Mistral Vibe'));
  await waitFor(() => expect(api.same).toHaveBeenCalled());
  expect(api.install).not.toHaveBeenCalled();
});
