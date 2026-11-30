import type { UserRole } from '@agent-harness/store';

export interface Actor {
  uid: string;
  email: string | null;
  role: UserRole;
  via: 'firebase' | 'api_key' | 'dev_bypass';
  scopes?: string[];
}

export interface DecodedFirebaseToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  role?: unknown;
  exp?: number;
  aud?: string;
  iss?: string;
  [key: string]: unknown;
}

export interface FirebaseUserInfo {
  uid: string;
  email?: string;
  disabled?: boolean;
  customClaims?: Record<string, unknown>;
}

export interface FirebaseAuthVerifier {
  verifyIdToken(token: string, checkRevoked?: boolean): Promise<DecodedFirebaseToken>;
  setCustomUserClaims(uid: string, claims: Record<string, unknown> | null): Promise<void>;
  revokeRefreshTokens(uid: string): Promise<void>;
  updateUser(uid: string, props: { disabled?: boolean }): Promise<void>;
  getUser(uid: string): Promise<FirebaseUserInfo>;
  getUserByEmail(email: string): Promise<FirebaseUserInfo>;
}

export interface FirebaseConfig {
  projectId?: string;
  clientEmail?: string;
  privateKey?: string;
  googleApplicationCredentials?: string;
  authEmulatorHost?: string;
}

export interface AuthServiceConfig {
  authDisabled: boolean;
  host: string;
  requireEmailVerified: boolean;
  allowSelfServe: boolean;
  bootstrapAdminEmail?: string;
  tokenCacheTtlMs?: number;
  firebase?: FirebaseConfig;
  verifier?: FirebaseAuthVerifier;
}

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigurationError';
  }
}

export class UnauthorizedError extends Error {
  readonly internalReason: string;

  constructor(internalReason: string, publicMessage: string = 'Unauthorized') {
    super(publicMessage);
    this.name = 'UnauthorizedError';
    this.internalReason = internalReason;
  }
}

export class ForbiddenError extends Error {
  constructor(message: string = 'Forbidden') {
    super(message);
    this.name = 'ForbiddenError';
  }
}
