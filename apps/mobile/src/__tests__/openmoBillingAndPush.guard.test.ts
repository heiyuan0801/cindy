import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('keeps the billing surface read-only and omits gift-card actions in OpenMo', () => {
  const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
  for (const path of ['app/settings/billing.tsx', 'src/settings/OpenMoBilling.tsx']) {
    expect(source(path)).not.toMatch(/openManualGiftCard|Linking\.|openURL|topUp|recharge|checkout/i);
  }
  const settings = source('app/settings.tsx');
  expect(settings).toContain('billing: BillingSettingsScreen');
  expect(settings).toMatch(/\{!openMo \? \(\s*<ActionInfoRow[^]*?onPress=\{openManualGiftCard\}/);
});

it('removes the previous receipt on login and unregisters push before detaching the device', () => {
  const file = readFileSync(resolve(process.cwd(), 'src/auth/AuthContext.tsx'), 'utf8');
  const section = file.slice(file.indexOf('function OpenMoAuthProvider'), file.indexOf('export function AuthProvider'));
  expect(section).toMatch(/changed\(user, deviceId\)[^]*?deleteSecureItem\(openMoReceiptKey\)/);
  const cleanup = section.slice(section.indexOf('async cleanup(access)'));
  const deregister = cleanup.indexOf('unregisterPushTokenBestEffort(');
  expect(deregister).toBeGreaterThan(0);
  expect(deregister).toBeLessThan(cleanup.indexOf('await clearSelfHostedRelay('));
  expect(deregister).toBeLessThan(cleanup.indexOf('setMobileAuthOwner(null)'));
});
