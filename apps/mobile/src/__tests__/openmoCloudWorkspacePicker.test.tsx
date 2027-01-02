// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenMoCloudWorkspace } from '@/session/OpenMoCloudWorkspacePicker';

vi.mock('react-native', () => ({
  ActivityIndicator: () => null, Keyboard: { dismiss() {} }, View: ({ children }: { children: ReactNode }) => createElement('div', {}, children),
  StyleSheet: { create: (s: unknown) => s },
  TextInput: ({ value, onChangeText }: { value: string; onChangeText(text: string): void }) =>
    createElement('input', { value, onChange: (e: { target: HTMLInputElement }) => onChangeText(e.target.value) }),
  Pressable: ({ onPress, children }: { onPress(): void; children: ReactNode }) => createElement('button', { onClick: onPress }, children),
  useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('lucide-react-native', () => ({ ArrowUp: 'i', ArrowRight: 'i', Cloud: 'i', Folder: 'i', RefreshCw: 'i', Server: 'i' }));
vi.mock('@/theme', () => ({
  useTheme: () => ({ colors: {} }), spacing: {}, lineHeight: {}, typeScale: {}, iconSize: {}, radius: {},
}));
vi.mock('@/components/AppText', () => ({ Text: ({ children }: { children: ReactNode }) => createElement('span', {}, children) }));
vi.mock('@/session/SheetModal', () => ({ SheetModal: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/session/SheetSurface', () => ({
  SheetSurface: ({ children, footer, onClose }: { children: ReactNode; footer: ReactNode; onClose(): void }) =>
    createElement('div', {}, createElement('button', { id: 'close', onClick: onClose }), children, footer),
}));
vi.mock('@/session/contextSheetModel', () => ({ computeContextSheetSnapHeights: () => ({}) }));
vi.mock('@/session/NewSessionSelector', () => ({
  NewSessionSelector: ({ onPress }: { onPress(): void }) => createElement('button', { id: 'open', onClick: onPress }),
}));
vi.mock('@/session/NewTaskSelectionRow', () => ({
  NewTaskSelectionRow: ({ onPress, testID, title, disabled }: {
    onPress(): void; testID: string; title: string; disabled?: boolean;
  }) => createElement('button', { id: testID, onClick: onPress, disabled }, title),
}));

describe('mobile cloud picker', () => {
  let root: Root;
  let container: HTMLDivElement;
  const host = { id: 'dev', name: 'Work', kind: 'ssh' };
  const hosts = { kind: 'hosts', hosts: [host] };
  const invoke = vi.fn();
  const onChoose = vi.fn();
  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    root = createRoot(container);
    await act(async () => root.render(createElement(OpenMoCloudWorkspace, {
      deviceId: 'computer', disabled: false, openLink: async () => undefined, invoke, onChoose,
    })));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });
  const click = async (id: string) => {
    const el = container.querySelector<HTMLButtonElement>('[id="' + id + '"]');
    expect(el).toBeTruthy();
    await act(async () => { el!.click(); });
  };

  it('lists only after a tap, navigates, confirms the actual server path and closes', async () => {
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce(hosts)
      .mockResolvedValueOnce({ kind: 'directory', hostId: 'dev', path: '/home', directories: ['repo'], truncated: false })
      .mockResolvedValueOnce({ kind: 'directory', hostId: 'dev', path: '/srv/repo', directories: [], truncated: false });
    await click('open');
    await click('newSession.cloudHost');
    await click('newSession.cloudFolder');
    expect(onChoose).not.toHaveBeenCalled();
    expect(invoke.mock.calls.at(-1)?.[2]).toEqual([{ action: 'directory', hostId: 'dev', path: '/home/repo' }]);
    await click('newSession.cloudChoose');
    expect(onChoose).toHaveBeenCalledWith({ deviceId: 'computer', hostId: 'dev', name: 'Work', path: '/srv/repo' });
    expect(container.querySelector('#close')).toBeNull();
  });

  it('keeps late responses out of a reopened picker', async () => {
    let complete!: (data: unknown) => void;
    invoke.mockReturnValueOnce(new Promise(resolve => { complete = resolve; })).mockResolvedValueOnce({ kind: 'hosts', hosts: [] });
    await click('open');
    await click('close');
    await click('open');
    await act(async () => complete(hosts));
    expect(container.textContent).toContain('session.new.cloudEmpty');
    expect(container.textContent).not.toContain('Work');
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('explains why an older desktop cannot offer environments', async () => {
    invoke.mockRejectedValueOnce(Object.assign(new Error('not supported'), { code: 'CHANNEL_NOT_ALLOWED' }));
    await click('open');
    expect(container.textContent).toContain('session.new.cloudUnsupported');
    expect(onChoose).not.toHaveBeenCalled();
  });
});
