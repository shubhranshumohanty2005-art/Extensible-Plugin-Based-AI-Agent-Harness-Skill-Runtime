import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  KeyRound,
  Loader2,
  Moon,
  Shield,
  Sun,
} from 'lucide-react';
import { hasRuntimeFirebaseAuth, signInWithGoogle } from '../firebase.js';
import type { AuthConfigResponse } from '../types.js';

export interface LoginProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  authConfig: AuthConfigResponse | null;
  authConfigError: string | null;
  baseUrl: string;
  onChangeBaseUrl: (url: string) => void;
  manualToken: string;
  onChangeManualToken: (tok: string) => void;
  onSubmitToken: () => Promise<void>;
  onGoogleAuthenticated: (user: import('firebase/auth').User | null) => void;
  onDevBypassContinue: () => Promise<void>;
  onBackHome: () => void;
  authError: string | null;
}

function formatModeLabel(mode: AuthConfigResponse['mode'] | undefined): string {
  if (mode === 'dev_bypass') return 'Local Dev Bypass (AUTH_DISABLED=true)';
  if (mode === 'emulator') return 'Firebase Auth Emulator';
  return 'Firebase Authentication (Google)';
}

export function Login({
  theme,
  onToggleTheme,
  authConfig,
  authConfigError,
  baseUrl,
  onChangeBaseUrl,
  manualToken,
  onChangeManualToken,
  onSubmitToken,
  onGoogleAuthenticated,
  onDevBypassContinue,
  onBackHome,
  authError,
}: LoginProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [popupBlockedMsg, setPopupBlockedMsg] = useState<string | null>(null);
  const [unauthorizedDomainMsg, setUnauthorizedDomainMsg] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showRealAuthHelp, setShowRealAuthHelp] = useState(false);

  const isDevBypass = authConfig?.mode === 'dev_bypass';
  const combinedError = localError || authError;
  const isLoopbackIpHost =
    typeof window !== 'undefined' && window.location.hostname === '127.0.0.1';

  const handleSwitchToLocalhost = () => {
    if (typeof window === 'undefined') return;
    window.location.href = window.location.href.replace('://127.0.0.1', '://localhost');
  };

  const handleGoogleClick = async () => {
    setSigningIn(true);
    setLocalError(null);
    setPopupBlockedMsg(null);
    setUnauthorizedDomainMsg(null);
    try {
      const user = await signInWithGoogle({
        onPopupBlocked: () => {
          setPopupBlockedMsg(
            'Sign-in popup was blocked by your browser. Redirecting to Google Sign-In fallback — please allow popups for localhost / 127.0.0.1 if the redirect does not complete.'
          );
        },
      });
      if (user) {
        onGoogleAuthenticated(user);
      }
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      if (code === 'auth/unauthorized-domain' || /unauthorized-domain/i.test(msg)) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this host';
        setUnauthorizedDomainMsg(
          `Domain "${host}" is not authorized in Firebase Console (auth/unauthorized-domain). Either open Studio on http://localhost:${typeof window !== 'undefined' && window.location.port ? window.location.port : '3100'}/#/login (pre-authorized by Firebase) or add "${host}" under Firebase Console → Build → Authentication → Settings → Authorized domains.`
        );
      } else if (code === 'auth/popup-blocked' || /popup[-_ ]?blocked/i.test(msg)) {
        setPopupBlockedMsg(
          'Sign-in popup was blocked by your browser. Allow popups for localhost / 127.0.0.1 in your browser settings and retry.'
        );
      } else {
        setLocalError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    setLocalError(null);
    try {
      await onSubmitToken();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Token authentication failed');
    } finally {
      setSigningIn(false);
    }
  };

  const handleDevBypassClick = async () => {
    setSigningIn(true);
    setLocalError(null);
    try {
      await onDevBypassContinue();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to enter local dev studio');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="login-page" data-testid="login-page">
      <header className="landing-header">
        <div className="landing-container landing-header-inner">
          <a
            href="#/"
            className="brand-wrap brand-link"
            onClick={(e) => {
              e.preventDefault();
              onBackHome();
            }}
            data-testid="login-brand-home"
          >
            <span className="brand-dot" aria-hidden="true" />
            <strong>Agent Harness Studio</strong>
          </a>

          <div className="landing-nav">
            <a
              href="#/"
              className="btn btn-sm btn-ghost"
              onClick={(e) => {
                e.preventDefault();
                onBackHome();
              }}
              data-testid="login-back-home-top"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              Back to home
            </a>
            <button
              type="button"
              className="btn-icon"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title="Toggle theme"
              data-testid="theme-toggle-btn"
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>
      </header>

      <main className="login-main">
        <section className="login-card" aria-labelledby="login-card-title" data-testid="login-card">
          <div className="login-card-head">
            <span className="badge" data-testid="auth-mode-badge">
              <Shield size={12} style={{ marginRight: 5 }} aria-hidden="true" />
              {formatModeLabel(authConfig?.mode)}
            </span>
            {authConfig?.projectId && (
              <span className="muted-sm" data-testid="auth-project-id">
                Project: <code>{authConfig.projectId}</code>
              </span>
            )}
          </div>

          <h1 id="login-card-title">Sign in to DAG Studio</h1>
          <p className="login-subtitle">
            {isDevBypass
              ? 'Server is running on loopback in local development bypass mode.'
              : 'Authenticate with your authorized Google account or harness API token to access your agent sessions.'}
          </p>

          {authConfigError && (
            <div className="alert-banner alert-warn" role="alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>Could not reach server auth config ({authConfigError}). Ensure server is running at {baseUrl}.</span>
            </div>
          )}

          {unauthorizedDomainMsg && (
            <div className="alert-banner alert-error stack" role="alert" data-testid="unauthorized-domain-alert">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <AlertTriangle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{unauthorizedDomainMsg}</span>
              </div>
              {isLoopbackIpHost && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleSwitchToLocalhost}
                  data-testid="switch-localhost-btn"
                >
                  Open via localhost (recommended)
                </button>
              )}
            </div>
          )}

          {popupBlockedMsg && (
            <div className="alert-banner alert-warn" role="alert" data-testid="popup-blocked-alert">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{popupBlockedMsg}</span>
            </div>
          )}

          {combinedError && (
            <div className="alert-banner alert-error" role="alert" data-testid="login-error">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{combinedError}</span>
            </div>
          )}

          {isDevBypass ? (
            <div className="stack" data-testid="dev-bypass-panel">
              <div className="alert-banner alert-warn" role="status">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>
                  <strong>DEV MODE:</strong> authentication is disabled. Local only (<code>127.0.0.1</code>).
                </span>
              </div>

              <button
                type="button"
                className="btn btn-primary login-primary-btn"
                onClick={() => void handleDevBypassClick()}
                disabled={signingIn}
                data-testid="dev-bypass-continue-btn"
              >
                {signingIn ? (
                  <>
                    <Loader2 size={16} className="spin" aria-hidden="true" />
                    Entering Studio...
                  </>
                ) : (
                  'Continue as local admin'
                )}
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowRealAuthHelp((v) => !v)}
                data-testid="use-real-signin-btn"
              >
                Use real sign-in
              </button>

              {showRealAuthHelp && (
                <div className="help-box" data-testid="real-signin-instructions">
                  <p>
                    To enable real Google Sign-In instead of local bypass:
                  </p>
                  <ol>
                    <li>
                      Place your Firebase Admin service account JSON outside git and set{' '}
                      <code>GOOGLE_APPLICATION_CREDENTIALS</code> + <code>FIREBASE_PROJECT_ID</code> in <code>.env</code>.
                    </li>
                    <li>
                      Ensure <code>VITE_FIREBASE_API_KEY</code> and <code>VITE_FIREBASE_APP_ID</code> are set in{' '}
                      <code>.env</code> and set <code>AUTH_DISABLED=false</code>.
                    </li>
                    <li>
                      Run <code>pnpm check:auth</code>, rebuild, and restart the server.
                    </li>
                  </ol>
                </div>
              )}
            </div>
          ) : (
            <div className="stack">
              <button
                type="button"
                className="btn btn-google login-primary-btn"
                onClick={() => void handleGoogleClick()}
                disabled={signingIn}
                data-testid="google-signin-btn"
              >
                {signingIn ? (
                  <>
                    <Loader2 size={16} className="spin" aria-hidden="true" />
                    Signing in with Google...
                  </>
                ) : (
                  'Sign in with Google'
                )}
              </button>

              {!hasRuntimeFirebaseAuth() && authConfig?.mode === 'firebase' && (
                <p className="muted-sm">
                  Web client Firebase keys (<code>VITE_FIREBASE_API_KEY</code> / <code>VITE_FIREBASE_APP_ID</code>) are
                  not configured in this bundle. Configure <code>.env</code> or authenticate with an API key below.
                </p>
              )}

              <details className="dev-details">
                <summary data-testid="dev-auth-toggle">
                  <KeyRound size={12} style={{ marginRight: 5 }} aria-hidden="true" />
                  Token / Emulator / CLI Key Auth
                </summary>
                <form className="stack" style={{ marginTop: 10 }} onSubmit={(e) => void handleTokenSubmit(e)}>
                  <label className="stack">
                    <span className="muted-sm">Server URL</span>
                    <input
                      type="url"
                      value={baseUrl}
                      onChange={(e) => onChangeBaseUrl(e.target.value)}
                      aria-label="Server URL"
                      placeholder="http://127.0.0.1:3100"
                    />
                  </label>
                  <label className="stack">
                    <span className="muted-sm">Bearer ID Token or API Key</span>
                    <input
                      type="password"
                      value={manualToken}
                      onChange={(e) => onChangeManualToken(e.target.value)}
                      aria-label="Bearer token or API key"
                      placeholder="hk_... or Firebase ID token"
                      data-testid="bearer-token-input"
                    />
                  </label>
                  <button
                    type="submit"
                    className="btn btn-sm btn-primary"
                    disabled={signingIn || !manualToken.trim()}
                    data-testid="connect-token-btn"
                  >
                    Connect
                  </button>
                </form>
              </details>
            </div>
          )}

          <div className="login-card-footer">
            <a
              href="#/"
              className="landing-nav-link"
              onClick={(e) => {
                e.preventDefault();
                onBackHome();
              }}
              data-testid="login-back-home"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              Back to home
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
