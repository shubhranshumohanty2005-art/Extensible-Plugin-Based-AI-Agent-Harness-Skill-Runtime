export type UserRole = 'admin' | 'user' | 'viewer';
export type DagNodeType = 'user' | 'model' | 'tool_call' | 'tool_result' | 'system' | 'snapshot';

export interface ActorProfile {
  uid: string;
  email: string | null;
  role: UserRole;
  via: string;
  scopes: string[];
  dailyTokensUsed: number;
  dailyTokenBudget: number;
}

export type AuthMode = 'firebase' | 'emulator' | 'dev_bypass';

export interface AuthConfigResponse {
  mode: AuthMode;
  googleEnabled: boolean;
  projectId: string | null;
  requireLogin: boolean;
  emulatorHost?: string;
}

export interface HealthProviderDto {
  name: string;
  id?: string;
  label?: string;
  configured: boolean;
  enabled?: boolean;
  model?: string;
  defaultModel?: string;
  models?: string[];
  roles?: string[];
  validationStatus?: 'unconfigured' | 'verified' | 'fallback' | 'unreachable';
  warning?: string;
}

export interface HealthResponse {
  status: string;
  authDisabled: boolean;
  sandboxMode?: 'docker' | 'local_fallback' | 'local';
  providers: HealthProviderDto[];
}

export type WorkspaceMode = 'empty' | 'sample' | 'path';

export interface SessionInfo {
  id: string;
  ownerUid: string;
  title: string | null;
  defaultProvider: string | null;
  defaultModel: string | null;
  workspaceRoot?: string | null;
  status: string;
  headNodeId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceFileEntryDto {
  path: string;
  type: 'file' | 'dir';
  size: number;
}

export interface WorkspaceFilesResponseDto {
  workspaceRoot: string;
  entries: WorkspaceFileEntryDto[];
}

export interface WorkspaceFilePreviewDto {
  path: string;
  content: string;
  truncated: boolean;
  totalLines: number;
}

export interface DagNodeDto {
  id: string;
  sessionId: string;
  parentId: string | null;
  type: DagNodeType;
  payload: Record<string, unknown>;
  provider: string | null;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  actorUid: string;
  createdAt: number;
  branchLabel: string;
}

export interface BranchMetricsDto {
  nodeCount: number;
  tokensIn: number;
  tokensOut: number;
  totalLatencyMs: number;
  byProvider: Record<
    string,
    {
      calls: number;
      tokensIn: number;
      tokensOut: number;
      totalLatencyMs: number;
      avgLatencyMs: number;
    }
  >;
}

export interface BranchInfoDto {
  branchLabel: string;
  headNodeId: string;
  rootNodeId: string;
  provider: string | null;
  model: string | null;
  metrics: BranchMetricsDto;
  updatedAt: number;
}

export interface BranchDiffDto {
  sessionId: string;
  branchA: string;
  branchB: string;
  commonAncestorId: string | null;
  branchAOnlyNodes: DagNodeDto[];
  branchBOnlyNodes: DagNodeDto[];
  metricsA: BranchMetricsDto;
  metricsB: BranchMetricsDto;
}

export interface DagTreeResponse {
  session: SessionInfo;
  nodes: DagNodeDto[];
  pagination?: {
    totalCount: number;
    offset: number;
    limit: number;
    hasMore: boolean;
  };
  branches: BranchInfoDto[];
  providerMetrics: BranchMetricsDto['byProvider'];
  diff?: BranchDiffDto;
}

export interface ProviderCostStatsDto {
  calls: number;
  tokensIn: number;
  tokensOut: number;
  totalTokens: number;
  totalLatencyMs: number;
  avgLatencyMs: number;
  estimatedCostUsd: number;
}

export interface SessionCostReportDto {
  sessionId: string;
  totals: {
    calls: number;
    tokensIn: number;
    tokensOut: number;
    totalTokens: number;
    totalLatencyMs: number;
    estimatedCostUsd: number;
  };
  byProvider: Record<string, ProviderCostStatsDto>;
  byBranch: Array<{
    branchLabel: string;
    tokensIn: number;
    tokensOut: number;
    totalTokens: number;
    totalLatencyMs: number;
    estimatedCostUsd: number;
    byProvider: Record<string, ProviderCostStatsDto>;
  }>;
}

export interface SessionExportBundleDto {
  version: 1;
  exportedAt: string;
  session: SessionInfo;
  nodes: DagNodeDto[];
  branches: BranchInfoDto[];
}

export interface ForkOverridesDto {
  branchLabel?: string;
  prompt?: string;
  systemPrompt?: string;
  provider?: string;
  model?: string;
  skills?: string[];
}

export interface RuntimeEventDto {
  type:
    | 'session_start'
    | 'state_change'
    | 'model_routed'
    | 'text_delta'
    | 'tool_call'
    | 'tool_result'
    | 'approval_required'
    | 'approval_resolved'
    | 'budget_update'
    | 'loop_detected'
    | 'cancelled'
    | 'skill_loaded'
    | 'skill_evicted'
    | 'hook_blocked'
    | 'error'
    | 'done';
  sessionId: string;
  runId: string;
  timestamp: number;
  [key: string]: unknown;
}

export interface AdminUserDto {
  uid: string;
  email: string | null;
  role: UserRole;
  createdAt: number;
  lastSeenAt: number;
  disabled: boolean;
}

export interface AuditEntryDto {
  id: string;
  uid: string | null;
  action: string;
  resource: string;
  ip: string | null;
  result: string;
  details: Record<string, unknown> | null;
  createdAt: number;
}

export interface PluginInfoDto {
  name: string;
  version: string;
  description: string;
  tools: string[];
  permissions: {
    filesystem: string[];
    network: string[];
    shell: string[];
  };
}

export interface SkillInfoDto {
  name: string;
  description: string;
  triggers: string[];
  tools: string[];
  metaTokens: number;
  bodyTokens: number;
}

export interface ProviderStatusDto {
  name: string;
  id?: string;
  label?: string;
  model: string;
  defaultModel?: string;
  models?: string[];
  availableModels?: string[];
  roles?: string[];
  enabled?: boolean;
  configured: boolean;
  validationStatus?: 'unconfigured' | 'verified' | 'fallback' | 'unreachable';
  warning?: string;
  rateLimit: {
    remainingRequests: number | null;
    cooldownUntilMs: number;
  };
}

export interface MaskedHarnessConfigDto {
  precedence: string[];
  server: {
    host: string;
    port: number;
    vitePort: number;
    corsOrigins: string[];
  };
  providers: Array<{
    id: string;
    label: string;
    kind: 'openai-compatible' | 'mock';
    enabled: boolean;
    baseUrl: string;
    apiKeyEnv: string;
    configured: boolean;
    apiKeyMasked: string | null;
    models: string[];
    defaultModel: string;
    roles: string[];
    timeoutMs: number;
    pricing: { inputPer1M: number; outputPer1M: number };
  }>;
  routing: {
    fastProvider: string;
    reasoningProvider: string;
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
    toolTimeoutMs: number;
    stepTimeoutMs: number;
    runTimeoutMs: number;
    stallTimeoutMs: number;
    maxToolOutputChars: number;
    maxDirEntries: number;
    maxSearchMatches: number;
    historyCompactAfterMessages: number;
    budgetWarnRatio: number;
    loopIdenticalThreshold: number;
    loopNoNewInfoSteps: number;
    eventBufferSize: number;
  };
  agent: {
    systemPrompt: string;
  };
  audit?: {
    retentionDays: number;
  };
  autoUpdate?: {
    enabled: boolean;
    cron: string;
    timezone: string;
    quietHoursStart?: string;
    quietHoursEnd?: string;
    modelUpgradeMode: 'off' | 'failover-only' | 'auto-upgrade';
  };
  workspace: {
    workspacesDir: string;
    allowedParents: string[];
    defaultSampleDir: string;
  };
}

export interface ModelProbeResultDto {
  model: string;
  passed: boolean;
  validToolCall: boolean;
  latencyMs: number;
  score?: number;
  error?: string;
  timestamp: number;
}

export interface ProviderModelStateDto {
  providerId: string;
  currentModel: string;
  previousModel: string | null;
  candidateModel: string | null;
  candidateStreak: number;
  verifiedModels: string[];
  probeHistory: ModelProbeResultDto[];
  lastProbedAt: number | null;
  warningBanner: string | null;
  liveSuccesses: number;
  liveErrors: number;
  consecutiveDefaultFailures: number;
  updatedAt: number;
}

export interface AutoUpdateStatusDto {
  enabled: boolean;
  schedule: {
    cron: string;
    timezone: string;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
    nextRunAt: number | null;
    lastRunAt: number | null;
    isRunning: boolean;
    backoffMs: number;
    consecutiveFailures: number;
  };
  mode: 'off' | 'failover-only' | 'auto-upgrade';
  appVersion: {
    currentVersion: string;
    latestVersion: string | null;
    updateAvailable: boolean;
    releaseUrl: string | null;
    releaseName?: string | null;
    checkedAt: number | null;
  };
  providers: ProviderModelStateDto[];
  history: Array<{
    id: string;
    trigger: 'schedule' | 'manual';
    startedAt: number;
    finishedAt: number | null;
    status: 'running' | 'success' | 'skipped' | 'error';
    summary: Record<string, unknown>;
    error: string | null;
  }>;
}

export interface RuntimeSettingsPatchDto {
  limits?: Partial<MaskedHarnessConfigDto['limits']>;
  routing?: Partial<MaskedHarnessConfigDto['routing']>;
  agent?: Partial<MaskedHarnessConfigDto['agent']>;
  autoUpdate?: Partial<NonNullable<MaskedHarnessConfigDto['autoUpdate']>>;
  enabledProviders?: Record<string, boolean>;
  defaultModels?: Record<string, string>;
}
