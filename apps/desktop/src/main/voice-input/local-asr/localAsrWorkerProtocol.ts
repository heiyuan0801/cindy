export type LocalAsrModelSpec = {
  model: string;
  tokens: string;
} | {
  model: string;
  vad: string;
  tinyLanguage: string;
};

export type LocalAsrWorkerRequest =
  | { id: number; op: 'init'; spec: LocalAsrModelSpec; language?: string }
  | { id: number; op: 'transcribe'; samples: Float32Array; sampleRate: number };

export type LocalAsrWorkerResponse =
  | { id: number; ok: true; text?: string }
  | { id: number; ok: false; error: string };

export function localAsrModelSpecKey(spec: LocalAsrModelSpec, language = ''): string {
  if ('tinyLanguage' in spec) return JSON.stringify([spec.model, spec.vad, spec.tinyLanguage]);
  return `${spec.model}|${spec.tokens}|${language}`;
}
