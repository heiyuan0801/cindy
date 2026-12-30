import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { OpenMoLogin } from '../OpenMoLogin';

vi.mock('react-native', () => ({ Linking: {}, StyleSheet: { create: Object }, View: 'div' }));
vi.mock('@/components/MobilePrimitives', () => ({
  MainWindowActionButton: ({ action }: { action: { label: string } }) => <button>{action.label}</button>,
}));
vi.mock('@/components/MobileLoginHandoffStage', () => ({ MobileLoginHandoffStage: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('@/components/AppText', () => ({ Text: ({ children }: { children: string }) => <span>{children}</span> }));
vi.mock('@/config/legalLinks', () => ({ LEGAL_LINKS: {} }));
vi.mock('@/theme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('@/theme/tokens', () => ({ spacing: {}, typeScale: {} }));
vi.mock('../AuthContext', () => ({ useAuth: () => ({ isBusy: false }) }));
vi.mock('../loginMessages', () => ({ getAuthLocale: () => 'zh-CN' }));
vi.mock('../MobileLoginHandoffContext', () => ({ useLoginHandoffOptional: () => null }));

it('shows only the website sign-in action and no contact or SSO controls', () => {
  const html = renderToStaticMarkup(<OpenMoLogin />);
  expect(html).toContain('使用 OpenMo 官网账号登录');
  expect(html).not.toMatch(/\+86|手机号|验证码|微信|SSO|<input/i);
});
