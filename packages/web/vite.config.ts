import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  envDir: '../..',
  base: '/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
    strictPort: true,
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
