import { z } from 'zod';

export function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

export function parseIntOr(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface ServerRuntimeConfig {
  server: {
    host: string;
    port: number;
    corsOrigins: string[];
    rateLimit: {
      globalMax: number;
      globalWindowMs: number;
      runMax: number;
      runWindowMs: number;
      apiKeyMax: number;
      apiKeyWindowMs: number;
    };
  };
  storage: {
    dbPath: string;
  };
  auth: {
    authDisabled: boolean;
    requireLanding: boolean;
    requireEmailVerified: boolean;
    allowSelfServe: boolean;
    bootstrapAdminEmail?: string;
    tokenCacheTtlMs: number;
    firebaseLoadedFromEnv?: boolean;
    firebaseProjectId?: string;
    firebaseClientEmail?: string;
    firebasePrivateKey?: string;
    googleApplicationCredentials?: string;
    firebaseAuthEmulatorHost?: string;
  };
  providers: {
    groq: {
      apiKey?: string;
      baseUrl: string;
      model: string;
      timeoutMs: number;
    };
    nim: {
      apiKey?: string;
      baseUrl: string;
      model: string;
      timeoutMs: number;
    };
    useMock: boolean;
  };
  routing: {
    fastProvider: 'groq' | 'nim';
    reasoningProvider: 'groq' | 'nim';
    complexityCharThreshold: number;
    maxRetriesPerProvider: number;
    baseBackoffMs: number;
    reasoningKeywords: string[];
  };
  limits: {
    maxSteps: number;
    runTokenBudget: number;
    dailyTokenBudget: number;
    skillIdleEvictSteps: number;
  };
  skillMatching: {
    embeddingModel: string;
    cachePath: string;
    bm25Weight: number;
    triggerWeight: number;
    semanticWeight: number;
    minScore: number;
  };
  sandbox: {
    mode: 'auto' | 'docker' | 'local';
    image: string;
    cpus: number;
    memoryMb: number;
    pidsLimit: number;
    workspaceMode: 'ro' | 'cow';
  };
  audit: {
    retentionDays: number;
  };
  pricing: Record<string, { inputPer1M: number; outputPer1M: number }>;
  paths: {
    workspaceRoot: string;
    pluginsDir: string;
    skillsDir: string;
  };
}

export function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ServerRuntimeConfig {
  const corsRaw =
    env.CORS_ORIGINS ??
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173';
  const corsOrigins = corsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    server: {
      host: env.HOST || '127.0.0.1',
      port: parseIntOr(env.PORT, 3100),
      corsOrigins,
      rateLimit: {
        globalMax: parseIntOr(env.RATE_LIMIT_GLOBAL_MAX, 120),
        globalWindowMs: parseIntOr(env.RATE_LIMIT_GLOBAL_WINDOW_MS, 60_000),
        runMax: parseIntOr(env.RATE_LIMIT_RUN_MAX, 20),
        runWindowMs: parseIntOr(env.RATE_LIMIT_RUN_WINDOW_MS, 60_000),
        apiKeyMax: parseIntOr(env.RATE_LIMIT_API_KEY_MAX, 10),
        apiKeyWindowMs: parseIntOr(env.RATE_LIMIT_API_KEY_WINDOW_MS, 60_000),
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
      tokenCacheTtlMs: 30_000,
      firebaseLoadedFromEnv: true,
      firebaseProjectId:
        env.FIREBASE_PROJECT_ID?.trim() || env.VITE_FIREBASE_PROJECT_ID?.trim() || undefined,
      firebaseClientEmail: env.FIREBASE_CLIENT_EMAIL?.trim() || undefined,
      firebasePrivateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
      googleApplicationCredentials: env.GOOGLE_APPLICATION_CREDENTIALS?.trim() || undefined,
      firebaseAuthEmulatorHost: env.FIREBASE_AUTH_EMULATOR_HOST?.trim() || undefined,
    },
    providers: {
      groq: {
        apiKey: env.GROQ_API_KEY?.trim() || undefined,
        baseUrl: env.GROQ_BASE_URL?.trim() || 'https://api.groq.com/openai/v1',
        model: env.GROQ_MODEL?.trim() || 'openai/gpt-oss-20b',
        timeoutMs: parseIntOr(env.GROQ_TIMEOUT_MS, 30_000),
      },
      nim: {
        apiKey: env.NVIDIA_API_KEY?.trim() || undefined,
        baseUrl: env.NVIDIA_BASE_URL?.trim() || 'https://integrate.api.nvidia.com/v1',
        model: env.NVIDIA_MODEL?.trim() || 'nvidia/nemotron-3.5-lightning-30b-a3b',
        timeoutMs: parseIntOr(env.NVIDIA_TIMEOUT_MS, 45_000),
      },
      useMock: parseBool(env.MOCK_PROVIDER, false),
    },
    routing: {
      fastProvider: 'groq',
      reasoningProvider: 'nim',
      complexityCharThreshold: 400,
      maxRetriesPerProvider: 2,
      baseBackoffMs: 250,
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
      maxSteps: parseIntOr(env.MAX_STEPS, 15),
      runTokenBudget: parseIntOr(env.RUN_TOKEN_BUDGET, 50_000),
      dailyTokenBudget: parseIntOr(env.DAILY_TOKEN_BUDGET, 200_000),
      skillIdleEvictSteps: parseIntOr(env.SKILL_IDLE_EVICT_STEPS, 3),
    },
    skillMatching: {
      embeddingModel: env.NVIDIA_EMBEDDING_MODEL?.trim() || 'nvidia/nemotron-3.5-embed-1b',
      cachePath: env.SKILL_EMBEDDING_CACHE_PATH?.trim() || './data/skill-embeddings-cache.json',
      bm25Weight: Number.parseFloat(env.SKILL_BM25_WEIGHT || '0.45') || 0.45,
      triggerWeight: Number.parseFloat(env.SKILL_TRIGGER_WEIGHT || '0.25') || 0.25,
      semanticWeight: Number.parseFloat(env.SKILL_SEMANTIC_WEIGHT || '0.30') || 0.30,
      minScore: Number.parseFloat(env.SKILL_MIN_SCORE || '0.20') || 0.20,
    },
    sandbox: {
      mode: (env.SANDBOX_MODE === 'docker' || env.SANDBOX_MODE === 'local' ? env.SANDBOX_MODE : 'auto'),
      image: env.DOCKER_SANDBOX_IMAGE?.trim() || 'node:22-alpine',
      cpus: Number.parseFloat(env.DOCKER_SANDBOX_CPUS || '1') || 1,
      memoryMb: parseIntOr(env.DOCKER_SANDBOX_MEMORY_MB, 512),
      pidsLimit: parseIntOr(env.DOCKER_SANDBOX_PIDS_LIMIT, 64),
      workspaceMode: env.DOCKER_SANDBOX_WORKSPACE_MODE === 'cow' ? 'cow' : 'ro',
    },
    audit: {
      retentionDays: parseIntOr(env.AUDIT_RETENTION_DAYS, 90),
    },
    pricing: {
      groq: { inputPer1M: 0.1, outputPer1M: 0.3 },
      nim: { inputPer1M: 0.25, outputPer1M: 0.75 },
      mock: { inputPer1M: 0, outputPer1M: 0 },
    },
    paths: {
      workspaceRoot: env.WORKSPACE_ROOT ? env.WORKSPACE_ROOT : process.cwd(),
      pluginsDir: env.PLUGINS_DIR || './plugins',
      skillsDir: env.SKILLS_DIR || './skills',
    },
  };
}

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
  defaultProvider: z.enum(['groq', 'nim', 'mock']).optional(),
  defaultModel: z.string().min(1).max(200).optional(),
});

export const PostMessageSchema = z.object({
  prompt: z.string().min(1).max(32_000),
  branchLabel: z.string().min(1).max(80).optional(),
  parentNodeId: z.string().min(1).optional(),
  provider: z.enum(['groq', 'nim', 'mock']).optional(),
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
      provider: z.enum(['groq', 'nim', 'mock']).optional(),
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
        payload: z.record(z.unknown()),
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
