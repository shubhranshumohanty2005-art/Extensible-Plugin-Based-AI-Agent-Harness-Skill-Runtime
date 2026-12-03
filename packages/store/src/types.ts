export type UserRole = 'admin' | 'user' | 'viewer';

export type NodeType = 'user' | 'model' | 'tool_call' | 'tool_result' | 'system' | 'snapshot';

export interface UserRecord {
  uid: string;
  email: string | null;
  role: UserRole;
  createdAt: number;
  lastSeenAt: number;
  disabled: boolean;
}

export interface ApiKeyRecord {
  id: string;
  uid: string;
  name: string;
  keyHash: string;
  prefix: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
}

export interface PublicApiKeyRecord {
  id: string;
  uid: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
}

export interface AuditLogEntry {
  id: string;
  uid: string | null;
  action: string;
  resource: string;
  ip: string | null;
  result: string;
  details: Record<string, unknown> | null;
  createdAt: number;
}

export interface AppendAuditInput {
  uid?: string | null;
  action: string;
  resource: string;
  ip?: string | null;
  result: string;
  details?: Record<string, unknown> | null;
}

export interface SessionRecord {
  id: string;
  ownerUid: string;
  title: string | null;
  defaultProvider: string | null;
  defaultModel: string | null;
  workspaceRoot: string | null;
  headNodeId: string | null;
  status: string;
  createdAt: number;
  updatedAt: number;
}

export interface DagToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type DagNodePayload = Record<string, unknown>;

export interface DagNode {
  id: string;
  sessionId: string;
  parentId: string | null;
  type: NodeType;
  payload: DagNodePayload;
  provider: string | null;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  actorUid: string;
  createdAt: number;
  branchLabel: string;
}

export interface AppendNodeInput {
  id?: string;
  sessionId: string;
  parentId: string | null;
  type: NodeType;
  payload: DagNodePayload;
  provider?: string | null;
  model?: string | null;
  tokensIn?: number;
  tokensOut?: number;
  latencyMs?: number;
  actorUid: string;
  branchLabel?: string;
  createdAt?: number;
}

export interface ForkOverrides {
  branchLabel?: string;
  prompt?: string;
  systemPrompt?: string;
  provider?: string;
  model?: string;
  skills?: string[];
}

export interface ForkResult {
  branchLabel: string;
  headNodeId: string;
  parentNodeId: string;
  snapshotNode: DagNode;
  promptNode: DagNode | null;
  overrides: ForkOverrides;
}

export interface ProviderBreakdown {
  calls: number;
  tokensIn: number;
  tokensOut: number;
  totalLatencyMs: number;
  avgLatencyMs: number;
}

export interface BranchMetrics {
  nodeCount: number;
  tokensIn: number;
  tokensOut: number;
  totalLatencyMs: number;
  byProvider: Record<string, ProviderBreakdown>;
}

export interface BranchInfo {
  branchLabel: string;
  headNodeId: string;
  rootNodeId: string;
  provider: string | null;
  model: string | null;
  metrics: BranchMetrics;
  updatedAt: number;
}

export interface BranchDiff {
  sessionId: string;
  branchA: string;
  branchB: string;
  commonAncestorId: string | null;
  branchAOnlyNodes: DagNode[];
  branchBOnlyNodes: DagNode[];
  metricsA: BranchMetrics;
  metricsB: BranchMetrics;
}

export interface RebuiltChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: DagToolCall[];
  toolCallId?: string;
  name?: string;
}

export interface UsageDailyRecord {
  uid: string;
  date: string;
  tokens: number;
}

export interface ModelTokenPricing {
  inputPer1M: number;
  outputPer1M: number;
}

export type ProviderPricingMap = Record<string, ModelTokenPricing>;

export interface ProviderCostStats {
  calls: number;
  tokensIn: number;
  tokensOut: number;
  totalTokens: number;
  totalLatencyMs: number;
  avgLatencyMs: number;
  estimatedCostUsd: number;
}

export interface BranchCostSummary {
  branchLabel: string;
  tokensIn: number;
  tokensOut: number;
  totalTokens: number;
  totalLatencyMs: number;
  estimatedCostUsd: number;
  byProvider: Record<string, ProviderCostStats>;
}

export interface SessionCostReport {
  sessionId: string;
  totals: {
    calls: number;
    tokensIn: number;
    tokensOut: number;
    totalTokens: number;
    totalLatencyMs: number;
    estimatedCostUsd: number;
  };
  byProvider: Record<string, ProviderCostStats>;
  byBranch: BranchCostSummary[];
}

export interface PagedNodesResult {
  nodes: DagNode[];
  totalCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

export interface SessionExportBundle {
  version: 1;
  exportedAt: string;
  session: SessionRecord;
  nodes: DagNode[];
  branches: BranchInfo[];
}

export interface ImportSessionNodeInput {
  id: string;
  parentId: string | null;
  type: NodeType;
  payload: DagNodePayload;
  provider?: string | null;
  model?: string | null;
  tokensIn?: number;
  tokensOut?: number;
  latencyMs?: number;
  branchLabel?: string;
  createdAt?: number;
}

export interface ImportSessionBundleInput {
  version: 1;
  session: {
    title?: string | null;
    defaultProvider?: string | null;
    defaultModel?: string | null;
    status?: string;
  };
  nodes: ImportSessionNodeInput[];
}

export interface DiscoveredCatalogModelRecord {
  id: string;
  contextWindow?: number;
  ownedBy?: string;
  created?: number;
}

export interface ModelProbeResultRecord {
  model: string;
  passed: boolean;
  validToolCall: boolean;
  latencyMs: number;
  tokensIn?: number;
  tokensOut?: number;
  contextWindow?: number;
  remainingTokens?: number | null;
  remainingRequests?: number | null;
  score?: number;
  error?: string;
  timestamp: number;
}

export interface ProviderModelStateRecord {
  providerId: string;
  currentModel: string;
  previousModel: string | null;
  candidateModel: string | null;
  candidateStreak: number;
  catalogModels: DiscoveredCatalogModelRecord[];
  verifiedModels: string[];
  probeHistory: ModelProbeResultRecord[];
  lastProbedAt: number | null;
  warningBanner: string | null;
  promotedAt: number | null;
  trialUntil: number | null;
  liveSuccesses: number;
  liveErrors: number;
  consecutiveDefaultFailures: number;
  updatedAt: number;
}

export interface AutoUpdateRunRecord {
  id: string;
  trigger: 'schedule' | 'manual';
  startedAt: number;
  finishedAt: number | null;
  status: 'running' | 'success' | 'skipped' | 'error';
  summary: Record<string, unknown>;
  error: string | null;
}

export interface AppUpdateStatusRecord {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  releaseName?: string | null;
  checkedAt: number | null;
  etag?: string | null;
}
