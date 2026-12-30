// @vitest-environment jsdom

import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProviderView } from '@cindy/model-providers';

const { providersState, authState, regionState, detectState, exitLocalModeMock } = vi.hoisted(
  () => ({
    providersState: { providers: [] as unknown[], loading: false },
    authState: { mode: 'cloud' as string },
    regionState: { value: 'global' as string },
    detectState: { detections: [] as unknown[] },
    exitLocalModeMock: vi.fn(async () => undefined),
  }),
);

vi.mock('../../shared/brandRegion', () => ({
  get CURRENT_CINDY_REGION() {
    return regionState.value;
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}));

vi.mock('@/hooks/useProviders', () => ({
  useProviders: () => ({ ...providersState, refetch: vi.fn() }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ ...authState, exitLocalMode: exitLocalModeMock }),
}));

vi.mock('@/lib/makerChatStore', () => ({
  makerChatStore: { getRunningSnapshot: () => new Map() },
}));

vi.mock('@/lib/providerModels', () => ({
  providerMonogram: () => 'X',
}));

vi.mock('@/lib/providerSubtitle', () => ({
  providerSubtitleForDisplay: () => 'subtitle',
}));

vi.mock('@/components/icons/ProviderLogoMark', () => ({
  hasProviderLogo: () => false,
  ProviderLogoMark: () => null,
}));

import { ConnectProviderCard } from '@/components/onboarding/ConnectProviderCard';
import { useProviderOnboarding } from '@/hooks/useProviderOnboarding';
import { resetProviderOnboardingDismissal } from '@/state/providerOnboardingDismissal';

function makeProvider(id: string, over?: Partial<ProviderView>): ProviderView {
  return {
    id,
    name: id,
    source: 'builtin',
    agents: ['claude-code'],
    auth: { method: 'oauth' },
    routing: {},
    models: { 'claude-code': [] },
    connected: false,
    ...over,
  } as unknown as ProviderView;
}

const baseProviders = [
  makeProvider('anthropic', { name: 'Anthropic' }),
  makeProvider('openai', { name: 'OpenAI' }),
  makeProvider('xai', { name: 'xAI' }),
  makeProvider('xd', { name: 'Cindy AI', auth: { method: 'managed' } as ProviderView['auth'] }),
];

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function renderCard(dismissible = true) {
  return render(
    <MemoryRouter initialEntries={['/cc-agent/new']}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <ConnectProviderCard dismissible={dismissible} />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

async function renderCardSettled() {
  const view = renderCard();
  await screen.findByText('onboarding.connectProvider.othersToggle');
  return view;
}

beforeEach(() => {
  providersState.providers = baseProviders;
  providersState.loading = false;
  authState.mode = 'cloud';
  regionState.value = 'global';
  detectState.detections = [];
  (window as unknown as { electronAPI: unknown }).electronAPI = {
    maker: {
      scanLocalCli: vi.fn(async () => ({ detections: detectState.detections })),
      listProviderPresets: vi.fn(async () => ({
        presets: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            runtimes: { 'claude-code': { baseUrl: 'https://x' } },
          },
          {
            id: 'zhipu-glm-cn',
            name: '智谱 GLM',
            regionHint: 'cn',
            runtimes: { 'claude-code': { baseUrl: 'https://y' } },
          },
          {
            id: 'kimi-cn',
            name: 'Kimi',
            regionHint: 'cn',
            runtimes: { 'claude-code': { baseUrl: 'https://z' } },
          },
          {
            id: 'openmo',
            name: 'OpenMo',
            runtimes: { codex: { baseUrl: 'https://openmo.dev/v1' } },
          },
        ],
      })),
    },
  };
});

afterEach(() => {
  cleanup();
  resetProviderOnboardingDismissal();
  vi.clearAllMocks();
});

describe('ConnectProviderCard', () => {
  it('global 区推荐 OpenMo，保留 Cindy AI 和三条 OAuth 主列', async () => {
    await renderCardSettled();

    expect(screen.getByTestId('connect-provider-card')).not.toBeNull();
    expect(screen.getByText('Cindy AI')).not.toBeNull();
    expect(screen.getByText('onboarding.connectProvider.recommendedLabel').closest('button'))
      .toBe(screen.getByText('OpenMo').closest('button'));
    expect(screen.getByText('Anthropic')).not.toBeNull();
    expect(screen.getByText('OpenAI')).not.toBeNull();
    expect(screen.getByText('xAI')).not.toBeNull();

    fireEvent.click(screen.getByText('Anthropic').closest('button')!);
    expect(screen.getByTestId('location').textContent).toBe(
      '/settings?tab=providers&connect=anthropic',
    );
  });

  it('检测到本机 CLI 已登录时排在 OpenMo 后，保留已检测徽标', async () => {
    detectState.detections = [
      { cli: 'claude-cli', providerId: 'anthropic', installed: true, loggedIn: true },
      { cli: 'codex-cli', providerId: 'openai', installed: true, loggedIn: false },
    ];
    await renderCardSettled();

    expect(screen.getAllByText('onboarding.connectProvider.detectedLabel')).toHaveLength(1);
    expect(screen.getByText('settings.providers.detect.hintLoggedIn')).not.toBeNull();
    expect(screen.getAllByText('Anthropic')).toHaveLength(1);
    expect(screen.getAllByText('OpenAI')).toHaveLength(1);
    expect(screen.getByText('OpenAI').closest('button')!.textContent).not.toContain(
      'onboarding.connectProvider.detectedLabel',
    );

    const card = screen.getByTestId('connect-provider-card');
    const labels = Array.from(card.querySelectorAll('button')).map((b) => b.textContent ?? '');
    expect(labels[0]).toContain('OpenMo');
    expect(labels.findIndex((x) => x.includes('Anthropic'))).toBeLessThan(
      labels.findIndex((x) => x.includes('Cindy AI')),
    );

    fireEvent.click(screen.getByText('Anthropic').closest('button')!);
    expect(screen.getByTestId('location').textContent).toBe(
      '/settings?tab=providers&connect=anthropic',
    );
  });

  it('cn 区零连接 → 主列为国内预设,OAuth 三家收进折叠区;点预设行落 connect=<presetId>', async () => {
    regionState.value = 'cn';
    await renderCardSettled();

    expect(screen.getByText('智谱 GLM')).not.toBeNull();
    expect(screen.getByText('Kimi')).not.toBeNull();
    expect(screen.queryByText('Anthropic')).toBeNull();

    fireEvent.click(screen.getByText('智谱 GLM').closest('button')!);
    expect(screen.getByTestId('location').textContent).toBe(
      '/settings?tab=providers&connect=zhipu-glm-cn',
    );

    cleanup();
    resetProviderOnboardingDismissal();
    await renderCardSettled();
    fireEvent.click(screen.getByText('onboarding.connectProvider.othersToggle').closest('button')!);
    expect(screen.getAllByText('OpenMo')).toHaveLength(1);
    expect(screen.getAllByRole('button')[0]!.textContent).toContain('OpenMo');
    expect(screen.getByText('Anthropic')).not.toBeNull();
    expect(screen.getByText('OpenAI')).not.toBeNull();
    expect(screen.getByText('xAI')).not.toBeNull();
    expect(screen.getByText('DeepSeek')).not.toBeNull();
  });

  it('cloud 模式保留 Cindy AI 连接和通用 API Key 向导', async () => {
    await renderCardSettled();

    fireEvent.click(screen.getByText('Cindy AI').closest('button')!);
    expect(screen.getByTestId('location').textContent).toBe('/settings?tab=providers&connect=xd');

    cleanup();
    await renderCardSettled();
    fireEvent.click(screen.getByText('onboarding.connectProvider.haveApiKey').closest('button')!);
    expect(screen.getByTestId('location').textContent).toBe('/settings?tab=providers&wizard=1');
  });

  it.each(['local', 'cloud'])('%s 模式点推荐行直接进入 OpenMo 预设', async (mode) => {
    authState.mode = mode;
    await renderCardSettled();
    fireEvent.click(screen.getByText('onboarding.connectProvider.recommendedLabel'));
    expect(screen.getByTestId('location').textContent).toBe('/settings?tab=providers&connect=openmo');
    expect(exitLocalModeMock).not.toHaveBeenCalled();
  });

  it('本地模式下仍可主动登录 Cindy', async () => {
    authState.mode = 'local';
    await renderCardSettled();

    const loginRow = screen.getByText('onboarding.connectProvider.cindy.loginTitle');
    fireEvent.click(loginRow.closest('button')!);
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/login'));
    expect(exitLocalModeMock).toHaveBeenCalledTimes(1);
  });

  it('目录读取失败时仍可从本地预设进入 OpenMo', async () => {
    vi.mocked(window.electronAPI.maker.listProviderPresets).mockRejectedValueOnce(new Error('offline'));
    renderCard();
    expect(screen.getByText('OpenMo')).toBeTruthy();
    fireEvent.click(await screen.findByText('onboarding.connectProvider.othersToggle'));
    expect(screen.getByText('OpenMo · Claude')).toBeTruthy();
    fireEvent.click(screen.getByText('OpenMo'));
    expect(screen.getByTestId('location').textContent).toBe('/settings?tab=providers&connect=openmo');
  });

  it.each(['openmo', 'openmo-anthropic'])('首次引导在重命名的 %s 渠道连上后移除推荐，保留其他渠道', async (catalogPresetId) => {
    const { result, rerender } = renderHook(() => useProviderOnboarding({ loadPresets: true, always: true }));
    await waitFor(() => expect(result.current.moreRows.length).toBeGreaterThan(0));
    expect(result.current.recommendedRow).toMatchObject({
      kind: 'preset', preset: { id: 'openmo' }, recommended: true,
    });
    providersState.providers = [...baseProviders, {
      id: 'my-provider', connected: true, source: 'user',
      routing: { pi: { catalogPresetId } },
    }];
    rerender();
    expect(result.current.recommendedRow).toBeUndefined();
    expect(result.current.moreRows).not.toContainEqual(expect.objectContaining({
      preset: expect.objectContaining({ id: 'openmo' }),
    }));
    expect(result.current.moreRows).toContainEqual(expect.objectContaining({
      preset: expect.objectContaining({ id: 'deepseek' }),
    }));
  });

  it('「其他供应商」懒加载预设,展开后点预设行落 connect=<presetId>', async () => {
    renderCard();

    const toggle = await screen.findByText('onboarding.connectProvider.othersToggle');
    fireEvent.click(toggle.closest('button')!);
    fireEvent.click(screen.getByText('DeepSeek').closest('button')!);
    expect(screen.getByTestId('location').textContent).toBe(
      '/settings?tab=providers&connect=deepseek',
    );
  });

  it('required recovery ignores dismissal, loads connection choices, and preserves the ordinary preference', async () => {
    const dismissedAt = new Date().toISOString();
    localStorage.setItem('providerOnboarding.dismissedAt', dismissedAt);
    renderCard(false);
    await screen.findByText('onboarding.connectProvider.othersToggle');
    expect(screen.getByTestId('connect-provider-card')).not.toBeNull();
    expect(screen.queryByText('onboarding.connectProvider.dismiss')).toBeNull();
    expect(localStorage.getItem('providerOnboarding.dismissedAt')).toBe(dismissedAt);
    fireEvent.click(screen.getByText('onboarding.connectProvider.haveApiKey'));
    expect(screen.getByTestId('location').textContent).toBe('/settings?tab=providers&wizard=1');
    cleanup();
    renderCard();
    expect(screen.queryByTestId('connect-provider-card')).toBeNull();
    cleanup();
    providersState.providers = [makeProvider('openai', { connected: true })];
    renderCard(false);
    expect(screen.queryByTestId('connect-provider-card')).toBeNull();
  });

  it('dismiss → 卡片消失且共享 key 写入', async () => {
    await renderCardSettled();

    fireEvent.click(screen.getByText('onboarding.connectProvider.dismiss'));
    expect(screen.queryByTestId('connect-provider-card')).toBeNull();
    expect(localStorage.getItem('providerOnboarding.dismissedAt')).not.toBeNull();
  });

  it('任一来源已连接 → 渲染 null,且自动清掉遗留 dismiss key;loading 中也不渲染', async () => {
    localStorage.setItem('providerOnboarding.dismissedAt', new Date().toISOString());
    providersState.providers = [
      ...baseProviders.slice(0, 3),
      makeProvider('xd', { name: 'Cindy AI', connected: true }),
    ];
    renderCard();

    expect(screen.queryByTestId('connect-provider-card')).toBeNull();
    await waitFor(() => expect(localStorage.getItem('providerOnboarding.dismissedAt')).toBeNull());

    cleanup();
    providersState.providers = [];
    providersState.loading = true;
    renderCard();
    expect(screen.queryByTestId('connect-provider-card')).toBeNull();
  });
});
