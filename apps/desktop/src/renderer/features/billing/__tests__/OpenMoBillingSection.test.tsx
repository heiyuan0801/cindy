// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenMoBillingCatalog, OpenMoProfile } from '../../../../shared/openmoAccount';

const mockState = vi.hoisted(() => ({
  profile: null as OpenMoProfile | null,
  busy: false,
  failed: false,
  fetchCatalog: vi.fn<() => Promise<OpenMoBillingCatalog | null>>(),
  runAction: vi.fn<(action: string) => Promise<string>>(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (!options) return key;
      const suffix = Object.entries(options)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(',');
      return `${key}:${suffix}`;
    },
    i18n: { resolvedLanguage: 'en', language: 'en' },
  }),
}));

vi.mock('@/lib/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockState.toastSuccess(...args),
    error: (...args: unknown[]) => mockState.toastError(...args),
  },
}));

vi.mock('@/hooks/useOpenMoAccount', () => ({
  useOpenMoAccount: () => ({
    profile: mockState.profile,
    busy: mockState.busy,
    failed: mockState.failed,
  }),
  openMoBalance: (profile: OpenMoProfile) =>
    profile.balance == null ? '' : `$${profile.balance.toFixed(2)}`,
  fetchOpenMoBillingCatalog: () => mockState.fetchCatalog(),
  runOpenMoAccount: (action: string) => mockState.runAction(action),
}));

import { OpenMoBillingSection } from '../OpenMoBillingSection';

const sampleCatalog: OpenMoBillingCatalog = {
  paymentEnabled: true,
  balanceRechargeEnabled: true,
  subscriptionPurchaseEnabled: false,
  subscriptionUrl: null,
  promoCodeEnabled: true,
  groups: [
    {
      id: 1,
      name: 'Claude',
      description: 'Claude direct channel',
      platform: 'anthropic',
      subscriptionType: 'standard',
      rateMultiplier: 0.3,
      peakRateEnabled: true,
      peakRateMultiplier: 0.45,
      models: [
        {
          name: 'claude-sonnet-4-6',
          platform: 'anthropic',
          billingMode: 'token',
          inputPerMillion: 3,
          outputPerMillion: 15,
          perRequestPrice: null,
        },
      ],
    },
    {
      id: 2,
      name: 'OpenAI',
      description: 'OpenAI direct channel',
      platform: 'openai',
      subscriptionType: 'standard',
      rateMultiplier: 0.2,
      peakRateEnabled: false,
      peakRateMultiplier: null,
      models: [],
    },
  ],
};

describe('OpenMoBillingSection', () => {
  const writeText = vi.fn<(value: string) => Promise<void>>();

  beforeEach(() => {
    mockState.profile = {
      id: '10086',
      name: 'Jiesen',
      email: 'jiesen@openmo.dev',
      balance: 25.5,
    };
    mockState.busy = false;
    mockState.failed = false;
    mockState.fetchCatalog.mockResolvedValue(sampleCatalog);
    mockState.runAction.mockResolvedValue('cancelled');
    writeText.mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows OpenMo ID, balance, closed subscription status, and sorted pay-as-you-go multipliers', async () => {
    render(<OpenMoBillingSection />);

    expect(screen.getByText('Jiesen')).toBeTruthy();
    expect(screen.getByText('ID 10086')).toBeTruthy();
    expect(screen.getByText('$25.50')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText('openmo.billing.subscriptionClosedBadge')).toBeTruthy();
      expect(screen.getByText('0.2×')).toBeTruthy();
      expect(screen.getByText('0.3×')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'openmo.copyId' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('10086');
      expect(mockState.toastSuccess).toHaveBeenCalledWith('settings.userProfile.copyUserId.success');
    });

    fireEvent.click(screen.getByRole('button', { name: /openmo\.billing\.topUpOnline/ }));
    expect(mockState.runAction).toHaveBeenCalledWith('recharge');

    fireEvent.click(screen.getByRole('button', { name: /openmo\.billing\.modelsCount:count=1/ }));
    expect(screen.getByText('claude-sonnet-4-6')).toBeTruthy();
    expect(screen.getByText('openmo.billing.tokenPricePair:input=$0.90,output=$4.50')).toBeTruthy();
  });

  it('switches subscription section to available state when openmo.dev enables subscriptions', async () => {
    mockState.fetchCatalog.mockResolvedValue({
      ...sampleCatalog,
      subscriptionPurchaseEnabled: true,
      subscriptionUrl: 'https://openmo.dev/subscriptions',
      groups: [
        {
          id: 9,
          name: 'OpenMo Pro',
          description: 'Monthly quota plan',
          platform: 'openai',
          subscriptionType: 'subscription',
          rateMultiplier: 1,
          peakRateEnabled: false,
          peakRateMultiplier: null,
          models: [],
        },
        ...sampleCatalog.groups,
      ],
    });

    render(<OpenMoBillingSection />);

    await waitFor(() => {
      expect(screen.getByText('openmo.billing.subscriptionOpenBadge')).toBeTruthy();
      expect(screen.getByText('OpenMo Pro')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /openmo\.billing\.subscribeOnline/ }));
    expect(mockState.runAction).toHaveBeenCalledWith('subscriptions');
  });

  it('shows sign-in and catalog retry actions when signed out and catalog fails to load', async () => {
    mockState.profile = null;
    mockState.fetchCatalog.mockResolvedValueOnce(null).mockResolvedValueOnce(sampleCatalog);

    render(<OpenMoBillingSection />);

    expect(screen.getByText('openmo.billing.signedOutTitle')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('openmo.billing.catalogLoadError')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'login.openmo.cloud' }));
    expect(mockState.runAction).toHaveBeenCalledWith('login');

    const retryButtons = screen.getAllByRole('button', { name: 'openmo.refresh' });
    fireEvent.click(retryButtons[retryButtons.length - 1]);
    await waitFor(() => {
      expect(screen.getByText('0.2×')).toBeTruthy();
    });
  });
});
