// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenMoAuthorizeDialog } from '../OpenMoAuthorizeDialog';
import type { OpenMoAuthorization } from '../../../../shared/openmoAccount';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { time: string }) => options?.time ?? key,
  }),
}));

const url = 'https://openmo.dev/desktop/authorize?request_id=example';
const userCode = 'ABCD-1234';
const writeText = vi.fn();
const handlers = { onCancel: vi.fn(), onOpen: vi.fn(), onPassword: vi.fn(), onRetry: vi.fn() };

function pending(): OpenMoAuthorization {
  return { status: 'pending', url, userCode, expiresAt: Date.now() + 300_000 };
}

function show(state: OpenMoAuthorization) {
  return render(<OpenMoAuthorizeDialog {...handlers} state={state} />);
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { clipboard: { writeText } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('browser authorization dialog', () => {
  it('keeps the code and manual link visible in a focused modal, with independent browser and password actions', async () => {
    const view = show(pending());
    await act(async () => { vi.advanceTimersByTime(5); });
    const dialog = screen.getByRole('dialog', { name: 'openmoAuthorize.title' });
    expect(dialog.classList.contains('z-modal')).toBe(true);
    expect(document.activeElement).toBe(dialog);
    expect(view.container.contains(dialog)).toBe(false);
    expect(screen.getByText(userCode)).toBeTruthy();
    const field = screen.getByRole('textbox', { name: 'openmoAuthorize.linkLabel' }) as HTMLInputElement;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe(url);
    fireEvent.click(button('openmoAuthorize.reopen'));
    expect(handlers.onOpen).toHaveBeenCalledOnce();
    fireEvent.click(button('openmoAuthorize.password'));
    expect(handlers.onPassword).toHaveBeenCalledOnce();
    expect(handlers.onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(handlers.onCancel).toHaveBeenCalledOnce();
  });

  it('copies only on click, announces success and selects the URL on failure', async () => {
    show(pending());
    expect(writeText).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(button('openmoAuthorize.link')); });
    expect(writeText).toHaveBeenCalledWith(url);
    expect(button('openmoAuthorize.copied')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(2500); });
    writeText.mockRejectedValueOnce(new Error('denied'));
    await act(async () => { fireEvent.click(button('openmoAuthorize.link')); });
    expect(screen.getByRole('alert').textContent).toBe('openmoAuthorize.copyFailed');
    const field = screen.getByRole('textbox') as HTMLInputElement;
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(url.length);
  });

  it('acknowledges a copy from the login page without writing twice', () => {
    show({ ...pending(), copied: true });
    expect(button('openmoAuthorize.copied')).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('uses wall-clock expiry after app resume and hides expired codes and links', () => {
    show(pending());
    expect(screen.getByRole('timer').textContent).toBe('05:00');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByRole('timer').textContent).toBe('04:59');
    vi.setSystemTime(Date.now() + 300_000);
    fireEvent.focus(window);
    expect(screen.getByText('openmoAuthorize.expired')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText(userCode)).toBeNull();
    fireEvent.click(button('login.retry'));
    expect(handlers.onRetry).toHaveBeenCalledOnce();
  });

  it.each(['denied', 'expired', 'unavailable', 'error'] as const)('offers retry and email after %s', status => {
    show({ ...pending(), status });
    expect(screen.getByText(`openmoAuthorize.${status}`)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(button('openmoAuthorize.password')).toBeTruthy();
    expect(button('login.retry')).toBeTruthy();
    fireEvent.click(button('login.cancel'));
    expect(handlers.onCancel).toHaveBeenCalledOnce();
  });

  it('allows cancellation and password sign-in even while requesting the link', () => {
    show({ status: 'starting' });
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(button('openmoAuthorize.password'));
    expect(handlers.onPassword).toHaveBeenCalledOnce();
    fireEvent.click(button('login.cancel'));
    expect(handlers.onCancel).toHaveBeenCalledOnce();
  });
});
