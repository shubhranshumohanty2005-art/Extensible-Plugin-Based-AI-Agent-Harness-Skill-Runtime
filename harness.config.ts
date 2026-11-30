export interface HarnessConfig {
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
    requireEmailVerified: boolean;
    allowSelfServe: boolean;
    bootstrapAdminEmail?: string;
    tokenCacheTtlMs: number;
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

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

function parseIntOr(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadHarnessConfig(env: NodeJS.ProcessEnv = process.env): HarnessConfig {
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
      requireEmailVerified: parseBool(env.REQUIRE_EMAIL_VERIFIED, true),
      allowSelfServe: parseBool(env.ALLOW_SELF_SERVE, false),
      bootstrapAdminEmail: env.BOOTSTRAP_ADMIN_EMAIL?.trim() || undefined,
      tokenCacheTtlMs: 30_000,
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
      workspaceRoot: process.cwd(),
      pluginsDir: './plugins',
      skillsDir: './skills',
    },
  };
}

export default loadHarnessConfig;
