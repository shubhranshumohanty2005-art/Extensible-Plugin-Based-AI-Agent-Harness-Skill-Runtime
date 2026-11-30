import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { HarnessStore } from '@agent-harness/store';
import { AuthService } from './service.js';
import { AuthConfigurationError, UnauthorizedError, ForbiddenError, type DecodedFirebaseToken, type FirebaseAuthVerifier } from './types.js';

function createMockVerifier(tokens: Record<string, DecodedFirebaseToken | Error>): FirebaseAuthVerifier {
  return {
    async verifyIdToken(token: string, checkRevoked?: boolean): Promise<DecodedFirebaseToken> {
      const entry = tokens[token];
      if (!entry) throw new Error('Token not found');
      if (entry instanceof Error) throw entry;
      if (checkRevoked && entry.revoked) throw new Error('Token revoked');
      return entry;
    },
    setCustomUserClaims: vi.fn(async () => {}),
    revokeRefreshTokens: vi.fn(async () => {}),
    updateUser: vi.fn(async () => {}),
    getUser: vi.fn(async (uid: string) => ({ uid })),
    getUserByEmail: vi.fn(async (email: string) => ({ uid: 'u1', email })),
  };
}

describe('AuthService', () => {
  let store: HarnessStore;

  beforeEach(() => {
    store = new HarnessStore(':memory:');
  });

  afterEach(() => {
    store.close();
  });

  it('refuses AUTH_DISABLED=true on non-loopback host', () => {
    expect(
      () =>
        new AuthService(store, {
          authDisabled: true,
          host: '0.0.0.0',
          requireEmailVerified: true,
          allowSelfServe: false,
        })
    ).toThrow(AuthConfigurationError);
  });

  it('allows AUTH_DISABLED=true only on 127.0.0.1 and creates local dev admin', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const auth = new AuthService(store, {
      authDisabled: true,
      host: '127.0.0.1',
      requireEmailVerified: true,
      allowSelfServe: false,
    });
    const actor = await auth.authenticateBearer(undefined);
    expect(actor.uid).toBe('local-dev-admin');
    expect(actor.role).toBe('admin');
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('verifies Firebase ID tokens, defaults missing role to viewer, and rejects unverified email & expired tokens', async () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const pastExp = Math.floor(Date.now() / 1000) - 60;
    const verifier = createMockVerifier({
      'valid-no-role': { uid: 'u-viewer', email: 'v@example.com', email_verified: true, exp: futureExp },
      'valid-admin': { uid: 'u-admin', email: 'a@example.com', email_verified: true, role: 'admin', exp: futureExp },
      'unverified': { uid: 'u-unv', email: 'u@example.com', email_verified: false, exp: futureExp },
      'expired': { uid: 'u-exp', email: 'e@example.com', email_verified: true, exp: pastExp },
      'bootstrap': { uid: 'u-boot', email: 'boss@example.com', email_verified: true, exp: futureExp },
    });

    const auth = new AuthService(store, {
      authDisabled: false,
      host: '127.0.0.1',
      requireEmailVerified: true,
      allowSelfServe: false,
      bootstrapAdminEmail: 'boss@example.com',
      verifier,
    });

    const viewer = await auth.authenticateBearer('Bearer valid-no-role');
    expect(viewer.role).toBe('viewer');
    expect(viewer.via).toBe('firebase');

    const admin = await auth.authenticateBearer('Bearer valid-admin');
    expect(admin.role).toBe('admin');

    const boot = await auth.authenticateBearer('Bearer bootstrap');
    expect(boot.role).toBe('admin');
    expect(verifier.setCustomUserClaims).toHaveBeenCalledWith('u-boot', { role: 'admin' });

    await expect(auth.authenticateBearer('Bearer unverified')).rejects.toThrow(UnauthorizedError);
    await expect(auth.authenticateBearer('Bearer expired')).rejects.toThrow(UnauthorizedError);
    await expect(auth.authenticateBearer('Bearer invalid')).rejects.toThrow(UnauthorizedError);
  });

  it('creates, verifies, expires, and revokes harness API keys', async () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const verifier = createMockVerifier({
      'user-tok': { uid: 'u-1', email: 'u1@example.com', email_verified: true, role: 'user', exp: futureExp },
    });

    const auth = new AuthService(store, {
      authDisabled: false,
      host: '127.0.0.1',
      requireEmailVerified: true,
      allowSelfServe: false,
      verifier,
    });

    const fbActor = await auth.authenticateBearer('Bearer user-tok');
    const { apiKey, record } = auth.createApiKey(fbActor, { name: 'cli', scopes: ['sessions:read'] });
    expect(apiKey.startsWith('hk_')).toBe(true);
    expect(record.prefix).toBeTruthy();

    const keyActor = await auth.authenticateBearer(`Bearer ${apiKey}`);
    expect(keyActor.uid).toBe('u-1');
    expect(keyActor.via).toBe('api_key');
    expect(keyActor.scopes).toEqual(['sessions:read']);

    // Cannot create an API key using an API key
    expect(() => auth.createApiKey(keyActor, { name: 'nested' })).toThrow(ForbiddenError);

    // Revocation stops access immediately
    expect(auth.revokeApiKey(record.id, fbActor)).toBe(true);
    await expect(auth.authenticateBearer(`Bearer ${apiKey}`)).rejects.toThrow(UnauthorizedError);
  });
});
