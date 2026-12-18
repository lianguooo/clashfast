import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'node:path';
export default defineConfig({
  root: 'apps/extension',
  plugins: [vue()],
  base: './',
  build: {
    outDir: '../../dist/extension',
    emptyOutDir: true,
    target: 'chrome120',
    rollupOptions: {
      input: Object.fromEntries(
        ['popup.html', 'options.html', 'worker.ts'].map((f) => [
          f.split('.')[0],
          resolve('apps/extension', f==='worker.ts'?'companion.ts':f),
        ]),
      ),
      output: { entryFileNames: '[name].js' },
    },
  },
});
