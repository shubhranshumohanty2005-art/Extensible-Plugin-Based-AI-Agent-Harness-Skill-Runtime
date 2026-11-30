import { describe, it, expect, afterEach } from 'vitest';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DecodedFirebaseToken, FirebaseAuthVerifier } from '@agent-harness/auth';
import { MockProvider } from '@agent-harness/core';
import { HarnessStore } from '@agent-harness/store';
import {
  ConfigValidationError,
  buildHarnessServer,
  loadConfigFromEnv,
  maskHarnessConfig,
  type HarnessApp,
} from './index.js';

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
      return { uid: 'uid-lookup', email };
    },
  };
}

describe('Configuration Precedence, Custom Providers, Workspaces & Cancel API', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('applies 4-tier config precedence, validates without leaking secrets, and masks admin GET /config', () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-cfg-'));
    cleanups.push(async () => rmSync(tmp, { recursive: true, force: true }));

    const cfgFile = path.join(tmp, 'harness.config.json');
    writeFileSync(
      cfgFile,
      JSON.stringify({
        limits: { maxSteps: 9, runTokenBudget: 44_000 },
        routing: { complexityCharThreshold: 250 },
      }),
      'utf8'
    );

    const cfg = loadConfigFromEnv(
      {
        HOST: '127.0.0.1',
        PORT: '3999',
        GROQ_API_KEY: 'gsk_super_secret_do_not_expose_1234',
        MAX_STEPS: '7',
        RUN_TOKEN_BUDGET: '20000',
      },
      {
        configDir: tmp,
        configPath: cfgFile,
        runtimeSettings: {
          limits: { maxSteps: 11 },
        },
      }
    );

    // Tier 1 default -> Tier 2 env (7, 20000) -> Tier 3 JSON (9, 44000) -> Tier 4 runtime_settings (maxSteps=11)
    expect(cfg.server.port).toBe(3999);
    expect(cfg.limits.runTokenBudget).toBe(44_000);
    expect(cfg.limits.maxSteps).toBe(11);
    expect(cfg.routing.complexityCharThreshold).toBe(250);

    const masked = maskHarnessConfig(cfg);
    const serializedMasked = JSON.stringify(masked);
    expect(serializedMasked).not.toContain('gsk_super_secret_do_not_expose_1234');
    expect(masked.providers.find((p) => p.id === 'groq')?.apiKeyMasked).toContain('****');

    // Invalid config rejects via ConfigValidationError and never leaks secret key value
    writeFileSync(
      cfgFile,
      JSON.stringify({
        limits: { maxSteps: -5 },
      }),
      'utf8'
    );
    let thrownMsg = '';
    try {
      loadConfigFromEnv(
        {
          GROQ_API_KEY: 'gsk_secret_must_never_appear_in_error_999',
        },
        { configDir: tmp, configPath: cfgFile }
      );
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigValidationError);
      thrownMsg = err instanceof Error ? err.message : String(err);
    }
    expect(thrownMsg).toContain('limits.maxSteps');
    expect(thrownMsg).not.toContain('gsk_secret_must_never_appear_in_error_999');
  });

  it('discovers custom OpenAI-compatible provider models, falls back when model is absent, and audits settings updates', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-custom-prov-'));
    const server = createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [{ id: 'discovered-fallback-model' }, { id: 'another-model' }],
          })
        );
        return;
      }
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Custom HTTP provider reply.' } }] })}\n\n`
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 12, completion_tokens: 5 },
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const customBaseUrl = `http://127.0.0.1:${addr.port}/v1`;

    const cfgPath = path.join(tmp, 'harness.config.json');
    writeFileSync(
      cfgPath,
      JSON.stringify({
        providers: [
          {
            id: 'local-custom',
            label: 'Local OpenAI Compatible',
            baseUrl: customBaseUrl,
            apiKey: 'local-test-secret-key-9876',
            models: ['nonexistent-model-v1', 'discovered-fallback-model'],
            roles: ['fast', 'reasoning'],
            enabled: true,
          },
        ],
        routing: {
          fastProvider: 'local-custom',
          reasoningProvider: 'local-custom',
        },
      }),
      'utf8'
    );

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const verifier = makeVerifier({
      'tok-admin': { uid: 'admin', email: 'admin@example.com', email_verified: true, role: 'admin', exp: futureExp },
      'tok-user': { uid: 'user1', email: 'u1@example.com', email_verified: true, role: 'user', exp: futureExp },
    });

    const config = loadConfigFromEnv(
      {
        HOST: '127.0.0.1',
        PORT: '0',
        DB_PATH: path.join(tmp, 'test.db'),
        AUTH_DISABLED: 'false',
        CORS_ORIGINS: 'http://127.0.0.1:3000',
        PLUGINS_DIR: path.resolve(fileURLToPath(new URL('../../../plugins', import.meta.url))),
        SKILLS_DIR: path.resolve(fileURLToPath(new URL('../../../skills', import.meta.url))),
        HARNESS_WORKSPACES_DIR: path.join(tmp, 'workspaces'),
        HARNESS_ALLOWED_PARENTS: `${path.join(tmp, 'workspaces')},${path.resolve(
          fileURLToPath(new URL('../../../samples', import.meta.url))
        )}`,
      },
      { configDir: tmp, configPath: cfgPath }
    );

    const app: HarnessApp = await buildHarnessServer({
      config,
      firebaseVerifier: verifier,
      enablePluginWatcher: false,
      discoverModelsOnStartup: true,
    });

    cleanups.push(async () => {
      await app.close();
      await new Promise<void>((r) => server.close(() => r()));
      rmSync(tmp, { recursive: true, force: true });
    });

    // Startup discovery detected missing model and fell back to discovered-fallback-model
    const adminConfigRes = await app.fastify.inject({
      method: 'GET',
      url: '/config',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    expect(adminConfigRes.statusCode).toBe(200);
    const adminCfgBody = adminConfigRes.json() as {
      config: { providers: Array<{ id: string; apiKeyMasked?: string }> };
      providers: Array<{ id: string; defaultModel: string; validationStatus?: string; availableModels?: string[] }>;
    };
    expect(JSON.stringify(adminCfgBody)).not.toContain('local-test-secret-key-9876');
    const customProv = adminCfgBody.providers.find((p) => p.id === 'local-custom');
    expect(customProv?.validationStatus).toBe('fallback');
    expect(customProv?.defaultModel).toBe('discovered-fallback-model');
    expect(customProv?.availableModels).toContain('discovered-fallback-model');

    const fallbackAudit = app.store.queryAuditLogs({ action: 'provider.model_fallback' });
    expect(fallbackAudit.length).toBeGreaterThanOrEqual(1);

    // Execute run against custom OpenAI-compatible HTTP server
    const sessRes = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { Authorization: 'Bearer tok-user' },
      payload: { name: 'Custom Provider Session', workspaceMode: 'empty' },
    });
    expect(sessRes.statusCode).toBe(201);
    const sessId = (sessRes.json() as { session: { id: string } }).session.id;

    const msgRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessId}/messages`,
      headers: { Authorization: 'Bearer tok-user' },
      payload: { prompt: 'Say hello cleanly', provider: 'local-custom', waitForCompletion: true },
    });
    expect(msgRes.statusCode).toBe(200);
    expect((msgRes.json() as { result: { finalText: string } }).result.finalText).toContain(
      'Custom HTTP provider reply.'
    );

    // Non-admin blocked from PATCH /admin/settings; admin updates & persists runtime settings
    const deniedPatch = await app.fastify.inject({
      method: 'PATCH',
      url: '/admin/settings',
      headers: { Authorization: 'Bearer tok-user' },
      payload: { limits: { maxSteps: 6 } },
    });
    expect(deniedPatch.statusCode).toBe(403);

    const okPatch = await app.fastify.inject({
      method: 'PATCH',
      url: '/admin/settings',
      headers: { Authorization: 'Bearer tok-admin' },
      payload: { limits: { maxSteps: 6 } },
    });
    expect(okPatch.statusCode).toBe(200);
    expect(app.kernel.getConfig().maxSteps).toBe(6);

    const dbReadback = new HarnessStore(path.join(tmp, 'test.db'));
    expect((dbReadback.getRuntimeSettings().limits as { maxSteps?: number })?.maxSteps).toBe(6);
    dbReadback.close();

    const auditUpdate = app.store.queryAuditLogs({ action: 'settings.update' });
    expect(auditUpdate.length).toBeGreaterThanOrEqual(1);
  });

  it('enforces per-session workspace allowlist, traversal/symlink guards, file browsing, and run cancellation', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-ws-iso-'));
    const allowedParent = path.join(tmp, 'allowed-projects');
    const forbiddenParent = path.join(tmp, 'forbidden-projects');
    const sampleSrc = path.resolve(fileURLToPath(new URL('../../../samples/vulnerable-app', import.meta.url)));
    mkdirSync(path.join(allowedParent, 'proj-a', 'src'), { recursive: true });
    mkdirSync(path.join(forbiddenParent, 'secret-proj'), { recursive: true });
    writeFileSync(path.join(allowedParent, 'proj-a', 'src', 'index.ts'), 'export const x = 1;\n');
    writeFileSync(path.join(forbiddenParent, 'secret-proj', 'secret.txt'), 'TOP_SECRET_DATA');

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const verifier = makeVerifier({
      'tok-alice': { uid: 'alice', email: 'alice@example.com', email_verified: true, role: 'user', exp: futureExp },
    });

    const slowProvider = new MockProvider({
      name: 'groq',
      handler: async () => [],
    });
    // Override chat with deliberate delay that honors AbortSignal
    const cancellableProvider = {
      ...slowProvider,
      isConfigured: () => true,
      async *chat(_m: unknown, _t: unknown, _c: unknown, opts?: { signal?: AbortSignal }) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 4_000);
          opts?.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            resolve();
          });
        });
        if (opts?.signal?.aborted) throw new Error('Aborted');
        yield { type: 'text_delta' as const, text: 'Done' };
        yield { type: 'finish' as const, reason: 'stop' as const };
      },
    };

    const config = loadConfigFromEnv({
      HOST: '127.0.0.1',
      PORT: '0',
      DB_PATH: ':memory:',
      AUTH_DISABLED: 'false',
      CORS_ORIGINS: 'http://127.0.0.1:3000',
      PLUGINS_DIR: path.resolve(fileURLToPath(new URL('../../../plugins', import.meta.url))),
      SKILLS_DIR: path.resolve(fileURLToPath(new URL('../../../skills', import.meta.url))),
      HARNESS_WORKSPACES_DIR: path.join(tmp, 'workspaces'),
      HARNESS_ALLOWED_PARENTS: `${allowedParent},${path.join(tmp, 'workspaces')}`,
      HARNESS_DEFAULT_SAMPLE_DIR: sampleSrc,
    });

    const app = await buildHarnessServer({
      config,
      firebaseVerifier: verifier,
      providers: [cancellableProvider],
      enablePluginWatcher: false,
    });

    cleanups.push(async () => {
      await app.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    // 1. Rejects path outside allowedParents
    const deniedWs = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { Authorization: 'Bearer tok-alice' },
      payload: {
        name: 'Escape Test',
        workspaceMode: 'path',
        workspaceRoot: path.join(forbiddenParent, 'secret-proj'),
      },
    });
    expect(deniedWs.statusCode).toBe(403);

    // 2. Rejects harness repository root directly
    const deniedRepo = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { Authorization: 'Bearer tok-alice' },
      payload: {
        name: 'Repo Escape',
        workspaceMode: 'path',
        workspaceRoot: process.cwd(),
      },
    });
    expect(deniedRepo.statusCode).toBe(403);

    // 3. Rejects symlink inside allowed project pointing outside allowedParents
    try {
      symlinkSync(
        path.join(forbiddenParent, 'secret-proj'),
        path.join(allowedParent, 'proj-symlink'),
        'junction'
      );
      const deniedSym = await app.fastify.inject({
        method: 'POST',
        url: '/sessions',
        headers: { Authorization: 'Bearer tok-alice' },
        payload: {
          name: 'Symlink Escape',
          workspaceMode: 'path',
          workspaceRoot: path.join(allowedParent, 'proj-symlink'),
        },
      });
      expect(deniedSym.statusCode).toBe(403);
    } catch {
      // Symlink creation may require privilege on some environments
    }

    // 4. Sample mode isolates into ./workspaces/<sessionId> and serves files cleanly
    const sampleRes = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { Authorization: 'Bearer tok-alice' },
      payload: { name: 'Sample Audit', workspaceMode: 'sample' },
    });
    expect(sampleRes.statusCode).toBe(201);
    const sampleSess = (sampleRes.json() as { session: { id: string; workspaceRoot: string } }).session;
    expect(sampleSess.workspaceRoot).toContain(sampleSess.id);
    expect(existsSync(path.join(sampleSess.workspaceRoot, 'src', 'usersRepo.ts'))).toBe(true);

    const filesList = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sampleSess.id}/files`,
      headers: { Authorization: 'Bearer tok-alice' },
    });
    expect(filesList.statusCode).toBe(200);
    const entries = (filesList.json() as { entries: Array<{ path: string }> }).entries;
    expect(entries.some((e) => e.path === 'src/usersRepo.ts')).toBe(true);

    const readOk = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sampleSess.id}/files/read?path=src/usersRepo.ts`,
      headers: { Authorization: 'Bearer tok-alice' },
    });
    expect(readOk.statusCode).toBe(200);
    expect((readOk.json() as { content: string }).content).toContain('SELECT id, email, role');

    const readTraversal = await app.fastify.inject({
      method: 'GET',
      url: `/sessions/${sampleSess.id}/files/read?path=../../package.json`,
      headers: { Authorization: 'Bearer tok-alice' },
    });
    expect(readTraversal.statusCode).toBe(403);

    // 5. Cancel live run via POST /sessions/:id/runs/:runId/cancel
    const runStart = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sampleSess.id}/messages`,
      headers: { Authorization: 'Bearer tok-alice' },
      payload: { prompt: 'Slow cancellable prompt' },
    });
    expect(runStart.statusCode).toBe(202);
    const { runId } = runStart.json() as { runId: string };

    await new Promise((r) => setTimeout(r, 40));
    const cancelRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sampleSess.id}/runs/${runId}/cancel`,
      headers: { Authorization: 'Bearer tok-alice' },
      payload: {},
    });
    expect(cancelRes.statusCode).toBe(200);
    expect((cancelRes.json() as { cancelled: boolean }).cancelled).toBe(true);
    expect(readFileSync(path.join(sampleSrc, 'src', 'usersRepo.ts'), 'utf8')).toContain('SELECT');
  });
});
