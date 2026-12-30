import { createRequire } from 'node:module';
import { build as buildCapture } from 'vite';
import { build as buildApp } from 'vite-main-dev';

const require = createRequire(import.meta.url);
const ViteConfig = require('@electron-forge/plugin-vite/dist/ViteConfig.js').default;
const renderer = JSON.parse(process.argv[2]);
const generator = new ViteConfig({ renderer }, process.cwd(), true);
for (const target of renderer) {
  const config = await generator.resolveConfig(target, 'renderer');
  const options = { ...config, configFile: false, logLevel: 'error' };
  if (target.name === 'main_window') {
    await buildApp({
      ...options,
      build: { ...config.build, reportCompressedSize: false, target: 'chrome140' },
      json: { stringify: true },
    });
  } else {
    await buildCapture(options);
  }
  console.log(`[OpenMo] Renderer built: ${target.name}`);
}
