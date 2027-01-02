// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OpenMoVersionGroup } from './OpenMoVersionGroup';
import { openMoReleasePage } from '@/update/openmoRelease';

const mobile = vi.hoisted(() => ({ OS: 'android', openURL: vi.fn(async (_url: string) => undefined) }));
vi.mock('react-native', () => ({ Platform: mobile, Linking: mobile }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/session/SettingsGroupRows', () => ({
  SettingsGroup: ({ children, footer, messages }: {
    children: ReactNode; footer?: string; messages: Array<{ text: string } | null>;
  }) => <section>{children}{footer}{messages[0]?.text}</section>,
  InfoRow: ({ value }: { value: string }) => <span>{value}</span>,
  ActionInfoRow: ({ testID, label, value, disabled, onPress }: {
    testID: string; label: string; value: string; disabled?: boolean; onPress: () => void;
  }) => <button id={testID} disabled={disabled} onClick={onPress}>{label}{value}</button>,
}));

let root: Root;
let container: HTMLDivElement;
const request = vi.fn<typeof fetch>();
function show(version = '0.2.8', review = false) {
  act(() => { root.render(<OpenMoVersionGroup version={version} review={review} />); });
}
async function press(index: number) {
  await act(async () => { container.querySelectorAll('button')[index]!.click(); });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', request);
  mobile.OS = 'android';
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  vi.unstubAllGlobals();
  mobile.openURL.mockClear();
  request.mockReset();
});

it('only shows the installed version during app review', () => {
  show('0.2.9', true);
  expect(container.textContent).toBe('0.2.9');
  expect(container.querySelectorAll('button')).toHaveLength(0);
  expect(request).not.toHaveBeenCalled();
});

it.each(['android', 'ios'])('keeps %s updates manual and opens the verified release page only on request', async platform => {
  mobile.OS = platform;
  const tag = (platform === 'ios' ? 'openmo-ios-v' : 'openmo-mobile-v') + '0.2.9';
  const name = 'OpenMo-0.2.9-' + (platform === 'ios' ? 'ios-release.ipa' : 'android-release.apk');
  request.mockResolvedValueOnce({ ok: true, json: async () => [{
    tag_name: tag, draft: false, prerelease: false, assets: [{
      name, state: 'uploaded', size: 10, browser_download_url: openMoReleasePage + '/download/' + tag + '/' + name,
    }],
  }] } as Response);
  show();
  expect(container.textContent).toContain(platform === 'ios' ? 'settings.version.openMoIos' : 'settings.version.openMoAndroid');
  expect(request).not.toHaveBeenCalled();
  await press(0);
  expect(container.textContent).toContain('v0.2.9');
  expect(mobile.openURL).not.toHaveBeenCalled();
  await press(1);
  expect(mobile.openURL).toHaveBeenCalledExactlyOnceWith(openMoReleasePage + '/tag/' + tag);
});

it('leaves a usable official Android link after network errors', async () => {
  request.mockRejectedValueOnce(new Error('offline'));
  show();
  await press(0);
  expect(container.textContent).toContain('settings.version.checkFailed');
  expect(container.textContent).not.toContain('settings.version.upToDate');
  await press(1);
  expect(mobile.openURL).toHaveBeenCalledExactlyOnceWith('https://openmo.dev/download');
});

it('stops an in-flight request when leaving the page', async () => {
  request.mockImplementationOnce(async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error('cancelled')));
  }));
  show();
  await press(0);
  expect(container.querySelector('button')!.disabled).toBe(true);
  await act(async () => { root.render(null); });
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
