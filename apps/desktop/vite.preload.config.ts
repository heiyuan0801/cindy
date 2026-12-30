import { defineConfig } from 'vite';
import { zodLocaleSideEffectsPlugin } from './zod-locale-side-effects';

export default defineConfig({
  define: { __OPENMO_DESKTOP__: true },
  plugins: [zodLocaleSideEffectsPlugin()],
  build: {
    rollupOptions: {
      onwarn(warning, defaultHandler) {
        if (
          warning.code === 'EVAL' &&
          typeof warning.id === 'string' &&
          warning.id.replace(/\\/g, '/').includes('/gray-matter/lib/engines.js')
        ) {
          return;
        }
        defaultHandler(warning);
      },
    },
  },
});
