// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OpenMoCodespaces } from '../OpenMoCodespaces';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn() } }));
vi.mock('@/contexts/dataOwnerGeneration', () => ({ getDataOwnerGeneration: () => 1, isDataOwnerGenerationCurrent: () => true }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('only lists after opening and imports a running workspace once selected', async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  const codespaces = vi.fn().mockResolvedValue([
    { name: 'stopped', repository: 'owner/private', state: 'Shutdown' },
    { name: 'online', repository: 'owner/demo', state: 'Available' },
    { name: 'already', repository: 'owner/another', state: 'Available' },
  ]);
  const importCodespace = vi.fn().mockResolvedValue({ id: 'cs-online' });
  vi.stubGlobal('electronAPI', { remoteSsh: { codespaces, importCodespace } });
  render(<OpenMoCodespaces refresh={refresh} existing={['cs-already']} />);
  expect(codespaces).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'GitHub Codespaces' }));
  const buttons = await screen.findAllByRole('button', { name: 'cloudCoding.import' });
  expect(screen.getByRole('button', { name: 'cloudCoding.added' }).hasAttribute('disabled')).toBe(true);
  expect(buttons[0]!.hasAttribute('disabled')).toBe(true);
  fireEvent.click(buttons[0]!);
  expect(importCodespace).not.toHaveBeenCalled();
  fireEvent.click(buttons[1]!);
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(importCodespace).toHaveBeenCalledWith('online');
});

it('gives actionable guidance without exposing GitHub CLI error details', async () => {
  vi.stubGlobal('electronAPI', { remoteSsh: { codespaces: vi.fn().mockRejectedValue(new Error('private diagnostic')) } });
  render(<OpenMoCodespaces refresh={vi.fn()} existing={[]} />);
  fireEvent.click(screen.getByRole('button', { name: 'GitHub Codespaces' }));
  expect((await screen.findByRole('alert')).textContent).toBe('cloudCoding.ghError');
});
