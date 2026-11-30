import { existsSync } from 'node:fs';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  AuthConfigurationError,
  type DecodedFirebaseToken,
  type FirebaseAuthVerifier,
  type FirebaseConfig,
  type FirebaseUserInfo,
} from './types.js';

export function readFirebaseConfigFromEnv(env: NodeJS.ProcessEnv = process.env): FirebaseConfig {
  return {
    projectId: env.FIREBASE_PROJECT_ID?.trim() || undefined,
    clientEmail: env.FIREBASE_CLIENT_EMAIL?.trim() || undefined,
    privateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
    googleApplicationCredentials: env.GOOGLE_APPLICATION_CREDENTIALS?.trim() || undefined,
    authEmulatorHost: env.FIREBASE_AUTH_EMULATOR_HOST?.trim() || undefined,
  };
}

export function createFirebaseAdminVerifier(config: FirebaseConfig): FirebaseAuthVerifier {
  const hasExplicitServiceAccount = Boolean(config.projectId && config.clientEmail && config.privateKey);
  const hasAppCredsPath = Boolean(config.googleApplicationCredentials);
  const hasEmulator = Boolean(config.authEmulatorHost);

  if (!hasExplicitServiceAccount && !hasAppCredsPath && !hasEmulator) {
    throw new AuthConfigurationError(
      'Firebase Admin is not configured. Provide FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY, or set GOOGLE_APPLICATION_CREDENTIALS, or set FIREBASE_AUTH_EMULATOR_HOST (or AUTH_DISABLED=true on 127.0.0.1 for local development).'
    );
  }

  if (hasAppCredsPath && config.googleApplicationCredentials && !existsSync(config.googleApplicationCredentials)) {
    throw new AuthConfigurationError(
      `GOOGLE_APPLICATION_CREDENTIALS file does not exist: ${config.googleApplicationCredentials}`
    );
  }

  if (hasEmulator && config.authEmulatorHost && !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = config.authEmulatorHost;
  }

  let app: App;
  const existing = getApps();
  if (existing.length > 0 && existing[0]) {
    app = existing[0];
  } else if (hasExplicitServiceAccount && config.projectId && config.clientEmail && config.privateKey) {
    app = initializeApp({
      credential: cert({
        projectId: config.projectId,
        clientEmail: config.clientEmail,
        privateKey: config.privateKey,
      }),
      projectId: config.projectId,
    });
  } else if (config.projectId) {
    app = initializeApp({ projectId: config.projectId });
  } else {
    app = initializeApp();
  }

  const auth = getAuth(app);

  return {
    async verifyIdToken(token: string, checkRevoked = false): Promise<DecodedFirebaseToken> {
      const decoded = await auth.verifyIdToken(token, checkRevoked);
      return {
        ...decoded,
        uid: decoded.uid,
        email: decoded.email,
        email_verified: decoded.email_verified,
        role: decoded.role,
        exp: decoded.exp,
        aud: decoded.aud,
        iss: decoded.iss,
      };
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown> | null): Promise<void> {
      await auth.setCustomUserClaims(uid, claims);
    },
    async revokeRefreshTokens(uid: string): Promise<void> {
      await auth.revokeRefreshTokens(uid);
    },
    async updateUser(uid: string, props: { disabled?: boolean }): Promise<void> {
      await auth.updateUser(uid, props);
    },
    async getUser(uid: string): Promise<FirebaseUserInfo> {
      const u = await auth.getUser(uid);
      return {
        uid: u.uid,
        email: u.email,
        disabled: u.disabled,
        customClaims: u.customClaims,
      };
    },
    async getUserByEmail(email: string): Promise<FirebaseUserInfo> {
      const u = await auth.getUserByEmail(email);
      return {
        uid: u.uid,
        email: u.email,
        disabled: u.disabled,
        customClaims: u.customClaims,
      };
    },
  };
}
