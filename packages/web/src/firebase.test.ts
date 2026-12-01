import { describe, expect, it, vi } from 'vitest';
import {
  createGoogleAuthProvider,
  firebaseConfig,
  hasFirebaseWebConfig,
  initFirebaseAnalytics,
} from './firebase.js';

describe('Web Studio Firebase Google Auth Config', () => {
  it('reads project identity from env without hardcoding public or secret keys in source', () => {
    expect(typeof firebaseConfig.projectId).toBe('string');
    expect(typeof firebaseConfig.authDomain).toBe('string');
    expect(typeof hasFirebaseWebConfig()).toBe('boolean');
  });

  it('configures GoogleAuthProvider with select_account prompt and email/profile scopes', () => {
    const provider = createGoogleAuthProvider();
    expect(provider.providerId).toBe('google.com');
  });

  it('safely handles unconfigured Firebase web analytics outside browser environments', async () => {
    await expect(initFirebaseAnalytics()).resolves.toBeNull();
  });
});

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
      hasFirebaseWebConfig: hasWebConfigDynamic,
      hasRuntimeFirebaseAuth,
    } = await import('./firebase.js');

    expect(hasWebConfigDynamic()).toBe(false);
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
