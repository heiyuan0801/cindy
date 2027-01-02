import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { SPEAKER_MODEL_ASSETS, speakerModelCdnPath } from '../../packages/voice-input-core/src/speakerModels.ts';
import { VOICE_LOCAL_ASR_MODEL_ASSETS, voiceLocalAsrModelCdnPath } from '../../apps/desktop/src/shared/voiceLocalAsr.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');
const json = (file: string) => JSON.parse(read(file));
const pins = json('apps/desktop/src/main/openmo-engines.json');
const codex = json('tools/codex-package/latest.json');
const origins: Record<string, string> = {};
const files = json('apps/desktop/src/main/agent-binaries/openmo-runtime-files.json');
const claude = json('tools/claude/latest.json');
const wallpapers = json('apps/desktop/src/shared/wallpaper-video-manifest.json');
const extra = [
  'OpenMo asset distribution',
  read('NOTICE'),
  read('LICENSE'),
  'SenseVoiceSmall by FunAudioLLM, Alibaba. Source: https://huggingface.co/FunAudioLLM/SenseVoiceSmall',
  'The SenseVoiceSmall ONNX model distributed here is quantized to int8.',
  read('apps/desktop/src/main/voice-input/local-asr/FUNASR-MODEL-LICENSE.txt'),
];
const notices = read('docs/legal/notices/THIRD-PARTY-NOTICES.txt');
for (const prefix of ['3D-Speaker CAM++ zh-en advanced', 'Silero VAD (runtime-downloaded model)', 'OpenAI Codex CLI (runtime-downloaded binary)', 'pi coding agent (runtime-downloaded binary)']) {
  const pos = notices.indexOf('\n' + prefix);
  const end = notices.indexOf('\n' + '-'.repeat(78) + '\n', notices.indexOf('\n' + '-'.repeat(78) + '\n', pos) + 81);
  if (pos === -1 || end < pos) throw new Error('Missing notice: ' + prefix);
  extra.push(notices.slice(pos, end));
}
const assets = [
  ...VOICE_LOCAL_ASR_MODEL_ASSETS.map(a => ({ file: voiceLocalAsrModelCdnPath(a), size: a.bytes, sha256: a.sha256 })),
  ...SPEAKER_MODEL_ASSETS.map(a => ({ file: speakerModelCdnPath(a), size: a.bytes, sha256: a.sha256 })),
];
for (const id of Object.keys(wallpapers)) {
  if (id.startsWith('cindy-')) continue;
  const { image } = wallpapers[id];
  const bytes = readFileSync(resolve(root, 'apps/desktop/src/renderer/assets/wallpapers', id + '.webp'));
  if (bytes.length !== image.bytes || createHash('sha256').update(bytes).digest('hex') !== image.sha256) {
    throw new Error('Unexpected wallpaper: ' + id);
  }
  assets.push({ file: 'wallpapers/' + image.sha256 + '.webp', size: image.bytes, sha256: image.sha256 });
}
const components: Record<string, unknown> = {};
for (const [platform, row] of Object.entries(pins) as [string, typeof pins[string]][]) {
  const source = claude.runtimeAssets[platform];
  if (!source || source.url !== 'https://downloads.claude.ai/' + row.claudeCode.file
    || source.sha256 !== row.claudeCode.sha256 || source.size !== row.claudeCode.size
    || row.claudeCode.version !== claude.version || !files.platforms[platform] || files.version !== row.codexPackage.version) {
    throw new Error('Invalid vendor pin: ' + platform);
  }
  for (const key of ['codex', 'codexPackage', 'pi']) {
    const asset = row[key];
    if (!asset.file.includes('/' + asset.version + '/' + platform + '/')) throw new Error('Invalid archive: ' + key);
    assets.push(asset);
  }
  const official = codex.runtimeAssets[platform];
  if (!platform.startsWith('darwin-')) {
    if (codex.version !== row.codexPackage.version || official.sha256 !== row.codexPackage.sha256
      || official.size !== row.codexPackage.size) throw new Error('Unexpected Codex archive: ' + platform);
    origins[row.codexPackage.file] = official.url;
  }
  components[row.codexPackage.file] = files.platforms[platform];
  row.claudeCode.url = source.url;
}
process.stdout.write(JSON.stringify({ assets, pins, components, origins, notices: extra.join('\n\n') }) + '\n');
