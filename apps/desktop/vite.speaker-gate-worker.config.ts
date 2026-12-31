import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'openmo-local-asr',
    generateBundle(_, bundle) {
      if (!Object.values(bundle).some(chunk => chunk.type === 'chunk' && chunk.facadeModuleId?.endsWith('localAsrWorker.ts'))) return;
      this.emitFile({
        type: 'asset', fileName: 'tinyasr.wasm',
        source: readFileSync(new URL('./src/main/voice-input/local-asr/tinyasr/tinyasr.wasm', import.meta.url)),
      });
    },
  }],
  resolve: {
    conditions: ['node'],
    mainFields: ['module', 'jsnext:main', 'jsnext'],
  },
  build: {
    rollupOptions: {
      external: ['sherpa-onnx-node'],
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
