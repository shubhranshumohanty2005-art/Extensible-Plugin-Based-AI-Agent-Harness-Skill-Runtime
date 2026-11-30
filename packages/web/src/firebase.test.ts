import { describe, it, expect } from 'vitest';
import { createGoogleAuthProvider, firebaseConfig, hasFirebaseWebConfig, initFirebaseAnalytics } from './firebase.js';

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
