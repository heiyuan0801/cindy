import engines from './openmo-engines.json';

declare const __OPENMO_ENGINE_MIRROR__: string | null;

export function pinnedOpenMoEngines(platform: string) {
  if (platform !== 'darwin-arm64' && platform !== 'darwin-x64') return null;
  return structuredClone(engines[platform]);
}

export function openMoMirrorUrl(value?: string): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (!/^https:\/\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\.)*openmo\.dev(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(raw)) {
    throw new Error('OPENMO_ENGINE_MIRROR must be an HTTPS resource directory on openmo.dev');
  }
  return raw.replace(/\/$/, '');
}

export function openMoEngineMirror(platform: string): string | null {
  if (platform !== 'darwin-arm64' && platform !== 'darwin-x64') return null;
  return typeof __OPENMO_ENGINE_MIRROR__ === 'string' ? __OPENMO_ENGINE_MIRROR__ : null;
}
