import type { ProviderPreset, ProviderPresetRuntime } from '@cindy/model-providers';

export const OPENMO_PRESET_ID = 'openmo';
export const OPENMO_ANTHROPIC_PRESET_ID = 'openmo-anthropic';
export const OPENMO_ORIGIN = 'https://openmo.dev';
export const OPENMO_USAGE_URL = `${OPENMO_ORIGIN}/key-usage`;
export const OPENMO_SUPPORT_URL = `${OPENMO_ORIGIN}/support`;
export const OPENMO_TICKETS_URL = `${OPENMO_ORIGIN}/tickets`;
export const OPENMO_DOCS_URL = `${OPENMO_ORIGIN}/docs`;

function runtime(wireProtocol: 'openai-responses' | 'anthropic-messages'): ProviderPresetRuntime {
  return {
    baseUrl: wireProtocol === 'openai-responses' ? `${OPENMO_ORIGIN}/v1` : OPENMO_ORIGIN,
    modelsUrl: `${OPENMO_ORIGIN}/v1/models`,
    wireProtocol,
    models: [],
  };
}

export function withOpenMoPresets(presets: readonly ProviderPreset[] = []): ProviderPreset[] {
  return [
    {
      id: OPENMO_PRESET_ID,
      name: 'OpenMo',
      authMethod: 'apiKey',
      docsUrl: `${OPENMO_ORIGIN}/guides/codex`,
      runtimes: {
        codex: runtime('openai-responses'),
        'claude-code': runtime('openai-responses'),
        pi: runtime('openai-responses'),
      },
    },
    {
      id: OPENMO_ANTHROPIC_PRESET_ID,
      name: 'OpenMo · Claude',
      authMethod: 'apiKey',
      docsUrl: `${OPENMO_ORIGIN}/guides/claude-code`,
      runtimes: {
        'claude-code': runtime('anthropic-messages'),
        pi: runtime('anthropic-messages'),
      },
    },
    ...presets.filter(p => p.id !== OPENMO_PRESET_ID && p.id !== OPENMO_ANTHROPIC_PRESET_ID),
  ];
}
