import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { HarnessStore } from '@agent-harness/store';
import {
  AuthService,
  createFastifyAuthGuards,
  readFirebaseConfigFromEnv,
  type FirebaseAuthVerifier,
} from '@agent-harness/auth';
import { createSandboxExecutor, PolicyInterceptor, SecretRedactor, type Executor } from '@agent-harness/sandbox';
import { NimEmbeddingProvider, SkillIndex, SkillManager, SkillMatcher } from '@agent-harness/skills';
import {
  AgentKernel,
  EventBus,
  MockProvider,
  ModelRouter,
  OpenAICompatibleProvider,
  PluginManager,
  ProviderRateTracker,
  ToolRegistry,
  type ModelProvider,
  type RuntimeEvent,
} from '@agent-harness/core';
import {
  ApprovalDecisionSchema,
  ApprovalParamSchema,
  CreateApiKeySchema,
  CreateSessionSchema,
  ForkSessionSchema,
  IdParamSchema,
  ImportSessionSchema,
  NameParamSchema,
  PostMessageSchema,
  ReplaySessionSchema,
  RollbackModelSchema,
  RunParamSchema,
  RuntimeSettingsPatchSchema,
  TreeQuerySchema,
  UidParamSchema,
  UpdateUserAdminSchema,
  applyRuntimeSettingsToConfig,
  loadConfigFromEnv,
  maskHarnessConfig,
  type ServerRuntimeConfig,
} from './config.js';
import { AutoUpdateCoordinator } from './auto-update.js';
import { ModelManager } from './model-manager.js';
import {
  listWorkspaceFiles,
  readWorkspaceFilePreview,
  resolveSessionWorkspace,
  WorkspaceAccessError,
} from './workspace.js';

export interface BuildServerOptions {
  config?: ServerRuntimeConfig;
  firebaseVerifier?: FirebaseAuthVerifier;
  providers?: ModelProvider[];
  executor?: Executor;
  enablePluginWatcher?: boolean;
  discoverModelsOnStartup?: boolean;
  autoUpdateFetchFn?: typeof fetch;
  autoUpdateNow?: () => number;
  autoUpdateJitterMaxMs?: number;
  startAutoUpdateScheduler?: boolean;
}

export interface ProviderDiscoveryInfo {
  availableModels: string[];
  validationStatus: 'unconfigured' | 'verified' | 'fallback' | 'unreachable';
  warning?: string;
}

export interface HarnessApp {
  fastify: FastifyInstance;
  store: HarnessStore;
  authService: AuthService;
  kernel: AgentKernel;
  pluginManager: PluginManager;
  skillManager: SkillManager;
  modelManager: ModelManager;
  autoUpdateCoordinator: AutoUpdateCoordinator;
  eventBus: EventBus;
  config: ServerRuntimeConfig;
  refreshProviderModels: () => Promise<void>;
  close: () => Promise<void>;
}

function readPackageVersion(): string {
  const candidates = [
    path.resolve(fileURLToPath(new URL('../../../package.json', import.meta.url))),
    path.resolve(fileURLToPath(new URL('../../package.json', import.meta.url))),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    } catch {
      // Ignore parse error and check fallback
    }
  }
  return '0.0.0';
}

const MAX_BUFFERED_EVENTS_PER_SESSION = 500;

function validationError(reply: FastifyReply, err: unknown) {
  return reply.code(400).send({
    error: 'Validation failed',
    details: err instanceof Error ? err.message : 'Invalid request payload',
  });
}

export async function buildHarnessServer(options?: BuildServerOptions): Promise<HarnessApp> {
  const baseConfig = options?.config ?? loadConfigFromEnv();
  const store = new HarnessStore(baseConfig.storage.dbPath);
  const persistedSettings = store.getRuntimeSettings();
  let config: ServerRuntimeConfig =
    Object.keys(persistedSettings).length > 0
      ? applyRuntimeSettingsToConfig(baseConfig, persistedSettings)
      : baseConfig;

  const workspaceRoot = path.resolve(config.paths.workspaceRoot || process.cwd());
  const pluginsDir = path.resolve(workspaceRoot, config.paths.pluginsDir);
  const skillsDir = path.resolve(workspaceRoot, config.paths.skillsDir);

  store.pruneAuditLogs(config.audit.retentionDays);
  const envFirebase = readFirebaseConfigFromEnv();
  const effectiveFirebase = config.auth.firebaseLoadedFromEnv
    ? {
        projectId: config.auth.firebaseProjectId,
        clientEmail: config.auth.firebaseClientEmail,
        privateKey: config.auth.firebasePrivateKey,
        googleApplicationCredentials: config.auth.googleApplicationCredentials,
        authEmulatorHost: config.auth.firebaseAuthEmulatorHost,
      }
    : envFirebase;

  const authService = new AuthService(store, {
    authDisabled: config.auth.authDisabled,
    host: config.server.host,
    requireEmailVerified: config.auth.requireEmailVerified,
    allowSelfServe: config.auth.allowSelfServe,
    bootstrapAdminEmail: config.auth.bootstrapAdminEmail,
    tokenCacheTtlMs: config.auth.tokenCacheTtlMs,
    firebase: effectiveFirebase,
    verifier: options?.firebaseVerifier,
  });

  const redactor = new SecretRedactor(config.providers.map((p) => p.apiKey ?? ''));
  const sandbox = options?.executor
    ? { executor: options.executor, mode: options.executor.kind === 'docker' ? ('docker' as const) : ('local' as const) }
    : await createSandboxExecutor({
        preference: config.sandbox.mode,
        dockerConfig: {
          image: config.sandbox.image,
          cpus: config.sandbox.cpus,
          memoryMb: config.sandbox.memoryMb,
          pidsLimit: config.sandbox.pidsLimit,
          user: config.sandbox.user,
          defaultMaxBufferBytes: config.sandbox.maxBufferBytes,
          workspaceMode: config.sandbox.workspaceMode,
        },
      });
  const executor = sandbox.executor;
  const policy = new PolicyInterceptor(workspaceRoot, {
    dockerFallback: sandbox.mode === 'local_fallback',
  });
  const eventBus = new EventBus();
  const registry = new ToolRegistry();
  const rateTracker = new ProviderRateTracker();

  const skillIndex = new SkillIndex();
  skillIndex.loadFromDirectory(skillsDir);
  const embeddingEntry = config.providers.find(
    (p) => p.id === config.skillMatching.embeddingProviderId && p.enabled && p.apiKey
  );
  const nimEmbeddingProvider = embeddingEntry?.apiKey
    ? new NimEmbeddingProvider({
        apiKey: embeddingEntry.apiKey,
        baseUrl: config.skillMatching.embeddingBaseUrl || embeddingEntry.baseUrl,
        model: config.skillMatching.embeddingModel,
        timeoutMs: config.skillMatching.embeddingTimeoutMs,
      })
    : undefined;
  const skillMatcher = new SkillMatcher(nimEmbeddingProvider, {
    cachePath: path.resolve(workspaceRoot, config.skillMatching.cachePath),
    weights: {
      bm25Weight: config.skillMatching.bm25Weight,
      triggerWeight: config.skillMatching.triggerWeight,
      semanticWeight: config.skillMatching.semanticWeight,
      minScore: config.skillMatching.minScore,
    },
  });
  const skillManager = new SkillManager(skillIndex, skillMatcher);

  const pluginManager = new PluginManager({
    pluginsDir,
    workspaceRoot,
    registry,
    eventBus,
    policy,
    executor,
    redactor,
  });
  await pluginManager.loadAll();

  if (options?.enablePluginWatcher !== false) {
    pluginManager.startHotReloadWatcher((msg) => {
      store.appendAuditLog({
        uid: 'system',
        action: 'plugin.hot_reload',
        resource: 'plugins',
        result: 'info',
        details: { message: msg },
      });
    });
  }

  const buildRegistryProviders = (cfg: ServerRuntimeConfig): ModelProvider[] =>
    cfg.providers.map((entry) => {
      if (entry.kind === 'mock') {
        const mock = new MockProvider({
          name: entry.id,
          defaultModel: entry.models[0] ?? 'mock-harness-v1',
        });
        mock.enabled = entry.enabled;
        return mock;
      }
      return new OpenAICompatibleProvider({
        name: entry.id,
        label: entry.label,
        baseUrl: entry.baseUrl,
        apiKey: entry.apiKey,
        defaultModel: entry.models[0]!,
        models: entry.models,
        roles: entry.roles,
        enabled: entry.enabled,
        timeoutMs: entry.timeoutMs,
        rateTracker,
      });
    });

  const providerList: ModelProvider[] = options?.providers
    ? options.providers
    : buildRegistryProviders(config);

  const providerDiscovery = new Map<string, ProviderDiscoveryInfo>();
  for (const p of providerList) {
    providerDiscovery.set(p.name, {
      availableModels: [...(p.models ?? [p.defaultModel])],
      validationStatus: p.isConfigured() ? 'unconfigured' : 'unconfigured',
    });
  }

  const refreshProviderModels = async (): Promise<void> => {
    await Promise.all(
      providerList.map(async (p) => {
        if (!p.isConfigured()) {
          providerDiscovery.set(p.name, {
            availableModels: [...(p.models ?? [p.defaultModel])],
            validationStatus: 'unconfigured',
          });
          return;
        }
        if (!p.listModels) {
          providerDiscovery.set(p.name, {
            availableModels: [...(p.models ?? [p.defaultModel])],
            validationStatus: 'verified',
          });
          return;
        }
        try {
          const discovered = await p.listModels({ timeoutMs: 5_000 });
          if (discovered.length === 0) {
            providerDiscovery.set(p.name, {
              availableModels: [...(p.models ?? [p.defaultModel])],
              validationStatus: 'verified',
            });
            return;
          }
          if (discovered.includes(p.defaultModel)) {
            providerDiscovery.set(p.name, {
              availableModels: discovered,
              validationStatus: 'verified',
            });
            return;
          }
          const candidateFallback = (p.models ?? []).find((m) => discovered.includes(m)) ?? discovered[0]!;
          const oldModel = p.defaultModel;
          p.setDefaultModel?.(candidateFallback);
          const warning = `Configured model "${oldModel}" not found on provider "${p.name}"; falling back to "${candidateFallback}".`;
          console.warn(`[WARN] ${warning}`);
          store.appendAuditLog({
            uid: 'system',
            action: 'provider.model_fallback',
            resource: `provider:${p.name}`,
            result: 'warning',
            details: { configuredModel: oldModel, fallbackModel: candidateFallback },
          });
          providerDiscovery.set(p.name, {
            availableModels: discovered,
            validationStatus: 'fallback',
            warning,
          });
        } catch (err) {
          const warning = `Model discovery failed for "${p.name}": ${err instanceof Error ? err.message : String(err)}`;
          providerDiscovery.set(p.name, {
            availableModels: [...(p.models ?? [p.defaultModel])],
            validationStatus: 'unreachable',
            warning,
          });
        }
      })
    );
  };

  const shouldDiscoverOnStartup =
    options?.discoverModelsOnStartup ?? (!options?.providers && process.env.VITEST !== 'true');
  if (shouldDiscoverOnStartup) {
    await refreshProviderModels();
  }

  const configuredProviders = providerList.filter((p) => p.enabled !== false && p.isConfigured());
  if (configuredProviders.length === 0) {
    console.warn(
      '[WARN] No model provider API keys configured in registry. Agent runs will fail unless an enabled provider key or mock provider is configured.'
    );
  }

  const modelManager = new ModelManager({
    store,
    providers: providerList,
    rateTracker,
    redact: (m) => redactor.redactString(m),
    callbacks: {
      getConfig: () => config,
      now: options?.autoUpdateNow,
      onDefaultModelChanged: (providerId, newModel, actorUid) => {
        const currentRuntime = store.getRuntimeSettings();
        const existingModels =
          currentRuntime.defaultModels && typeof currentRuntime.defaultModels === 'object'
            ? (currentRuntime.defaultModels as Record<string, string>)
            : {};
        const nextRuntime = {
          ...currentRuntime,
          defaultModels: {
            ...existingModels,
            [providerId]: newModel,
          },
        };
        store.setRuntimeSettings(nextRuntime, actorUid);
        config = applyRuntimeSettingsToConfig(baseConfig, nextRuntime);
      },
    },
  });
  modelManager.restorePersistedModels(config);

  const autoUpdateCoordinator = new AutoUpdateCoordinator({
    store,
    modelManager,
    pluginManager,
    skillManager,
    skillsDir,
    getConfig: () => config,
    currentAppVersion: readPackageVersion(),
    fetchFn: options?.autoUpdateFetchFn,
    now: options?.autoUpdateNow,
    jitterMaxMs: options?.autoUpdateJitterMaxMs,
    redact: (m) => redactor.redactString(m),
  });

  if (options?.startAutoUpdateScheduler !== false) {
    autoUpdateCoordinator.start();
  }

  const router = new ModelRouter({
    providers: providerList,
    rules: config.routing,
    rateTracker,
    eventBus,
    hooks: {
      onModelNotFound: (providerName, failedModel, error) =>
        modelManager.handleModelNotFound(providerName, failedModel, error),
      onChatSuccess: (providerName, model) => modelManager.recordLiveOutcome(providerName, model, true),
      onChatError: (providerName, model) => modelManager.recordLiveOutcome(providerName, model, false),
    },
  });

  const toKernelConfig = (c: ServerRuntimeConfig) => ({
    maxSteps: c.limits.maxSteps,
    runTokenBudget: c.limits.runTokenBudget,
    dailyTokenBudget: c.limits.dailyTokenBudget,
    workspaceRoot,
    systemPrompt: c.agent.systemPrompt,
    toolTimeoutMs: c.limits.toolTimeoutMs,
    stepTimeoutMs: c.limits.stepTimeoutMs,
    runTimeoutMs: c.limits.runTimeoutMs,
    stallTimeoutMs: c.limits.stallTimeoutMs,
    maxToolOutputChars: c.limits.maxToolOutputChars,
    maxDirEntries: c.limits.maxDirEntries,
    historyCompactAfterMessages: c.limits.historyCompactAfterMessages,
    budgetWarnRatio: c.limits.budgetWarnRatio,
    loopIdenticalThreshold: c.limits.loopIdenticalThreshold,
    loopNoNewInfoSteps: c.limits.loopNoNewInfoSteps,
  });

  const kernel = new AgentKernel({
    store,
    router,
    registry,
    eventBus,
    policy,
    skills: skillManager,
    redactor,
    config: toKernelConfig(config),
  });

  // Buffer recent runtime events per session so SSE clients connecting right after POST /messages never miss early events
  const sessionEventBuffers = new Map<string, RuntimeEvent[]>();
  const activeRunControllers = new Map<string, Map<string, AbortController>>();

  const maxBuffered = config.limits.eventBufferSize ?? MAX_BUFFERED_EVENTS_PER_SESSION;
  const unsubscribeBuffer = eventBus.onEvent((ev) => {
    const buf = sessionEventBuffers.get(ev.sessionId) ?? [];
    buf.push(ev);
    if (buf.length > maxBuffered) {
      buf.splice(0, buf.length - maxBuffered);
    }
    sessionEventBuffers.set(ev.sessionId, buf);
  });

  const fastify = Fastify({
    bodyLimit: 1_048_576,
    logger: false,
  });

  fastify.decorateRequest('actor', null);

  await fastify.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  });

  await fastify.register(cors, () => {
    return (req: FastifyRequest, cb: (err: Error | null, opts: { origin: boolean; credentials: boolean }) => void) => {
      const origin = req.headers.origin;
      const host = req.headers.host;
      const isSameOrigin = Boolean(
        origin && host && (origin === `http://${host}` || origin === `https://${host}`)
      );
      if (!origin || isSameOrigin || config.server.corsOrigins.includes(origin)) {
        cb(null, { origin: true, credentials: true });
      } else {
        cb(null, { origin: false, credentials: false });
      }
    };
  });

  await fastify.register(rateLimit, {
    max: config.server.rateLimit.globalMax,
    timeWindow: config.server.rateLimit.globalWindowMs,
    keyGenerator: (req: FastifyRequest) => req.actor?.uid || req.ip,
  });

  const { authenticate, requireRole, requireScope } = createFastifyAuthGuards(authService, store);

  fastify.setErrorHandler((err, _req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const msg = status >= 500 ? 'Internal server error' : redactor.redactString(rawMsg);
    reply.code(status).send({ error: msg });
  });

  const serializeProviderSummary = (p: ModelProvider, includeAdmin: boolean) => {
    const disc = providerDiscovery.get(p.name);
    return {
      name: p.name,
      id: p.name,
      label: p.label ?? p.name,
      model: p.defaultModel,
      defaultModel: p.defaultModel,
      models: p.models ?? [p.defaultModel],
      roles: p.roles ?? [],
      enabled: p.enabled !== false,
      configured: p.isConfigured(),
      validationStatus: disc?.validationStatus ?? 'unconfigured',
      ...(disc?.warning ? { warning: disc.warning } : {}),
      ...(includeAdmin
        ? {
            availableModels: disc?.availableModels ?? (p.models ?? [p.defaultModel]),
            rateLimit: rateTracker.getState(p.name),
          }
        : {}),
    };
  };

  // ---------------------------------------------------------------------------
  // Health
  // ---------------------------------------------------------------------------
  fastify.get('/health', async () => ({
    status: 'ok',
    authDisabled: authService.isAuthDisabled,
    sandboxMode: sandbox.mode,
    providers: providerList.map((p) => serializeProviderSummary(p, false)),
  }));

  // ---------------------------------------------------------------------------
  // Auth endpoints
  // ---------------------------------------------------------------------------
  fastify.get('/auth/config', async () => {
    const mode: 'firebase' | 'emulator' | 'dev_bypass' = authService.isAuthDisabled
      ? 'dev_bypass'
      : effectiveFirebase.authEmulatorHost
        ? 'emulator'
        : 'firebase';
    return {
      mode,
      googleEnabled: mode !== 'dev_bypass',
      projectId: effectiveFirebase.projectId ?? null,
      requireLogin: mode === 'dev_bypass' ? config.auth.requireLanding : true,
      ...(mode === 'emulator' && effectiveFirebase.authEmulatorHost
        ? { emulatorHost: effectiveFirebase.authEmulatorHost }
        : {}),
    };
  });

  fastify.get('/auth/me', { preHandler: [authenticate()] }, async (request) => {
    const actor = request.actor!;
    return {
      uid: actor.uid,
      email: actor.email,
      role: actor.role,
      via: actor.via,
      scopes: actor.scopes ?? ['*'],
      dailyTokensUsed: store.getDailyTokens(actor.uid),
      dailyTokenBudget: config.limits.dailyTokenBudget,
    };
  });

  fastify.post(
    '/auth/api-keys',
    {
      preHandler: [authenticate({ checkRevoked: true })],
      config: {
        rateLimit: {
          max: config.server.rateLimit.apiKeyMax,
          timeWindow: config.server.rateLimit.apiKeyWindowMs,
        },
      },
    },
    async (request, reply) => {
      const parsed = CreateApiKeySchema.safeParse(request.body);
      if (!parsed.success) return validationError(reply, parsed.error);

      const created = authService.createApiKey(request.actor!, {
        name: parsed.data.name,
        scopes: parsed.data.scopes,
        expiresInDays: parsed.data.expiresInDays,
        ip: request.ip,
      });

      return reply.code(201).send({
        apiKey: created.apiKey,
        key: created.record,
      });
    }
  );

  fastify.get('/auth/api-keys', { preHandler: [authenticate()] }, async (request) => {
    return { keys: store.listApiKeys(request.actor!.uid) };
  });

  fastify.delete(
    '/auth/api-keys/:id',
    { preHandler: [authenticate({ checkRevoked: true })] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const revoked = authService.revokeApiKey(params.data.id, request.actor!, request.ip);
      if (!revoked) {
        return reply.code(404).send({ error: 'API key not found' });
      }
      return { revoked: true, id: params.data.id };
    }
  );

  // ---------------------------------------------------------------------------
  // Admin endpoints
  // ---------------------------------------------------------------------------
  fastify.get(
    '/admin/users',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async () => {
      return { users: store.listUsers() };
    }
  );

  fastify.patch(
    '/admin/users/:uid',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request, reply) => {
      const params = UidParamSchema.safeParse(request.params);
      const body = UpdateUserAdminSchema.safeParse(request.body);
      if (!params.success) return validationError(reply, params.error);
      if (!body.success) return validationError(reply, body.error);

      const targetUid = params.data.uid;
      if (body.data.role) {
        await authService.setUserRole(targetUid, body.data.role, request.actor!, request.ip);
      }
      if (body.data.disabled !== undefined) {
        await authService.setUserDisabled(targetUid, body.data.disabled, request.actor!, request.ip);
      }
      if (body.data.revokeTokens) {
        const verifier = authService.getFirebaseVerifier();
        if (verifier) await verifier.revokeRefreshTokens(targetUid);
        authService.invalidateCacheForUid(targetUid);
      }

      const updated = store.getUser(targetUid);
      if (!updated) return reply.code(404).send({ error: 'User not found' });
      return { user: updated };
    }
  );

  fastify.get(
    '/admin/audit',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request) => {
      const query = request.query as { uid?: string; action?: string; limit?: string };
      const limit = query.limit ? Number.parseInt(query.limit, 10) : 100;
      const entries = store.queryAuditLogs({
        uid: query.uid,
        action: query.action,
        limit: Number.isFinite(limit) ? limit : 100,
      });
      return { entries };
    }
  );

  fastify.get(
    '/admin/audit/export',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request, reply) => {
      const query = request.query as { format?: string; uid?: string; action?: string; limit?: string };
      const format = query.format === 'csv' ? 'csv' : 'json';
      const limit = query.limit ? Number.parseInt(query.limit, 10) : 1000;
      const entries = store.queryAuditLogs({
        uid: query.uid,
        action: query.action,
        limit: Number.isFinite(limit) ? limit : 1000,
      });

      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'audit.export',
        resource: `audit_log:${format}`,
        ip: request.ip,
        result: 'allowed',
        details: { count: entries.length, format },
      });

      if (format === 'csv') {
        const csv = store.exportAuditLogsCsv(entries);
        return reply
          .header('Content-Type', 'text/csv; charset=utf-8')
          .header('Content-Disposition', 'attachment; filename="audit-log.csv"')
          .send(csv);
      }

      return reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="audit-log.json"')
        .send(JSON.stringify({ exportedAt: new Date().toISOString(), count: entries.length, entries }, null, 2));
    }
  );

  // ---------------------------------------------------------------------------
  // Sessions & DAG endpoints
  // ---------------------------------------------------------------------------
  fastify.post(
    '/sessions',
    { preHandler: [authenticate(), requireRole('admin', 'user'), requireScope('sessions:write')] },
    async (request, reply) => {
      const parsed = CreateSessionSchema.safeParse(request.body ?? {});
      if (!parsed.success) return validationError(reply, parsed.error);

      const sessionId = randomUUID();
      let sessionWorkspace: string;
      try {
        sessionWorkspace = resolveSessionWorkspace({
          sessionId,
          config,
          baseDir: workspaceRoot,
          workspaceRoot: parsed.data.workspaceRoot,
          workspaceMode: parsed.data.workspaceMode,
        });
      } catch (err) {
        if (err instanceof WorkspaceAccessError) {
          store.appendAuditLog({
            uid: request.actor!.uid,
            action: 'session.workspace_denied',
            resource: `workspace:${parsed.data.workspaceRoot ?? parsed.data.workspaceMode ?? 'default'}`,
            ip: request.ip,
            result: 'denied',
            details: { reason: err.message },
          });
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }

      const session = store.createSession({
        id: sessionId,
        ownerUid: request.actor!.uid,
        title: parsed.data.title ?? parsed.data.name,
        defaultProvider: parsed.data.defaultProvider,
        defaultModel: parsed.data.defaultModel,
        workspaceRoot: sessionWorkspace,
      });

      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'session.create',
        resource: `session:${session.id}`,
        ip: request.ip,
        result: 'allowed',
        details: { workspaceRoot: sessionWorkspace, mode: parsed.data.workspaceMode ?? 'default' },
      });

      return reply.code(201).send({ session });
    }
  );

  fastify.get(
    '/sessions',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request) => {
      const sessions = store.listSessions(request.actor!.uid, request.actor!.role);
      return { sessions };
    }
  );

  fastify.get(
    '/sessions/:id',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });
      return { session };
    }
  );

  fastify.get(
    '/sessions/:id/files',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      let sessionWs = session.workspaceRoot;
      if (!sessionWs) {
        sessionWs = resolveSessionWorkspace({
          sessionId: session.id,
          config,
          baseDir: workspaceRoot,
          workspaceMode: 'empty',
        });
        store.updateSessionWorkspace(session.id, sessionWs);
      }

      const entries = listWorkspaceFiles(sessionWs);
      return { workspaceRoot: sessionWs, entries };
    }
  );

  fastify.get(
    '/sessions/:id/files/read',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const query = request.query as { path?: string };
      const relPath = typeof query.path === 'string' ? query.path : '';
      if (!relPath) {
        return reply.code(400).send({ error: 'Missing required path query parameter' });
      }

      const sessionWs =
        session.workspaceRoot ??
        resolveSessionWorkspace({
          sessionId: session.id,
          config,
          baseDir: workspaceRoot,
          workspaceMode: 'empty',
        });
      if (!session.workspaceRoot) {
        store.updateSessionWorkspace(session.id, sessionWs);
      }

      try {
        return readWorkspaceFilePreview(sessionWs, relPath, redactor);
      } catch (err) {
        if (err instanceof WorkspaceAccessError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  fastify.delete(
    '/sessions/:id',
    { preHandler: [authenticate(), requireRole('admin', 'user'), requireScope('sessions:write')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const sessionRuns = activeRunControllers.get(session.id);
      if (sessionRuns) {
        for (const ctrl of sessionRuns.values()) {
          ctrl.abort();
        }
        activeRunControllers.delete(session.id);
      }

      store.deleteSession(session.id);
      sessionEventBuffers.delete(session.id);
      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'session.delete',
        resource: `session:${session.id}`,
        ip: request.ip,
        result: 'allowed',
      });

      return { deleted: true, id: session.id };
    }
  );

  fastify.post(
    '/sessions/:id/messages',
    {
      preHandler: [authenticate(), requireRole('admin', 'user'), requireScope('sessions:write')],
      config: {
        rateLimit: {
          max: config.server.rateLimit.runMax,
          timeWindow: config.server.rateLimit.runWindowMs,
        },
      },
    },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      const body = PostMessageSchema.safeParse(request.body);
      if (!params.success) return validationError(reply, params.error);
      if (!body.success) return validationError(reply, body.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const runId = randomUUID();
      const abortCtrl = new AbortController();
      let sessionRuns = activeRunControllers.get(session.id);
      if (!sessionRuns) {
        sessionRuns = new Map<string, AbortController>();
        activeRunControllers.set(session.id, sessionRuns);
      }
      sessionRuns.set(runId, abortCtrl);

      const cleanupRunController = () => {
        const runs = activeRunControllers.get(session.id);
        if (runs) {
          runs.delete(runId);
          if (runs.size === 0) activeRunControllers.delete(session.id);
        }
      };

      const actor = {
        uid: request.actor!.uid,
        email: request.actor!.email,
        role: request.actor!.role,
        via: request.actor!.via,
      };

      const effectiveWorkspace =
        session.workspaceRoot ??
        resolveSessionWorkspace({
          sessionId: session.id,
          config,
          baseDir: workspaceRoot,
          workspaceMode: 'empty',
        });
      if (!session.workspaceRoot) {
        store.updateSessionWorkspace(session.id, effectiveWorkspace);
      }

      const executeRun = () =>
        kernel.run({
          sessionId: session.id,
          runId,
          prompt: body.data.prompt,
          actor,
          workspaceRoot: effectiveWorkspace,
          branchLabel: body.data.branchLabel,
          parentNodeId: body.data.parentNodeId,
          preferredProvider: body.data.provider,
          preferredModel: body.data.model,
          overrideSkills: body.data.skills,
          signal: abortCtrl.signal,
        });

      if (body.data.waitForCompletion) {
        try {
          const result = await executeRun();
          return reply.code(200).send({
            runId,
            status: result.state === 'CANCELLED' ? 'cancelled' : 'done',
            result,
          });
        } catch (err) {
          return reply.code(500).send({
            runId,
            status: 'error',
            error: redactor.redactString(err instanceof Error ? err.message : String(err)),
          });
        } finally {
          cleanupRunController();
        }
      }

      setImmediate(() => {
        executeRun()
          .catch(() => {
            // Errors are emitted on the EventBus ('error' event) for SSE subscribers
          })
          .finally(cleanupRunController);
      });

      return reply.code(202).send({
        runId,
        sessionId: session.id,
        status: 'running',
      });
    }
  );

  fastify.post(
    '/sessions/:id/runs/:runId/cancel',
    { preHandler: [authenticate(), requireRole('admin', 'user'), requireScope('sessions:write')] },
    async (request, reply) => {
      const params = RunParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const runs = activeRunControllers.get(session.id);
      const ctrl = runs?.get(params.data.runId);
      if (!ctrl) {
        return reply.code(404).send({ error: 'Active run not found' });
      }

      ctrl.abort();
      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'run.cancel',
        resource: `session:${session.id}:run:${params.data.runId}`,
        ip: request.ip,
        result: 'allowed',
      });

      return { cancelled: true, sessionId: session.id, runId: params.data.runId };
    }
  );

  fastify.get(
    '/sessions/:id/stream',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const query = request.query as { runId?: string };
      const targetRunId = typeof query.runId === 'string' ? query.runId : undefined;

      reply.hijack();
      const raw = reply.raw;
      const origin = request.headers.origin;
      const headers: Record<string, string> = {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      };
      if (origin && config.server.corsOrigins.includes(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Allow-Credentials'] = 'true';
      }
      raw.writeHead(200, headers);

      let closed = false;
      let offListener: (() => void) | null = null;
      let heartbeat: ReturnType<typeof setInterval> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (offListener) offListener();
        if (heartbeat) clearInterval(heartbeat);
        if (!raw.writableEnded) raw.end();
      };

      const sendEvent = (ev: RuntimeEvent) => {
        if (closed || raw.writableEnded) return;
        if (targetRunId && ev.runId !== targetRunId) return;
        raw.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
        if (targetRunId && (ev.type === 'done' || ev.type === 'error' || ev.type === 'cancelled')) {
          cleanup();
        }
      };

      // Replay buffered events for this session/run
      const buffered = sessionEventBuffers.get(session.id) ?? [];
      for (const ev of buffered) {
        sendEvent(ev);
      }

      if (!closed) {
        offListener = eventBus.onSessionEvent(session.id, sendEvent);
        heartbeat = setInterval(() => {
          if (!closed && !raw.writableEnded) {
            raw.write(': keepalive\n\n');
          }
        }, 15_000);
        request.raw.on('close', cleanup);
      }
    }
  );

  fastify.post(
    '/sessions/:id/fork',
    { preHandler: [authenticate(), requireRole('admin', 'user'), requireScope('sessions:write')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      const body = ForkSessionSchema.safeParse(request.body);
      if (!params.success) return validationError(reply, params.error);
      if (!body.success) return validationError(reply, body.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const anchor = store.getNode(body.data.nodeId);
      if (!anchor || anchor.sessionId !== session.id) {
        return reply.code(404).send({ error: 'Node not found in session' });
      }

      const fork = store.fork(anchor.id, body.data.overrides, request.actor!.uid);
      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'session.fork',
        resource: `session:${session.id}:node:${anchor.id}`,
        ip: request.ip,
        result: 'allowed',
        details: { branchLabel: fork.branchLabel },
      });

      return reply.code(201).send({ fork });
    }
  );

  fastify.get(
    '/sessions/:id/tree',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      const query = TreeQuerySchema.safeParse(request.query ?? {});
      if (!params.success) return validationError(reply, params.error);
      if (!query.success) return validationError(reply, query.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const paged = store.getSessionNodesPaged(session.id, {
        branch: query.data.branch,
        offset: query.data.offset,
        limit: query.data.limit,
      });
      const branches = store.listBranches(session.id);
      const providerMetrics = store.getProviderMetrics(session.id);
      const diff =
        query.data.compareA && query.data.compareB
          ? store.diffBranches(session.id, query.data.compareA, query.data.compareB)
          : undefined;

      return {
        session,
        nodes: paged.nodes,
        pagination: {
          totalCount: paged.totalCount,
          offset: paged.offset,
          limit: paged.limit,
          hasMore: paged.hasMore,
        },
        branches,
        providerMetrics,
        ...(diff ? { diff } : {}),
      };
    }
  );

  fastify.post(
    '/sessions/:id/replay',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      const body = ReplaySessionSchema.safeParse(request.body ?? {});
      if (!params.success) return validationError(reply, params.error);
      if (!body.success) return validationError(reply, body.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      let nodes = body.data.upToNodeId
        ? store.getPath(body.data.upToNodeId).filter((n) => n.sessionId === session.id)
        : store.getSessionNodes(session.id);
      if (body.data.branch) {
        nodes = nodes.filter((n) => n.branchLabel === body.data.branch);
      }

      reply.hijack();
      const raw = reply.raw;
      const origin = request.headers.origin;
      const headers: Record<string, string> = {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      };
      if (origin && config.server.corsOrigins.includes(origin)) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Allow-Credentials'] = 'true';
      }
      raw.writeHead(200, headers);

      raw.write(
        `event: replay_start\ndata: ${JSON.stringify({ sessionId: session.id, totalNodes: nodes.length })}\n\n`
      );
      for (let i = 0; i < nodes.length; i += 1) {
        if (raw.writableEnded) break;
        if (body.data.delayMs > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, body.data.delayMs));
        }
        raw.write(
          `event: replay_node\ndata: ${JSON.stringify({ index: i, total: nodes.length, node: nodes[i] })}\n\n`
        );
      }
      if (!raw.writableEnded) {
        raw.write(
          `event: replay_end\ndata: ${JSON.stringify({ sessionId: session.id, count: nodes.length })}\n\n`
        );
        raw.end();
      }
    }
  );

  fastify.get(
    '/sessions/:id/export',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const bundle = store.exportSessionBundle(session.id);
      if (!bundle) return reply.code(404).send({ error: 'Session not found' });

      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'session.export',
        resource: `session:${session.id}`,
        ip: request.ip,
        result: 'allowed',
        details: { nodeCount: bundle.nodes.length },
      });

      const redactedBundle = redactor.redact(bundle);
      return reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="session-${session.id}.json"`)
        .send(JSON.stringify(redactedBundle, null, 2));
    }
  );

  fastify.post(
    '/sessions/import',
    { preHandler: [authenticate(), requireRole('admin', 'user'), requireScope('sessions:write')] },
    async (request, reply) => {
      const body = ImportSessionSchema.safeParse(request.body);
      if (!body.success) return validationError(reply, body.error);

      try {
        const imported = store.importSessionBundle(body.data, request.actor!.uid);
        store.appendAuditLog({
          uid: request.actor!.uid,
          action: 'session.import',
          resource: `session:${imported.session.id}`,
          ip: request.ip,
          result: 'allowed',
          details: { importedNodesCount: imported.importedNodesCount },
        });
        return reply.code(201).send(imported);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Invalid session bundle',
        });
      }
    }
  );

  fastify.get(
    '/sessions/:id/cost-report',
    { preHandler: [authenticate(), requireScope('sessions:read')] },
    async (request, reply) => {
      const params = IdParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      return store.getSessionCostReport(session.id, config.pricing);
    }
  );

  fastify.post(
    '/sessions/:id/approvals/:callId',
    { preHandler: [authenticate(), requireRole('admin', 'user'), requireScope('sessions:write')] },
    async (request, reply) => {
      const params = ApprovalParamSchema.safeParse(request.params);
      const body = ApprovalDecisionSchema.safeParse(request.body);
      if (!params.success) return validationError(reply, params.error);
      if (!body.success) return validationError(reply, body.error);

      const session = store.getSessionForActor(params.data.id, request.actor!.uid, request.actor!.role);
      if (!session) return reply.code(404).send({ error: 'Session not found' });

      const resolved = kernel.resolveApproval(
        session.id,
        params.data.callId,
        body.data.approve,
        {
          uid: request.actor!.uid,
          email: request.actor!.email,
          role: request.actor!.role,
          via: request.actor!.via,
        }
      );

      if (!resolved) {
        return reply.code(404).send({ error: 'No pending approval found for callId' });
      }

      return { resolved: true, callId: params.data.callId, approve: body.data.approve };
    }
  );

  // ---------------------------------------------------------------------------
  // Plugins, Skills & Providers
  // ---------------------------------------------------------------------------
  fastify.get('/plugins', { preHandler: [authenticate()] }, async () => {
    return { plugins: pluginManager.listPlugins() };
  });

  fastify.post(
    '/plugins/:name/reload',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request, reply) => {
      const params = NameParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const pluginDir = path.join(pluginsDir, params.data.name);
      const reloaded = await pluginManager.loadPluginFromDir(pluginDir);
      if (!reloaded) {
        return reply.code(404).send({ error: 'Plugin not found' });
      }
      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'plugin.reload',
        resource: `plugin:${reloaded.name}`,
        ip: request.ip,
        result: 'allowed',
      });
      return { plugin: reloaded };
    }
  );

  fastify.delete(
    '/plugins/:name',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request, reply) => {
      const params = NameParamSchema.safeParse(request.params);
      if (!params.success) return validationError(reply, params.error);

      const unloaded = await pluginManager.unloadPlugin(params.data.name);
      if (!unloaded) return reply.code(404).send({ error: 'Plugin not loaded' });
      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'plugin.unload',
        resource: `plugin:${params.data.name}`,
        ip: request.ip,
        result: 'allowed',
      });
      return { unloaded: true, name: params.data.name };
    }
  );

  fastify.get('/skills', { preHandler: [authenticate()] }, async () => {
    return {
      skills: skillManager.index.listMetadata(),
      indexTokens: skillManager.index.getIndexTokens(),
      totalCatalogBodyTokens: skillManager.index.getTotalCatalogBodyTokens(),
    };
  });

  fastify.get(
    '/providers',
    { preHandler: [authenticate(), requireRole('admin')] },
    async () => ({
      providers: providerList.map((p) => serializeProviderSummary(p, true)),
    })
  );

  fastify.post(
    '/providers/refresh',
    { preHandler: [authenticate(), requireRole('admin')] },
    async (request) => {
      await refreshProviderModels();
      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'providers.refresh',
        resource: 'providers',
        ip: request.ip,
        result: 'allowed',
      });
      return {
        providers: providerList.map((p) => serializeProviderSummary(p, true)),
      };
    }
  );

  fastify.get(
    '/config',
    { preHandler: [authenticate(), requireRole('admin')] },
    async () => ({
      config: maskHarnessConfig(config),
      providers: providerList.map((p) => serializeProviderSummary(p, true)),
    })
  );

  fastify.patch(
    '/admin/settings',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request, reply) => {
      const parsed = RuntimeSettingsPatchSchema.safeParse(request.body);
      if (!parsed.success) return validationError(reply, parsed.error);

      const currentRuntime = store.getRuntimeSettings();
      const mergedPatch: Record<string, unknown> = { ...currentRuntime };
      if (parsed.data.limits) {
        mergedPatch.limits = {
          ...((currentRuntime.limits as Record<string, unknown> | undefined) ?? {}),
          ...parsed.data.limits,
        };
      }
      if (parsed.data.routing) {
        mergedPatch.routing = {
          ...((currentRuntime.routing as Record<string, unknown> | undefined) ?? {}),
          ...parsed.data.routing,
        };
      }
      if (parsed.data.agent) {
        mergedPatch.agent = {
          ...((currentRuntime.agent as Record<string, unknown> | undefined) ?? {}),
          ...parsed.data.agent,
        };
      }
      if (parsed.data.autoUpdate) {
        mergedPatch.autoUpdate = {
          ...((currentRuntime.autoUpdate as Record<string, unknown> | undefined) ?? {}),
          ...parsed.data.autoUpdate,
        };
      }
      if (parsed.data.enabledProviders) {
        mergedPatch.enabledProviders = {
          ...((currentRuntime.enabledProviders as Record<string, boolean> | undefined) ?? {}),
          ...parsed.data.enabledProviders,
        };
      }
      if (parsed.data.defaultModels) {
        mergedPatch.defaultModels = {
          ...((currentRuntime.defaultModels as Record<string, string> | undefined) ?? {}),
          ...parsed.data.defaultModels,
        };
      }

      const nextConfig = applyRuntimeSettingsToConfig(baseConfig, mergedPatch);
      store.setRuntimeSettings(mergedPatch, request.actor!.uid);
      config = nextConfig;

      router.updateRules(config.routing);
      for (const p of providerList) {
        const regEntry = config.providers.find((e) => e.id === p.name);
        if (regEntry) {
          p.setEnabled?.(regEntry.enabled);
          p.enabled = regEntry.enabled;
          if (regEntry.models[0]) {
            p.setDefaultModel?.(regEntry.models[0]);
          }
        }
      }
      kernel.updateConfig(toKernelConfig(config));
      autoUpdateCoordinator.reschedule();

      store.appendAuditLog({
        uid: request.actor!.uid,
        action: 'settings.update',
        resource: 'runtime_settings',
        ip: request.ip,
        result: 'allowed',
        details: { updatedKeys: Object.keys(parsed.data) },
      });

      return {
        config: maskHarnessConfig(config),
        providers: providerList.map((p) => serializeProviderSummary(p, true)),
      };
    }
  );

  fastify.get(
    '/admin/auto-update/status',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async () => autoUpdateCoordinator.getStatus()
  );

  fastify.post(
    '/admin/auto-update/run',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request, reply) => {
      try {
        const res = await autoUpdateCoordinator.runTick('manual', request.actor!.uid, request.ip);
        if (res.locked) {
          return reply.code(409).send({
            error: 'Auto-update tick already in progress',
            status: res.status,
          });
        }
        return {
          run: res.run ?? null,
          skipped: res.skipped ?? null,
          status: res.status,
        };
      } catch (err) {
        return reply.code(500).send({
          error: redactor.redactString(err instanceof Error ? err.message : String(err)),
          status: autoUpdateCoordinator.getStatus(),
        });
      }
    }
  );

  fastify.post(
    '/admin/models/rollback',
    { preHandler: [authenticate({ checkRevoked: true }), requireRole('admin')] },
    async (request, reply) => {
      const parsed = RollbackModelSchema.safeParse(request.body);
      if (!parsed.success) return validationError(reply, parsed.error);
      try {
        const provider = modelManager.rollbackProviderModel(
          parsed.data.providerId,
          request.actor!.uid,
          request.ip
        );
        return {
          provider,
          config: maskHarnessConfig(config),
          providers: providerList.map((p) => serializeProviderSummary(p, true)),
          status: autoUpdateCoordinator.getStatus(),
        };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Static Landing Page & Firebase Web Console (packages/web/dist)
  // ---------------------------------------------------------------------------
  const webDistDir = path.resolve(fileURLToPath(new URL('../../web/dist', import.meta.url)));
  const mimeTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.map': 'application/json; charset=utf-8',
  };

  fastify.get('/', async (_req, reply) => {
    const indexPath = path.join(webDistDir, 'index.html');
    if (!existsSync(indexPath)) {
      return reply.type('text/html; charset=utf-8').send(
        '<!doctype html><html><body><h1>Agent Harness Server</h1><p>Landing page bundle not built yet. Run <code>pnpm --filter @agent-harness/web build</code> or <code>pnpm dev:web</code>.</p></body></html>'
      );
    }
    return reply.type('text/html; charset=utf-8').send(readFileSync(indexPath, 'utf8'));
  });

  fastify.get('/assets/*', async (request, reply) => {
    const reqSub = (request.params as { '*': string })['*'] ?? '';
    const assetsRoot = path.join(webDistDir, 'assets');
    const resolved = path.resolve(assetsRoot, reqSub);
    const rel = path.relative(assetsRoot, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(resolved) || !statSync(resolved).isFile()) {
      return reply.code(404).send({ error: 'Asset not found' });
    }
    const ext = path.extname(resolved).toLowerCase();
    return reply.type(mimeTypes[ext] ?? 'application/octet-stream').send(readFileSync(resolved));
  });

  const close = async () => {
    autoUpdateCoordinator.stop();
    for (const runMap of activeRunControllers.values()) {
      for (const ctrl of runMap.values()) {
        ctrl.abort();
      }
    }
    activeRunControllers.clear();
    unsubscribeBuffer();
    await pluginManager.stopWatcher();
    await executor.cleanupAll?.();
    await fastify.close();
    store.close();
  };

  return {
    fastify,
    store,
    authService,
    kernel,
    pluginManager,
    skillManager,
    modelManager,
    autoUpdateCoordinator,
    eventBus,
    get config() {
      return config;
    },
    refreshProviderModels,
    close,
  };
}
