import React from 'react';

export function OverviewPanel({ onEnterStudio }: { onEnterStudio: () => void }) {
  return (
    <div className="overview-shell">
      <section className="hero-banner">
        <div>
          <p className="eyebrow">Model-Agnostic • Event-Driven • Multi-User Safe</p>
          <h1>Extensible Plugin-Based AI Agent Harness &amp; DAG Studio</h1>
          <p className="lead">
            Route between Groq (low-latency tool steps) and NVIDIA NIM (multi-step reasoning + semantic embeddings),
            hydrate <code>SKILL.md</code> instructions on demand, isolate execution inside ephemeral{' '}
            <code>--network=none</code> Docker containers, and inspect every immutable DAG branch in real time.
          </p>
          <button type="button" className="btn btn-primary" onClick={onEnterStudio}>
            Launch Interactive DAG Studio
          </button>
        </div>
      </section>

      <div className="overview-grid">
        <article className="card">
          <h4>Event-Driven Kernel &amp; Router</h4>
          <p>Priority hooks, automatic Groq ↔ NIM failover with exponential backoff, and streamed tool JSON repair.</p>
        </article>
        <article className="card">
          <h4>Hybrid Semantic Skills</h4>
          <p>NVIDIA NIM embeddings with SHA-256 disk cache blended with BM25 + trigger matching and idle eviction.</p>
        </article>
        <article className="card">
          <h4>Docker &amp; Prompt-Injection Hardening</h4>
          <p>Ephemeral read-only containers, secret scrubbing, untrusted tool wrappers, and verbatim-taint approval gates.</p>
        </article>
        <article className="card">
          <h4>Firebase Google Auth &amp; DAG Studio</h4>
          <p>Custom-claim RBAC, SHA-256 CLI keys, immutable SQLite DAG branching, replay scrubber, and cost charts.</p>
        </article>
      </div>
    </div>
  );
}
