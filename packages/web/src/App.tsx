import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { User } from 'firebase/auth';
import './styles.css';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Download,
  GitBranch,
  KeyRound,
  LogOut,
  Moon,
  Plus,
  Send,
  Shield,
  Square,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  cancelMessageRun,
  createApiKey,
  createSession,
  deleteSession,
  exportSessionBundle,
  fetchAuthConfig,
  fetchCostReport,
  fetchHealth,
  fetchMe,
  fetchProviders,
  fetchSessionFiles,
  fetchTree,
  forkSessionNode,
  importSessionBundle,
  listSessions,
  readSessionFile,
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
import { Landing } from './components/Landing.js';
import { Login } from './components/Login.js';
import { NodeInspector } from './components/NodeInspector.js';
import { OpenFilesPanel } from './components/OpenFilesPanel.js';
import { OverviewPanel } from './components/OverviewModal.js';
import {
  configureRuntimeAuthEmulator,
  hasRuntimeFirebaseAuth,
  initFirebaseAnalytics,
  resolveGoogleRedirectResult,
  signOutUser,
  watchAuthState,
} from './firebase.js';
import { INITIAL_RUN_STATE, sseReducer } from './state/sseReducer.js';
import type {
  ActorProfile,
  AuthConfigResponse,
  BranchDiffDto,
  BranchInfoDto,
  DagNodeDto,
  ForkOverridesDto,
  HealthResponse,
  ProviderStatusDto,
  SessionCostReportDto,
  SessionInfo,
} from './types.js';

type ActiveTab = 'studio' | 'compare' | 'admin' | 'overview';
type RouteView =
  | { page: 'landing' }
  | { page: 'login' }
  | { page: 'studio'; tab: ActiveTab }
  | { page: 'unknown' };

const DEV_BYPASS_STORAGE_KEY = 'harness_dev_bypass_accepted';

function parseHashRoute(hash: string): RouteView {
  const cleaned = hash.replace(/^#/, '');
  if (cleaned === '' || cleaned === '/') return { page: 'landing' };
  if (cleaned === '/login') return { page: 'login' };
  if (cleaned === '/studio') return { page: 'studio', tab: 'studio' };
  if (cleaned === '/studio/compare') return { page: 'studio', tab: 'compare' };
  if (cleaned === '/studio/admin') return { page: 'studio', tab: 'admin' };
  if (cleaned === '/studio/overview') return { page: 'studio', tab: 'overview' };
  if (cleaned.startsWith('/studio/')) return { page: 'studio', tab: 'studio' };
  return { page: 'unknown' };
}

function tabToHash(tab: ActiveTab): string {
  if (tab === 'studio') return '#/studio';
  return `#/studio/${tab}`;
}

function userInitials(email: string | null | undefined, uid: string | null | undefined): string {
  const source = (email || uid || 'U').trim();
  const parts = source.split(/[@._\-\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? 'U'}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

const THEME_STORAGE_KEY = 'harness_studio_theme';

function resolveInitialTheme(): 'dark' | 'light' {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_STORAGE_KEY) : null;
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
  }
  return 'dark';
}

export function App() {
  const defaultBaseUrl =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : 'http://127.0.0.1:3100';

  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl);
  const [theme, setTheme] = useState<'dark' | 'light'>(resolveInitialTheme);
  const [themeManuallySet, setThemeManuallySet] = useState<boolean>(() => {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_STORAGE_KEY) : null;
      return saved === 'dark' || saved === 'light';
    } catch {
      return false;
    }
  });
  const [hash, setHash] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.hash || '#/' : '#/'
  );
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse | null>(null);
  const [authConfigLoaded, setAuthConfigLoaded] = useState(false);
  const [authConfigError, setAuthConfigError] = useState<string | null>(null);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [manualToken, setManualToken] = useState<string>('');
  const [tokenAuthActive, setTokenAuthActive] = useState(false);
  const [devBypassAccepted, setDevBypassAccepted] = useState<boolean>(() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(DEV_BYPASS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showRealAuthHelp, setShowRealAuthHelp] = useState(false);

  const [actor, setActor] = useState<ActorProfile | null>(null);
  const [adminProviders, setAdminProviders] = useState<ProviderStatusDto[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);
  const [mintedApiKey, setMintedApiKey] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [newSessionTitle, setNewSessionTitle] = useState('Security Audit Session');
  const [newWorkspaceMode, setNewWorkspaceMode] = useState<'sample' | 'empty' | 'path'>('sample');
  const [newWorkspacePath, setNewWorkspacePath] = useState('');
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [sessionFiles, setSessionFiles] = useState<Array<{ path: string; type: 'file' | 'dir'; size: number }>>([]);
  const [activeWorkspaceRoot, setActiveWorkspaceRoot] = useState<string | null>(null);
  const [selectedWorkspaceFile, setSelectedWorkspaceFile] = useState<{
    path: string;
    content: string;
    truncated: boolean;
    totalLines: number;
  } | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [inspectorMode, setInspectorMode] = useState<'inspector' | 'files'>('inspector');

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

  const route = useMemo(() => parseHashRoute(hash), [hash]);
  const activeTab: ActiveTab = route.page === 'studio' ? route.tab : 'studio';

  const navigate = useCallback((nextHash: string) => {
    const target = nextHash.startsWith('#') ? nextHash : `#${nextHash}`;
    if (typeof window !== 'undefined') {
      if (window.location.hash !== target) {
        window.location.hash = target;
      }
    }
    setHash(target);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.location.hash) {
      window.location.hash = '#/';
      setHash('#/');
    }
    const onHashChange = () => {
      setHash(window.location.hash || '#/');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (themeManuallySet || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = (e: MediaQueryListEvent) => {
      setTheme(e.matches ? 'light' : 'dark');
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    return undefined;
  }, [themeManuallySet]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(THEME_STORAGE_KEY, next);
        }
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
    setThemeManuallySet(true);
  }, []);

  const getToken = useCallback(async (): Promise<string | undefined> => {
    if (firebaseUser) return firebaseUser.getIdToken();
    return manualToken.trim() || undefined;
  }, [firebaseUser, manualToken]);

  const refreshServerInfo = useCallback(async () => {
    try {
      const [h, cfg] = await Promise.all([
        fetchHealth(baseUrl),
        fetchAuthConfig(baseUrl).catch(() => null),
      ]);
      setHealth(h);
      if (cfg) {
        setAuthConfig(cfg);
        setAuthConfigError(null);
        if (cfg.mode === 'emulator' && cfg.emulatorHost) {
          configureRuntimeAuthEmulator(cfg.emulatorHost, cfg.projectId);
        }
      } else {
        setAuthConfig({
          mode: h.authDisabled ? 'dev_bypass' : 'firebase',
          googleEnabled: !h.authDisabled,
          projectId: null,
          requireLogin: true,
        });
        setAuthConfigError(null);
      }
    } catch (err) {
      setHealth(null);
      setAuthConfig((prev) =>
        prev ?? {
          mode: 'firebase',
          googleEnabled: true,
          projectId: null,
          requireLogin: true,
        }
      );
      setAuthConfigError(err instanceof Error ? err.message : 'Offline');
    } finally {
      setAuthConfigLoaded(true);
    }
  }, [baseUrl]);

  const refreshActorAndSessions = useCallback(async (): Promise<ActorProfile | null> => {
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
      if (me.role === 'admin') {
        const provs = await fetchProviders(baseUrl, token).catch(() => []);
        setAdminProviders(Array.isArray(provs) ? provs : []);
      } else {
        setAdminProviders([]);
      }
      return me;
    } catch (err) {
      setActor(null);
      setAuthError(err instanceof Error ? err.message : 'Not authenticated');
      return null;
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

  const [resolvedFirebaseToken, setResolvedFirebaseToken] = useState<string | undefined>(undefined);

  const authMode = authConfig?.mode;
  const authEmulatorHost = authConfig?.emulatorHost;

  useEffect(() => {
    void initFirebaseAnalytics();
  }, []);

  useEffect(() => {
    if (!hasRuntimeFirebaseAuth()) return;
    void resolveGoogleRedirectResult().then((user) => {
      if (user) setFirebaseUser(user);
    });
    const unsub = watchAuthState((user) => {
      setFirebaseUser(user);
    });
    return unsub;
  }, [authConfigLoaded, authMode, authEmulatorHost]);

  useEffect(() => {
    let cancelled = false;
    if (!firebaseUser) {
      setResolvedFirebaseToken(undefined);
      return;
    }
    void firebaseUser.getIdToken().then((tok) => {
      if (!cancelled) setResolvedFirebaseToken(tok);
    });
    return () => {
      cancelled = true;
    };
  }, [firebaseUser]);

  useEffect(() => {
    void refreshServerInfo();
  }, [refreshServerInfo]);

  const isDevBypass = authConfig?.mode === 'dev_bypass';
  const bypassAllowed = Boolean(isDevBypass && (devBypassAccepted || authConfig?.requireLogin === false));
  const isAuthenticated = Boolean(actor || firebaseUser || tokenAuthActive || bypassAllowed);

  useEffect(() => {
    if (!authConfigLoaded) return;
    if (firebaseUser || tokenAuthActive || bypassAllowed) {
      void refreshActorAndSessions();
    }
  }, [authConfigLoaded, firebaseUser, tokenAuthActive, bypassAllowed, refreshActorAndSessions]);

  useEffect(() => {
    if (!authConfigLoaded) return;
    if (!isAuthenticated && (route.page === 'studio' || route.page === 'unknown')) {
      navigate('#/login');
      return;
    }
    if (isAuthenticated && (route.page === 'landing' || route.page === 'login' || route.page === 'unknown')) {
      navigate('#/studio');
    }
  }, [authConfigLoaded, isAuthenticated, route.page, navigate]);

  useEffect(() => {
    if (activeSessionId && actor) {
      dispatch({ type: 'CLEAR_LIVE' });
      setScrubberIndex(null);
      setSelectedWorkspaceFile(null);
      const sess = sessions.find((s) => s.id === activeSessionId);
      setActiveWorkspaceRoot(sess?.workspaceRoot ?? null);
      void loadSessionDetails(activeSessionId);
      void loadWorkspaceFiles(activeSessionId);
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

  const handleSubmitToken = async () => {
    setAuthError(null);
    const token = manualToken.trim();
    if (!token) {
      throw new Error('Enter a Bearer ID token or harness API key.');
    }
    const me = await fetchMe(baseUrl, token);
    setActor(me);
    setTokenAuthActive(true);
    const list = await listSessions(baseUrl, token);
    setSessions(list);
    if (list.length > 0 && !activeSessionId) {
      setActiveSessionId(list[0]!.id);
    }
    navigate('#/studio');
  };

  const handleDevBypassContinue = async () => {
    try {
      sessionStorage.setItem(DEV_BYPASS_STORAGE_KEY, '1');
    } catch {
      // ignore sessionStorage failure in restricted contexts
    }
    setDevBypassAccepted(true);
    setAuthError(null);
    await refreshActorAndSessions();
    navigate('#/studio');
  };

  const handleSignOut = async () => {
    try {
      sessionStorage.removeItem(DEV_BYPASS_STORAGE_KEY);
    } catch {
      // ignore
    }
    setDevBypassAccepted(false);
    setTokenAuthActive(false);
    setShowRealAuthHelp(false);
    setManualToken('');
    setMintedApiKey(null);
    if (firebaseUser) await signOutUser();
    setFirebaseUser(null);
    setResolvedFirebaseToken(undefined);
    setActor(null);
    setSessions([]);
    setActiveSessionId(null);
    setTreeNodes([]);
    dispatch({ type: 'CLEAR_LIVE' });
    navigate('#/');
  };

  const loadWorkspaceFiles = useCallback(
    async (sessionId: string) => {
      setFilesLoading(true);
      setFilesError(null);
      try {
        const token = await getToken();
        const res = await fetchSessionFiles(baseUrl, token, sessionId);
        setActiveWorkspaceRoot(res.workspaceRoot);
        setSessionFiles(res.entries);
      } catch (err) {
        setFilesError(err instanceof Error ? err.message : 'Failed to load workspace files');
      } finally {
        setFilesLoading(false);
      }
    },
    [baseUrl, getToken]
  );

  const handleSelectWorkspaceFile = useCallback(
    async (relPath: string) => {
      if (!activeSessionId) return;
      setFilesError(null);
      try {
        const token = await getToken();
        const preview = await readSessionFile(baseUrl, token, activeSessionId, relPath);
        setSelectedWorkspaceFile(preview);
      } catch (err) {
        setFilesError(err instanceof Error ? err.message : 'Failed to read file');
      }
    },
    [activeSessionId, baseUrl, getToken]
  );

  const handleCreateSession = async () => {
    setWorkspaceError(null);
    const token = await getToken();
    try {
      const created = await createSession(
        baseUrl,
        token,
        newSessionTitle.trim() || 'New Session',
        {
          workspaceMode: newWorkspaceMode,
          ...(newWorkspaceMode === 'path' && newWorkspacePath.trim()
            ? { workspaceRoot: newWorkspacePath.trim() }
            : {}),
        }
      );
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setActiveWorkspaceRoot(created.workspaceRoot ?? null);
      setSelectedWorkspaceFile(null);
      setTreeNodes([]);
      setActiveBranchForRun('main');
      void loadWorkspaceFiles(created.id);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Failed to create session');
    }
  };

  const handleSendPrompt = async () => {
    if (!prompt.trim() || !actor) return;
    setWorkspaceError(null);
    const token = await getToken();
    let targetSessionId = activeSessionId;
    if (!targetSessionId) {
      const created = await createSession(
        baseUrl,
        token,
        newSessionTitle.trim() || 'New Session',
        {
          workspaceMode: newWorkspaceMode,
          ...(newWorkspaceMode === 'path' && newWorkspacePath.trim()
            ? { workspaceRoot: newWorkspacePath.trim() }
            : {}),
        }
      );
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setActiveWorkspaceRoot(created.workspaceRoot ?? null);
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
      await loadWorkspaceFiles(targetSessionId);
      dispatch({ type: 'FINALIZE_RUN' });
    }
  };

  const handleApprovalDecision = async (callId: string, approve: boolean) => {
    if (!activeSessionId) return;
    const token = await getToken();
    await resolveToolApproval(baseUrl, token, activeSessionId, callId, approve);
    dispatch({ type: 'CLEAR_APPROVAL' });
  };

  const handleCancelRun = async () => {
    if (!activeSessionId || !runState.activeRunId) return;
    const token = await getToken();
    await cancelMessageRun(baseUrl, token, activeSessionId, runState.activeRunId);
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

  const providerCatalog = useMemo(() => {
    if (Array.isArray(adminProviders) && adminProviders.length > 0) {
      return adminProviders.map((p) => ({
        id: p.id ?? p.name,
        label: p.label ?? p.name,
        configured: p.configured,
        enabled: p.enabled !== false,
        defaultModel: p.defaultModel ?? p.model,
        warning: p.warning,
      }));
    }
    return (Array.isArray(health?.providers) ? health.providers : []).map((p) => ({
      id: p.id ?? p.name,
      label: p.label ?? p.name,
      configured: p.configured,
      enabled: p.enabled !== false,
      defaultModel: p.defaultModel ?? p.model ?? '',
      warning: p.warning,
    }));
  }, [adminProviders, health?.providers]);

  if (!authConfigLoaded && (route.page === 'studio' || route.page === 'unknown')) {
    return (
      <div className="login-page">
        <main className="login-main">
          <div className="login-card" role="status">
            Loading Agent Harness Studio...
          </div>
        </main>
      </div>
    );
  }

  if (route.page === 'landing' && !isAuthenticated) {
    return (
      <Landing
        theme={theme}
        onToggleTheme={toggleTheme}
        onGoToLogin={() => navigate('#/login')}
        authConfig={authConfig}
      />
    );
  }

  if (route.page === 'login' || (!isAuthenticated && (route.page === 'studio' || route.page === 'unknown'))) {
    return (
      <Login
        theme={theme}
        onToggleTheme={toggleTheme}
        authConfig={authConfig}
        authConfigError={authConfigError}
        baseUrl={baseUrl}
        onChangeBaseUrl={setBaseUrl}
        manualToken={manualToken}
        onChangeManualToken={setManualToken}
        onSubmitToken={handleSubmitToken}
        onGoogleAuthenticated={(user) => {
          if (user) {
            setFirebaseUser(user);
            navigate('#/studio');
          }
        }}
        onDevBypassContinue={handleDevBypassContinue}
        onBackHome={() => navigate('#/')}
        authError={authError}
      />
    );
  }

  const displayEmail = actor?.email ?? firebaseUser?.email ?? actor?.uid ?? 'Signing in...';
  const avatarInitials = userInitials(displayEmail, actor?.uid);

  return (
    <div className="studio-shell" data-testid="studio-shell">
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
            onClick={() => navigate(tabToHash('studio'))}
            data-testid="tab-studio"
          >
            DAG Studio
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'compare' ? 'is-active' : ''}`}
            onClick={() => navigate(tabToHash('compare'))}
            data-testid="tab-compare"
          >
            Diff &amp; Cost
          </button>
          {actor?.role === 'admin' && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'admin' ? 'is-active' : ''}`}
              onClick={() => navigate(tabToHash('admin'))}
              data-testid="tab-admin"
            >
              <Shield size={13} />
              Admin
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${activeTab === 'overview' ? 'is-active' : ''}`}
            onClick={() => navigate(tabToHash('overview'))}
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

          <div className="header-user-pill" data-testid="studio-user-profile">
            {firebaseUser?.photoURL ? (
              <img
                src={firebaseUser.photoURL}
                alt={displayEmail}
                className="user-avatar-img"
              />
            ) : (
              <span className="user-avatar-fallback" aria-hidden="true">
                {avatarInitials}
              </span>
            )}
            <span className="header-user-email" title={displayEmail} data-testid="actor-email">
              {displayEmail}
            </span>
            {actor && (
              <span className="badge" data-testid="actor-role-badge">
                {actor.role}
              </span>
            )}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => void handleSignOut()}
              aria-label="Sign out"
              data-testid="signout-btn"
            >
              <LogOut size={13} aria-hidden="true" />
              Sign out
            </button>
          </div>

          <button
            type="button"
            className="btn-icon"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            title="Toggle theme"
            data-testid="theme-toggle-btn"
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      {isDevBypass && (
        <div className="dev-bypass-banner" role="alert" data-testid="dev-bypass-banner">
          <div className="dev-bypass-banner-left">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>DEV MODE: authentication is disabled. Local only.</span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setShowRealAuthHelp((v) => !v)}
            data-testid="use-real-signin-btn"
          >
            Use real sign-in
          </button>
        </div>
      )}

      {isDevBypass && showRealAuthHelp && (
        <div className="dev-bypass-help-panel" role="region" aria-label="Configure Firebase sign-in" data-testid="real-signin-instructions">
          <div>
            <strong>Switch to Real Firebase Google Sign-In:</strong> Place your Firebase Admin service account JSON
            outside the repo, set <code>FIREBASE_PROJECT_ID</code>, <code>GOOGLE_APPLICATION_CREDENTIALS</code>,{' '}
            <code>VITE_FIREBASE_API_KEY</code>, <code>VITE_FIREBASE_APP_ID</code>, and <code>AUTH_DISABLED=false</code>{' '}
            in <code>.env</code>, run <code>pnpm check:auth</code>, rebuild, and restart the server.
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setShowRealAuthHelp(false)}
          >
            Dismiss
          </button>
        </div>
      )}

      {actor?.role === 'viewer' && (
        <div className="dev-bypass-banner" role="status" data-testid="viewer-readonly-banner">
          <div className="dev-bypass-banner-left">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              Read-only <strong>viewer</strong> role: Run &amp; Create Session are disabled. Grant{' '}
              <code>admin</code>/<code>user</code> via{' '}
              <code>pnpm set-role --email {actor.email ?? '<email>'} --role admin</code> (or set{' '}
              <code>BOOTSTRAP_ADMIN_EMAIL</code> / <code>ALLOW_SELF_SERVE=true</code> in <code>.env</code>), then Sign out and sign back in.
            </span>
          </div>
        </div>
      )}

      {activeTab === 'overview' ? (
        <main className="studio-main-scroll">
          <OverviewPanel onEnterStudio={() => navigate(tabToHash('studio'))} />
        </main>
      ) : activeTab === 'admin' ? (
        <main className="studio-main-scroll">
          <AdminPanel
            baseUrl={baseUrl}
            token={resolvedFirebaseToken || manualToken || undefined}
            role={actor?.role ?? 'viewer'}
            onProvidersChanged={setAdminProviders}
          />
        </main>
      ) : (
        <div className="studio-workspace">
          {/* Left Sidebar */}
          <aside className="studio-sidebar">
            <section className="sidebar-card">
              <div className="sidebar-head">
                <h4>Account &amp; CLI Key</h4>
                {actor && (
                  <span className="badge">{actor.via}</span>
                )}
              </div>

              {!actor ? (
                <div className="stack">
                  <p className="muted-sm">Verifying session credentials...</p>
                  {authError && <p className="err-text">{authError}</p>}
                </div>
              ) : (
                <div className="stack">
                  <div className="actor-line">
                    <span className="actor-email">{actor.email ?? actor.uid}</span>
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
                  title={
                    actor?.role === 'viewer'
                      ? 'Read-only viewer role cannot create sessions'
                      : 'Create new session'
                  }
                  aria-label="Create new session"
                  data-testid="create-session-btn"
                >
                  <Plus size={14} />
                </button>
              </div>
              <div className="workspace-picker">
                <label className="workspace-picker-label">
                  Workspace
                  <select
                    value={newWorkspaceMode}
                    onChange={(e) => setNewWorkspaceMode(e.target.value as 'sample' | 'empty' | 'path')}
                    aria-label="Workspace mode"
                    data-testid="workspace-mode-select"
                  >
                    <option value="sample">Sample project (vulnerable-app)</option>
                    <option value="empty">Empty workspace</option>
                    <option value="path">Custom folder path</option>
                  </select>
                </label>
                {newWorkspaceMode === 'path' && (
                  <input
                    type="text"
                    value={newWorkspacePath}
                    onChange={(e) => setNewWorkspacePath(e.target.value)}
                    placeholder="e.g. ./samples/vulnerable-app"
                    aria-label="Custom workspace folder path"
                    data-testid="workspace-path-input"
                  />
                )}
                {workspaceError && <div className="err-text">{workspaceError}</div>}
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
                {providerCatalog.map((p) => (
                  <span
                    key={p.id}
                    className={`provider-badge ${p.configured ? 'is-on' : 'is-off'}`}
                    title={p.warning || `${p.label}${p.defaultModel ? ` (${p.defaultModel})` : ''}`}
                  >
                    <Cpu size={11} />
                    {p.label}: {p.configured ? 'ready' : p.enabled ? 'off' : 'disabled'}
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
                  {providerCatalog.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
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
                  title={
                    actor?.role === 'viewer'
                      ? 'Read-only viewer role cannot run prompts'
                      : 'Send prompt'
                  }
                  data-testid="send-prompt-btn"
                >
                  <Send size={14} />
                  {runState.running ? runState.agentState : 'Run'}
                </button>
                {runState.running && runState.activeRunId && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => void handleCancelRun()}
                    title="Stop active run"
                    data-testid="stop-run-btn"
                  >
                    <Square size={14} />
                    Stop
                  </button>
                )}
              </div>

              <div className="event-console">
                <div className="console-status-bar">
                  <span className={runState.agentState === 'STALLED' ? 'state-stalled' : ''}>
                    <Activity size={12} /> State: <strong>{runState.agentState}</strong>
                  </span>
                  {runState.budgetLimit !== null && (
                    <span className="budget-pill" data-testid="run-budget-indicator">
                      Run budget: {runState.budgetUsed} / {runState.budgetLimit} tok
                    </span>
                  )}
                  {runState.budgetWarning && <span className="warn-text">{runState.budgetWarning}</span>}
                  {runState.loopWarning && <span className="warn-text">{runState.loopWarning}</span>}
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

          {/* Right Panel: Node Inspector / Open Files */}
          <aside className="studio-inspector">
            <div className="inspector-topbar">
              <div className="inspector-mode-tabs">
                <button
                  type="button"
                  className={`tab-btn ${inspectorMode === 'inspector' ? 'is-active' : ''}`}
                  onClick={() => setInspectorMode('inspector')}
                  data-testid="right-tab-inspector"
                >
                  Inspector
                </button>
                <button
                  type="button"
                  className={`tab-btn ${inspectorMode === 'files' ? 'is-active' : ''}`}
                  onClick={() => {
                    setInspectorMode('files');
                    if (activeSessionId) void loadWorkspaceFiles(activeSessionId);
                  }}
                  data-testid="right-tab-files"
                >
                  Open files
                </button>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => navigate(tabToHash('compare'))}
              >
                <GitBranch size={12} />
                Diff / Cost
              </button>
            </div>
            {(activeWorkspaceRoot || sessions.find((s) => s.id === activeSessionId)?.workspaceRoot) && (
              <div
                className="workspace-active-badge"
                title={activeWorkspaceRoot ?? sessions.find((s) => s.id === activeSessionId)?.workspaceRoot ?? ''}
                data-testid="active-workspace-path"
              >
                Workspace: <code>{activeWorkspaceRoot ?? sessions.find((s) => s.id === activeSessionId)?.workspaceRoot}</code>
              </div>
            )}
            {inspectorMode === 'files' ? (
              <OpenFilesPanel
                workspaceRoot={
                  activeWorkspaceRoot ??
                  sessions.find((s) => s.id === activeSessionId)?.workspaceRoot ??
                  null
                }
                entries={sessionFiles}
                selectedFile={selectedWorkspaceFile}
                loading={filesLoading}
                error={filesError}
                onRefresh={() => activeSessionId && void loadWorkspaceFiles(activeSessionId)}
                onSelectFile={(relPath) => void handleSelectWorkspaceFile(relPath)}
              />
            ) : (
              <NodeInspector
                node={selectedNode}
                allNodes={mergedNodes}
                onSelectNode={(id) => setSelectedNodeId(id)}
                onRequestFork={(n) => setForkAnchor(n)}
              />
            )}
          </aside>
        </div>
      )}

      <ForkDialog
        anchorNode={forkAnchor}
        providers={providerCatalog}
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
