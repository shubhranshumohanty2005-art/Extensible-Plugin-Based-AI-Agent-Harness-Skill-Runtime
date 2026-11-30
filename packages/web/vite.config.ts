import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const rootPkg = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
) as { version?: string };

export default defineConfig({
  plugins: [react()],
  envDir: '../..',
  base: '/',
  define: {
    __APP_VERSION__: JSON.stringify(rootPkg.version ?? '1.0.0'),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: {
      allow: ['../..'],
    },
    proxy: {
      '/health': 'http://127.0.0.1:3100',
      '/auth': 'http://127.0.0.1:3100',
      '/admin': 'http://127.0.0.1:3100',
      '/sessions': 'http://127.0.0.1:3100',
      '/plugins': 'http://127.0.0.1:3100',
      '/skills': 'http://127.0.0.1:3100',
      '/providers': 'http://127.0.0.1:3100',
    },
  },
});
