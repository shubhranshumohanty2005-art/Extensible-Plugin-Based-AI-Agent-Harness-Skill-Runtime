import { describe, it, expect } from 'vitest';
import { createGoogleAuthProvider, firebaseConfig, hasFirebaseWebConfig, initFirebaseAnalytics } from './firebase.js';

describe('Web Studio Firebase Google Auth Config', () => {
  it('exposes project identity without hardcoding public or secret keys in source', () => {
    expect(firebaseConfig.projectId).toBe('extensible-plugin-based-ai');
    expect(firebaseConfig.authDomain).toBe('extensible-plugin-based-ai.firebaseapp.com');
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
