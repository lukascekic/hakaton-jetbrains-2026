// One build for the three pages the server serves. Output goes to dist/web:
//   client/index.html   -> served at /
//   client/check.html   -> served at /check
//   tablet/index.html   -> served at /tablet/
//   operator/index.html -> served at /operator/
//   assets/*            -> served at /assets/*, names carry a content hash
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    assetsDir: 'assets',
    rollupOptions: {
      input: {
        game: resolve('client/index.html'),
        check: resolve('client/check.html'),
        tablet: resolve('tablet/index.html'),
        operator: resolve('operator/index.html'),
      },
    },
  },
});
