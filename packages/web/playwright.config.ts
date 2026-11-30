import { defineConfig } from '@playwright/test';

const configuredChannel = process.env.PW_CHANNEL?.trim();
const resolvedChannel =
  configuredChannel === 'chromium'
    ? undefined
    : configuredChannel || (process.platform === 'win32' ? 'msedge' : undefined);

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    headless: true,
    ...(resolvedChannel ? { channel: resolvedChannel } : {}),
    viewport: { width: 1440, height: 900 },
  },
});
