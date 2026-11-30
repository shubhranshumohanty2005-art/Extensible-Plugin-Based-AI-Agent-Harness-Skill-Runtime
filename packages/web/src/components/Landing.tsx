import React, { useRef } from 'react';
import {
  ArrowRight,
  BookOpen,
  Cpu,
  GitBranch,
  Layers,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import studioScreenshot from '../../../../docs/screenshots/studio-dag.png';
import type { AuthConfigResponse } from '../types.js';

export interface LandingProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onGoToLogin: () => void;
  authConfig: AuthConfigResponse | null;
}

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';

export function Landing({ theme, onToggleTheme, onGoToLogin, authConfig }: LandingProps) {
  const docsSectionRef = useRef<HTMLElement | null>(null);

  const handleScrollToDocs = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    docsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="landing-page" data-testid="landing-page">
      <header className="landing-header">
        <div className="landing-container landing-header-inner">
          <a href="#/" className="brand-wrap brand-link" aria-label="Agent Harness home">
            <span className="brand-dot" aria-hidden="true" />
            <strong>Agent Harness Studio</strong>
            <span className="badge">v{APP_VERSION}</span>
          </a>

          <nav className="landing-nav" aria-label="Landing navigation">
            <a
              href="#/"
              className="landing-nav-link"
              onClick={handleScrollToDocs}
              data-testid="landing-docs-link"
            >
              <BookOpen size={14} aria-hidden="true" />
              Docs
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
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onGoToLogin}
              data-testid="landing-header-signin-btn"
            >
              Sign in
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </nav>
        </div>
      </header>

      <main className="landing-main">
        <div className="landing-container">
          <section className="landing-hero" aria-labelledby="landing-hero-title">
            <div className="landing-hero-copy">
              <p className="eyebrow">
                Model-Agnostic • Event-Driven • Multi-User Safe
                {authConfig?.mode ? ` • ${authConfig.mode.replace('_', ' ')}` : ''}
              </p>
              <h1 id="landing-hero-title">Agent Harness &amp; DAG Studio</h1>
              <p className="landing-pitch">
                A safe, modular runtime that connects Groq and NVIDIA NIM to hot-reloaded plugins,
                progressive <code>SKILL.md</code> matching, Docker sandboxes, and time-travel DAG debugging.
              </p>

              <div className="landing-cta-row">
                <button
                  type="button"
                  className="btn btn-primary landing-cta-primary"
                  onClick={onGoToLogin}
                  data-testid="landing-signin-btn"
                >
                  <Sparkles size={16} aria-hidden="true" />
                  Sign in with Google
                </button>
                <a
                  href="#/"
                  className="btn btn-ghost landing-cta-secondary"
                  onClick={handleScrollToDocs}
                  data-testid="landing-docs-cta"
                >
                  <BookOpen size={16} aria-hidden="true" />
                  Docs &amp; Architecture
                </a>
              </div>
            </div>

            <figure className="landing-preview-frame">
              <img
                src={studioScreenshot}
                alt="Agent Harness DAG Studio displaying interactive React Flow agent nodes, branch controls, and node inspector"
                className="landing-preview-img"
              />
              <figcaption className="landing-preview-caption">
                Interactive React Flow DAG Studio — inspect streamed turns, fork branches, and compare provider costs.
              </figcaption>
            </figure>
          </section>

          <section className="landing-features" aria-labelledby="landing-features-heading">
            <h2 id="landing-features-heading" className="landing-section-title">
              Core Runtime Capabilities
            </h2>
            <div className="landing-feature-grid">
              <article className="landing-feature-card">
                <div className="feature-icon-wrap" aria-hidden="true">
                  <Cpu size={20} />
                </div>
                <h3>Event-Driven Kernel &amp; Plugins</h3>
                <p>
                  Typed priority hooks, streamed tool-call JSON repair, automatic Groq ↔ NVIDIA NIM
                  routing and failover, plus chokidar hot-loaded tool plugins.
                </p>
              </article>

              <article className="landing-feature-card">
                <div className="feature-icon-wrap" aria-hidden="true">
                  <Layers size={20} />
                </div>
                <h3>Progressive Skills</h3>
                <p>
                  Hybrid BM25, trigger, and cached NVIDIA NIM embedding retrieval injects only relevant{' '}
                  <code>SKILL.md</code> guidance and evicts idle skills to cut token spend.
                </p>
              </article>

              <article className="landing-feature-card">
                <div className="feature-icon-wrap" aria-hidden="true">
                  <ShieldCheck size={20} />
                </div>
                <h3>Sandbox &amp; DAG Time-Travel</h3>
                <p>
                  Ephemeral <code>--network=none</code> Docker execution, prompt-injection taint
                  approvals, secret scrubbing, immutable SQLite DAG branching, and replay scrubbing.
                </p>
              </article>
            </div>
          </section>

          <section
            id="landing-docs"
            ref={docsSectionRef}
            className="landing-lifecycle"
            aria-labelledby="landing-lifecycle-heading"
          >
            <div className="landing-lifecycle-head">
              <div>
                <h2 id="landing-lifecycle-heading" className="landing-section-title">
                  How It Works
                </h2>
                <p className="muted-sm">
                  Every agent run executes through four verifiable stages recorded to your immutable SQLite DAG.
                </p>
              </div>
              <GitBranch size={20} className="lifecycle-icon" aria-hidden="true" />
            </div>

            <ol className="lifecycle-strip">
              <li className="lifecycle-step">
                <span className="step-num">1</span>
                <div>
                  <strong>Authenticate</strong>
                  <p>Verify Google identity via Firebase Auth (or Emulator / API Key) and enforce RBAC scopes.</p>
                </div>
              </li>
              <li className="lifecycle-step">
                <span className="step-num">2</span>
                <div>
                  <strong>Match &amp; Route</strong>
                  <p>Select top-matching skills and dispatch fast tool turns to Groq or deep analysis to NIM.</p>
                </div>
              </li>
              <li className="lifecycle-step">
                <span className="step-num">3</span>
                <div>
                  <strong>Sandbox &amp; Approve</strong>
                  <p>Wrap untrusted output, gate high-risk or tainted writes via modal approval, and scrub secrets.</p>
                </div>
              </li>
              <li className="lifecycle-step">
                <span className="step-num">4</span>
                <div>
                  <strong>Fork &amp; Replay</strong>
                  <p>Time-travel across nodes, fork branches with provider overrides, and compare token/latency cost.</p>
                </div>
              </li>
            </ol>
          </section>
        </div>
      </main>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <span>
            Agent Harness &amp; DAG Studio • Version <strong>v{APP_VERSION}</strong>
          </span>
          <div className="landing-footer-links">
            <a
              href="https://github.com/your-org/agent-harness"
              target="_blank"
              rel="noreferrer"
              data-testid="landing-github-link"
            >
              GitHub Repository
            </a>
            <a href="#/login" data-testid="landing-footer-login-link">
              Studio Sign In
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
