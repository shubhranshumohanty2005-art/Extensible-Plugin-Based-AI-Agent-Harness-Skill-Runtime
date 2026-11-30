import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DecodedFirebaseToken, FirebaseAuthVerifier } from '@agent-harness/auth';
import { DockerExecutor } from '@agent-harness/sandbox';
import { MockProvider } from '@agent-harness/core';
import { fileURLToPath } from 'node:url';
import { buildHarnessServer, type HarnessApp } from './app.js';
import { loadConfigFromEnv } from './config.js';

function makeVerifier(tokens: Record<string, DecodedFirebaseToken>): FirebaseAuthVerifier {
  return {
    async verifyIdToken(token: string): Promise<DecodedFirebaseToken> {
      const entry = tokens[token];
      if (!entry) throw new Error('Invalid token');
      return entry;
    },
    async setCustomUserClaims() {},
    async revokeRefreshTokens() {},
    async updateUser() {},
    async getUser(uid) {
      return { uid };
    },
    async getUserByEmail(email) {
      return { uid: 'uid-by-email', email };
    },
  };
}

describe('Fastify Server Auth, RBAC, Isolation, SSE Tickets & Rate Limits', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupApp(opts?: { globalMax?: number }) {
    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-srv-'));
    mkdirSync(path.join(tmp, 'plugins'), { recursive: true });
    mkdirSync(path.join(tmp, 'skills'), { recursive: true });
    mkdirSync(path.join(tmp, 'src'), { recursive: true });
    writeFileSync(path.join(tmp, 'src', 'db.ts'), 'const q = `SELECT * FROM users WHERE id = ${id}`;');

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const verifier = makeVerifier({
      'tok-alice': { uid: 'alice', email: 'alice@example.com', email_verified: true, role: 'user', exp: futureExp },
      'tok-bob': { uid: 'bob', email: 'bob@example.com', email_verified: true, role: 'user', exp: futureExp },
      'tok-viewer': { uid: 'viewer', email: 'viewer@example.com', email_verified: true, exp: futureExp },
      'tok-admin': { uid: 'admin', email: 'admin@example.com', email_verified: true, role: 'admin', exp: futureExp },
    });

    const config = loadConfigFromEnv({
      HOST: '127.0.0.1',
      PORT: '0',
      DB_PATH: ':memory:',
      AUTH_DISABLED: 'false',
      REQUIRE_EMAIL_VERIFIED: 'true',
      ALLOW_SELF_SERVE: 'false',
      CORS_ORIGINS: 'http://localhost:3000',
      RATE_LIMIT_GLOBAL_MAX: String(opts?.globalMax ?? 100),
      MOCK_PROVIDER: 'true',
      WORKSPACE_ROOT: tmp,
      PLUGINS_DIR: './plugins',
      SKILLS_DIR: './skills',
    });

    const app: HarnessApp = await buildHarnessServer({
      config,
      firebaseVerifier: verifier,
      providers: [new MockProvider()],
      enablePluginWatcher: false,
    });

    cleanups.push(async () => {
      await app.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    return app;
  }

  it('enforces RBAC (viewer cannot create/run sessions) and cross-user isolation (404)', async () => {
    const app = await setupApp();

    // Missing role defaults to viewer -> cannot create session
    const viewerSession = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { authorization: 'Bearer tok-viewer' },
      payload: { title: 'Test' },
    });
    expect(viewerSession.statusCode).toBe(403);

    // Alice creates session
    const aliceCreate = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { authorization: 'Bearer tok-alice' },
      payload: { title: 'Alice Session' },
    });
    expect(aliceCreate.statusCode).toBe(201);
    const sessionId = (aliceCreate.json() as { session: { id: string } }).session.id;

    // Bob cannot access Alice's session -> gets 404 (not 403)
    const bobGet = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}`,
      headers: { authorization: 'Bearer tok-bob' },
    });
    expect(bobGet.statusCode).toBe(404);

    // Admin can access Alice's session and view audit log
    const adminGet = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}`,
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(adminGet.statusCode).toBe(200);

    const adminAudit = await app.fastify.inject({
      method: 'GET',
      url: '/admin/audit',
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(adminAudit.statusCode).toBe(200);

    // Every admin route must return 403 for non-admin roles ('user' and 'viewer')
    for (const nonAdminToken of ['tok-alice', 'tok-viewer']) {
      const adminChecks = await Promise.all([
        app.fastify.inject({ method: 'GET', url: '/admin/users', headers: { authorization: `Bearer ${nonAdminToken}` } }),
        app.fastify.inject({
          method: 'PATCH',
          url: '/admin/users/alice',
          headers: { authorization: `Bearer ${nonAdminToken}` },
          payload: { role: 'admin' },
        }),
        app.fastify.inject({ method: 'GET', url: '/admin/audit', headers: { authorization: `Bearer ${nonAdminToken}` } }),
        app.fastify.inject({
          method: 'GET',
          url: '/admin/audit/export?format=json',
          headers: { authorization: `Bearer ${nonAdminToken}` },
        }),
        app.fastify.inject({
          method: 'POST',
          url: '/plugins/fs-tools/reload',
          headers: { authorization: `Bearer ${nonAdminToken}` },
        }),
        app.fastify.inject({
          method: 'DELETE',
          url: '/plugins/fs-tools',
          headers: { authorization: `Bearer ${nonAdminToken}` },
        }),
        app.fastify.inject({ method: 'GET', url: '/providers', headers: { authorization: `Bearer ${nonAdminToken}` } }),
      ]);
      for (const res of adminChecks) {
        expect(res.statusCode).toBe(403);
      }
    }
  });

  it('supports API keys, Bearer SSE streams, and rejects query-string credentials', async () => {
    const app = await setupApp();

    const keyRes = await app.fastify.inject({
      method: 'POST',
      url: '/auth/api-keys',
      headers: { authorization: 'Bearer tok-alice' },
      payload: { name: 'cli-test' },
    });
    expect(keyRes.statusCode).toBe(201);
    const { apiKey } = keyRes.json() as { apiKey: string };

    const createSess = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { authorization: `Bearer ${apiKey}` },
      payload: { title: 'API Key Session' },
    });
    expect(createSess.statusCode).toBe(201);
    const sessionId = (createSess.json() as { session: { id: string } }).session.id;

    // Rejects query string tokens, apiKey, and legacy ticket parameters
    for (const param of ['token', 'apiKey', 'ticket']) {
      const qRes = await app.fastify.inject({
        method: 'GET',
        url: `/sessions/${sessionId}/stream?${param}=${apiKey}`,
      });
      expect(qRes.statusCode).toBe(401);
    }

    // Legacy stream-ticket endpoint is removed
    const legacyTicketRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessionId}/stream-ticket`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(legacyTicketRes.statusCode).toBe(404);

    // Run synchronous message so buffered events exist
    const runRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessionId}/messages`,
      headers: { authorization: `Bearer ${apiKey}` },
      payload: { prompt: 'Hello agent', waitForCompletion: true },
    });
    expect(runRes.statusCode).toBe(200);
    const runId = (runRes.json() as { runId: string }).runId;

    // Authenticated Bearer SSE stream returns buffered events
    const streamRes = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/stream?runId=${runId}`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.body).toContain('event: done');
  });

  it('enforces rate limiting and refuses AUTH_DISABLED on non-loopback host', async () => {
    const app = await setupApp({ globalMax: 2 });

    const r1 = await app.fastify.inject({ method: 'GET', url: '/health' });
    const r2 = await app.fastify.inject({ method: 'GET', url: '/health' });
    const r3 = await app.fastify.inject({ method: 'GET', url: '/health' });
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r3.statusCode).toBe(429);

    const badConfig = loadConfigFromEnv({
      HOST: '0.0.0.0',
      AUTH_DISABLED: 'true',
      DB_PATH: ':memory:',
    });
    await expect(buildHarnessServer({ config: badConfig })).rejects.toThrow('REFUSING TO START');
  });

  it('serves landing page HTML and supports DAG fork, tree, plugins, skills, and admin providers', async () => {
    const app = await setupApp();

    const landing = await app.fastify.inject({ method: 'GET', url: '/' });
    expect(landing.statusCode).toBe(200);
    expect(landing.headers['content-type']).toContain('text/html');
    expect(landing.body).toContain('Agent Harness');

    const createSess = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { authorization: 'Bearer tok-alice' },
      payload: { title: 'Forkable Session' },
    });
    const sessionId = (createSess.json() as { session: { id: string } }).session.id;

    const runRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessionId}/messages`,
      headers: { authorization: 'Bearer tok-alice' },
      payload: { prompt: 'Run test', waitForCompletion: true },
    });
    expect(runRes.statusCode).toBe(200);
    const headNodeId = (runRes.json() as { result: { headNodeId: string } }).result.headNodeId;

    const forkRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessionId}/fork`,
      headers: { authorization: 'Bearer tok-alice' },
      payload: { nodeId: headNodeId, overrides: { branchLabel: 'alt-branch', provider: 'mock' } },
    });
    expect(forkRes.statusCode).toBe(201);

    const treeRes = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/tree?compareA=main&compareB=alt-branch`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(treeRes.statusCode).toBe(200);
    const treeJson = treeRes.json() as { branches: unknown[]; diff?: unknown };
    expect(treeJson.branches).toHaveLength(2);
    expect(treeJson.diff).toBeDefined();

    const pluginsRes = await app.fastify.inject({
      method: 'GET',
      url: '/plugins',
      headers: { authorization: 'Bearer tok-viewer' },
    });
    expect(pluginsRes.statusCode).toBe(200);

    const skillsRes = await app.fastify.inject({
      method: 'GET',
      url: '/skills',
      headers: { authorization: 'Bearer tok-viewer' },
    });
    expect(skillsRes.statusCode).toBe(200);

    const providersViewer = await app.fastify.inject({
      method: 'GET',
      url: '/providers',
      headers: { authorization: 'Bearer tok-viewer' },
    });
    expect(providersViewer.statusCode).toBe(403);

    const providersAdmin = await app.fastify.inject({
      method: 'GET',
      url: '/providers',
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(providersAdmin.statusCode).toBe(200);

    // Per-session cost report endpoint (owner allowed, non-owner gets 404)
    const costAlice = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/cost-report`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(costAlice.statusCode).toBe(200);
    const costJson = costAlice.json() as { sessionId: string; byBranch: unknown[] };
    expect(costJson.sessionId).toBe(sessionId);
    expect(costJson.byBranch.length).toBeGreaterThanOrEqual(1);

    const costBob = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/cost-report`,
      headers: { authorization: 'Bearer tok-bob' },
    });
    expect(costBob.statusCode).toBe(404);

    // Admin audit export JSON and CSV (non-admin denied 403)
    const exportDenied = await app.fastify.inject({
      method: 'GET',
      url: '/admin/audit/export?format=csv',
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(exportDenied.statusCode).toBe(403);

    const exportCsv = await app.fastify.inject({
      method: 'GET',
      url: '/admin/audit/export?format=csv',
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(exportCsv.statusCode).toBe(200);
    expect(exportCsv.headers['content-type']).toContain('text/csv');
    expect(exportCsv.body).toContain('id,uid,action,resource');

    const exportJson = await app.fastify.inject({
      method: 'GET',
      url: '/admin/audit/export?format=json',
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(exportJson.statusCode).toBe(200);
    expect(exportJson.headers['content-type']).toContain('application/json');
    expect((exportJson.json() as { entries: unknown[] }).entries.length).toBeGreaterThan(0);

    // Windowed pagination & branch-filtered tree endpoint
    const page1 = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/tree?offset=0&limit=1`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(page1.statusCode).toBe(200);
    const page1Json = page1.json() as {
      nodes: Array<{ id: string }>;
      pagination: { totalCount: number; hasMore: boolean; offset: number; limit: number };
    };
    expect(page1Json.nodes).toHaveLength(1);
    expect(page1Json.pagination.totalCount).toBeGreaterThanOrEqual(3);
    expect(page1Json.pagination.hasMore).toBe(true);

    const page2 = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/tree?offset=1&limit=10`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(page2.statusCode).toBe(200);
    const page2Json = page2.json() as {
      nodes: Array<{ id: string }>;
      pagination: { hasMore: boolean };
    };
    expect(page2Json.nodes.length).toBe(page1Json.pagination.totalCount - 1);
    expect(page2Json.pagination.hasMore).toBe(false);

    const pagedTree = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/tree?branch=alt-branch&offset=0&limit=10`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(pagedTree.statusCode).toBe(200);
    const pagedJson = pagedTree.json() as {
      nodes: Array<{ branchLabel: string }>;
      pagination: { totalCount: number; hasMore: boolean };
    };
    expect(pagedJson.pagination.totalCount).toBe(1);
    expect(pagedJson.nodes[0]?.branchLabel).toBe('alt-branch');

    // Read-only replay SSE stream (full & branch-filtered)
    const replayRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessionId}/replay`,
      headers: { authorization: 'Bearer tok-alice' },
      payload: { delayMs: 0, branch: 'alt-branch' },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.body).toContain('event: replay_start');
    expect(replayRes.body).toContain('event: replay_node');
    expect(replayRes.body).toContain('"total":1');
    expect(replayRes.body).toContain('event: replay_end');

    // Export and re-import as Bob (re-keyed to Bob's uid; Alice loses access to Bob's copy; viewer gets 403)
    const expSession = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sessionId}/export`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(expSession.statusCode).toBe(200);
    const bundle = expSession.json() as Record<string, unknown>;

    const impViewer = await app.fastify.inject({
      method: 'POST',
      url: '/sessions/import',
      headers: { authorization: 'Bearer tok-viewer' },
      payload: bundle,
    });
    expect(impViewer.statusCode).toBe(403);

    const impBob = await app.fastify.inject({
      method: 'POST',
      url: '/sessions/import',
      headers: { authorization: 'Bearer tok-bob' },
      payload: bundle,
    });
    expect(impBob.statusCode).toBe(201);
    const impJson = impBob.json() as { session: { id: string; ownerUid: string }; importedNodesCount: number };
    expect(impJson.session.ownerUid).toBe('bob');
    expect(impJson.session.id).not.toBe(sessionId);
    expect(impJson.importedNodesCount).toBeGreaterThan(0);

    const bobTree = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${impJson.session.id}/tree`,
      headers: { authorization: 'Bearer tok-bob' },
    });
    expect(bobTree.statusCode).toBe(200);
    const bobNodes = (bobTree.json() as { nodes: Array<{ actorUid: string }> }).nodes;
    expect(bobNodes.every((n) => n.actorUid === 'bob')).toBe(true);

    const aliceAccessToBobImport = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${impJson.session.id}`,
      headers: { authorization: 'Bearer tok-alice' },
    });
    expect(aliceAccessToBobImport.statusCode).toBe(404);
  });

  it('executes test-runner skill flow inside Docker container end-to-end when Docker is available', async () => {
    const dockerProbe = new DockerExecutor({ image: 'node:22-alpine', workspaceMode: 'cow' });
    const dockerReady = await dockerProbe.isAvailable(4000, 2);
    if (!dockerReady) {
      if (process.env.REQUIRE_DOCKER === '1' || process.env.REQUIRE_DOCKER === 'true') {
        throw new Error('Docker daemon is required (REQUIRE_DOCKER=1) but did not respond to ping.');
      }
      return;
    }

    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-dk-e2e-'));
    mkdirSync(path.join(tmp, 'tests'), { recursive: true });
    writeFileSync(
      path.join(tmp, 'tests', 'sum.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('container sum passes', () => { assert.equal(1 + 2, 3); });\n`,
      'utf8'
    );

    const repoPluginsDir = path.resolve(fileURLToPath(new URL('../../../plugins', import.meta.url)));
    const repoSkillsDir = path.resolve(fileURLToPath(new URL('../../../skills', import.meta.url)));
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const verifier = makeVerifier({
      'tok-alice': { uid: 'alice', email: 'alice@example.com', email_verified: true, role: 'user', exp: futureExp },
    });

    const config = loadConfigFromEnv({
      HOST: '127.0.0.1',
      PORT: '0',
      DB_PATH: ':memory:',
      AUTH_DISABLED: 'false',
      REQUIRE_EMAIL_VERIFIED: 'true',
      WORKSPACE_ROOT: tmp,
      PLUGINS_DIR: repoPluginsDir,
      SKILLS_DIR: repoSkillsDir,
      SANDBOX_MODE: 'docker',
      DOCKER_SANDBOX_IMAGE: 'node:22-alpine',
      DOCKER_SANDBOX_WORKSPACE_MODE: 'cow',
    });

    const scriptProvider = new MockProvider({
      handler: (messages) => {
        const toolResults = messages.filter((m) => m.role === 'tool');
        if (toolResults.length === 0) {
          return [
            {
              type: 'tool_call_delta',
              index: 0,
              id: 'call_container_test_1',
              name: 'run_container_tests',
              argumentsDelta: '{"target":"tests/sum.test.mjs"}',
            },
            { type: 'usage', tokensIn: 40, tokensOut: 15 },
            { type: 'finish', reason: 'tool_calls' },
          ];
        }
        return [
          { type: 'text_delta', text: `Container tests finished: ${toolResults[0]?.content ?? ''}` },
          { type: 'usage', tokensIn: 80, tokensOut: 20 },
          { type: 'finish', reason: 'stop' },
        ];
      },
    });

    const app = await buildHarnessServer({
      config,
      firebaseVerifier: verifier,
      providers: [scriptProvider],
      enablePluginWatcher: false,
    });

    cleanups.push(async () => {
      await app.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    const sessRes = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { authorization: 'Bearer tok-alice' },
      payload: { title: 'Container Test Run' },
    });
    const sessionId = (sessRes.json() as { session: { id: string } }).session.id;

    // Auto-approve the high-risk container test execution when approval_required fires
    app.eventBus.onSessionEvent(sessionId, (ev) => {
      if (ev.type === 'approval_required') {
        app.kernel.resolveApproval(sessionId, ev.callId, true, {
          uid: 'alice',
          email: 'alice@example.com',
          role: 'user',
          via: 'firebase',
        });
      }
    });

    const runRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessionId}/messages`,
      headers: { authorization: 'Bearer tok-alice' },
      payload: { prompt: 'Run tests in tests/sum.test.mjs', waitForCompletion: true },
    });
    expect(runRes.statusCode).toBe(200);
    const body = runRes.json() as { result: { finalText: string } };
    expect(body.result.finalText).toContain('container sum passes');
  }, 45_000);

  it('exposes public GET /auth/config for firebase, emulator, and dev_bypass modes with zero secrets', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-authcfg-'));
    mkdirSync(path.join(tmp, 'plugins'), { recursive: true });
    mkdirSync(path.join(tmp, 'skills'), { recursive: true });

    const verifier = makeVerifier({});
    const dummySecret = 'BEGIN_FAKE_PRIVATE_KEY_SECRET_VALUE';

    // 1. Firebase mode
    const fbApp = await buildHarnessServer({
      config: loadConfigFromEnv({
        HOST: '127.0.0.1',
        PORT: '0',
        DB_PATH: ':memory:',
        AUTH_DISABLED: 'false',
        FIREBASE_PROJECT_ID: 'proj-firebase-1',
        FIREBASE_CLIENT_EMAIL: 'svc@proj-firebase-1.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: dummySecret,
        MOCK_PROVIDER: 'true',
        WORKSPACE_ROOT: tmp,
        PLUGINS_DIR: path.join(tmp, 'plugins'),
        SKILLS_DIR: path.join(tmp, 'skills'),
        SANDBOX_MODE: 'local',
      }),
      firebaseVerifier: verifier,
      providers: [new MockProvider()],
      enablePluginWatcher: false,
    });
    cleanups.push(async () => fbApp.close());

    const fbRes = await fbApp.fastify.inject({ method: 'GET', url: '/auth/config' });
    expect(fbRes.statusCode).toBe(200);
    const fbJson = fbRes.json() as Record<string, unknown>;
    expect(fbJson).toEqual({
      mode: 'firebase',
      googleEnabled: true,
      projectId: 'proj-firebase-1',
      requireLogin: true,
    });
    expect(fbRes.body).not.toContain(dummySecret);
    expect(fbRes.body).not.toContain('iam.gserviceaccount.com');
    expect(Object.keys(fbJson)).not.toContain('privateKey');
    expect(Object.keys(fbJson)).not.toContain('clientEmail');

    // 2. Emulator mode
    const emuApp = await buildHarnessServer({
      config: loadConfigFromEnv({
        HOST: '127.0.0.1',
        PORT: '0',
        DB_PATH: ':memory:',
        AUTH_DISABLED: 'false',
        FIREBASE_PROJECT_ID: 'proj-emulator-1',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        MOCK_PROVIDER: 'true',
        WORKSPACE_ROOT: tmp,
        PLUGINS_DIR: path.join(tmp, 'plugins'),
        SKILLS_DIR: path.join(tmp, 'skills'),
        SANDBOX_MODE: 'local',
      }),
      firebaseVerifier: verifier,
      providers: [new MockProvider()],
      enablePluginWatcher: false,
    });
    cleanups.push(async () => emuApp.close());

    const emuRes = await emuApp.fastify.inject({ method: 'GET', url: '/auth/config' });
    expect(emuRes.statusCode).toBe(200);
    expect(emuRes.json()).toEqual({
      mode: 'emulator',
      googleEnabled: true,
      projectId: 'proj-emulator-1',
      requireLogin: true,
      emulatorHost: '127.0.0.1:9099',
    });

    // 3. Dev bypass mode (STUDIO_REQUIRE_LANDING defaults to true, and respects false)
    const devApp = await buildHarnessServer({
      config: loadConfigFromEnv({
        HOST: '127.0.0.1',
        PORT: '0',
        DB_PATH: ':memory:',
        AUTH_DISABLED: 'true',
        FIREBASE_PROJECT_ID: 'proj-dev-1',
        MOCK_PROVIDER: 'true',
        WORKSPACE_ROOT: tmp,
        PLUGINS_DIR: path.join(tmp, 'plugins'),
        SKILLS_DIR: path.join(tmp, 'skills'),
        SANDBOX_MODE: 'local',
      }),
      providers: [new MockProvider()],
      enablePluginWatcher: false,
    });
    cleanups.push(async () => devApp.close());

    const devRes = await devApp.fastify.inject({ method: 'GET', url: '/auth/config' });
    expect(devRes.statusCode).toBe(200);
    expect(devRes.json()).toEqual({
      mode: 'dev_bypass',
      googleEnabled: false,
      projectId: 'proj-dev-1',
      requireLogin: true,
    });

    const devNoLandingApp = await buildHarnessServer({
      config: loadConfigFromEnv({
        HOST: '127.0.0.1',
        PORT: '0',
        DB_PATH: ':memory:',
        AUTH_DISABLED: 'true',
        STUDIO_REQUIRE_LANDING: 'false',
        FIREBASE_PROJECT_ID: 'proj-dev-1',
        MOCK_PROVIDER: 'true',
        WORKSPACE_ROOT: tmp,
        PLUGINS_DIR: path.join(tmp, 'plugins'),
        SKILLS_DIR: path.join(tmp, 'skills'),
        SANDBOX_MODE: 'local',
      }),
      providers: [new MockProvider()],
      enablePluginWatcher: false,
    });
    cleanups.push(async () => {
      await devNoLandingApp.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    const devNoLandingRes = await devNoLandingApp.fastify.inject({ method: 'GET', url: '/auth/config' });
    expect(devNoLandingRes.statusCode).toBe(200);
    expect(devNoLandingRes.json()).toEqual({
      mode: 'dev_bypass',
      googleEnabled: false,
      projectId: 'proj-dev-1',
      requireLogin: false,
    });
  });

  it('refuses to start server with AUTH_DISABLED=true on non-loopback host', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-nonloop-'));
    mkdirSync(path.join(tmp, 'plugins'), { recursive: true });
    mkdirSync(path.join(tmp, 'skills'), { recursive: true });
    try {
      await expect(
        buildHarnessServer({
          config: loadConfigFromEnv({
            HOST: '0.0.0.0',
            PORT: '0',
            DB_PATH: ':memory:',
            AUTH_DISABLED: 'true',
            MOCK_PROVIDER: 'true',
            WORKSPACE_ROOT: tmp,
            PLUGINS_DIR: path.join(tmp, 'plugins'),
            SKILLS_DIR: path.join(tmp, 'skills'),
            SANDBOX_MODE: 'local',
          }),
          providers: [new MockProvider()],
          enablePluginWatcher: false,
        })
      ).rejects.toThrow(/127\.0\.0\.1/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
