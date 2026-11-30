import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import {
  connectAuthEmulator,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type Unsubscribe,
  type User,
} from 'firebase/auth';

const viteEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};

export const firebaseConfig = {
  apiKey: viteEnv.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: viteEnv.VITE_FIREBASE_AUTH_DOMAIN?.trim() || 'extensible-plugin-based-ai.firebaseapp.com',
  projectId: viteEnv.VITE_FIREBASE_PROJECT_ID?.trim() || 'extensible-plugin-based-ai',
  storageBucket: viteEnv.VITE_FIREBASE_STORAGE_BUCKET?.trim() || 'extensible-plugin-based-ai.firebasestorage.app',
  messagingSenderId: viteEnv.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '971958392844',
  appId: viteEnv.VITE_FIREBASE_APP_ID?.trim() || '',
  measurementId: viteEnv.VITE_FIREBASE_MEASUREMENT_ID?.trim() || '',
} as const;

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let emulatorConnected = false;

export function hasFirebaseWebConfig(): boolean {
  return Boolean(firebaseConfig.apiKey && firebaseConfig.appId);
}

export function getFirebaseApp(): FirebaseApp {
  if (cachedApp) return cachedApp;
  const existing = getApps();
  cachedApp = existing.length > 0 && existing[0] ? existing[0] : initializeApp(firebaseConfig);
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
  if (cachedAuth) return cachedAuth;
  const auth = getAuth(getFirebaseApp());
  const emulatorHost = viteEnv.VITE_FIREBASE_AUTH_EMULATOR_HOST;
  if (emulatorHost && !emulatorConnected) {
    connectAuthEmulator(auth, `http://${emulatorHost}`, { disableWarnings: true });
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

export async function signInWithGoogle(): Promise<User | null> {
  if (!hasFirebaseWebConfig()) {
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
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

export async function resolveGoogleRedirectResult(): Promise<User | null> {
  if (!hasFirebaseWebConfig()) return null;
  try {
    const res = await getRedirectResult(getFirebaseAuth());
    return res?.user ?? null;
  } catch {
    return null;
  }
}

export async function signOutUser(): Promise<void> {
  if (!hasFirebaseWebConfig()) return;
  await signOut(getFirebaseAuth());
}

export function watchAuthState(callback: (user: User | null) => void): Unsubscribe {
  if (!hasFirebaseWebConfig()) {
    return () => {};
  }
  return onAuthStateChanged(getFirebaseAuth(), callback);
}
