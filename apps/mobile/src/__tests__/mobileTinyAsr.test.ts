import { beforeEach, expect, it, vi } from 'vitest';
import { createMobileCindyVoiceCredential, createMobileDictationSource } from '@/session/mobileCindyVoiceSession';
import { createMobileVoiceControllerSession } from '@/session/mobileVoiceController';
import { prewarmMobileVoiceStart, takePrewarmedMobileVoiceAsr } from '@/session/mobileVoicePrewarm';
import { TinyAsrProvider } from '@/session/TinyAsrProvider';

const native = vi.hoisted(() => ({
  verify: vi.fn(), start: vi.fn(), push: vi.fn(), stop: vi.fn(),
}));
const selection = vi.hoisted(() => ({ language: 'zh-Hans', model: 'model', vad: 'vad' }));
const attemptCloud = vi.hoisted(() => vi.fn());
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo-constants', () => ({ default: { nativeAppVersion: '1.0', expoConfig: { extra: {} } } }));
vi.mock('@/session/mobileTinyAsr', () => ({
  mobileTinyAsrSelection: () => ({ ...selection, native }),
  usingMobileTinyAsr: () => true,
}));
vi.mock('@/config/env', async importOriginal => ({
  ...await importOriginal<typeof import('@/config/env')>(), VOICE_API_BASE_URL: '',
}));
vi.mock('@/session/mobileRealtimeAsrProvider', () => ({ createMobileAsrProvider: attemptCloud }));
vi.mock('@/session/mobileRealtimeAudio', () => ({ prewarmMobileRealtimeAudio: vi.fn() }));
vi.mock('@/auth/secureStorage', () => ({
  getSecureItem: vi.fn(async () => null), setSecureItem: vi.fn(), deleteSecureItem: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  native.start.mockResolvedValue(undefined);
  native.stop.mockResolvedValue(undefined);
  native.push.mockImplementation(async (_key: string, audio: string) => JSON.stringify(audio
    ? [{ type: 'partial', open: [{ text: '你' }], tail: [{ text: '好', join: true }] }]
    : [{ type: 'commit', words: [{ text: '你' }, { text: '好。', join: true }] }]));
});

it('starts dictation without a voice endpoint, a cloud ticket, a cloud fallback or a refiner', async () => {
  expect(() => createMobileCindyVoiceCredential('device-a')).toThrow();
  prewarmMobileVoiceStart('device-a');
  expect(takePrewarmedMobileVoiceAsr('device-a')).toBeNull();
  const credential = createMobileDictationSource('device-a');
  expect(credential).not.toHaveProperty('proxyApiKey');
  expect(credential.asr.provider).toBe('tinyasr');
  const onLiveTranscript = vi.fn();
  const session = createMobileVoiceControllerSession({
    credential, initialDraft: '', onDraftChanged: vi.fn(), onLiveTranscript,
    connectionProvider: attemptCloud, refinerTargetProvider: attemptCloud,
    warmRefiner: attemptCloud, onCloudTranscriptObserved: attemptCloud,
    startAudio: async ({ onChunk, sampleRate }) => {
      expect(sampleRate).toBe(16_000);
      onChunk({
        pcm16: new Int16Array(8_000).fill(5_000).buffer,
        trace: { capturedAt: 1, convertedAt: 1, chunkIndex: 0, sampleRate: 16_000, durationMs: 500 },
      });
      return async () => undefined;
    },
  });
  await session.start();
  await vi.waitFor(() => expect(native.push).toHaveBeenCalled());
  expect(await session.stop()).toBe('你好。');
  expect(onLiveTranscript).toHaveBeenCalledWith(expect.objectContaining({ settled: '你好。', source: 'local' }));
  expect(native.start).toHaveBeenCalledWith(expect.any(String), 'model', 'vad', 'zh-Hans');
  expect(native.stop).toHaveBeenCalled();
  expect(attemptCloud).not.toHaveBeenCalled();
});

it('stops safely when a selected pack is missing and never starts a network session', async () => {
  native.start.mockRejectedValueOnce(new Error('missing pack'));
  const session = createMobileVoiceControllerSession({
    credential: createMobileDictationSource('device-a'), initialDraft: '', onDraftChanged: vi.fn(),
    connectionProvider: attemptCloud, refinerTargetProvider: attemptCloud, startAudio: async () => async () => {},
  });
  await expect(session.start()).rejects.toThrow();
  expect(attemptCloud).not.toHaveBeenCalled();
  expect(native.stop).toHaveBeenCalled();
});

it('ignores a late partial from a cancelled recording', async () => {
  const events = vi.fn();
  const asr = new TinyAsrProvider({ ...selection, native });
  asr.onEvent(events);
  let complete!: (s: string) => void;
  native.push.mockImplementationOnce(() => new Promise<string>(resolve => { complete = resolve; }));
  await asr.start();
  asr.appendAudio(new Int16Array(160).buffer);
  await Promise.resolve();
  await asr.stop();
  complete('[{"type":"partial","open":[{"text":"late"}]}]');
  await asr.flushAudio();
  expect(events.mock.calls.map(([e]) => e.type)).toEqual(['connected', 'disconnected']);
});

it('preserves streaming word boundaries and resets previews after commits', async () => {
  const asr = new TinyAsrProvider({ ...selection, language: 'en', native });
  const words: string[] = [];
  asr.onEvent(e => { if (e.type === 'partial' || e.type === 'stable') words.push(e.text); });
  native.push.mockResolvedValueOnce('[{"type":"partial","open":[{"text":"Open"}],"tail":[{"text":"Mo","join":true}]}]')
    .mockResolvedValueOnce('[{"type":"commit","words":[{"text":"OpenMo"}]},{"type":"partial","open":[{"text":"is"}]}]')
    .mockResolvedValueOnce('[{"type":"commit","words":[{"text":"is"},{"text":"ready."}]}]');
  await asr.start();
  asr.appendAudio(new Int16Array(160).buffer);
  asr.appendAudio(new Int16Array(320).buffer);
  await asr.flushAudio();
  await asr.stop();
  expect(words).toEqual(['OpenMo', 'OpenMo is', 'OpenMo is ready.', 'OpenMo is ready.']);
});
