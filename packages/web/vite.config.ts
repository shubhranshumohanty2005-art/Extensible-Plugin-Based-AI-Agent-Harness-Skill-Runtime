import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const rootPkg = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
) as { version?: string };

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '../..', '');
  const apiHost = env.HOST?.trim() && env.HOST !== '0.0.0.0' ? env.HOST.trim() : '127.0.0.1';
  const apiPort = env.PORT?.trim() || '3100';
  const vitePort = Number.parseInt(env.VITE_PORT?.trim() || '5173', 10) || 5173;
  const apiTarget = `http://${apiHost}:${apiPort}`;

  return {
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
      port: vitePort,
      strictPort: true,
      fs: {
        allow: ['../..'],
      },
      proxy: {
        '/health': apiTarget,
        '/auth': apiTarget,
        '/admin': apiTarget,
        '/sessions': apiTarget,
        '/plugins': apiTarget,
        '/skills': apiTarget,
        '/providers': apiTarget,
        '/config': apiTarget,
      },
    },
  };
});
