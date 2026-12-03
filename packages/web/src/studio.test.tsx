import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('./firebase.js', () => ({
  initFirebaseAnalytics: vi.fn(async () => null),
  resolveGoogleRedirectResult: vi.fn(async () => null),
  watchAuthState: vi.fn(() => () => {}),
  signInWithGoogle: vi.fn(async () => null),
  signOutUser: vi.fn(async () => {}),
  configureRuntimeAuthEmulator: vi.fn(),
  hasRuntimeFirebaseAuth: vi.fn(() => true),
}));

import { buildDagFlow } from './dag/layout.js';
import { INITIAL_RUN_STATE, sseReducer } from './state/sseReducer.js';
import { ForkDialog } from './components/ForkDialog.js';
import { ApprovalModal } from './components/ApprovalModal.js';
import { AdminPanel } from './components/AdminPanel.js';
import { DagCanvas } from './components/DagCanvas.js';
import { NodeInspector } from './components/NodeInspector.js';
import { replaySessionStream, streamSessionWithBearer } from './api.js';
import { App } from './App.js';
import stylesCss from './styles.css?raw';
import { signInWithGoogle, signOutUser } from './firebase.js';
import type { DagNodeDto } from './types.js';

function makeNode(overrides: Partial<DagNodeDto> & { id: string }): DagNodeDto {
  return {
    sessionId: 'sess-1',
    parentId: null,
    type: 'user',
    payload: { content: 'hello' },
    provider: null,
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    latencyMs: 0,
    actorUid: 'u1',
    createdAt: 1000,
    branchLabel: 'main',
    ...overrides,
  };
}

describe('Phase 4 Studio Unit & RTL Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.location.hash = '#/';
    sessionStorage.clear();
    localStorage.clear();
  });

  it('transforms DAG tree into React Flow nodes/edges and collapses/expands long linear chains', () => {
    const chainNodes: DagNodeDto[] = [
      makeNode({ id: 'n1', parentId: null, type: 'user', payload: { content: 'Audit src' } }),
      makeNode({
        id: 'n2',
        parentId: 'n1',
        type: 'model',
        provider: 'nim',
        model: 'nemotron',
        tokensIn: 100,
        tokensOut: 40,
        latencyMs: 320,
      }),
      makeNode({ id: 'n3', parentId: 'n2', type: 'tool_call', payload: { name: 'read_file', arguments: {} } }),
      makeNode({
        id: 'n4',
        parentId: 'n3',
        type: 'tool_result',
        payload: { name: 'read_file', result: '[PROMPT_INJECTION_FLAGGED] [REDACTED]' },
      }),
      makeNode({ id: 'n5', parentId: 'n4', type: 'model', provider: 'groq', payload: { content: 'Done' } }),
    ];

    const collapsed = buildDagFlow(chainNodes, { collapseLongChains: true });
    expect(collapsed.nodes.some((n) => n.type === 'collapsedChain')).toBe(true);
    expect(collapsed.nodes.length).toBeLessThan(chainNodes.length);

    const expanded = buildDagFlow(chainNodes, { collapseLongChains: false });
    expect(expanded.nodes).toHaveLength(5);
    expect(expanded.edges).toHaveLength(4);
    const n4Flow = expanded.nodes.find((n) => n.id === 'n4');
    expect((n4Flow?.data as { signals: { injectionFlagged: boolean; redactedCount: number } }).signals).toEqual({
      injectionFlagged: true,
      redactedCount: 1,
    });
  });

  it('reduces SSE lifecycle events into live graph nodes, streaming preview, and pending approval', () => {
    let state = sseReducer(INITIAL_RUN_STATE, {
      type: 'RESET_RUN',
      sessionId: 's1',
      runId: 'r1',
      prompt: 'Fix bug',
      branchLabel: 'main',
      parentNodeId: null,
    });
    expect(state.liveNodes).toHaveLength(1);

    state = sseReducer(state, {
      type: 'SSE_EVENT',
      event: {
        type: 'skill_loaded',
        sessionId: 's1',
        runId: 'r1',
        timestamp: 1,
        skills: ['security-audit'],
        tokensSaved: 250,
      },
    });
    expect(state.activeSkills).toEqual(['security-audit']);
    expect(state.tokensSaved).toBe(250);

    state = sseReducer(state, {
      type: 'SSE_EVENT',
      event: {
        type: 'model_routed',
        sessionId: 's1',
        runId: 'r1',
        timestamp: 2,
        provider: 'groq',
        model: 'openai/gpt-oss-20b',
        reason: 'fast',
      },
    });
    state = sseReducer(state, {
      type: 'SSE_EVENT',
      event: { type: 'text_delta', sessionId: 's1', runId: 'r1', timestamp: 3, text: 'Checking...' },
    });
    state = sseReducer(state, {
      type: 'SSE_EVENT',
      event: {
        type: 'tool_call',
        sessionId: 's1',
        runId: 'r1',
        timestamp: 4,
        callId: 'c1',
        name: 'write_file',
        args: { path: 'a.ts' },
      },
    });
    state = sseReducer(state, {
      type: 'SSE_EVENT',
      event: {
        type: 'approval_required',
        sessionId: 's1',
        runId: 'r1',
        timestamp: 5,
        callId: 'c1',
        toolName: 'write_file',
        args: { path: 'a.ts' },
        reason: 'Prompt-injection defense: argument matches untrusted output',
      },
    });

    expect(state.liveNodes).toHaveLength(3);
    expect(state.streamingText).toBe('Checking...');
    expect(state.pendingApproval?.callId).toBe('c1');
    expect(state.pendingApproval?.isTaintWarning).toBe(true);

    state = sseReducer(state, {
      type: 'SSE_EVENT',
      event: { type: 'done', sessionId: 's1', runId: 'r1', timestamp: 6 },
    });
    expect(state.running).toBe(false);
    expect(state.pendingApproval).toBeNull();
  });

  it('submits ForkDialog overrides payload cleanly', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => {});
    const onClose = vi.fn();
    const anchor = makeNode({ id: 'anchor-1234', type: 'model' });

    render(
      <ForkDialog
        anchorNode={anchor}
        providers={[
          { id: 'groq', label: 'Groq', defaultModel: 'openai/gpt-oss-20b' },
          { id: 'nim', label: 'NVIDIA NIM', defaultModel: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
        ]}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    );

    const branchInput = screen.getByPlaceholderText('nim-audit-branch');
    await user.clear(branchInput);
    await user.type(branchInput, 'nim-alt');

    await user.type(screen.getByPlaceholderText(/Continue with an alternative prompt/i), 'Try NIM');
    await user.selectOptions(screen.getByLabelText(/Provider Override/i), 'nim');
    await user.type(screen.getByLabelText(/Model Override/i), 'nvidia/nemotron-3.5-lightning-30b-a3b');
    await user.type(screen.getByPlaceholderText('security-audit, pr-review'), 'security-audit, pr-review');

    await user.click(screen.getByRole('button', { name: /Create Fork Branch/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith('anchor-1234', {
      branchLabel: 'nim-alt',
      prompt: 'Try NIM',
      provider: 'nim',
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      skills: ['security-audit', 'pr-review'],
    });
  });

  it('renders ApprovalModal with taint warning and dispatches Approve / Deny actions', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn(async () => {});

    render(
      <ApprovalModal
        approval={{
          sessionId: 's1',
          callId: 'call-99',
          toolName: 'write_file',
          args: { path: 'src/out.ts', content: 'abc' },
          reason: 'Prompt-injection defense taint',
          isTaintWarning: true,
        }}
        onDecision={onDecision}
      />
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Prompt-Injection Taint Warning/i)).toBeInTheDocument();
    expect(screen.getByText('write_file')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Approve Execution/i }));
    expect(onDecision).toHaveBeenCalledWith('call-99', true);

    await user.click(screen.getByRole('button', { name: /Deny/i }));
    expect(onDecision).toHaveBeenCalledWith('call-99', false);
  });

  it('gates AdminPanel behind role=admin and loads admin telemetry for admins', async () => {
    const { rerender } = render(<AdminPanel baseUrl="http://127.0.0.1:3100" role="user" />);
    expect(screen.getByText(/Admin Access Required/i)).toBeInTheDocument();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/users')) {
        return new Response(
          JSON.stringify({
            users: [{ uid: 'u1', email: 'a@b.com', role: 'user', createdAt: 1, lastSeenAt: 1, disabled: false }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/admin/audit')) {
        return new Response(
          JSON.stringify({
            entries: [{ id: 'a1', uid: 'u1', action: 'session.create', resource: 's1', ip: '127.0.0.1', result: 'allowed', details: null, createdAt: 1 }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/plugins')) return new Response(JSON.stringify({ plugins: [] }), { status: 200 });
      if (url.includes('/skills')) return new Response(JSON.stringify({ skills: [] }), { status: 200 });
      if (url.includes('/providers')) return new Response(JSON.stringify({ providers: [] }), { status: 200 });
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    rerender(<AdminPanel baseUrl="http://127.0.0.1:3100" token="admin-tok" role="admin" />);

    await waitFor(() => {
      expect(screen.getByTestId('admin-panel')).toBeInTheDocument();
      expect(screen.getByText('a@b.com')).toBeInTheDocument();
      expect(screen.getByText('session.create')).toBeInTheDocument();
    });
  });

  it('SSE client sends Authorization Bearer header and never puts token or ticket in the URL', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const encoder = new TextEncoder();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        calls.push({ url, headers });

        const payload = url.includes('/replay')
          ? 'event: replay_node\ndata: {"index":0,"total":1,"node":{"id":"n1","sessionId":"s1","parentId":null,"type":"user","payload":{"content":"hi"},"provider":null,"model":null,"tokensIn":0,"tokensOut":0,"latencyMs":0,"actorUid":"u1","createdAt":1,"branchLabel":"main"}}\n\n'
          : 'event: done\ndata: {"type":"done","sessionId":"s1","runId":"r1","timestamp":1}\n\n';

        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(payload));
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      })
    );

    const events: unknown[] = [];
    await streamSessionWithBearer('http://127.0.0.1:3100', 'jwt-secret-xyz', 'sess-1', 'run-7', (ev) =>
      events.push(ev)
    );
    const replayed: unknown[] = [];
    await replaySessionStream('http://127.0.0.1:3100', 'jwt-secret-xyz', 'sess-1', { delayMs: 0 }, (n) =>
      replayed.push(n)
    );

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const parsed = new URL(call.url);
      expect(parsed.searchParams.has('token')).toBe(false);
      expect(parsed.searchParams.has('ticket')).toBe(false);
      expect(parsed.searchParams.has('apiKey')).toBe(false);
      expect(parsed.searchParams.has('access_token')).toBe(false);
      expect(call.url).not.toContain('jwt-secret-xyz');
      expect(call.headers.Authorization).toBe('Bearer jwt-secret-xyz');
    }
    expect(events).toHaveLength(1);
    expect(replayed).toHaveLength(1);
  });

  it('renders DagCanvas features (collapse/expand, minimap, search, scrubber, right-click Fork, badges & markers)', async () => {
    const user = userEvent.setup();
    const nodes: DagNodeDto[] = [
      makeNode({ id: 'n1', parentId: null, type: 'user', payload: { content: 'Start' } }),
      makeNode({ id: 'n2', parentId: 'n1', type: 'model', provider: 'groq', model: 'gpt-oss', latencyMs: 50 }),
      makeNode({ id: 'n3', parentId: 'n2', type: 'tool_call', payload: { name: 'read_file', arguments: {} } }),
      makeNode({
        id: 'n4',
        parentId: 'n3',
        type: 'tool_result',
        payload: { name: 'read_file', result: '[PROMPT_INJECTION_FLAGGED] leak [REDACTED]' },
      }),
      makeNode({ id: 'n5', parentId: 'n4', type: 'model', provider: 'nim', model: 'nemotron', tokensIn: 90 }),
    ];

    const onSelectNode = vi.fn();
    const onRequestFork = vi.fn();
    const onScrubberChange = vi.fn();
    const onSearchChange = vi.fn();

    function Wrapper() {
      const [search, setSearch] = React.useState('');
      const [scrub, setScrub] = React.useState<number | null>(null);
      return (
        <div style={{ width: 900, height: 600 }}>
          <DagCanvas
            nodes={nodes}
            selectedNodeId={null}
            onSelectNode={onSelectNode}
            onRequestFork={onRequestFork}
            branchFilter="ALL"
            onBranchFilterChange={() => {}}
            searchQuery={search}
            onSearchQueryChange={(q) => {
              setSearch(q);
              onSearchChange(q);
            }}
            scrubberIndex={scrub}
            onScrubberChange={(v) => {
              setScrub(v);
              onScrubberChange(v);
            }}
            onReplayStream={() => {}}
            replaying={false}
            activeSkills={['security-audit']}
            tokensSaved={400}
            lastModelRoute={{ provider: 'groq', model: 'gpt-oss', reason: 'fast' }}
          />
          <NodeInspector
            node={nodes[3]!}
            allNodes={nodes}
            onSelectNode={onSelectNode}
            onRequestFork={onRequestFork}
          />
        </div>
      );
    }

    render(<Wrapper />);

    // Minimap & Inspector markers
    expect(screen.getByLabelText(/DAG minimap/i)).toBeInTheDocument();
    expect(screen.getByTestId('inspector-injection-alert')).toBeInTheDocument();
    expect(screen.getByTestId('inspector-redaction-alert')).toBeInTheDocument();

    // Collapsed chain appears initially; click auto-collapse toggle -> reveals middle nodes + badges
    const collapsedCard = screen.getByTestId(/^collapsed-chain-/);
    expect(collapsedCard).toBeInTheDocument();
    await user.click(screen.getByTestId('auto-collapse-btn'));

    expect(screen.getByTestId('dag-node-n4')).toBeInTheDocument();
    expect(screen.getByTestId('provider-badge-groq')).toBeInTheDocument();
    expect(screen.getByTestId('provider-badge-nim')).toBeInTheDocument();
    expect(screen.getByTestId('node-injection-marker')).toBeInTheDocument();
    expect(screen.getByTestId('node-redaction-marker')).toBeInTheDocument();

    // Search filter
    await user.type(screen.getByLabelText('Search DAG nodes'), 'nemotron');
    expect(onSearchChange).toHaveBeenCalledWith('nemotron');

    // Timeline scrubber step back
    await user.click(screen.getByLabelText('Step timeline back'));
    expect(onScrubberChange).toHaveBeenCalledWith(4);
    expect(screen.getByTestId('scrubber-label')).toHaveTextContent('4/5');

    // Right-click node -> Fork from here
    fireEvent.contextMenu(screen.getByTestId('dag-node-n1'));
    const forkMenuItem = await screen.findByRole('menuitem', { name: /Fork from here/i });
    await user.click(forkMenuItem);
    expect(onRequestFork).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }));
  });

  it('hides Admin tab for non-admin users, toggles theme, and handles keyboard shortcuts (Ctrl+K, Arrows, Escape)', async () => {
    const user = userEvent.setup();
    let currentRole: 'user' | 'admin' = 'user';
    const sampleNodes = [
      makeNode({ id: 'k1', parentId: null, type: 'user', payload: { content: 'First' } }),
      makeNode({ id: 'k2', parentId: 'k1', type: 'model', provider: 'groq', payload: { content: 'Second' } }),
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({ status: 'ok', authDisabled: false, sandboxMode: 'local', providers: [] }),
            { status: 200 }
          );
        }
        if (url.endsWith('/auth/config')) {
          return new Response(
            JSON.stringify({ mode: 'firebase', googleEnabled: true, projectId: 'proj-test', requireLogin: true }),
            { status: 200 }
          );
        }
        if (url.endsWith('/auth/me')) {
          return new Response(
            JSON.stringify({
              uid: `uid-${currentRole}`,
              email: `${currentRole}@example.com`,
              role: currentRole,
              via: 'firebase',
              scopes: ['*'],
              dailyTokensUsed: 0,
              dailyTokenBudget: 100000,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/sessions')) {
          return new Response(
            JSON.stringify({
              sessions: [{ id: 'sess-kbd', ownerUid: `uid-${currentRole}`, title: 'Kbd', createdAt: 1, updatedAt: 1 }],
            }),
            { status: 200 }
          );
        }
        if (url.includes('/tree')) {
          return new Response(
            JSON.stringify({
              nodes: sampleNodes,
              branches: [{ branchLabel: 'main', headNodeId: 'k2', createdAt: 1 }],
              pagination: { totalCount: 2, offset: 0, limit: 500, hasMore: false },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/cost-report')) {
          return new Response(
            JSON.stringify({
              sessionId: 'sess-kbd',
              totals: { calls: 1, tokensIn: 10, tokensOut: 10, totalTokens: 20, estimatedCostUsd: 0 },
              byProvider: {},
              byBranch: [],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ users: [], entries: [], plugins: [], skills: [], providers: [] }), {
          status: 200,
        });
      })
    );

    window.location.hash = '#/login';
    render(<App />);

    // Sign in as non-admin user via Bearer token drawer -> Admin tab must remain hidden
    await user.click(await screen.findByTestId('dev-auth-toggle'));
    await user.type(screen.getByLabelText('Bearer token or API key'), 'user-token');
    await user.click(screen.getByTestId('connect-token-btn'));
    await waitFor(() => expect(screen.getByTestId('actor-role-badge')).toHaveTextContent('user'));
    expect(screen.queryByTestId('tab-admin')).toBeNull();

    // Theme toggle dark -> light -> dark
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    await user.click(screen.getByTestId('theme-toggle-btn'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Ctrl+K focuses search input
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(screen.getByLabelText('Search DAG nodes'));

    // Blur input so ArrowLeft / ArrowRight scrubber shortcuts run
    (document.activeElement as HTMLElement).blur();
    await waitFor(() => expect(screen.getByTestId('scrubber-label')).toHaveTextContent('2/2'));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('scrubber-label')).toHaveTextContent('1/2');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('scrubber-label')).toHaveTextContent('2/2');

    // Open ForkDialog from NodeInspector -> Escape closes it
    await user.click(screen.getByRole('button', { name: /Fork from here/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // Sign out returns to Landing, then navigate to login & reconnect as admin -> Admin tab becomes visible
    currentRole = 'admin';
    await user.click(screen.getByTestId('signout-btn'));
    await waitFor(() => expect(screen.getByTestId('landing-page')).toBeInTheDocument());
    await user.click(screen.getByTestId('landing-signin-btn'));
    await user.click(await screen.findByTestId('dev-auth-toggle'));
    await user.type(screen.getByLabelText('Bearer token or API key'), 'admin-token');
    await user.click(screen.getByTestId('connect-token-btn'));
    await waitFor(() => expect(screen.getByTestId('tab-admin')).toBeInTheDocument());
  });

  it('redirects unauthenticated users on #/studio or unknown hash to #/login and renders landing CTA', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ status: 'ok', authDisabled: false, providers: [] }), { status: 200 });
        }
        if (url.endsWith('/auth/config')) {
          return new Response(
            JSON.stringify({ mode: 'firebase', googleEnabled: true, projectId: 'proj-1', requireLogin: true }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
      })
    );

    // Unauthenticated #/studio redirects to #/login without showing "Continue as local admin"
    window.location.hash = '#/studio';
    const { unmount } = render(<App />);
    await waitFor(() => expect(window.location.hash).toBe('#/login'));
    expect(screen.getByTestId('login-card')).toBeInTheDocument();
    expect(screen.getByTestId('google-signin-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('dev-bypass-continue-btn')).toBeNull();
    expect(screen.queryByTestId('dev-bypass-banner')).toBeNull();
    unmount();

    // Unauthenticated unknown route redirects to #/login
    window.location.hash = '#/unknown-route';
    const second = render(<App />);
    await waitFor(() => expect(window.location.hash).toBe('#/login'));
    second.unmount();

    // Landing page renders CTA, features, lifecycle, screenshot, footer version, and navigates to #/login
    window.location.hash = '#/';
    render(<App />);
    const landing = await screen.findByTestId('landing-page');
    expect(landing).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /Agent Harness/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /Event-Driven Kernel/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /Progressive Skills/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /Sandbox & DAG Time-Travel/i })).toBeInTheDocument();
    expect(screen.getByTestId('landing-github-link')).toBeInTheDocument();
    expect(screen.getByAltText(/Agent Harness DAG Studio/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('landing-signin-btn'));
    await waitFor(() => expect(window.location.hash).toBe('#/login'));
  });

  it('redirects to #/studio after Google login, handles popup-blocked errors, and returns to #/ on sign out', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ status: 'ok', authDisabled: false, providers: [] }), { status: 200 });
        }
        if (url.endsWith('/auth/config')) {
          return new Response(
            JSON.stringify({ mode: 'firebase', googleEnabled: true, projectId: 'proj-1', requireLogin: true }),
            { status: 200 }
          );
        }
        if (url.endsWith('/auth/me')) {
          return new Response(
            JSON.stringify({
              uid: 'google-u1',
              email: 'alice@example.com',
              role: 'user',
              via: 'firebase',
              scopes: ['*'],
              dailyTokensUsed: 0,
              dailyTokenBudget: 100000,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/sessions')) {
          return new Response(JSON.stringify({ sessions: [] }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      })
    );

    vi.mocked(signInWithGoogle).mockRejectedValueOnce(
      Object.assign(new Error('Firebase: Error (auth/unauthorized-domain).'), { code: 'auth/unauthorized-domain' })
    );

    window.location.hash = '#/login';
    render(<App />);

    await user.click(await screen.findByTestId('google-signin-btn'));
    expect(await screen.findByTestId('unauthorized-domain-alert')).toHaveTextContent(/auth\/unauthorized-domain/i);

    vi.mocked(signInWithGoogle).mockRejectedValueOnce(
      Object.assign(new Error('Popup blocked by browser'), { code: 'auth/popup-blocked' })
    );

    await user.click(screen.getByTestId('google-signin-btn'));
    expect(await screen.findByTestId('popup-blocked-alert')).toHaveTextContent(/popup was blocked/i);

    vi.mocked(signInWithGoogle).mockResolvedValueOnce({
      uid: 'google-u1',
      email: 'alice@example.com',
      photoURL: null,
      getIdToken: async () => 'fake-google-id-token',
    } as unknown as import('firebase/auth').User);

    await user.click(screen.getByTestId('google-signin-btn'));
    await waitFor(() => expect(window.location.hash).toBe('#/studio'));
    expect(await screen.findByTestId('actor-email')).toHaveTextContent('alice@example.com');
    expect(screen.getByTestId('actor-role-badge')).toHaveTextContent('user');
    expect(screen.queryByTestId('viewer-readonly-banner')).toBeNull();

    await user.click(screen.getByTestId('signout-btn'));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
    expect(vi.mocked(signOutUser)).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('landing-page')).toBeInTheDocument();
  });

  it('gates dev_bypass behind landing/login with sessionStorage persistence and displays persistent DEV MODE banner', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ status: 'ok', authDisabled: true, providers: [] }), { status: 200 });
        }
        if (url.endsWith('/auth/config')) {
          return new Response(
            JSON.stringify({ mode: 'dev_bypass', googleEnabled: false, projectId: null, requireLogin: true }),
            { status: 200 }
          );
        }
        if (url.endsWith('/auth/me')) {
          return new Response(
            JSON.stringify({
              uid: 'local-dev-admin',
              email: 'dev@localhost',
              role: 'admin',
              via: 'dev_bypass',
              scopes: ['*'],
              dailyTokensUsed: 0,
              dailyTokenBudget: 100000,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/sessions')) {
          return new Response(JSON.stringify({ sessions: [] }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      })
    );

    // Even in dev_bypass, landing page renders first (no automatic redirect to studio)
    window.location.hash = '#/';
    render(<App />);
    expect(await screen.findByTestId('landing-page')).toBeInTheDocument();

    await user.click(screen.getByTestId('landing-signin-btn'));
    await waitFor(() => expect(window.location.hash).toBe('#/login'));

    // Dev bypass shows "Continue as local admin" instead of Google button
    expect(screen.queryByTestId('google-signin-btn')).toBeNull();
    const bypassBtn = await screen.findByTestId('dev-bypass-continue-btn');
    await user.click(bypassBtn);

    await waitFor(() => expect(window.location.hash).toBe('#/studio'));
    expect(sessionStorage.getItem('harness_dev_bypass_accepted')).toBe('1');
    const banner = await screen.findByTestId('dev-bypass-banner');
    expect(banner).toHaveTextContent('DEV MODE: authentication is disabled. Local only.');
    await user.click(screen.getByTestId('use-real-signin-btn'));
    expect(screen.getByTestId('real-signin-instructions')).toBeInTheDocument();

    // Sign out clears sessionStorage bypass choice and returns to #/
    await user.click(screen.getByTestId('signout-btn'));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
    expect(sessionStorage.getItem('harness_dev_bypass_accepted')).toBeNull();
  });

  it('displays read-only viewer banner when authenticated user has viewer role', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ status: 'ok', authDisabled: false, providers: [] }), { status: 200 });
        }
        if (url.endsWith('/auth/config')) {
          return new Response(
            JSON.stringify({ mode: 'firebase', googleEnabled: true, projectId: 'proj-1', requireLogin: true }),
            { status: 200 }
          );
        }
        if (url.endsWith('/auth/me')) {
          return new Response(
            JSON.stringify({
              uid: 'viewer-1',
              email: 'viewer@example.com',
              role: 'viewer',
              via: 'firebase',
              scopes: ['*'],
              dailyTokensUsed: 0,
              dailyTokenBudget: 100000,
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/sessions')) {
          return new Response(JSON.stringify({ sessions: [] }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      })
    );

    vi.mocked(signInWithGoogle).mockResolvedValueOnce({
      uid: 'viewer-1',
      email: 'viewer@example.com',
      photoURL: null,
      getIdToken: async () => 'viewer-tok',
    } as unknown as import('firebase/auth').User);

    window.location.hash = '#/login';
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('google-signin-btn'));

    const banner = await screen.findByTestId('viewer-readonly-banner');
    expect(banner).toHaveTextContent(/Read-only viewer role/i);
    expect(screen.getByTestId('send-prompt-btn')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Create new session' })).toBeDisabled();
  });

  it('defines neutral true-black dark theme CSS tokens, leaves light unchanged, and persists theme + prefers-color-scheme', async () => {
    const darkBlock = stylesCss.match(/:root,\s*\[data-theme="dark"\]\s*\{([\s\S]*?)\r?\n\}/)?.[1] ?? '';
    const lightBlock = stylesCss.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\r?\n\}/)?.[1] ?? '';

    expect(darkBlock).toContain('--bg: #000000;');
    expect(darkBlock).toContain('--surface: #0a0a0a;');
    expect(darkBlock).toContain('--surface-2: #111111;');
    expect(darkBlock).toContain('--border: #1f1f1f;');
    expect(darkBlock).toContain('--border-strong: #2a2a2a;');
    expect(darkBlock).toContain('--text: #f4f4f5;');
    expect(darkBlock).toContain('--text-muted: #a1a1aa;');
    expect(darkBlock).toContain('--xy-background-color: var(--bg);');

    expect(lightBlock).toContain('--bg: #f1f5f9;');
    expect(lightBlock).toContain('--surface: #ffffff;');
    expect(lightBlock).toContain('--border: #cbd5e1;');
    expect(lightBlock).toContain('--text: #0f172a;');
    expect(lightBlock).toContain('--muted: #475569;');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ status: 'ok', authDisabled: false, providers: [] }), { status: 200 });
        }
        if (url.endsWith('/auth/config')) {
          return new Response(
            JSON.stringify({ mode: 'firebase', googleEnabled: true, projectId: 'proj-test', requireLogin: true }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 200 });
      })
    );

    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: light)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const user = userEvent.setup();
      window.location.hash = '#/login';
      const firstMount = render(<App />);
      await screen.findByTestId('login-card');
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');

      // Explicit toggle persists dark override in localStorage
      await user.click(screen.getByTestId('theme-toggle-btn'));
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(localStorage.getItem('harness_studio_theme')).toBe('dark');
      firstMount.unmount();

      // Re-mount still obeys persisted dark even when OS prefers light
      render(<App />);
      await screen.findByTestId('login-card');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
