import engines from './openmo-engines.json';

declare const __OPENMO_ENGINE_MIRROR__: string | null;

export function pinnedOpenMoEngines(platform: string) {
  if (!Object.hasOwn(engines, platform)) return null;
  return structuredClone(engines[platform as keyof typeof engines]);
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
  if (!Object.hasOwn(engines, platform)) return null;
  return typeof __OPENMO_ENGINE_MIRROR__ === 'string' ? openMoMirrorUrl(__OPENMO_ENGINE_MIRROR__) : null;
}
