import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { User } from 'firebase/auth';
import './styles.css';
import {
  Activity,
  Cpu,
  Download,
  GitBranch,
  KeyRound,
  LogOut,
  Moon,
  Plus,
  Send,
  Shield,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  createApiKey,
  createSession,
  deleteSession,
  exportSessionBundle,
  fetchCostReport,
  fetchHealth,
  fetchMe,
  fetchTree,
  forkSessionNode,
  importSessionBundle,
  listSessions,
  replaySessionStream,
  resolveToolApproval,
  startMessageRun,
  streamSessionWithBearer,
} from './api.js';
import { AdminPanel } from './components/AdminPanel.js';
import { ApprovalModal } from './components/ApprovalModal.js';
import { BranchDiffCostPanel } from './components/BranchDiffCostPanel.js';
import { DagCanvas } from './components/DagCanvas.js';
import { ForkDialog } from './components/ForkDialog.js';
import { NodeInspector } from './components/NodeInspector.js';
import { OverviewPanel } from './components/OverviewModal.js';
import {
  initFirebaseAnalytics,
  resolveGoogleRedirectResult,
  signInWithGoogle,
  signOutUser,
  watchAuthState,
} from './firebase.js';
import { INITIAL_RUN_STATE, sseReducer } from './state/sseReducer.js';
import type {
  ActorProfile,
  BranchDiffDto,
  BranchInfoDto,
  DagNodeDto,
  ForkOverridesDto,
  HealthResponse,
  SessionCostReportDto,
  SessionInfo,
} from './types.js';

type ActiveTab = 'studio' | 'compare' | 'admin' | 'overview';

export function App() {
  const defaultBaseUrl =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'http://127.0.0.1:3100';

  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio');
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [manualToken, setManualToken] = useState<string>('');
  const [actor, setActor] = useState<ActorProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [mintedApiKey, setMintedApiKey] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [newSessionTitle, setNewSessionTitle] = useState('Security Audit Session');

  const [treeNodes, setTreeNodes] = useState<DagNodeDto[]>([]);
  const [hasMoreNodes, setHasMoreNodes] = useState(false);
  const [branches, setBranches] = useState<BranchInfoDto[]>([]);
  const [diffBranchA, setDiffBranchA] = useState('main');
  const [diffBranchB, setDiffBranchB] = useState('');
  const [branchDiff, setBranchDiff] = useState<BranchDiffDto | null>(null);
  const [costReport, setCostReport] = useState<SessionCostReportDto | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [scrubberIndex, setScrubberIndex] = useState<number | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [forkAnchor, setForkAnchor] = useState<DagNodeDto | null>(null);

  const [prompt, setPrompt] = useState('Audit src/ for SQL injection');
  const [selectedProvider, setSelectedProvider] = useState('');
  const [activeBranchForRun, setActiveBranchForRun] = useState('main');
  const [runState, dispatch] = useReducer(sseReducer, INITIAL_RUN_STATE);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const getToken = useCallback(async (): Promise<string | undefined> => {
    if (firebaseUser) return firebaseUser.getIdToken();
    return manualToken.trim() || undefined;
  }, [firebaseUser, manualToken]);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await fetchHealth(baseUrl);
      setHealth(h);
    } catch {
      setHealth(null);
    }
  }, [baseUrl]);

  const refreshActorAndSessions = useCallback(async () => {
    try {
      const token = await getToken();
      const me = await fetchMe(baseUrl, token);
      setActor(me);
      setAuthError(null);
      const list = await listSessions(baseUrl, token);
      setSessions(list);
      if (list.length > 0 && !activeSessionId) {
        setActiveSessionId(list[0]!.id);
      }
    } catch (err) {
      setActor(null);
      setAuthError(err instanceof Error ? err.message : 'Not authenticated');
    }
  }, [baseUrl, getToken, activeSessionId]);

  const loadSessionDetails = useCallback(
    async (sessionId: string, opts?: { appendFromOffset?: number }) => {
      try {
        const token = await getToken();
        const compareA = diffBranchA || branches[0]?.branchLabel;
        const compareB = diffBranchB || branches[1]?.branchLabel;
        const shouldCompare =
          Boolean(compareA && compareB && compareA !== compareB);

        const [tree, cost] = await Promise.all([
          fetchTree(baseUrl, token, sessionId, {
            offset: opts?.appendFromOffset ?? 0,
            limit: 500,
            ...(shouldCompare ? { compareA, compareB } : {}),
          }),
          fetchCostReport(baseUrl, token, sessionId),
        ]);

        setTreeNodes((prev) =>
          opts?.appendFromOffset ? [...prev, ...tree.nodes] : tree.nodes
        );
        setHasMoreNodes(Boolean(tree.pagination?.hasMore));
        setBranches(tree.branches);
        setCostReport(cost);
        setBranchDiff(tree.diff ?? null);

        if (tree.branches.length > 0 && !diffBranchA) {
          setDiffBranchA(tree.branches[0]!.branchLabel);
        }
        if (tree.branches.length > 1 && !diffBranchB) {
          setDiffBranchB(tree.branches[1]!.branchLabel);
        }
        if (tree.nodes.length > 0 && !opts?.appendFromOffset) {
          setSelectedNodeId((prev) =>
            prev && tree.nodes.some((n) => n.id === prev)
              ? prev
              : tree.nodes[tree.nodes.length - 1]!.id
          );
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to load session DAG');
      }
    },
    [baseUrl, getToken, diffBranchA, diffBranchB, branches]
  );

  useEffect(() => {
    void initFirebaseAnalytics();
    void resolveGoogleRedirectResult().then((user) => {
      if (user) setFirebaseUser(user);
    });
    const unsub = watchAuthState((user) => {
      setFirebaseUser(user);
    });
    return unsub;
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    if (firebaseUser || health?.authDisabled) {
      void refreshActorAndSessions();
    }
  }, [firebaseUser, health?.authDisabled, refreshActorAndSessions]);

  useEffect(() => {
    if (activeSessionId && actor) {
      dispatch({ type: 'CLEAR_LIVE' });
      setScrubberIndex(null);
      void loadSessionDetails(activeSessionId);
    }
  }, [activeSessionId, actor]);

  useEffect(() => {
    if (activeSessionId && actor && activeTab === 'compare' && diffBranchA && diffBranchB && diffBranchA !== diffBranchB) {
      void loadSessionDetails(activeSessionId);
    }
  }, [activeTab, diffBranchA, diffBranchB]);

  const mergedNodes = useMemo(() => {
    if (!runState.running && runState.liveNodes.length === 0) return treeNodes;
    if (runState.liveNodes.length === 0) return treeNodes;
    // Connect live nodes onto persisted tail
    const lastPersisted = treeNodes[treeNodes.length - 1]?.id ?? null;
    const patchedLive = runState.liveNodes.map((ln, idx) =>
      idx === 0 && ln.parentId === null && lastPersisted ? { ...ln, parentId: lastPersisted } : ln
    );
    return [...treeNodes, ...patchedLive];
  }, [treeNodes, runState.running, runState.liveNodes]);

  const selectedNode = useMemo(
    () => mergedNodes.find((n) => n.id === selectedNodeId) ?? null,
    [mergedNodes, selectedNodeId]
  );

  // Keyboard shortcuts: Ctrl+K search, Escape close modals, ArrowLeft/Right scrubber
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setForkAnchor(null);
      } else if (
        mergedNodes.length > 0 &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        if (e.key === 'ArrowLeft') {
          setScrubberIndex((prev) =>
            Math.max(1, (prev === null ? mergedNodes.length : prev) - 1)
          );
        } else if (e.key === 'ArrowRight') {
          setScrubberIndex((prev) => {
            if (prev === null) return null;
            return prev + 1 >= mergedNodes.length ? null : prev + 1;
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mergedNodes.length]);

  const handleGoogleSignIn = async () => {
    try {
      setAuthError(null);
      const user = await signInWithGoogle();
      if (user) setFirebaseUser(user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed');
    }
  };

  const handleSignOut = async () => {
    setManualToken('');
    setMintedApiKey(null);
    if (firebaseUser) await signOutUser();
    setActor(null);
    setSessions([]);
    setActiveSessionId(null);
    setTreeNodes([]);
  };

  const handleCreateSession = async () => {
    const token = await getToken();
    const created = await createSession(baseUrl, token, newSessionTitle.trim() || 'New Session');
    setSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
    setTreeNodes([]);
    setActiveBranchForRun('main');
  };

  const handleSendPrompt = async () => {
    if (!prompt.trim() || !actor) return;
    const token = await getToken();
    let targetSessionId = activeSessionId;
    if (!targetSessionId) {
      const created = await createSession(baseUrl, token, newSessionTitle.trim() || 'New Session');
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      targetSessionId = created.id;
    }

    const branchHead = [...treeNodes].reverse().find((n) => n.branchLabel === activeBranchForRun)?.id ?? null;
    const { runId } = await startMessageRun(baseUrl, token, targetSessionId, {
      prompt: prompt.trim(),
      branchLabel: activeBranchForRun,
      ...(selectedProvider ? { provider: selectedProvider } : {}),
    });

    dispatch({
      type: 'RESET_RUN',
      sessionId: targetSessionId,
      runId,
      prompt: prompt.trim(),
      branchLabel: activeBranchForRun,
      parentNodeId: branchHead,
    });
    setScrubberIndex(null);

    try {
      await streamSessionWithBearer(baseUrl, token, targetSessionId, runId, (ev) => {
        dispatch({ type: 'SSE_EVENT', event: ev });
      });
    } finally {
      await loadSessionDetails(targetSessionId);
      dispatch({ type: 'FINALIZE_RUN' });
    }
  };

  const handleApprovalDecision = async (callId: string, approve: boolean) => {
    if (!activeSessionId) return;
    const token = await getToken();
    await resolveToolApproval(baseUrl, token, activeSessionId, callId, approve);
    dispatch({ type: 'CLEAR_APPROVAL' });
  };

  const handleForkSubmit = async (nodeId: string, overrides: ForkOverridesDto) => {
    if (!activeSessionId) return;
    const token = await getToken();
    const res = await forkSessionNode(baseUrl, token, activeSessionId, nodeId, overrides);
    setActiveBranchForRun(res.fork.branchLabel);
    setDiffBranchB(res.fork.branchLabel);
    await loadSessionDetails(activeSessionId);
    setSelectedNodeId(res.fork.headNodeId);
  };

  const handleReplayStream = async () => {
    if (!activeSessionId) return;
    setReplaying(true);
    setScrubberIndex(0);
    try {
      const token = await getToken();
      await replaySessionStream(
        baseUrl,
        token,
        activeSessionId,
        {
          branch: branchFilter !== 'ALL' ? branchFilter : undefined,
          delayMs: 80,
        },
        ({ index }) => {
          setScrubberIndex(index + 1);
        }
      );
    } finally {
      setReplaying(false);
    }
  };

  const handleExportSession = async () => {
    if (!activeSessionId) return;
    const token = await getToken();
    const bundle = await exportSessionBundle(baseUrl, token, activeSessionId);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `session-${activeSessionId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSessionFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text()) as unknown;
      const token = await getToken();
      const imported = await importSessionBundle(baseUrl, token, raw);
      setSessions((prev) => [imported.session, ...prev]);
      setActiveSessionId(imported.session.id);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="studio-shell">
      {/* Top Navbar */}
      <header className="studio-topbar">
        <div className="brand-wrap">
          <span className="brand-dot" />
          <strong>Agent Harness Studio</strong>
          <span className="badge">Phase 4</span>
        </div>

        <nav className="studio-tabs" aria-label="Primary studio navigation">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'studio' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('studio')}
            data-testid="tab-studio"
          >
            DAG Studio
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'compare' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('compare')}
            data-testid="tab-compare"
          >
            Diff &amp; Cost
          </button>
          {actor?.role === 'admin' && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'admin' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('admin')}
              data-testid="tab-admin"
            >
              <Shield size={13} />
              Admin
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${activeTab === 'overview' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('overview')}
            data-testid="tab-overview"
          >
            Overview
          </button>
        </nav>

        <div className="topbar-right">
          <span className="status-pill" data-testid="server-status">
            <span className={`dot ${health ? 'dot-ok' : 'dot-err'}`} />
            {health
              ? `${health.sandboxMode ?? 'local'} • ${health.providers.filter((p) => p.configured).map((p) => p.name).join('+') || 'mock'}`
              : 'Offline'}
          </span>
          <button
            type="button"
            className="btn-icon"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            title="Toggle theme"
            data-testid="theme-toggle-btn"
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      {activeTab === 'overview' ? (
        <main className="studio-main-scroll">
          <OverviewPanel onEnterStudio={() => setActiveTab('studio')} />
        </main>
      ) : activeTab === 'admin' ? (
        <main className="studio-main-scroll">
          <AdminPanel
            baseUrl={baseUrl}
            token={firebaseUser ? undefined : manualToken || undefined}
            role={actor?.role ?? 'viewer'}
          />
        </main>
      ) : (
        <div className="studio-workspace">
          {/* Left Sidebar */}
          <aside className="studio-sidebar">
            <section className="sidebar-card">
              <div className="sidebar-head">
                <h4>Authentication</h4>
                {actor && (
                  <span className="badge" data-testid="actor-role-badge">
                    {actor.role}
                  </span>
                )}
              </div>

              {!actor ? (
                <div className="stack">
                  <button
                    type="button"
                    className="btn btn-google"
                    onClick={() => void handleGoogleSignIn()}
                    data-testid="google-signin-btn"
                  >
                    Sign in with Google
                  </button>
                  <details className="dev-details">
                    <summary data-testid="dev-auth-toggle">Token / Emulator / Dev Auth</summary>
                    <div className="stack" style={{ marginTop: 8 }}>
                      <input
                        type="url"
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        aria-label="Server URL"
                        placeholder="http://127.0.0.1:3100"
                      />
                      <input
                        type="password"
                        value={manualToken}
                        onChange={(e) => setManualToken(e.target.value)}
                        aria-label="Bearer token or API key"
                        placeholder="hk_... or ID token (blank if AUTH_DISABLED)"
                        data-testid="bearer-token-input"
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void refreshActorAndSessions()}
                        data-testid="connect-token-btn"
                      >
                        Connect
                      </button>
                    </div>
                  </details>
                  {authError && <p className="err-text">{authError}</p>}
                </div>
              ) : (
                <div className="stack">
                  <div className="actor-line">
                    <span className="actor-email">{actor.email ?? actor.uid}</span>
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => void handleSignOut()}
                      title="Sign out"
                      aria-label="Sign out"
                    >
                      <LogOut size={14} />
                    </button>
                  </div>
                  <div className="muted-sm">
                    Budget: {actor.dailyTokensUsed} / {actor.dailyTokenBudget} tok ({actor.via})
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={async () => {
                      const token = await getToken();
                      const res = await createApiKey(baseUrl, token, 'studio-cli');
                      setMintedApiKey(res.apiKey);
                    }}
                  >
                    <KeyRound size={12} />
                    Mint CLI Key
                  </button>
                  {mintedApiKey && (
                    <code className="minted-key" title="Shown once">{mintedApiKey}</code>
                  )}
                </div>
              )}
            </section>

            <section className="sidebar-card sidebar-sessions">
              <div className="sidebar-head">
                <h4>Sessions ({sessions.length})</h4>
                <div className="row-gap">
                  <button
                    type="button"
                    className="btn-icon"
                    title="Export active session JSON"
                    aria-label="Export session"
                    disabled={!activeSessionId}
                    onClick={() => void handleExportSession()}
                  >
                    <Download size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn-icon"
                    title="Import session JSON"
                    aria-label="Import session"
                    disabled={!actor || actor.role === 'viewer'}
                    onClick={() => importFileRef.current?.click()}
                  >
                    <Upload size={14} />
                  </button>
                  <input
                    ref={importFileRef}
                    type="file"
                    accept="application/json"
                    hidden
                    onChange={(e) => void handleImportSessionFile(e)}
                  />
                </div>
              </div>

              <div className="new-session-row">
                <input
                  type="text"
                  value={newSessionTitle}
                  onChange={(e) => setNewSessionTitle(e.target.value)}
                  placeholder="Session title"
                  aria-label="New session title"
                  data-testid="new-session-title-input"
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void handleCreateSession()}
                  disabled={!actor || actor.role === 'viewer'}
                  aria-label="Create new session"
                >
                  <Plus size={14} />
                </button>
              </div>

              <ul className="session-list">
                {sessions.map((s) => (
                  <li
                    key={s.id}
                    className={`session-item ${s.id === activeSessionId ? 'is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="session-select-btn"
                      onClick={() => setActiveSessionId(s.id)}
                    >
                      <span className="session-title">{s.title || s.id.slice(0, 8)}</span>
                      <span className="session-sub">{s.id.slice(0, 8)}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Delete session ${s.id}`}
                      onClick={async () => {
                        const token = await getToken();
                        await deleteSession(baseUrl, token, s.id);
                        setSessions((prev) => prev.filter((item) => item.id !== s.id));
                        if (activeSessionId === s.id) setActiveSessionId(null);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="sidebar-card">
              <h4>Providers</h4>
              <div className="provider-pills">
                {(health?.providers ?? []).map((p) => (
                  <span key={p.name} className={`provider-badge ${p.configured ? 'is-on' : 'is-off'}`}>
                    <Cpu size={11} />
                    {p.name}: {p.configured ? 'ready' : 'off'}
                  </span>
                ))}
              </div>
            </section>
          </aside>

          {/* Center Canvas / Compare */}
          <section className="studio-center">
            {activeTab === 'compare' ? (
              <div className="studio-main-scroll">
                <BranchDiffCostPanel
                  branches={branches}
                  branchA={diffBranchA}
                  branchB={diffBranchB}
                  onChangeBranchA={(b) => setDiffBranchA(b)}
                  onChangeBranchB={(b) => setDiffBranchB(b)}
                  diff={branchDiff}
                  costReport={costReport}
                  onRefresh={() => activeSessionId && void loadSessionDetails(activeSessionId)}
                />
              </div>
            ) : (
              <DagCanvas
                nodes={mergedNodes}
                selectedNodeId={selectedNodeId}
                onSelectNode={(id) => setSelectedNodeId(id)}
                onRequestFork={(node) => setForkAnchor(node)}
                branchFilter={branchFilter}
                onBranchFilterChange={(b) => setBranchFilter(b)}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                searchInputRef={searchInputRef}
                scrubberIndex={scrubberIndex}
                onScrubberChange={setScrubberIndex}
                onReplayStream={() => void handleReplayStream()}
                replaying={replaying}
                hasMore={hasMoreNodes}
                onLoadMore={() =>
                  activeSessionId &&
                  void loadSessionDetails(activeSessionId, { appendFromOffset: treeNodes.length })
                }
                activeSkills={runState.activeSkills}
                tokensSaved={runState.tokensSaved}
                lastModelRoute={runState.lastModelRoute}
              />
            )}

            {/* Bottom Event Console + Prompt Dock */}
            <div className="studio-bottom-dock">
              <div className="composer-row">
                <select
                  value={activeBranchForRun}
                  onChange={(e) => setActiveBranchForRun(e.target.value)}
                  aria-label="Target branch"
                  className="branch-select"
                >
                  <option value="main">branch: main</option>
                  {branches
                    .filter((b) => b.branchLabel !== 'main')
                    .map((b) => (
                      <option key={b.branchLabel} value={b.branchLabel}>
                        branch: {b.branchLabel}
                      </option>
                    ))}
                </select>
                <select
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                  aria-label="Provider override"
                  className="provider-select"
                >
                  <option value="">Auto Router</option>
                  <option value="groq">Groq</option>
                  <option value="nim">NVIDIA NIM</option>
                  <option value="mock">MockProvider</option>
                </select>
                <textarea
                  rows={1}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSendPrompt();
                    }
                  }}
                  placeholder="Enter prompt (Ctrl+Enter to send)..."
                  aria-label="Agent prompt"
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleSendPrompt()}
                  disabled={!actor || actor.role === 'viewer' || runState.running}
                  data-testid="send-prompt-btn"
                >
                  <Send size={14} />
                  {runState.running ? runState.agentState : 'Run'}
                </button>
              </div>

              <div className="event-console">
                <div className="console-status-bar">
                  <span>
                    <Activity size={12} /> State: <strong>{runState.agentState}</strong>
                  </span>
                  {runState.error && <span className="err-text">{runState.error}</span>}
                </div>
                <div className="event-feed" data-testid="sse-event-feed">
                  {runState.streamingText && (
                    <div className="stream-preview">{runState.streamingText}</div>
                  )}
                  {runState.events.slice(-12).map((ev, i) => (
                    <div key={`${ev.type}-${ev.timestamp}-${i}`} className="event-line">
                      <code>[{ev.type}]</code>{' '}
                      <span>{JSON.stringify(ev).slice(0, 140)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Right Panel: Node Inspector + Mini Diff/Cost Link */}
          <aside className="studio-inspector">
            <div className="inspector-topbar">
              <h4>Node Inspector</h4>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setActiveTab('compare')}
              >
                <GitBranch size={12} />
                Diff / Cost
              </button>
            </div>
            <NodeInspector
              node={selectedNode}
              allNodes={mergedNodes}
              onSelectNode={(id) => setSelectedNodeId(id)}
              onRequestFork={(n) => setForkAnchor(n)}
            />
          </aside>
        </div>
      )}

      <ForkDialog
        anchorNode={forkAnchor}
        onClose={() => setForkAnchor(null)}
        onSubmit={handleForkSubmit}
      />
      <ApprovalModal
        approval={runState.pendingApproval}
        onDecision={handleApprovalDecision}
      />
    </div>
  );
}

if (
  typeof document !== 'undefined' &&
  !(import.meta as { env?: { VITEST?: boolean } }).env?.VITEST
) {
  const rootEl = document.getElementById('root');
  if (rootEl) {
    createRoot(rootEl).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  }
}

export default App;
