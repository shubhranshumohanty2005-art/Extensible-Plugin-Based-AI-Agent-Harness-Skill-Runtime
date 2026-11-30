import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { HarnessStore, PublicApiKeyRecord, UserRole } from '@agent-harness/store';
import { createFirebaseAdminVerifier, readFirebaseConfigFromEnv } from './firebase.js';
import {
  AuthConfigurationError,
  ForbiddenError,
  UnauthorizedError,
  type Actor,
  type AuthServiceConfig,
  type DecodedFirebaseToken,
  type FirebaseAuthVerifier,
} from './types.js';

const VALID_ROLES = new Set<UserRole>(['admin', 'user', 'viewer']);

interface CachedTokenEntry {
  actor: Actor;
  expiresAt: number;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function parseValidRole(value: unknown): UserRole | null {
  if (typeof value === 'string' && VALID_ROLES.has(value as UserRole)) {
    return value as UserRole;
  }
  return null;
}

export class AuthService {
  private readonly store: HarnessStore;
  private readonly config: AuthServiceConfig;
  private readonly verifier: FirebaseAuthVerifier | null;
  private readonly tokenCache = new Map<string, CachedTokenEntry>();
  private readonly tokenCacheTtlMs: number;

  constructor(store: HarnessStore, config: AuthServiceConfig) {
    this.store = store;
    this.config = config;
    this.tokenCacheTtlMs = config.tokenCacheTtlMs ?? 30_000;

    if (config.authDisabled) {
      if (config.host !== '127.0.0.1') {
        throw new AuthConfigurationError(
          `REFUSING TO START: AUTH_DISABLED=true is strictly restricted to host 127.0.0.1 (got "${config.host}").`
        );
      }
      console.warn(
        '\n[SECURITY WARNING] AUTH_DISABLED=true on 127.0.0.1. Requests bypass Firebase authentication as local-dev-admin. NEVER use in production.\n'
      );
      this.verifier = config.verifier ?? null;
      this.store.upsertUser({
        uid: 'local-dev-admin',
        email: 'dev@localhost',
        role: 'admin',
      });
    } else {
      this.verifier =
        config.verifier ?? createFirebaseAdminVerifier(config.firebase ?? readFirebaseConfigFromEnv());
    }
  }

  get isAuthDisabled(): boolean {
    return this.config.authDisabled;
  }

  getFirebaseVerifier(): FirebaseAuthVerifier | null {
    return this.verifier;
  }

  async authenticateBearer(authorizationHeader: string | undefined, options?: { checkRevoked?: boolean; ip?: string | null }): Promise<Actor> {
    if (this.config.authDisabled && (!authorizationHeader || authorizationHeader.trim() === '')) {
      return {
        uid: 'local-dev-admin',
        email: 'dev@localhost',
        role: 'admin',
        via: 'dev_bypass',
        scopes: ['*'],
      };
    }

    if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
      this.store.appendAuditLog({
        uid: null,
        action: 'auth.failure',
        resource: 'bearer',
        ip: options?.ip ?? null,
        result: 'denied',
        details: { reason: 'missing_bearer_header' },
      });
      throw new UnauthorizedError('missing_bearer_header');
    }

    const token = authorizationHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedError('empty_token');
    }

    if (token.startsWith('hk_')) {
      return this.verifyApiKey(token, options?.ip ?? null);
    }

    return this.verifyFirebaseIdToken(token, options?.checkRevoked ?? false, options?.ip ?? null);
  }

  async verifyFirebaseIdToken(token: string, checkRevoked = false, ip: string | null = null): Promise<Actor> {
    if (!this.verifier) {
      throw new UnauthorizedError('firebase_verifier_unavailable');
    }

    const tokenHash = sha256Hex(token);
    const now = Date.now();

    if (!checkRevoked) {
      const cached = this.tokenCache.get(tokenHash);
      if (cached && cached.expiresAt > now) {
        const user = this.store.getUser(cached.actor.uid);
        if (user?.disabled) {
          this.tokenCache.delete(tokenHash);
          throw new UnauthorizedError('user_disabled');
        }
        return cached.actor;
      }
      if (cached) {
        this.tokenCache.delete(tokenHash);
      }
    }

    let decoded: DecodedFirebaseToken;
    try {
      decoded = await this.verifier.verifyIdToken(token, checkRevoked);
    } catch (err) {
      this.store.appendAuditLog({
        uid: null,
        action: 'auth.failure',
        resource: 'firebase_id_token',
        ip,
        result: 'denied',
        details: { reason: err instanceof Error ? err.message : 'verify_failed' },
      });
      throw new UnauthorizedError('invalid_firebase_token');
    }

    if (typeof decoded.exp === 'number' && decoded.exp * 1000 <= now) {
      this.store.appendAuditLog({
        uid: decoded.uid,
        action: 'auth.failure',
        resource: 'firebase_id_token',
        ip,
        result: 'denied',
        details: { reason: 'token_expired' },
      });
      throw new UnauthorizedError('token_expired');
    }

    if (this.config.requireEmailVerified && decoded.email_verified !== true) {
      this.store.appendAuditLog({
        uid: decoded.uid,
        action: 'auth.failure',
        resource: 'firebase_id_token',
        ip,
        result: 'denied',
        details: { reason: 'email_not_verified' },
      });
      throw new UnauthorizedError('email_not_verified');
    }

    const existingUser = this.store.getUser(decoded.uid);
    if (existingUser?.disabled) {
      this.store.appendAuditLog({
        uid: decoded.uid,
        action: 'auth.failure',
        resource: 'firebase_id_token',
        ip,
        result: 'denied',
        details: { reason: 'user_disabled' },
      });
      throw new UnauthorizedError('user_disabled');
    }

    let role: UserRole;
    const claimRole = parseValidRole(decoded.role);
    const bootstrapEmail = this.config.bootstrapAdminEmail?.toLowerCase();
    const tokenEmail = decoded.email?.toLowerCase();

    if (bootstrapEmail && tokenEmail && tokenEmail === bootstrapEmail) {
      role = 'admin';
      if (claimRole !== 'admin') {
        try {
          await this.verifier.setCustomUserClaims(decoded.uid, { role: 'admin' });
        } catch {
          // Best-effort claim persistence; DB still stores admin role
        }
      }
    } else if (claimRole) {
      role = claimRole;
    } else {
      role = this.config.allowSelfServe ? 'user' : 'viewer';
    }

    const upserted = this.store.upsertUser({
      uid: decoded.uid,
      email: decoded.email ?? null,
      role,
    });

    const actor: Actor = {
      uid: upserted.uid,
      email: upserted.email,
      role: upserted.role,
      via: 'firebase',
    };

    if (!checkRevoked) {
      const tokenExpMs = typeof decoded.exp === 'number' ? decoded.exp * 1000 : now + this.tokenCacheTtlMs;
      const cacheUntil = Math.min(now + this.tokenCacheTtlMs, tokenExpMs);
      if (cacheUntil > now) {
        this.tokenCache.set(tokenHash, { actor, expiresAt: cacheUntil });
      }
    }

    return actor;
  }

  createApiKey(
    actor: Actor,
    input: { name: string; scopes?: string[]; expiresInDays?: number; ip?: string | null }
  ): { apiKey: string; record: PublicApiKeyRecord } {
    if (actor.via !== 'firebase' && !(this.config.authDisabled && actor.via === 'dev_bypass')) {
      throw new ForbiddenError('Creating an API key requires authentication with a Firebase ID token.');
    }

    const prefix = randomBytes(4).toString('hex');
    const secret = randomBytes(24).toString('base64url');
    const fullKey = `hk_${prefix}_${secret}`;
    const keyHash = sha256Hex(fullKey);
    const expiresAt =
      input.expiresInDays && input.expiresInDays > 0
        ? Date.now() + input.expiresInDays * 86_400_000
        : null;
    const scopes = input.scopes && input.scopes.length > 0 ? input.scopes : ['*'];

    const record = this.store.createApiKeyRecord({
      uid: actor.uid,
      name: input.name,
      keyHash,
      prefix,
      scopes,
      expiresAt,
    });

    this.store.appendAuditLog({
      uid: actor.uid,
      action: 'api_key.create',
      resource: `api_key:${record.id}`,
      ip: input.ip ?? null,
      result: 'allowed',
      details: { name: input.name, prefix, scopes },
    });

    return { apiKey: fullKey, record };
  }

  verifyApiKey(token: string, ip: string | null = null): Actor {
    const parts = token.split('_');
    if (parts.length < 3 || parts[0] !== 'hk' || !parts[1]) {
      this.store.appendAuditLog({
        uid: null,
        action: 'auth.failure',
        resource: 'api_key',
        ip,
        result: 'denied',
        details: { reason: 'malformed_api_key' },
      });
      throw new UnauthorizedError('malformed_api_key');
    }

    const prefix = parts[1];
    const record = this.store.getApiKeyByPrefix(prefix);
    if (!record) {
      this.store.appendAuditLog({
        uid: null,
        action: 'auth.failure',
        resource: `api_key_prefix:${prefix}`,
        ip,
        result: 'denied',
        details: { reason: 'unknown_prefix' },
      });
      throw new UnauthorizedError('invalid_api_key');
    }

    const expectedBuf = Buffer.from(record.keyHash, 'hex');
    const actualBuf = Buffer.from(sha256Hex(token), 'hex');
    if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
      this.store.appendAuditLog({
        uid: record.uid,
        action: 'auth.failure',
        resource: `api_key:${record.id}`,
        ip,
        result: 'denied',
        details: { reason: 'hash_mismatch' },
      });
      throw new UnauthorizedError('invalid_api_key');
    }

    if (record.revokedAt !== null) {
      this.store.appendAuditLog({
        uid: record.uid,
        action: 'auth.failure',
        resource: `api_key:${record.id}`,
        ip,
        result: 'denied',
        details: { reason: 'key_revoked' },
      });
      throw new UnauthorizedError('key_revoked');
    }

    if (record.expiresAt !== null && record.expiresAt <= Date.now()) {
      this.store.appendAuditLog({
        uid: record.uid,
        action: 'auth.failure',
        resource: `api_key:${record.id}`,
        ip,
        result: 'denied',
        details: { reason: 'key_expired' },
      });
      throw new UnauthorizedError('key_expired');
    }

    const user = this.store.getUser(record.uid);
    if (!user || user.disabled) {
      this.store.appendAuditLog({
        uid: record.uid,
        action: 'auth.failure',
        resource: `api_key:${record.id}`,
        ip,
        result: 'denied',
        details: { reason: 'user_disabled_or_missing' },
      });
      throw new UnauthorizedError('user_disabled');
    }

    this.store.touchApiKeyUsage(record.id);

    return {
      uid: user.uid,
      email: user.email,
      role: user.role,
      via: 'api_key',
      scopes: record.scopes,
    };
  }

  revokeApiKey(id: string, actor: Actor, ip: string | null = null): boolean {
    const ownerFilter = actor.role === 'admin' ? undefined : actor.uid;
    const revoked = this.store.revokeApiKey(id, ownerFilter);
    if (revoked) {
      this.store.appendAuditLog({
        uid: actor.uid,
        action: 'api_key.revoke',
        resource: `api_key:${id}`,
        ip,
        result: 'allowed',
      });
    }
    return revoked;
  }

  async setUserRole(
    targetUid: string,
    role: UserRole,
    adminActor: Actor,
    ip: string | null = null
  ): Promise<void> {
    if (this.verifier) {
      await this.verifier.setCustomUserClaims(targetUid, { role });
      await this.verifier.revokeRefreshTokens(targetUid);
    }
    const existing = this.store.getUser(targetUid);
    if (existing) {
      this.store.updateUserRole(targetUid, role);
    } else {
      this.store.upsertUser({ uid: targetUid, role });
    }
    this.invalidateCacheForUid(targetUid);
    this.store.appendAuditLog({
      uid: adminActor.uid,
      action: 'user.role_change',
      resource: `user:${targetUid}`,
      ip,
      result: 'allowed',
      details: { role },
    });
  }

  async setUserDisabled(
    targetUid: string,
    disabled: boolean,
    adminActor: Actor,
    ip: string | null = null
  ): Promise<void> {
    if (this.verifier) {
      await this.verifier.updateUser(targetUid, { disabled });
      if (disabled) {
        await this.verifier.revokeRefreshTokens(targetUid);
      }
    }
    this.store.setUserDisabled(targetUid, disabled);
    this.invalidateCacheForUid(targetUid);
    this.store.appendAuditLog({
      uid: adminActor.uid,
      action: disabled ? 'user.disable' : 'user.enable',
      resource: `user:${targetUid}`,
      ip,
      result: 'allowed',
    });
  }

  invalidateCacheForUid(uid: string): void {
    for (const [hash, entry] of this.tokenCache.entries()) {
      if (entry.actor.uid === uid) {
        this.tokenCache.delete(hash);
      }
    }
  }
}

export function hasScopes(actor: Actor, requiredScopes: string[]): boolean {
  if (actor.via !== 'api_key') return true;
  const scopes = actor.scopes ?? [];
  if (scopes.includes('*')) return true;
  return requiredScopes.every((s) => scopes.includes(s));
}
