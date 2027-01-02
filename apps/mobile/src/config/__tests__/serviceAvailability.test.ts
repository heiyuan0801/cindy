import { expect, it, vi } from 'vitest';
import { mobileServiceAvailability } from '../serviceAvailability';

vi.mock('expo-constants', () => ({ default: {} }));

it.each([
  [undefined, true, true],
  [{}, false, false],
  [{ voice: true, remoteDesktop: false }, false, true],
  [{ voice: false, remoteDesktop: true }, true, false],
  [{ voice: 'false', remoteDesktop: 1 }, false, false],
] as const)('applies independent desktop and call capabilities for %j', (flags, desktop, voice) => {
  expect(mobileServiceAvailability(flags)).toEqual({ remoteDesktopEnabled: desktop, voiceCallsEnabled: voice });
});
