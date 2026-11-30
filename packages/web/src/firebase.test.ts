import { describe, expect, it, vi } from 'vitest';

describe('firebase runtime emulator configuration', () => {
  it('populates apiKey, authDomain, appId, and projectId when build-time VITE_FIREBASE_* are unset', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', '');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', '');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '');
    vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_HOST', '');

    const {
      configureRuntimeAuthEmulator,
      getFirebaseApp,
      hasFirebaseWebConfig,
      hasRuntimeFirebaseAuth,
    } = await import('./firebase.js');

    expect(hasFirebaseWebConfig()).toBe(false);
    expect(hasRuntimeFirebaseAuth()).toBe(false);

    configureRuntimeAuthEmulator('127.0.0.1:9099', 'demo-agent-harness');

    expect(hasRuntimeFirebaseAuth()).toBe(true);
    const app = getFirebaseApp();
    expect(app.options.apiKey).toBe('emulator-fake-api-key');
    expect(app.options.authDomain).toBe('demo-agent-harness.firebaseapp.com');
    expect(app.options.appId).toBe('1:0:web:emulator');
    expect(app.options.projectId).toBe('demo-agent-harness');

    vi.unstubAllEnvs();
  });
});
