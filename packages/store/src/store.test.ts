import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { HarnessStore } from './store.js';

describe('HarnessStore', () => {
  let store: HarnessStore;

  beforeEach(() => {
    store = new HarnessStore(':memory:');
    store.upsertUser({ uid: 'user-1', email: 'alice@example.com', role: 'user' });
    store.upsertUser({ uid: 'user-2', email: 'bob@example.com', role: 'viewer' });
  });

  afterEach(() => {
    store.close();
  });

  it('enforces cross-user session isolation unless admin', () => {
    const session = store.createSession({ ownerUid: 'user-1', title: 'Secret' });
    expect(store.getSessionForActor(session.id, 'user-1', 'user')?.id).toBe(session.id);
    expect(store.getSessionForActor(session.id, 'user-2', 'viewer')).toBeNull();
    expect(store.getSessionForActor(session.id, 'admin-1', 'admin')?.id).toBe(session.id);
  });

  it('appends nodes, walks getPath, and rebuilds message history', () => {
    const session = store.createSession({ ownerUid: 'user-1' });
    const sys = store.appendNode({
      sessionId: session.id,
      parentId: null,
      type: 'system',
      payload: { content: 'You are a helpful auditor.' },
      actorUid: 'user-1',
    });
    const usr = store.appendNode({
      sessionId: session.id,
      parentId: sys.id,
      type: 'user',
      payload: { content: 'Check app.ts' },
      actorUid: 'user-1',
    });
    const mdl = store.appendNode({
      sessionId: session.id,
      parentId: usr.id,
      type: 'model',
      payload: {
        content: '',
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: '{"path":"app.ts"}' }],
      },
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      tokensIn: 120,
      tokensOut: 30,
      latencyMs: 180,
      actorUid: 'user-1',
    });
    const res = store.appendNode({
      sessionId: session.id,
      parentId: mdl.id,
      type: 'tool_result',
      payload: { callId: 'call-1', name: 'read_file', result: 'const x = 1;' },
      actorUid: 'user-1',
    });

    const path = store.getPath(res.id);
    expect(path.map((n) => n.id)).toEqual([sys.id, usr.id, mdl.id, res.id]);

    const rebuilt = store.rebuildMessages(res.id);
    expect(rebuilt).toHaveLength(4);
    expect(rebuilt[0]).toEqual({ role: 'system', content: 'You are a helpful auditor.' });
    expect(rebuilt[1]).toEqual({ role: 'user', content: 'Check app.ts' });
    expect(rebuilt[2]?.role).toBe('assistant');
    expect(rebuilt[2]?.toolCalls?.[0]?.name).toBe('read_file');
    expect(rebuilt[3]).toEqual({
      role: 'tool',
      content: 'const x = 1;',
      toolCallId: 'call-1',
      name: 'read_file',
    });
  });

  it('supports DAG forking, branch listing, and branch diff with provider metrics', () => {
    const session = store.createSession({ ownerUid: 'user-1' });
    const root = store.appendNode({
      sessionId: session.id,
      parentId: null,
      type: 'user',
      payload: { content: 'Audit code' },
      actorUid: 'user-1',
      branchLabel: 'main',
    });
    store.appendNode({
      sessionId: session.id,
      parentId: root.id,
      type: 'model',
      payload: { content: 'Groq answer' },
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      tokensIn: 100,
      tokensOut: 50,
      latencyMs: 150,
      actorUid: 'user-1',
      branchLabel: 'main',
    });

    const forkRes = store.fork(root.id, {
      branchLabel: 'nim-branch',
      provider: 'nim',
      model: 'meta/llama-3.3-70b-instruct',
    });
    store.appendNode({
      sessionId: session.id,
      parentId: forkRes.headNodeId,
      type: 'model',
      payload: { content: 'NIM deep analysis' },
      provider: 'nim',
      model: 'meta/llama-3.3-70b-instruct',
      tokensIn: 100,
      tokensOut: 220,
      latencyMs: 900,
      actorUid: 'user-1',
      branchLabel: 'nim-branch',
    });

    const children = store.getChildren(root.id);
    expect(children).toHaveLength(2);

    const branches = store.listBranches(session.id);
    expect(branches.map((b) => b.branchLabel).sort()).toEqual(['main', 'nim-branch']);

    const diff = store.diffBranches(session.id, 'main', 'nim-branch');
    expect(diff.commonAncestorId).toBe(root.id);
    expect(diff.branchAOnlyNodes).toHaveLength(1);
    expect(diff.branchBOnlyNodes).toHaveLength(2);
    expect(diff.metricsA.byProvider.groq?.avgLatencyMs).toBe(150);
    expect(diff.metricsB.byProvider.nim?.tokensOut).toBe(220);
  });

  it('tracks daily token usage and audit log', () => {
    store.incrementDailyTokens('user-1', 250, '2026-11-29');
    store.incrementDailyTokens('user-1', 150, '2026-11-29');
    expect(store.getDailyTokens('user-1', '2026-11-29')).toBe(400);

    store.appendAuditLog({
      uid: 'user-1',
      action: 'session.create',
      resource: 'session:1',
      ip: '127.0.0.1',
      result: 'allowed',
    });
    const logs = store.queryAuditLogs({ uid: 'user-1' });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.action).toBe('session.create');

    const csv = store.exportAuditLogsCsv([
      { ...logs[0]!, details: { note: '=1+1' }, action: '=cmd' },
    ]);
    expect(csv).toContain('id,uid,action,resource');
    expect(csv).toContain("\"'=cmd\"");

    expect(store.pruneAuditLogs(90)).toBe(0);
  });

  it('computes per-session cost report broken down by provider and branch', () => {
    const session = store.createSession({ ownerUid: 'user-1' });
    const root = store.appendNode({
      sessionId: session.id,
      parentId: null,
      type: 'user',
      payload: { content: 'Compare models' },
      actorUid: 'user-1',
      branchLabel: 'main',
    });
    store.appendNode({
      sessionId: session.id,
      parentId: root.id,
      type: 'model',
      payload: { content: 'Groq reply' },
      provider: 'groq',
      model: 'openai/gpt-oss-20b',
      tokensIn: 1000,
      tokensOut: 500,
      latencyMs: 120,
      actorUid: 'user-1',
      branchLabel: 'main',
    });
    const f = store.fork(root.id, { branchLabel: 'nim-fork', provider: 'nim' });
    store.appendNode({
      sessionId: session.id,
      parentId: f.headNodeId,
      type: 'model',
      payload: { content: 'NIM reply' },
      provider: 'nim',
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      tokensIn: 1000,
      tokensOut: 1000,
      latencyMs: 450,
      actorUid: 'user-1',
      branchLabel: 'nim-fork',
    });

    const report = store.getSessionCostReport(session.id, {
      groq: { inputPer1M: 0.1, outputPer1M: 0.3 },
      nim: { inputPer1M: 0.25, outputPer1M: 0.75 },
    });
    expect(report.totals.calls).toBe(2);
    expect(report.totals.totalTokens).toBe(3500);
    expect(report.byProvider.groq?.estimatedCostUsd).toBeGreaterThan(0);
    expect(report.byProvider.nim?.avgLatencyMs).toBe(450);
    expect(report.byBranch.map((b) => b.branchLabel).sort()).toEqual(['main', 'nim-fork']);
  });

  it('supports paged node queries, branch filtering, and session export/import re-keying', () => {
    const session = store.createSession({ ownerUid: 'user-1', title: 'Portable' });
    const n1 = store.appendNode({
      sessionId: session.id,
      parentId: null,
      type: 'user',
      payload: { content: 'First' },
      actorUid: 'user-1',
      branchLabel: 'main',
    });
    const n2 = store.appendNode({
      sessionId: session.id,
      parentId: n1.id,
      type: 'model',
      payload: { content: 'Second' },
      provider: 'groq',
      tokensIn: 10,
      tokensOut: 20,
      actorUid: 'user-1',
      branchLabel: 'main',
    });
    store.fork(n2.id, { branchLabel: 'alt', prompt: 'Alt prompt' }, 'user-1');

    const paged = store.getSessionNodesPaged(session.id, { offset: 0, limit: 1 });
    expect(paged.nodes).toHaveLength(1);
    expect(paged.totalCount).toBe(4);
    expect(paged.hasMore).toBe(true);

    const altOnly = store.getSessionNodesPaged(session.id, { branch: 'alt' });
    expect(altOnly.totalCount).toBe(2);
    expect(altOnly.nodes.every((n) => n.branchLabel === 'alt')).toBe(true);

    const bundle = store.exportSessionBundle(session.id)!;
    expect(bundle.nodes).toHaveLength(4);

    // Import as user-2 -> re-keys sessionId, node IDs, and actorUid
    const imported = store.importSessionBundle(bundle, 'user-2');
    expect(imported.session.id).not.toBe(session.id);
    expect(imported.session.ownerUid).toBe('user-2');
    expect(imported.importedNodesCount).toBe(4);
    const importedNodes = store.getSessionNodes(imported.session.id);
    expect(importedNodes.every((n) => n.actorUid === 'user-2' && !bundle.nodes.some((b) => b.id === n.id))).toBe(
      true
    );
  });
});
