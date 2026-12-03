import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isValidCronExpression, isValidTimeZone } from './cron.js';

/**
 * Configuration Precedence (lowest to highest priority):
 * 1. Zod schema defaults (DEFAULT_HARNESS_CONFIG)
 * 2. Environment variables (.env / process.env)
 * 3. Optional JSON config overrides: harness.config.json, then harness.config.local.json / .local.json
 * 4. Runtime settings stored in SQLite (`runtime_settings` table via PATCH /admin/settings)
 */
export const CONFIG_PRECEDENCE = [
  '1. Built-in Zod schema defaults',
  '2. Environment variables (.env / process.env)',
  '3. Optional JSON override files (harness.config.json -> harness.config.local.json / .local.json)',
  '4. Persisted SQLite runtime_settings (PATCH /admin/settings)',
] as const;

export function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  const norm = value.trim().toLowerCase();
  if (norm === 'true' || norm === '1' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'no') return false;
  return fallback;
}

export function parseIntOr(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseStrictInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  if (!/^-?\d+$/.test(value.trim())) return Number.NaN;
  return Number.parseInt(value.trim(), 10);
}

function parseStrictFloat(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export const ProviderRegistryEntrySchema = z.object({
  id: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/, 'Provider id must be alphanumeric/dash/underscore'),
  label: z.string().min(1),
  kind: z.enum(['openai-compatible', 'mock']).default('openai-compatible'),
  enabled: z.boolean().default(true),
  baseUrl: z.string().min(1).refine((v) => v.startsWith('http://') || v.startsWith('https://') || v.startsWith('mock://'), {
    message: 'baseUrl must start with http://, https://, or mock://',
  }),
  apiKeyEnv: z.string().default(''),
  apiKey: z.string().optional(),
  models: z.array(z.string().min(1)).min(1),
  roles: z.array(z.enum(['fast', 'reasoning', 'general'])).default(['general']),
  timeoutMs: z.number().int().positive().max(300_000).default(30_000),
  pricing: z
    .object({
      inputPer1M: z.number().min(0),
      outputPer1M: z.number().min(0),
    })
    .default({ inputPer1M: 0, outputPer1M: 0 }),
});

export type ProviderRegistryEntry = z.infer<typeof ProviderRegistryEntrySchema>;

export interface ResolvedProviderEntry extends ProviderRegistryEntry {
  apiKey?: string;
}

export const DEFAULT_PROVIDERS_REGISTRY: ProviderRegistryEntry[] = [
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai-compatible',
    enabled: true,
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKeyEnv: 'GROQ_API_KEY',
    models: ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'],
    roles: ['fast'],
    timeoutMs: 30_000,
    pricing: { inputPer1M: 0.1, outputPer1M: 0.3 },
  },
  {
    id: 'nim',
    label: 'NVIDIA NIM',
    kind: 'openai-compatible',
    enabled: true,
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKeyEnv: 'NVIDIA_API_KEY',
    models: [
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia/nemotron-3.5-bolt-e4b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
    ],
    roles: ['reasoning'],
    timeoutMs: 45_000,
    pricing: { inputPer1M: 0.25, outputPer1M: 0.75 },
  },
  {
    id: 'mock',
    label: 'MockProvider',
    kind: 'mock',
    enabled: false,
    baseUrl: 'mock://local',
    apiKeyEnv: '',
    models: ['mock-harness-v1'],
    roles: ['fast', 'reasoning'],
    timeoutMs: 5_000,
    pricing: { inputPer1M: 0, outputPer1M: 0 },
  },
];

export const DEFAULT_SYSTEM_PROMPT =
  'You are an autonomous plugin-enabled coding & security agent running inside a workspace-scoped harness. Use search_files or read_file with line ranges rather than crawling entire directory trees, obey workspace permissions, and call finish (or reply concisely) once verified findings or requested writes are complete.';

export const HarnessConfigSchema = z.object({
  server: z.object({
    host: z.string().min(1).default('127.0.0.1'),
    port: z.number().int().min(0).max(65535).default(3100),
    vitePort: z.number().int().min(1).max(65535).default(5173),
    corsOrigins: z
      .array(z.string().min(1))
      .default([
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://localhost:5173',
        'http://127.0.0.1:5173',
      ]),
    rateLimit: z.object({
      globalMax: z.number().int().positive().default(120),
      globalWindowMs: z.number().int().positive().default(60_000),
      runMax: z.number().int().positive().default(20),
      runWindowMs: z.number().int().positive().default(60_000),
      apiKeyMax: z.number().int().positive().default(10),
      apiKeyWindowMs: z.number().int().positive().default(60_000),
    }),
  }),
  storage: z.object({
    dbPath: z.string().min(1).default('./data/harness.db'),
  }),
  auth: z.object({
    authDisabled: z.boolean().default(false),
    requireLanding: z.boolean().default(true),
    requireEmailVerified: z.boolean().default(true),
    allowSelfServe: z.boolean().default(false),
    bootstrapAdminEmail: z.string().optional(),
    tokenCacheTtlMs: z.number().int().positive().default(30_000),
    firebaseLoadedFromEnv: z.boolean().optional(),
    firebaseProjectId: z.string().optional(),
    firebaseClientEmail: z.string().optional(),
    firebasePrivateKey: z.string().optional(),
    googleApplicationCredentials: z.string().optional(),
    firebaseAuthEmulatorHost: z.string().optional(),
  }),
  providers: z.array(ProviderRegistryEntrySchema).min(1),
  routing: z.object({
    fastProvider: z.string().min(1).default('groq'),
    reasoningProvider: z.string().min(1).default('nim'),
    complexityCharThreshold: z.number().int().positive().default(400),
    maxRetriesPerProvider: z.number().int().min(0).max(10).default(2),
    baseBackoffMs: z.number().int().min(0).max(30_000).default(250),
    reasoningKeywords: z
      .array(z.string().min(1))
      .default([
        'audit',
        'architecture',
        'design',
        'analyze',
        'security',
        'vulnerability',
        'sql injection',
        'plan',
        'refactor',
        'debug',
      ]),
  }),
  limits: z.object({
    maxSteps: z.number().int().positive().max(100).default(15),
    runTokenBudget: z.number().int().positive().default(50_000),
    dailyTokenBudget: z.number().int().positive().default(200_000),
    skillIdleEvictSteps: z.number().int().positive().default(3),
    toolTimeoutMs: z.number().int().positive().default(15_000),
    stepTimeoutMs: z.number().int().positive().default(60_000),
    runTimeoutMs: z.number().int().positive().default(300_000),
    stallTimeoutMs: z.number().int().positive().default(30_000),
    maxToolOutputChars: z.number().int().positive().default(8_000),
    maxDirEntries: z.number().int().positive().default(100),
    maxSearchMatches: z.number().int().positive().default(100),
    historyCompactAfterMessages: z.number().int().min(4).default(14),
    budgetWarnRatio: z.number().min(0.1).max(0.99).default(0.8),
    loopIdenticalThreshold: z.number().int().min(2).max(20).default(3),
    loopNoNewInfoSteps: z.number().int().min(2).max(20).default(4),
    eventBufferSize: z.number().int().positive().default(500),
  }),
  agent: z.object({
    systemPrompt: z.string().min(1).default(DEFAULT_SYSTEM_PROMPT),
  }),
  skillMatching: z.object({
    embeddingProviderId: z.string().min(1).default('nim'),
    embeddingBaseUrl: z.string().min(1).default('https://integrate.api.nvidia.com/v1'),
    embeddingModel: z.string().min(1).default('nvidia/nemotron-3.5-embed-1b'),
    embeddingTimeoutMs: z.number().int().positive().default(12_000),
    cachePath: z.string().min(1).default('./data/skill-embeddings-cache.json'),
    bm25Weight: z.number().min(0).max(1).default(0.45),
    triggerWeight: z.number().min(0).max(1).default(0.25),
    semanticWeight: z.number().min(0).max(1).default(0.3),
    minScore: z.number().min(0).max(1).default(0.2),
  }),
  sandbox: z.object({
    mode: z.enum(['auto', 'docker', 'local']).default('auto'),
    image: z.string().min(1).default('node:22-alpine'),
    cpus: z.number().positive().default(1),
    memoryMb: z.number().int().positive().default(512),
    pidsLimit: z.number().int().positive().default(64),
    user: z.string().min(1).default('65534:65534'),
    maxBufferBytes: z.number().int().positive().default(65_536),
    dockerPingTimeoutMs: z.number().int().positive().default(2_000),
    workspaceMode: z.enum(['ro', 'cow']).default('ro'),
  }),
  workspace: z.object({
    workspacesDir: z.string().min(1).default('./workspaces'),
    allowedParents: z.array(z.string().min(1)).default(['./workspaces', './samples']),
    defaultSampleDir: z.string().min(1).default('./samples/vulnerable-app'),
  }),
  audit: z.object({
    retentionDays: z.number().int().positive().default(90),
  }),
  autoUpdate: z.object({
    enabled: z.boolean().default(false),
    cron: z
      .string()
      .min(1)
      .refine((v) => isValidCronExpression(v), { message: 'Invalid 5-field cron expression' })
      .default('0 3 * * *'),
    timezone: z
      .string()
      .min(1)
      .refine((v) => isValidTimeZone(v), { message: 'Invalid IANA timezone' })
      .default('Asia/Kolkata'),
    quietHoursStart: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM 24-hour time')
      .optional(),
    quietHoursEnd: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM 24-hour time')
      .optional(),
    modelUpgradeMode: z.enum(['off', 'failover-only', 'auto-upgrade']).default('failover-only'),
    probeTimeoutMs: z.number().int().positive().max(30_000).default(12_000),
    probeMaxTokens: z.number().int().positive().max(256).default(48),
    maxProbeCandidates: z.number().int().positive().max(20).default(5),
    failureThreshold: z.number().int().positive().max(10).default(2),
    promotionStreakRequired: z.number().int().positive().max(10).default(3),
    promotionMargin: z.number().min(0).max(100).default(5),
    trialWindowMs: z.number().int().positive().default(24 * 60 * 60 * 1000),
    rollbackErrorRateThreshold: z.number().min(0.05).max(1).default(0.35),
    rollbackMinSamples: z.number().int().positive().default(3),
    allowlists: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
    denylists: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
    githubRepo: z
      .string()
      .min(1)
      .default('shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime'),
  }),
  paths: z.object({
    workspaceRoot: z.string().default(''),
    pluginsDir: z.string().min(1).default('./plugins'),
    skillsDir: z.string().min(1).default('./skills'),
  }),
});

export type ValidatedHarnessConfig = z.infer<typeof HarnessConfigSchema>;

export interface ServerRuntimeConfig extends Omit<ValidatedHarnessConfig, 'providers'> {
  providers: ResolvedProviderEntry[];
  pricing: Record<string, { inputPer1M: number; outputPer1M: number }>;
  useMock: boolean;
}

export class ConfigValidationError extends Error {
  constructor(issues: z.ZodIssue[]) {
    const lines = issues.map((iss) => `  - ${iss.path.join('.') || 'root'}: ${iss.message}`);
    super(`Invalid harness configuration:\n${lines.join('\n')}`);
    this.name = 'ConfigValidationError';
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function deepMergeObjects(
  base: Record<string, unknown>,
  override: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    const existing = out[k];
    if (isPlainObject(existing) && isPlainObject(v)) {
      out[k] = deepMergeObjects(existing, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function mergeProviderRegistries(
  baseList: ProviderRegistryEntry[],
  overrides: unknown
): ProviderRegistryEntry[] {
  if (!Array.isArray(overrides)) return baseList.map((e) => ({ ...e, models: [...e.models], roles: [...e.roles] }));
  const byId = new Map<string, ProviderRegistryEntry>();
  for (const entry of baseList) {
    byId.set(entry.id, { ...entry, models: [...entry.models], roles: [...entry.roles], pricing: { ...entry.pricing } });
  }
  for (const raw of overrides) {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || !raw.id.trim()) {
      byId.set(`invalid-${byId.size}`, raw as unknown as ProviderRegistryEntry);
      continue;
    }
    const existing = byId.get(raw.id);
    if (existing) {
      byId.set(raw.id, deepMergeObjects(existing as unknown as Record<string, unknown>, raw) as unknown as ProviderRegistryEntry);
    } else {
      byId.set(raw.id, raw as unknown as ProviderRegistryEntry);
    }
  }
  return Array.from(byId.values());
}

function readJsonOverrideFile(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(
      `Failed to parse JSON config file "${path.basename(filePath)}": ${err instanceof Error ? err.message : 'invalid JSON'}`
    );
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Config file "${path.basename(filePath)}" must export a JSON object.`);
  }
  return parsed;
}

export interface LoadConfigOptions {
  configDir?: string;
  configPath?: string;
  runtimeSettings?: Record<string, unknown>;
}

export function loadConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options?: LoadConfigOptions
): ServerRuntimeConfig {
  const corsRaw =
    env.CORS_ORIGINS ??
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173';
  const corsOrigins = corsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const useMock = parseBool(env.MOCK_PROVIDER, false);
  const envProviders: ProviderRegistryEntry[] = DEFAULT_PROVIDERS_REGISTRY.map((entry) => {
    if (entry.id === 'groq') {
      const m = env.GROQ_MODEL?.trim();
      const models = m ? [m, ...entry.models.filter((x) => x !== m)] : [...entry.models];
      return {
        ...entry,
        baseUrl: env.GROQ_BASE_URL?.trim() || entry.baseUrl,
        models,
        timeoutMs: parseStrictInt(env.GROQ_TIMEOUT_MS, entry.timeoutMs),
      };
    }
    if (entry.id === 'nim') {
      const m = env.NVIDIA_MODEL?.trim();
      const models = m ? [m, ...entry.models.filter((x) => x !== m)] : [...entry.models];
      return {
        ...entry,
        baseUrl: env.NVIDIA_BASE_URL?.trim() || entry.baseUrl,
        models,
        timeoutMs: parseStrictInt(env.NVIDIA_TIMEOUT_MS, entry.timeoutMs),
      };
    }
    if (entry.id === 'mock') {
      return { ...entry, enabled: useMock };
    }
    return { ...entry };
  });

  if (env.HARNESS_PROVIDERS_JSON?.trim()) {
    let extra: unknown;
    try {
      extra = JSON.parse(env.HARNESS_PROVIDERS_JSON);
    } catch {
      throw new Error('Invalid JSON in HARNESS_PROVIDERS_JSON');
    }
    const merged = mergeProviderRegistries(envProviders, extra);
    envProviders.splice(0, envProviders.length, ...merged);
  }

  const allowedParentsRaw =
    env.HARNESS_ALLOWED_PARENTS?.trim() || env.WORKSPACE_ALLOWED_PARENTS?.trim();
  const allowedParents = allowedParentsRaw
    ? allowedParentsRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : ['./workspaces', './samples'];

  const rawFromEnv: Record<string, unknown> = {
    server: {
      host: env.HOST || '127.0.0.1',
      port: parseStrictInt(env.PORT, 3100),
      vitePort: parseStrictInt(env.VITE_PORT, 5173),
      corsOrigins,
      rateLimit: {
        globalMax: parseStrictInt(env.RATE_LIMIT_GLOBAL_MAX, 120),
        globalWindowMs: parseStrictInt(env.RATE_LIMIT_GLOBAL_WINDOW_MS, 60_000),
        runMax: parseStrictInt(env.RATE_LIMIT_RUN_MAX, 20),
        runWindowMs: parseStrictInt(env.RATE_LIMIT_RUN_WINDOW_MS, 60_000),
        apiKeyMax: parseStrictInt(env.RATE_LIMIT_API_KEY_MAX, 10),
        apiKeyWindowMs: parseStrictInt(env.RATE_LIMIT_API_KEY_WINDOW_MS, 60_000),
      },
    },
    storage: {
      dbPath: env.DB_PATH || './data/harness.db',
    },
    auth: {
      authDisabled: parseBool(env.AUTH_DISABLED, false),
      requireLanding: parseBool(env.STUDIO_REQUIRE_LANDING, true),
      requireEmailVerified: parseBool(env.REQUIRE_EMAIL_VERIFIED, true),
      allowSelfServe: parseBool(env.ALLOW_SELF_SERVE, false),
      bootstrapAdminEmail: env.BOOTSTRAP_ADMIN_EMAIL?.trim() || undefined,
      tokenCacheTtlMs: parseStrictInt(env.TOKEN_CACHE_TTL_MS, 30_000),
      firebaseLoadedFromEnv: true,
      firebaseProjectId:
        env.FIREBASE_PROJECT_ID?.trim() || env.VITE_FIREBASE_PROJECT_ID?.trim() || undefined,
      firebaseClientEmail: env.FIREBASE_CLIENT_EMAIL?.trim() || undefined,
      firebasePrivateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
      googleApplicationCredentials: env.GOOGLE_APPLICATION_CREDENTIALS?.trim() || undefined,
      firebaseAuthEmulatorHost: env.FIREBASE_AUTH_EMULATOR_HOST?.trim() || undefined,
    },
    providers: envProviders,
    routing: {
      fastProvider: env.FAST_PROVIDER?.trim() || 'groq',
      reasoningProvider: env.REASONING_PROVIDER?.trim() || 'nim',
      complexityCharThreshold: parseStrictInt(env.COMPLEXITY_CHAR_THRESHOLD, 400),
      maxRetriesPerProvider: parseStrictInt(env.MAX_RETRIES_PER_PROVIDER, 2),
      baseBackoffMs: parseStrictInt(env.BASE_BACKOFF_MS, 250),
      reasoningKeywords: [
        'audit',
        'architecture',
        'design',
        'analyze',
        'security',
        'vulnerability',
        'sql injection',
        'plan',
        'refactor',
        'debug',
      ],
    },
    limits: {
      maxSteps: parseStrictInt(env.MAX_STEPS, 15),
      runTokenBudget: parseStrictInt(env.RUN_TOKEN_BUDGET, 50_000),
      dailyTokenBudget: parseStrictInt(env.DAILY_TOKEN_BUDGET, 200_000),
      skillIdleEvictSteps: parseStrictInt(env.SKILL_IDLE_EVICT_STEPS, 3),
      toolTimeoutMs: parseStrictInt(env.TOOL_TIMEOUT_MS, 15_000),
      stepTimeoutMs: parseStrictInt(env.STEP_TIMEOUT_MS, 60_000),
      runTimeoutMs: parseStrictInt(env.RUN_TIMEOUT_MS, 300_000),
      stallTimeoutMs: parseStrictInt(env.STALL_TIMEOUT_MS, 30_000),
      maxToolOutputChars: parseStrictInt(env.MAX_TOOL_OUTPUT_CHARS, 8_000),
      maxDirEntries: parseStrictInt(env.MAX_DIR_ENTRIES, 100),
      maxSearchMatches: parseStrictInt(env.MAX_SEARCH_MATCHES, 100),
      historyCompactAfterMessages: parseStrictInt(env.HISTORY_COMPACT_AFTER_MESSAGES, 14),
      budgetWarnRatio: parseStrictFloat(env.BUDGET_WARN_RATIO, 0.8),
      loopIdenticalThreshold: parseStrictInt(env.LOOP_IDENTICAL_THRESHOLD, 3),
      loopNoNewInfoSteps: parseStrictInt(env.LOOP_NO_NEW_INFO_STEPS, 4),
      eventBufferSize: parseStrictInt(env.EVENT_BUFFER_SIZE, 500),
    },
    agent: {
      systemPrompt: env.AGENT_SYSTEM_PROMPT?.trim() || DEFAULT_SYSTEM_PROMPT,
    },
    skillMatching: {
      embeddingProviderId: env.EMBEDDING_PROVIDER_ID?.trim() || 'nim',
      embeddingBaseUrl: env.NVIDIA_BASE_URL?.trim() || 'https://integrate.api.nvidia.com/v1',
      embeddingModel: env.NVIDIA_EMBEDDING_MODEL?.trim() || 'nvidia/nemotron-3.5-embed-1b',
      embeddingTimeoutMs: parseStrictInt(env.EMBEDDING_TIMEOUT_MS, 12_000),
      cachePath: env.SKILL_EMBEDDING_CACHE_PATH?.trim() || './data/skill-embeddings-cache.json',
      bm25Weight: parseStrictFloat(env.SKILL_BM25_WEIGHT, 0.45),
      triggerWeight: parseStrictFloat(env.SKILL_TRIGGER_WEIGHT, 0.25),
      semanticWeight: parseStrictFloat(env.SKILL_SEMANTIC_WEIGHT, 0.3),
      minScore: parseStrictFloat(env.SKILL_MIN_SCORE, 0.2),
    },
    sandbox: {
      mode: env.SANDBOX_MODE === 'docker' || env.SANDBOX_MODE === 'local' ? env.SANDBOX_MODE : 'auto',
      image: env.DOCKER_SANDBOX_IMAGE?.trim() || 'node:22-alpine',
      cpus: parseStrictFloat(env.DOCKER_SANDBOX_CPUS, 1),
      memoryMb: parseStrictInt(env.DOCKER_SANDBOX_MEMORY_MB, 512),
      pidsLimit: parseStrictInt(env.DOCKER_SANDBOX_PIDS_LIMIT, 64),
      user: env.DOCKER_SANDBOX_USER?.trim() || '65534:65534',
      maxBufferBytes: parseStrictInt(env.DOCKER_SANDBOX_MAX_BUFFER_BYTES, 65_536),
      dockerPingTimeoutMs: parseStrictInt(env.DOCKER_PING_TIMEOUT_MS, 2_000),
      workspaceMode: env.DOCKER_SANDBOX_WORKSPACE_MODE === 'cow' ? 'cow' : 'ro',
    },
    workspace: {
      workspacesDir: env.HARNESS_WORKSPACES_DIR?.trim() || env.WORKSPACES_DIR?.trim() || './workspaces',
      allowedParents,
      defaultSampleDir:
        env.HARNESS_DEFAULT_SAMPLE_DIR?.trim() || env.DEFAULT_SAMPLE_DIR?.trim() || './samples/vulnerable-app',
    },
    audit: {
      retentionDays: parseStrictInt(env.AUDIT_RETENTION_DAYS, 90),
    },
    autoUpdate: {
      enabled: parseBool(env.AUTO_UPDATE_ENABLED, false),
      cron: env.AUTO_UPDATE_CRON?.trim() || '0 3 * * *',
      timezone: env.AUTO_UPDATE_TZ?.trim() || 'Asia/Kolkata',
      ...(env.AUTO_UPDATE_QUIET_START?.trim()
        ? { quietHoursStart: env.AUTO_UPDATE_QUIET_START.trim() }
        : {}),
      ...(env.AUTO_UPDATE_QUIET_END?.trim()
        ? { quietHoursEnd: env.AUTO_UPDATE_QUIET_END.trim() }
        : {}),
      modelUpgradeMode:
        env.AUTO_MODEL_UPGRADE === 'off' ||
        env.AUTO_MODEL_UPGRADE === 'failover-only' ||
        env.AUTO_MODEL_UPGRADE === 'auto-upgrade'
          ? env.AUTO_MODEL_UPGRADE
          : 'failover-only',
      probeTimeoutMs: parseStrictInt(env.AUTO_UPDATE_PROBE_TIMEOUT_MS, 12_000),
      probeMaxTokens: parseStrictInt(env.AUTO_UPDATE_PROBE_MAX_TOKENS, 48),
      maxProbeCandidates: parseStrictInt(env.AUTO_UPDATE_MAX_PROBE_CANDIDATES, 5),
      failureThreshold: parseStrictInt(env.AUTO_UPDATE_FAILURE_THRESHOLD, 2),
      promotionStreakRequired: parseStrictInt(env.AUTO_UPDATE_PROMOTION_STREAK, 3),
      promotionMargin: parseStrictFloat(env.AUTO_UPDATE_PROMOTION_MARGIN, 5),
      trialWindowMs: parseStrictInt(env.AUTO_UPDATE_TRIAL_WINDOW_MS, 24 * 60 * 60 * 1000),
      rollbackErrorRateThreshold: parseStrictFloat(env.AUTO_UPDATE_ROLLBACK_ERROR_RATE, 0.35),
      rollbackMinSamples: parseStrictInt(env.AUTO_UPDATE_ROLLBACK_MIN_SAMPLES, 3),
      allowlists: {},
      denylists: {},
      githubRepo:
        env.AUTO_UPDATE_GITHUB_REPO?.trim() ||
        'shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime',
    },
    paths: {
      workspaceRoot: env.WORKSPACE_ROOT?.trim() || '',
      pluginsDir: env.PLUGINS_DIR || './plugins',
      skillsDir: env.SKILLS_DIR || './skills',
    },
  };

  // Tier 3: optional harness.config.json and harness.config.local.json / .local.json overrides
  const configDir = options?.configDir ?? env.HARNESS_CONFIG_DIR?.trim() ?? process.cwd();
  const overrideCandidates = [
    options?.configPath || env.HARNESS_CONFIG_PATH?.trim() || path.join(configDir, 'harness.config.json'),
    path.join(configDir, 'harness.config.local.json'),
    path.join(configDir, '.local.json'),
  ];

  let mergedRaw = rawFromEnv;
  for (const candidatePath of overrideCandidates) {
    const fileObj = readJsonOverrideFile(candidatePath);
    if (!fileObj) continue;
    const nextProviders =
      fileObj.providers !== undefined
        ? mergeProviderRegistries(mergedRaw.providers as ProviderRegistryEntry[], fileObj.providers)
        : mergedRaw.providers;
    mergedRaw = deepMergeObjects(mergedRaw, fileObj);
    mergedRaw.providers = nextProviders;
  }

  // Tier 4: runtime DB settings override
  if (options?.runtimeSettings && isPlainObject(options.runtimeSettings)) {
    mergedRaw = applyRawRuntimeSettings(mergedRaw, options.runtimeSettings);
  }

  const parsed = HarnessConfigSchema.safeParse(mergedRaw);
  if (!parsed.success) {
    throw new ConfigValidationError(parsed.error.issues);
  }

  const resolvedProviders: ResolvedProviderEntry[] = parsed.data.providers.map((entry) => ({
    ...entry,
    apiKey: (entry.apiKeyEnv ? env[entry.apiKeyEnv]?.trim() : undefined) || entry.apiKey?.trim() || undefined,
  }));

  const pricing: Record<string, { inputPer1M: number; outputPer1M: number }> = {};
  for (const p of resolvedProviders) {
    pricing[p.id] = { ...p.pricing };
  }

  return {
    ...parsed.data,
    providers: resolvedProviders,
    pricing,
    useMock: useMock || resolvedProviders.some((p) => p.kind === 'mock' && p.enabled),
  };
}

function applyRawRuntimeSettings(
  baseRaw: Record<string, unknown>,
  runtime: Record<string, unknown>
): Record<string, unknown> {
  let merged = { ...baseRaw };
  for (const section of ['limits', 'routing', 'agent', 'sandbox', 'skillMatching', 'autoUpdate'] as const) {
    if (isPlainObject(runtime[section])) {
      merged = deepMergeObjects(merged, { [section]: runtime[section] });
    }
  }
  const enabledMap = isPlainObject(runtime.enabledProviders) ? runtime.enabledProviders : null;
  const modelsMap = isPlainObject(runtime.defaultModels) ? runtime.defaultModels : null;
  if ((enabledMap || modelsMap) && Array.isArray(merged.providers)) {
    merged.providers = (merged.providers as ProviderRegistryEntry[]).map((entry) => {
      const next = { ...entry, models: [...entry.models] };
      if (enabledMap && typeof enabledMap[entry.id] === 'boolean') {
        next.enabled = enabledMap[entry.id] as boolean;
      }
      if (modelsMap && typeof modelsMap[entry.id] === 'string' && (modelsMap[entry.id] as string).trim()) {
        const m = (modelsMap[entry.id] as string).trim();
        next.models = [m, ...next.models.filter((item) => item !== m)];
      }
      return next;
    });
  }
  return merged;
}

export const RuntimeSettingsPatchSchema = z.object({
  limits: HarnessConfigSchema.shape.limits.partial().optional(),
  routing: HarnessConfigSchema.shape.routing.partial().optional(),
  agent: HarnessConfigSchema.shape.agent.partial().optional(),
  autoUpdate: HarnessConfigSchema.shape.autoUpdate.partial().optional(),
  enabledProviders: z.record(z.string().min(1), z.boolean()).optional(),
  defaultModels: z.record(z.string().min(1), z.string().min(1)).optional(),
});

export type RuntimeSettingsPatch = z.infer<typeof RuntimeSettingsPatchSchema>;

export function applyRuntimeSettingsToConfig(
  config: ServerRuntimeConfig,
  runtime: Record<string, unknown>
): ServerRuntimeConfig {
  const nextRaw = applyRawRuntimeSettings(
    {
      ...config,
      providers: config.providers.map(({ apiKey: _k, ...rest }) => rest),
    },
    runtime
  );
  const parsed = HarnessConfigSchema.safeParse(nextRaw);
  if (!parsed.success) {
    throw new ConfigValidationError(parsed.error.issues);
  }
  const keyMap = new Map(config.providers.map((p) => [p.id, p.apiKey]));
  const providers: ResolvedProviderEntry[] = parsed.data.providers.map((p) => ({
    ...p,
    apiKey: keyMap.get(p.id),
  }));
  const pricing: Record<string, { inputPer1M: number; outputPer1M: number }> = {};
  for (const p of providers) pricing[p.id] = { ...p.pricing };
  return {
    ...parsed.data,
    providers,
    pricing,
    useMock: providers.some((p) => p.kind === 'mock' && p.enabled),
  };
}

function maskSecretValue(secret: string | undefined): string | null {
  if (!secret) return null;
  if (secret.length <= 6) return '***';
  return `${secret.slice(0, 4)}...****`;
}

export function maskHarnessConfig(config: ServerRuntimeConfig) {
  return {
    precedence: CONFIG_PRECEDENCE,
    server: config.server,
    storage: config.storage,
    auth: {
      authDisabled: config.auth.authDisabled,
      requireLanding: config.auth.requireLanding,
      requireEmailVerified: config.auth.requireEmailVerified,
      allowSelfServe: config.auth.allowSelfServe,
      bootstrapAdminEmail: config.auth.bootstrapAdminEmail ?? null,
      tokenCacheTtlMs: config.auth.tokenCacheTtlMs,
      firebaseProjectId: config.auth.firebaseProjectId ?? null,
      credentialsConfigured: Boolean(
        config.auth.googleApplicationCredentials ||
          (config.auth.firebaseClientEmail && config.auth.firebasePrivateKey) ||
          config.auth.firebaseAuthEmulatorHost
      ),
      emulatorConfigured: Boolean(config.auth.firebaseAuthEmulatorHost),
    },
    providers: config.providers.map((p) => ({
      id: p.id,
      label: p.label,
      kind: p.kind,
      enabled: p.enabled,
      baseUrl: p.baseUrl,
      apiKeyEnv: p.apiKeyEnv,
      configured: p.kind === 'mock' ? p.enabled : Boolean(p.apiKey),
      apiKeyMasked: maskSecretValue(p.apiKey),
      models: p.models,
      defaultModel: p.models[0] ?? '',
      roles: p.roles,
      timeoutMs: p.timeoutMs,
      pricing: p.pricing,
    })),
    routing: config.routing,
    limits: config.limits,
    agent: config.agent,
    skillMatching: config.skillMatching,
    sandbox: config.sandbox,
    workspace: config.workspace,
    audit: config.audit,
    autoUpdate: config.autoUpdate,
    pricing: config.pricing,
    paths: config.paths,
  };
}

// ---------------------------------------------------------------------------
// HTTP Request Validation Schemas
// ---------------------------------------------------------------------------
export const CreateApiKeySchema = z.object({
  name: z.string().min(1).max(80),
  scopes: z.array(z.string().min(1)).max(20).optional(),
  expiresInDays: z.number().int().positive().max(3650).optional(),
});

export const UpdateUserAdminSchema = z.object({
  role: z.enum(['admin', 'user', 'viewer']).optional(),
  disabled: z.boolean().optional(),
  revokeTokens: z.boolean().optional(),
});

export const CreateSessionSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200).optional(),
  workspaceRoot: z.string().min(1).max(500).optional(),
  workspaceMode: z.enum(['empty', 'sample', 'path']).optional(),
  defaultProvider: z.string().min(1).max(80).optional(),
  defaultModel: z.string().min(1).max(200).optional(),
});

export const PostMessageSchema = z.object({
  prompt: z.string().min(1).max(32_000),
  branchLabel: z.string().min(1).max(80).optional(),
  parentNodeId: z.string().min(1).optional(),
  provider: z.string().min(1).max(80).optional(),
  model: z.string().min(1).max(200).optional(),
  skills: z.array(z.string().min(1)).max(10).optional(),
  waitForCompletion: z.boolean().optional(),
});

export const ForkSessionSchema = z.object({
  nodeId: z.string().min(1),
  overrides: z
    .object({
      branchLabel: z.string().min(1).max(80).optional(),
      prompt: z.string().min(1).max(32_000).optional(),
      systemPrompt: z.string().min(1).max(16_000).optional(),
      provider: z.string().min(1).max(80).optional(),
      model: z.string().min(1).max(200).optional(),
      skills: z.array(z.string().min(1)).max(10).optional(),
    })
    .default({}),
});

export const ApprovalDecisionSchema = z.object({
  approve: z.boolean(),
});

export const IdParamSchema = z.object({
  id: z.string().min(1),
});

export const ApprovalParamSchema = z.object({
  id: z.string().min(1),
  callId: z.string().min(1),
});

export const RunParamSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
});

export const UidParamSchema = z.object({
  uid: z.string().min(1),
});

export const NameParamSchema = z.object({
  name: z.string().min(1),
});

export const TreeQuerySchema = z.object({
  branch: z.string().min(1).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(2000).default(500),
  compareA: z.string().min(1).optional(),
  compareB: z.string().min(1).optional(),
});

export const ReplaySessionSchema = z.object({
  branch: z.string().min(1).optional(),
  upToNodeId: z.string().min(1).optional(),
  delayMs: z.number().int().min(0).max(250).default(0),
});

export const ImportSessionSchema = z.object({
  version: z.literal(1),
  session: z.object({
    title: z.string().max(200).nullable().optional(),
    defaultProvider: z.string().max(80).nullable().optional(),
    defaultModel: z.string().max(200).nullable().optional(),
    status: z.string().max(40).optional(),
  }),
  nodes: z
    .array(
      z.object({
        id: z.string().min(1),
        parentId: z.string().nullable(),
        type: z.enum(['user', 'model', 'tool_call', 'tool_result', 'system', 'snapshot']),
        payload: z.record(z.string(), z.unknown()),
        provider: z.string().nullable().optional(),
        model: z.string().nullable().optional(),
        tokensIn: z.number().int().min(0).optional(),
        tokensOut: z.number().int().min(0).optional(),
        latencyMs: z.number().int().min(0).optional(),
        branchLabel: z.string().min(1).max(80).optional(),
        createdAt: z.number().int().optional(),
      })
    )
    .max(5000),
});

export const RollbackModelSchema = z.object({
  providerId: z.string().min(1),
});
