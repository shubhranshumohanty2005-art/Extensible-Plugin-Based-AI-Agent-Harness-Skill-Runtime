import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import {
  browserPopupRedirectResolver,
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type Unsubscribe,
  type User,
} from 'firebase/auth';

const viteEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};

const envProjectId = viteEnv.VITE_FIREBASE_PROJECT_ID?.trim() || '';

export const firebaseConfig = {
  apiKey: viteEnv.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain:
    viteEnv.VITE_FIREBASE_AUTH_DOMAIN?.trim() ||
    (envProjectId ? `${envProjectId}.firebaseapp.com` : ''),
  projectId: envProjectId,
  storageBucket:
    viteEnv.VITE_FIREBASE_STORAGE_BUCKET?.trim() ||
    (envProjectId ? `${envProjectId}.firebasestorage.app` : ''),
  messagingSenderId: viteEnv.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
  appId: viteEnv.VITE_FIREBASE_APP_ID?.trim() || '',
  measurementId: viteEnv.VITE_FIREBASE_MEASUREMENT_ID?.trim() || '',
} as const;

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let emulatorConnected = false;
let runtimeEmulatorHost: string | null = null;
let runtimeProjectId: string | null = null;

export function hasFirebaseWebConfig(): boolean {
  return Boolean(firebaseConfig.apiKey && firebaseConfig.appId);
}

export function hasRuntimeFirebaseAuth(): boolean {
  return hasFirebaseWebConfig() || Boolean(runtimeEmulatorHost || viteEnv.VITE_FIREBASE_AUTH_EMULATOR_HOST);
}

export function configureRuntimeAuthEmulator(
  emulatorHost?: string | null,
  projectId?: string | null
): void {
  const nextHost = emulatorHost?.trim() || null;
  if (nextHost && nextHost !== runtimeEmulatorHost) {
    runtimeEmulatorHost = nextHost;
    runtimeProjectId = projectId?.trim() || null;
    if (typeof window !== 'undefined' && hasRuntimeFirebaseAuth()) {
      getFirebaseAuth();
    }
  } else if (projectId?.trim()) {
    runtimeProjectId = projectId.trim();
  }
}

export function getFirebaseApp(): FirebaseApp {
  if (cachedApp) return cachedApp;
  const existing = getApps();
  if (existing.length > 0 && existing[0]) {
    cachedApp = existing[0];
    return cachedApp;
  }
  const resolvedProjectId = runtimeProjectId || firebaseConfig.projectId || 'demo-agent-harness';
  const isEmulator = Boolean(runtimeEmulatorHost || viteEnv.VITE_FIREBASE_AUTH_EMULATOR_HOST?.trim());
  const effectiveConfig = isEmulator
    ? {
        ...firebaseConfig,
        apiKey: firebaseConfig.apiKey || 'emulator-fake-api-key',
        authDomain: firebaseConfig.authDomain || `${resolvedProjectId}.firebaseapp.com`,
        appId: firebaseConfig.appId || '1:0:web:emulator',
        projectId: resolvedProjectId,
      }
    : firebaseConfig;
  cachedApp = initializeApp(effectiveConfig);
  return cachedApp;
}

export async function initFirebaseAnalytics(): Promise<Analytics | null> {
  if (typeof window === 'undefined' || !hasFirebaseWebConfig() || !firebaseConfig.measurementId) {
    return null;
  }
  try {
    const supported = await isSupported();
    if (!supported) return null;
    return getAnalytics(getFirebaseApp());
  } catch {
    return null;
  }
}

export function getFirebaseAuth(): Auth {
  const host = runtimeEmulatorHost || viteEnv.VITE_FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (cachedAuth) {
    if (host && !emulatorConnected) {
      connectAuthEmulator(cachedAuth, `http://${host}`, { disableWarnings: true });
      emulatorConnected = true;
    }
    return cachedAuth;
  }
  const app = getFirebaseApp();
  let auth: Auth;
  try {
    auth = initializeAuth(app, {
      persistence: browserSessionPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    auth = getAuth(app);
  }
  if (host && !emulatorConnected) {
    connectAuthEmulator(auth, `http://${host}`, { disableWarnings: true });
    emulatorConnected = true;
  }
  cachedAuth = auth;
  return auth;
}

export function createGoogleAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export async function signInWithGoogle(options?: {
  onPopupBlocked?: () => void;
}): Promise<User | null> {
  if (!hasRuntimeFirebaseAuth()) {
    throw new Error(
      'Firebase web client keys are not configured. Set VITE_FIREBASE_API_KEY and VITE_FIREBASE_APP_ID in .env before signing in with Google.'
    );
  }
  const auth = getFirebaseAuth();
  const provider = createGoogleAuthProvider();
  try {
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      options?.onPopupBlocked?.();
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

export async function resolveGoogleRedirectResult(): Promise<User | null> {
  if (!hasRuntimeFirebaseAuth()) return null;
  try {
    const res = await getRedirectResult(getFirebaseAuth());
    return res?.user ?? null;
  } catch {
    return null;
  }
}

export async function signOutUser(): Promise<void> {
  if (!hasRuntimeFirebaseAuth()) return;
  await signOut(getFirebaseAuth());
}

export function watchAuthState(callback: (user: User | null) => void): Unsubscribe {
  if (!hasRuntimeFirebaseAuth()) {
    return () => {};
  }
  return onAuthStateChanged(getFirebaseAuth(), callback);
}
