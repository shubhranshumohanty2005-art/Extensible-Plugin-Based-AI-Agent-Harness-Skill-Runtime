import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DecodedFirebaseToken, FirebaseAuthVerifier } from '@agent-harness/auth';
import {
  ProviderHttpError,
  type ChatMessage,
  type DiscoveredModelInfo,
  type McpToolDefinition,
  type ModelChatOptions,
  type ModelChunk,
  type ModelProvider,
} from '@agent-harness/core';
import { buildHarnessServer } from './app.js';
import { loadConfigFromEnv, type ServerRuntimeConfig } from './config.js';
import { computeNextCronRunMs, isWithinQuietHours, parseCronExpression } from './cron.js';
import { isBlockedModelClass } from './model-manager.js';

function makeVerifier(): FirebaseAuthVerifier {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const tokens: Record<string, DecodedFirebaseToken> = {
    'tok-admin': { uid: 'admin', email: 'admin@example.com', email_verified: true, role: 'admin', exp: futureExp },
    'tok-user': { uid: 'user', email: 'user@example.com', email_verified: true, role: 'user', exp: futureExp },
    'tok-viewer': { uid: 'viewer', email: 'viewer@example.com', email_verified: true, exp: futureExp },
  };
  return {
    async verifyIdToken(token: string) {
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
      return { uid: 'by-email', email };
    },
  };
}

class ScriptableProvider implements ModelProvider {
  readonly name: string;
  readonly label: string;
  readonly roles: string[];
  models: string[];
  defaultModel: string;
  enabled = true;
  catalog: DiscoveredModelInfo[];
  private readonly chatHandler: (
    model: string,
    messages: ChatMessage[],
    tools: McpToolDefinition[],
    options?: ModelChatOptions
  ) => Promise<{ text?: string; toolCall?: { name: string; args: Record<string, unknown> }; error?: Error; delayMs?: number }>;

  constructor(opts: {
    name: string;
    defaultModel: string;
    catalog: DiscoveredModelInfo[];
    chatHandler: ScriptableProvider['chatHandler'];
  }) {
    this.name = opts.name;
    this.label = opts.name.toUpperCase();
    this.roles = ['fast'];
    this.defaultModel = opts.defaultModel;
    this.catalog = opts.catalog;
    this.models = opts.catalog.map((c) => c.id);
    this.chatHandler = opts.chatHandler;
  }

  isConfigured(): boolean {
    return this.enabled;
  }

  setDefaultModel(model: string): void {
    this.defaultModel = model;
    if (!this.models.includes(model)) this.models.unshift(model);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  async listModelCatalog(): Promise<DiscoveredModelInfo[]> {
    return this.catalog;
  }

  async listModels(): Promise<string[]> {
    return this.catalog.map((c) => c.id);
  }

  async *chat(
    messages: ChatMessage[],
    tools: McpToolDefinition[],
    options?: ModelChatOptions
  ): AsyncIterable<ModelChunk> {
    const model = options?.model ?? this.defaultModel;
    const outcome = await this.chatHandler(model, messages, tools, options);
    if (outcome.delayMs) {
      await new Promise((r) => setTimeout(r, outcome.delayMs));
    }
    if (outcome.error) throw outcome.error;
    if (outcome.toolCall) {
      yield {
        type: 'tool_call_delta',
        index: 0,
        id: 'tc-1',
        name: outcome.toolCall.name,
        argumentsDelta: JSON.stringify(outcome.toolCall.args),
      };
    }
    if (outcome.text) {
      yield { type: 'text_delta', text: outcome.text };
    }
    yield { type: 'usage', tokensIn: 12, tokensOut: 6 };
    yield { type: 'finish', reason: outcome.toolCall ? 'tool_calls' : 'stop' };
  }
}

describe('Auto Fetch & Automatic Model Management', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    vi.useRealTimers();
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  function makeTempWorkspace(overrides?: Record<string, string | undefined>): {
    tmp: string;
    config: ServerRuntimeConfig;
  } {
    const tmp = mkdtempSync(path.join(tmpdir(), 'harness-auto-'));
    mkdirSync(path.join(tmp, 'plugins'), { recursive: true });
    mkdirSync(path.join(tmp, 'skills'), { recursive: true });
    const config = loadConfigFromEnv(
      {
        HOST: '127.0.0.1',
        PORT: '0',
        DB_PATH: path.join(tmp, 'test.db'),
        FIREBASE_PROJECT_ID: 'demo-test',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        WORKSPACE_ROOT: tmp,
        PLUGINS_DIR: path.join(tmp, 'plugins'),
        SKILLS_DIR: path.join(tmp, 'skills'),
        HARNESS_WORKSPACES_DIR: tmp,
        HARNESS_ALLOWED_PARENTS: tmp,
        GROQ_API_KEY: 'test-groq-key',
        NVIDIA_API_KEY: 'test-nim-key',
        AUTO_UPDATE_PROMOTION_MARGIN: '1',
        ...overrides,
      },
      { configDir: tmp }
    );
    return { tmp, config };
  }

  it('parses 5-field cron in Asia/Kolkata timezone and evaluates quiet hours including midnight wrap', () => {
    const parsed = parseCronExpression('0 3 * * *');
    expect(parsed.hours.has(3)).toBe(true);
    expect(parsed.minutes.has(0)).toBe(true);

    // 2026-12-03T02:30:00+05:30 = 2026-12-02T21:00:00Z -> next 03:00 IST is 2026-12-02T21:30:00Z
    const fromMs = Date.parse('2026-12-02T21:00:00Z');
    const nextMs = computeNextCronRunMs('0 3 * * *', 'Asia/Kolkata', fromMs);
    expect(nextMs).toBe(Date.parse('2026-12-02T21:30:00Z'));

    // Quiet window 22:00 -> 06:00 IST
    expect(isWithinQuietHours(Date.parse('2026-12-02T17:00:00Z'), 'Asia/Kolkata', '22:00', '06:00')).toBe(true); // 22:30 IST
    expect(isWithinQuietHours(Date.parse('2026-12-02T21:30:00Z'), 'Asia/Kolkata', '22:00', '06:00')).toBe(true); // 03:00 IST
    expect(isWithinQuietHours(Date.parse('2026-12-03T04:00:00Z'), 'Asia/Kolkata', '22:00', '06:00')).toBe(false); // 09:30 IST
  });

  it('defaults to disabled and enforces admin-only access on auto-update endpoints', async () => {
    const { tmp, config } = makeTempWorkspace();
    expect(config.autoUpdate.enabled).toBe(false);
    expect(config.autoUpdate.modelUpgradeMode).toBe('failover-only');
    expect(config.autoUpdate.cron).toBe('0 3 * * *');
    expect(config.autoUpdate.timezone).toBe('Asia/Kolkata');

    const app = await buildHarnessServer({
      config,
      firebaseVerifier: makeVerifier(),
      enablePluginWatcher: false,
      discoverModelsOnStartup: false,
    });
    cleanups.push(async () => {
      await app.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    expect(app.autoUpdateCoordinator.getStatus().enabled).toBe(false);
    expect(app.autoUpdateCoordinator.getStatus().schedule.nextRunAt).toBeNull();

    for (const token of ['tok-user', 'tok-viewer']) {
      const r1 = await app.fastify.inject({
        method: 'GET',
        url: '/admin/auto-update/status',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(r1.statusCode).toBe(403);

      const r2 = await app.fastify.inject({
        method: 'POST',
        url: '/admin/auto-update/run',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(r2.statusCode).toBe(403);

      const r3 = await app.fastify.inject({
        method: 'POST',
        url: '/admin/models/rollback',
        headers: { authorization: `Bearer ${token}` },
        payload: { providerId: 'groq' },
      });
      expect(r3.statusCode).toBe(403);
    }

    const adminStatus = await app.fastify.inject({
      method: 'GET',
      url: '/admin/auto-update/status',
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(adminStatus.statusCode).toBe(200);
    expect(adminStatus.json().enabled).toBe(false);
  });

  it('detects app updates with ETag caching (200 -> 304) without self-updating', async () => {
    const { tmp, config } = makeTempWorkspace();
    let githubCallCount = 0;
    const seenIfNoneMatch: Array<string | null> = [];

    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      githubCallCount += 1;
      const reqHeaders = new Headers(init?.headers);
      seenIfNoneMatch.push(reqHeaders.get('if-none-match'));
      if (githubCallCount === 1) {
        return new Response(
          JSON.stringify({
            tag_name: 'v9.9.9',
            name: 'Release v9.9.9',
            html_url: 'https://github.com/example/releases/tag/v9.9.9',
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              etag: '"etag-v999"',
              'x-ratelimit-remaining': '50',
            },
          }
        );
      }
      return new Response(null, { status: 304, headers: { 'x-ratelimit-remaining': '49' } });
    }) as typeof fetch;

    const app = await buildHarnessServer({
      config,
      firebaseVerifier: makeVerifier(),
      providers: [],
      enablePluginWatcher: false,
      discoverModelsOnStartup: false,
      autoUpdateFetchFn: mockFetch,
      autoUpdateJitterMaxMs: 0,
    });
    cleanups.push(async () => {
      await app.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    const run1 = await app.fastify.inject({
      method: 'POST',
      url: '/admin/auto-update/run',
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(run1.statusCode).toBe(200);
    const status1 = run1.json().status;
    expect(status1.appVersion.updateAvailable).toBe(true);
    expect(status1.appVersion.latestVersion).toBe('9.9.9');
    expect(status1.appVersion.releaseUrl).toContain('v9.9.9');

    const run2 = await app.fastify.inject({
      method: 'POST',
      url: '/admin/auto-update/run',
      headers: { authorization: 'Bearer tok-admin' },
    });
    expect(run2.statusCode).toBe(200);
    expect(seenIfNoneMatch[1]).toBe('"etag-v999"');
    expect(run2.json().status.appVersion.latestVersion).toBe('9.9.9');
  });

  it('enforces overlap lock, fake-timer cron schedule, quiet hours, and exponential backoff', async () => {
    vi.useFakeTimers();
    let nowMs = Date.parse('2026-12-02T21:29:00Z'); // 02:59 IST
    let releaseDelay: (() => void) | null = null;
    let notifyBlocked: (() => void) | null = null;
    const enteredBlockedFetch = new Promise<void>((resolve) => {
      notifyBlocked = resolve;
    });
    let ghFail = true;

    const { tmp, config } = makeTempWorkspace({
      AUTO_UPDATE_ENABLED: 'true',
      AUTO_UPDATE_CRON: '0 3 * * *',
      AUTO_UPDATE_TZ: 'Asia/Kolkata',
    });

    const slowProvider = new ScriptableProvider({
      name: 'groq',
      defaultModel: 'openai/gpt-oss-20b',
      catalog: [{ id: 'openai/gpt-oss-20b', contextWindow: 128_000 }],
      chatHandler: async (_model, messages) => {
        if (messages[0]?.content.includes('probe_ping')) {
          if (ghFail) {
            throw new ProviderHttpError('groq', 503, 'upstream outage');
          }
          return { toolCall: { name: 'probe_ping', args: { ok: true } } };
        }
        return { text: 'ok' };
      },
    });

    const blockingFetch = (async () => {
      if (ghFail) {
        return new Response('down', { status: 500 });
      }
      await new Promise<void>((resolve) => {
        releaseDelay = resolve;
        notifyBlocked?.();
      });
      return new Response(JSON.stringify({ tag_name: 'v1.0.0', html_url: 'https://example/r' }), { status: 200 });
    }) as typeof fetch;

    const app = await buildHarnessServer({
      config,
      firebaseVerifier: makeVerifier(),
      providers: [slowProvider],
      enablePluginWatcher: false,
      discoverModelsOnStartup: false,
      autoUpdateFetchFn: blockingFetch,
      autoUpdateNow: () => nowMs,
      autoUpdateJitterMaxMs: 0,
    });
    cleanups.push(async () => {
      await app.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    // Scheduled timer should fire at 03:00 IST (+60s)
    expect(app.autoUpdateCoordinator.getStatus().schedule.nextRunAt).toBe(Date.parse('2026-12-02T21:30:00Z'));
    nowMs += 60_000;
    await vi.advanceTimersByTimeAsync(60_000);
    // Outage caused consecutiveFailures=1 and backoffMs=60000
    expect(app.autoUpdateCoordinator.getStatus().schedule.consecutiveFailures).toBe(1);
    expect(app.autoUpdateCoordinator.getStatus().schedule.backoffMs).toBe(60_000);

    // Recover and test overlap lock on manual runs
    ghFail = false;
    const p1 = app.autoUpdateCoordinator.runTick('manual', 'admin');
    await enteredBlockedFetch;
    const p2 = await app.autoUpdateCoordinator.runTick('manual', 'admin');
    expect(p2.locked).toBe(true);
    expect(p2.skipped).toBe('already_running');
    (releaseDelay as (() => void) | null)?.();
    const r1 = await p1;
    expect(r1.locked).toBe(false);
    expect(app.autoUpdateCoordinator.getStatus().schedule.consecutiveFailures).toBe(0);
    expect(app.autoUpdateCoordinator.getStatus().schedule.backoffMs).toBe(0);
  });

  it('performs retirement failover on missing catalog, repeated probe failures, and request-time model_not_found, and persists across restart', async () => {
    const { tmp, config } = makeTempWorkspace({
      GROQ_MODEL: 'retired-model-old',
      AUTO_MODEL_UPGRADE: 'failover-only',
    });

    const groq = new ScriptableProvider({
      name: 'groq',
      defaultModel: 'retired-model-old',
      catalog: [
        { id: 'openai/gpt-oss-120b', contextWindow: 128_000 },
        { id: 'openai/gpt-oss-preview', contextWindow: 128_000 },
        { id: 'whisper-large-v3', contextWindow: 128_000 },
      ],
      chatHandler: async (model, messages) => {
        if (messages[0]?.content.includes('probe_ping')) {
          return model === 'openai/gpt-oss-120b'
            ? { toolCall: { name: 'probe_ping', args: { ok: true } } }
            : { error: new ProviderHttpError('groq', 404, 'model_not_found') };
        }
        return { text: `answered by ${model}` };
      },
    });

    expect(isBlockedModelClass('openai/gpt-oss-preview')).toBe(true);
    expect(isBlockedModelClass('whisper-large-v3')).toBe(true);
    expect(isBlockedModelClass('llama-guard-3')).toBe(true);
    expect(isBlockedModelClass('nvidia/embed-qa')).toBe(true);
    expect(isBlockedModelClass('openai/gpt-oss-120b')).toBe(false);

    const app = await buildHarnessServer({
      config,
      firebaseVerifier: makeVerifier(),
      providers: [groq],
      enablePluginWatcher: false,
      discoverModelsOnStartup: false,
      autoUpdateFetchFn: (async () =>
        new Response(JSON.stringify({ tag_name: 'v1.1.13' }), { status: 200 })) as typeof fetch,
      autoUpdateJitterMaxMs: 0,
    });

    // 1. Missing from catalog -> immediate failover to openai/gpt-oss-120b + warning banner + audit log
    const res1 = await app.autoUpdateCoordinator.runTick('manual', 'admin');
    expect(res1.status.providers[0]?.currentModel).toBe('openai/gpt-oss-120b');
    expect(res1.status.providers[0]?.previousModel).toBe('retired-model-old');
    expect(res1.status.providers[0]?.warningBanner).toContain('Failover (groq)');

    const audit1 = app.store.queryAuditLogs({ action: 'provider.model_failover', limit: 5 });
    expect(audit1.length).toBeGreaterThanOrEqual(1);

    // 2. Now put current model in catalog, add second valid model, make default fail 2 probes in a row
    groq.catalog = [
      { id: 'openai/gpt-oss-120b', contextWindow: 128_000 },
      { id: 'qwen/qwen3.8-27b', contextWindow: 128_000 },
    ];
    let break120b = true;
    const origHandler = groq['chatHandler'];
    groq['chatHandler'] = async (model, messages, tools, opts) => {
      if (model === 'openai/gpt-oss-120b' && break120b) {
        throw new ProviderHttpError('groq', 500, 'model unstable');
      }
      if (model === 'qwen/qwen3.8-27b' && messages[0]?.content.includes('probe_ping')) {
        return { toolCall: { name: 'probe_ping', args: { ok: true } } };
      }
      return origHandler(model, messages, tools, opts);
    };

    await app.autoUpdateCoordinator.runTick('manual', 'admin'); // failure 1 (threshold 2)
    expect(groq.defaultModel).toBe('openai/gpt-oss-120b');
    await app.autoUpdateCoordinator.runTick('manual', 'admin'); // failure 2 -> failover!
    expect(groq.defaultModel).toBe('qwen/qwen3.8-27b');

    // 3. Request-time model_not_found on live run -> retry once on next verified model
    break120b = false;
    let retiredLive = true;
    groq['chatHandler'] = async (model, messages) => {
      if (model === 'qwen/qwen3.8-27b' && retiredLive) {
        throw new ProviderHttpError('groq', 404, 'model_decommissioned: qwen/qwen3.8-27b');
      }
      if (messages[0]?.content.includes('probe_ping')) {
        return { toolCall: { name: 'probe_ping', args: { ok: true } } };
      }
      return { text: `live ok via ${model}` };
    };

    const sessRes = await app.fastify.inject({
      method: 'POST',
      url: '/sessions',
      headers: { authorization: 'Bearer tok-admin' },
      payload: { title: 'Request Failover', defaultProvider: 'groq' },
    });
    const sessionId = sessRes.json().session.id as string;
    const msgRes = await app.fastify.inject({
      method: 'POST',
      url: `/sessions/${sessionId}/messages`,
      headers: { authorization: 'Bearer tok-admin' },
      payload: { prompt: 'hello', provider: 'groq', waitForCompletion: true },
    });
    expect(msgRes.statusCode).toBe(200);
    expect(msgRes.json().result.finalText).toContain('live ok via openai/gpt-oss-120b');
    expect(groq.defaultModel).toBe('openai/gpt-oss-120b');

    // 4. Restart persistence: close and open new server against same SQLite DB
    await app.close();
    const restartedConfig = loadConfigFromEnv(
      {
        HOST: '127.0.0.1',
        PORT: '0',
        DB_PATH: config.storage.dbPath,
        FIREBASE_PROJECT_ID: 'demo-test',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        WORKSPACE_ROOT: tmp,
        PLUGINS_DIR: path.join(tmp, 'plugins'),
        SKILLS_DIR: path.join(tmp, 'skills'),
        HARNESS_WORKSPACES_DIR: tmp,
        HARNESS_ALLOWED_PARENTS: tmp,
        GROQ_API_KEY: 'test-groq-key',
      },
      {
        configDir: tmp,
      }
    );
    const groqRestart = new ScriptableProvider({
      name: 'groq',
      defaultModel: 'retired-model-old',
      catalog: [{ id: 'openai/gpt-oss-120b', contextWindow: 128_000 }],
      chatHandler: async () => ({ text: 'ok' }),
    });
    const app2 = await buildHarnessServer({
      config: restartedConfig,
      firebaseVerifier: makeVerifier(),
      providers: [groqRestart],
      enablePluginWatcher: false,
      discoverModelsOnStartup: false,
    });
    cleanups.push(async () => {
      await app2.close();
      rmSync(tmp, { recursive: true, force: true });
    });
    expect(groqRestart.defaultModel).toBe('openai/gpt-oss-120b');
    expect(app2.autoUpdateCoordinator.getStatus().providers[0]?.currentModel).toBe('openai/gpt-oss-120b');
  });

  it('promotes upgrade candidate after 3 passes, respects denylist/margin, and auto-rollbacks on trial error spike', async () => {
    const { tmp, config } = makeTempWorkspace({
      GROQ_MODEL: 'qwen/qwen2.0-7b',
      AUTO_MODEL_UPGRADE: 'auto-upgrade',
      AUTO_UPDATE_PROMOTION_STREAK: '3',
      AUTO_UPDATE_PROMOTION_MARGIN: '2',
      AUTO_UPDATE_ROLLBACK_ERROR_RATE: '0.5',
      AUTO_UPDATE_ROLLBACK_MIN_SAMPLES: '2',
    });
    config.autoUpdate.denylists = { groq: ['*blocked*'] };

    let failPromotedLive = false;
    const groq = new ScriptableProvider({
      name: 'groq',
      defaultModel: 'qwen/qwen2.0-7b',
      catalog: [
        { id: 'qwen/qwen2.0-7b', contextWindow: 16_000 },
        { id: 'qwen/qwen3.9-70b', contextWindow: 128_000 },
        { id: 'qwen/qwen4.0-blocked', contextWindow: 128_000 },
        { id: 'qwen/qwen4.0-preview', contextWindow: 128_000 },
      ],
      chatHandler: async (model, messages) => {
        if (messages[0]?.content.includes('probe_ping')) {
          return {
            toolCall: { name: 'probe_ping', args: { ok: true } },
            delayMs: model === 'qwen/qwen2.0-7b' ? 5 : 1,
          };
        }
        if (model === 'qwen/qwen3.9-70b' && failPromotedLive) {
          throw new ProviderHttpError('groq', 500, 'trial error');
        }
        return { text: `ok ${model}` };
      },
    });

    const app = await buildHarnessServer({
      config,
      firebaseVerifier: makeVerifier(),
      providers: [groq],
      enablePluginWatcher: false,
      discoverModelsOnStartup: false,
      autoUpdateFetchFn: (async () =>
        new Response(JSON.stringify({ tag_name: 'v1.1.13' }), { status: 200 })) as typeof fetch,
      autoUpdateJitterMaxMs: 0,
    });
    cleanups.push(async () => {
      await app.close();
      rmSync(tmp, { recursive: true, force: true });
    });

    // Tick 1 & 2 build candidate streak; denylisted & preview candidates ignored
    const t1 = await app.autoUpdateCoordinator.runTick('manual', 'admin');
    expect(t1.status.providers[0]?.currentModel).toBe('qwen/qwen2.0-7b');
    expect(t1.status.providers[0]?.candidateModel).toBe('qwen/qwen3.9-70b');
    expect(t1.status.providers[0]?.candidateStreak).toBe(1);

    await app.autoUpdateCoordinator.runTick('manual', 'admin');
    expect(app.autoUpdateCoordinator.getStatus().providers[0]?.candidateStreak).toBe(2);

    // Tick 3 promotes qwen/qwen3.9-70b
    const t3 = await app.autoUpdateCoordinator.runTick('manual', 'admin');
    expect(t3.status.providers[0]?.currentModel).toBe('qwen/qwen3.9-70b');
    expect(t3.status.providers[0]?.previousModel).toBe('qwen/qwen2.0-7b');
    expect(app.store.queryAuditLogs({ action: 'provider.model_upgraded' }).length).toBe(1);

    // Trigger live error-rate spike during trial window -> auto-rollback to qwen/qwen2.0-7b
    failPromotedLive = true;
    app.modelManager.recordLiveOutcome('groq', 'qwen/qwen3.9-70b', false);
    app.modelManager.recordLiveOutcome('groq', 'qwen/qwen3.9-70b', false);
    expect(groq.defaultModel).toBe('qwen/qwen2.0-7b');
    expect(app.store.queryAuditLogs({ action: 'provider.model_auto_rollback' }).length).toBe(1);

    // Manual rollback endpoint check
    groq.setDefaultModel('qwen/qwen3.9-70b');
    app.store.upsertProviderModelState({
      ...app.modelManager.getStateSnapshot('groq'),
      currentModel: 'qwen/qwen3.9-70b',
      previousModel: 'qwen/qwen2.0-7b',
      updatedAt: Date.now(),
    });
    const rbRes = await app.fastify.inject({
      method: 'POST',
      url: '/admin/models/rollback',
      headers: { authorization: 'Bearer tok-admin' },
      payload: { providerId: 'groq' },
    });
    expect(rbRes.statusCode).toBe(200);
    expect(groq.defaultModel).toBe('qwen/qwen2.0-7b');
    expect(app.store.queryAuditLogs({ action: 'provider.model_rollback' }).length).toBe(1);
  });
});
