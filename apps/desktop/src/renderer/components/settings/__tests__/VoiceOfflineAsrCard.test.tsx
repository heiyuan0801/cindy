// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VoiceLocalAsrStatus } from '../../../../shared/voiceLocalAsr';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { VoiceOfflineAsrCard } from '../VoiceOfflineAsrCard';

const ALWAYS_LOCAL = 'settings.voiceInput.offlineAsr.alwaysLocal.ariaLabel';
const ENABLED = 'settings.voiceInput.offlineAsr.ariaLabel';
const api = {
  getStatus: vi.fn(),
  downloadModel: vi.fn(),
  tinyAsrAction: vi.fn(),
  cancelDownload: vi.fn(),
  onStatusChanged: vi.fn(() => () => {}),
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { platform: 'darwin', voiceInput: { localAsr: api } },
  });
});

function renderCard(status: Partial<VoiceLocalAsrStatus>, enabled = true) {
  api.getStatus.mockResolvedValue({ supported: true, modelState: 'missing', downloadedBytes: 0, totalBytes: 1, ...status });
  const onAlwaysLocalChange = vi.fn();
  render(<VoiceOfflineAsrCard enabled={enabled} alwaysLocal onEnabledChange={vi.fn()} onAlwaysLocalChange={onAlwaysLocalChange} />);
  return onAlwaysLocalChange;
}

describe('VoiceOfflineAsrCard', () => {
  it('enabling the OpenMo panel does not auto-download any voice model', async () => {
    renderCard({ tinyAsr: { installed: [], language: null, hasVad: false } }, false);
    const toggle = await screen.findByRole('switch', { name: ENABLED });
    await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle);
    expect(api.tinyAsrAction).not.toHaveBeenCalled();
    expect(api.downloadModel).not.toHaveBeenCalled();
  });

  it('separates choosing a language from downloading it and leaves the prior engine available', async () => {
    const tinyAsr = { installed: [], language: null, hasVad: false };
    api.tinyAsrAction.mockResolvedValue({ supported: true, modelState: 'missing', tinyAsr });
    renderCard({ tinyAsr });
    const button = await screen.findByRole('button', { name: /tinyAsr.download/ });
    expect(api.tinyAsrAction).not.toHaveBeenCalled();
    expect(screen.getByText(/SenseVoice/)).toBeTruthy();
    await act(async () => { fireEvent.click(button); });
    expect(api.tinyAsrAction).toHaveBeenCalledWith({ type: 'download', language: 'en' });
    expect(api.downloadModel).not.toHaveBeenCalled();
  });

  it('offers to redownload evicted files and never claims the offline pack is ready', async () => {
    renderCard({ tinyAsr: { installed: [], language: 'zh-Hans', hasVad: true } });
    expect(await screen.findByText(/tinyAsr.missing/)).toBeTruthy();
    expect(screen.queryByText(/tinyAsr.active/)).toBeNull();
    expect(screen.getByRole('button', { name: /tinyAsr.download/ })).toBeTruthy();
    expect(api.tinyAsrAction).not.toHaveBeenCalled();
    expect(api.downloadModel).not.toHaveBeenCalled();
  });

  it('shows the current local-only engine and restores the prior service on request', async () => {
    const tinyAsr = { installed: ['zh.tzf.gz'], language: 'zh-Hans', hasVad: true };
    api.tinyAsrAction.mockResolvedValue({ supported: true, modelState: 'missing', tinyAsr: { ...tinyAsr, language: null } });
    renderCard({ tinyAsr });
    const restore = await screen.findByRole('button', { name: /tinyAsr.restore/ });
    expect(screen.queryByRole('switch', { name: ALWAYS_LOCAL })).toBeNull();
    expect(screen.queryByRole('button', { name: /tinyAsr.remove/ })).toBeNull();
    fireEvent.click(restore);
    expect(api.tinyAsrAction).toHaveBeenCalledWith({ type: 'select', language: null });
    expect(await screen.findByRole('switch', { name: ALWAYS_LOCAL })).toBeTruthy();
  });

  it.each(['missing', 'downloading', 'failed', 'ready'] as const)('lets the user turn off local-only recognition while the model is %s', async (modelState) => {
    const onAlwaysLocalChange = renderCard({ modelState });
    const toggle = await screen.findByRole('switch', { name: ALWAYS_LOCAL });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(onAlwaysLocalChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([
    ['the system is unsupported', { supported: false }, true],
    ['offline recognition is off', { modelState: 'ready' as const }, false],
  ])('hides the option when %s', async (_name, status, enabled) => {
    renderCard(status, enabled);
    if ('supported' in status && status.supported === false) await screen.findByText('settings.voiceInput.offlineAsr.unsupported');
    else await waitFor(() => expect(screen.getByRole('switch', { name: ENABLED }).hasAttribute('disabled')).toBe(false));
    expect(screen.queryByRole('switch', { name: ALWAYS_LOCAL })).toBeNull();
  });
});
