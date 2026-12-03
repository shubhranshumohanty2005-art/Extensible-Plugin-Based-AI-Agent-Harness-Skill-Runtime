import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  AppendAuditInput,
  AppendNodeInput,
  ApiKeyRecord,
  AuditLogEntry,
  AutoUpdateRunRecord,
  BranchDiff,
  BranchInfo,
  BranchMetrics,
  DagNode,
  DagNodePayload,
  DagToolCall,
  DiscoveredCatalogModelRecord,
  ForkOverrides,
  ForkResult,
  ImportSessionBundleInput,
  ModelProbeResultRecord,
  NodeType,
  PagedNodesResult,
  ProviderBreakdown,
  ProviderCostStats,
  ProviderModelStateRecord,
  ProviderPricingMap,
  PublicApiKeyRecord,
  RebuiltChatMessage,
  SessionCostReport,
  SessionExportBundle,
  SessionRecord,
  UsageDailyRecord,
  UserRecord,
  UserRole,
} from './types.js';

interface UserRow {
  uid: string;
  email: string | null;
  role: UserRole;
  created_at: number;
  last_seen_at: number;
  disabled: number;
}

interface ApiKeyRow {
  id: string;
  uid: string;
  name: string;
  key_hash: string;
  prefix: string;
  scopes: string;
  created_at: number;
  last_used_at: number | null;
  expires_at: number | null;
  revoked_at: number | null;
}

interface AuditRow {
  id: string;
  uid: string | null;
  action: string;
  resource: string;
  ip: string | null;
  result: string;
  details: string | null;
  created_at: number;
}

interface SessionRow {
  id: string;
  owner_uid: string;
  title: string | null;
  default_provider: string | null;
  default_model: string | null;
  workspace_root?: string | null;
  head_node_id: string | null;
  status: string;
  created_at: number;
  updated_at: number;
}

interface RuntimeSettingRow {
  key: string;
  value: string;
  updated_at: number;
  updated_by: string;
}

interface NodeRow {
  id: string;
  session_id: string;
  parent_id: string | null;
  type: NodeType;
  payload: string;
  provider: string | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  latency_ms: number;
  actor_uid: string;
  created_at: number;
  branch_label: string;
  seq: number;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'user', 'viewer')),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  prefix TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT '["*"]',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_keys_uid ON api_keys(uid);
CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON api_keys(prefix);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  uid TEXT,
  action TEXT NOT NULL,
  resource TEXT NOT NULL,
  ip TEXT,
  result TEXT NOT NULL,
  details TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_log_uid ON audit_log(uid);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL REFERENCES users(uid),
  title TEXT,
  default_provider TEXT,
  default_model TEXT,
  workspace_root TEXT,
  head_node_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_owner ON sessions(owner_uid);

CREATE TABLE IF NOT EXISTS runtime_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES nodes(id),
  type TEXT NOT NULL CHECK (type IN ('user', 'model', 'tool_call', 'tool_result', 'system', 'snapshot')),
  payload TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  actor_uid TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  branch_label TEXT NOT NULL DEFAULT 'main'
);
CREATE INDEX IF NOT EXISTS idx_nodes_session ON nodes(session_id, seq);
CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);
CREATE INDEX IF NOT EXISTS idx_nodes_branch ON nodes(session_id, branch_label, seq);

CREATE TRIGGER IF NOT EXISTS prevent_nodes_update
BEFORE UPDATE ON nodes
BEGIN
  SELECT RAISE(ABORT, 'nodes table is append-only and immutable');
END;

CREATE TABLE IF NOT EXISTS usage_daily (
  uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  date TEXT NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, date)
);

CREATE TABLE IF NOT EXISTS provider_model_states (
  provider_id TEXT PRIMARY KEY,
  current_model TEXT NOT NULL,
  previous_model TEXT,
  candidate_model TEXT,
  candidate_streak INTEGER NOT NULL DEFAULT 0,
  catalog_models TEXT NOT NULL DEFAULT '[]',
  verified_models TEXT NOT NULL DEFAULT '[]',
  probe_history TEXT NOT NULL DEFAULT '[]',
  last_probed_at INTEGER,
  warning_banner TEXT,
  promoted_at INTEGER,
  trial_until INTEGER,
  live_successes INTEGER NOT NULL DEFAULT 0,
  live_errors INTEGER NOT NULL DEFAULT 0,
  consecutive_default_failures INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auto_update_runs (
  id TEXT PRIMARY KEY,
  trigger TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '{}',
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_auto_update_runs_started ON auto_update_runs(started_at DESC);

CREATE TABLE IF NOT EXISTS auto_update_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapUser(row: UserRow): UserRecord {
  return {
    uid: row.uid,
    email: row.email,
    role: row.role,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    disabled: row.disabled === 1,
  };
}

function mapApiKey(row: ApiKeyRow): ApiKeyRecord {
  return {
    id: row.id,
    uid: row.uid,
    name: row.name,
    keyHash: row.key_hash,
    prefix: row.prefix,
    scopes: safeParseJson<string[]>(row.scopes, []),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

function mapPublicApiKey(row: ApiKeyRow): PublicApiKeyRecord {
  return {
    id: row.id,
    uid: row.uid,
    name: row.name,
    prefix: row.prefix,
    scopes: safeParseJson<string[]>(row.scopes, []),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

function mapAudit(row: AuditRow): AuditLogEntry {
  return {
    id: row.id,
    uid: row.uid,
    action: row.action,
    resource: row.resource,
    ip: row.ip,
    result: row.result,
    details: row.details ? safeParseJson<Record<string, unknown> | null>(row.details, null) : null,
    createdAt: row.created_at,
  };
}

function mapSession(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    ownerUid: row.owner_uid,
    title: row.title,
    defaultProvider: row.default_provider,
    defaultModel: row.default_model,
    workspaceRoot: row.workspace_root ?? null,
    headNodeId: row.head_node_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapNode(row: NodeRow): DagNode {
  return {
    id: row.id,
    sessionId: row.session_id,
    parentId: row.parent_id,
    type: row.type,
    payload: safeParseJson<DagNodePayload>(row.payload, {}),
    provider: row.provider,
    model: row.model,
    tokensIn: row.tokens_in,
    tokensOut: row.tokens_out,
    latencyMs: row.latency_ms,
    actorUid: row.actor_uid,
    createdAt: row.created_at,
    branchLabel: row.branch_label,
  };
}

function computeBranchMetrics(nodes: DagNode[]): BranchMetrics {
  let tokensIn = 0;
  let tokensOut = 0;
  let totalLatencyMs = 0;
  const byProvider: Record<string, ProviderBreakdown> = {};

  for (const node of nodes) {
    tokensIn += node.tokensIn;
    tokensOut += node.tokensOut;
    totalLatencyMs += node.latencyMs;

    if (node.provider) {
      const existing = byProvider[node.provider] ?? {
        calls: 0,
        tokensIn: 0,
        tokensOut: 0,
        totalLatencyMs: 0,
        avgLatencyMs: 0,
      };
      existing.calls += 1;
      existing.tokensIn += node.tokensIn;
      existing.tokensOut += node.tokensOut;
      existing.totalLatencyMs += node.latencyMs;
      existing.avgLatencyMs = Math.round(existing.totalLatencyMs / existing.calls);
      byProvider[node.provider] = existing;
    }
  }

  return {
    nodeCount: nodes.length,
    tokensIn,
    tokensOut,
    totalLatencyMs,
    byProvider,
  };
}

export function utcDateKey(timestampMs: number = Date.now()): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

export class HarnessStore {
  private readonly db: Database.Database;

  constructor(dbPath: string = ':memory:') {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(SCHEMA_SQL);
    const cols = this.db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'workspace_root')) {
      this.db.exec('ALTER TABLE sessions ADD COLUMN workspace_root TEXT');
    }
  }

  close(): void {
    this.db.close();
  }

  // ---------------------------------------------------------------------------
  // Runtime Settings (DB override tier)
  // ---------------------------------------------------------------------------
  getRuntimeSettings(): Record<string, unknown> {
    const rows = this.db.prepare('SELECT * FROM runtime_settings').all() as RuntimeSettingRow[];
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      out[row.key] = safeParseJson<unknown>(row.value, null);
    }
    return out;
  }

  setRuntimeSettings(patch: Record<string, unknown>, updatedBy: string): Record<string, unknown> {
    const now = Date.now();
    const stmt = this.db.prepare(
      `INSERT INTO runtime_settings (key, value, updated_at, updated_by)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    );
    const tx = this.db.transaction(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        stmt.run(k, JSON.stringify(v), now, updatedBy);
      }
    });
    tx();
    return this.getRuntimeSettings();
  }

  // ---------------------------------------------------------------------------
  // Users
  // ---------------------------------------------------------------------------
  upsertUser(input: { uid: string; email?: string | null; role?: UserRole; disabled?: boolean }): UserRecord {
    const now = Date.now();
    const existing = this.getUser(input.uid);

    if (!existing) {
      const role: UserRole = input.role ?? 'viewer';
      this.db
        .prepare(
          `INSERT INTO users (uid, email, role, created_at, last_seen_at, disabled)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(input.uid, input.email ?? null, role, now, now, input.disabled ? 1 : 0);
    } else {
      const nextEmail = input.email !== undefined ? input.email : existing.email;
      const nextRole = input.role ?? existing.role;
      const nextDisabled = input.disabled !== undefined ? (input.disabled ? 1 : 0) : existing.disabled ? 1 : 0;
      this.db
        .prepare(
          `UPDATE users SET email = ?, role = ?, last_seen_at = ?, disabled = ? WHERE uid = ?`
        )
        .run(nextEmail, nextRole, now, nextDisabled, input.uid);
    }

    const updated = this.getUser(input.uid);
    if (!updated) {
      throw new Error(`Failed to upsert user ${input.uid}`);
    }
    return updated;
  }

  getUser(uid: string): UserRecord | null {
    const row = this.db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as UserRow | undefined;
    return row ? mapUser(row) : null;
  }

  listUsers(): UserRecord[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY created_at DESC').all() as UserRow[];
    return rows.map(mapUser);
  }

  updateUserRole(uid: string, role: UserRole): UserRecord | null {
    const res = this.db.prepare('UPDATE users SET role = ? WHERE uid = ?').run(role, uid);
    if (res.changes === 0) return null;
    return this.getUser(uid);
  }

  setUserDisabled(uid: string, disabled: boolean): UserRecord | null {
    const res = this.db.prepare('UPDATE users SET disabled = ? WHERE uid = ?').run(disabled ? 1 : 0, uid);
    if (res.changes === 0) return null;
    return this.getUser(uid);
  }

  // ---------------------------------------------------------------------------
  // API Keys
  // ---------------------------------------------------------------------------
  createApiKeyRecord(input: {
    id?: string;
    uid: string;
    name: string;
    keyHash: string;
    prefix: string;
    scopes: string[];
    expiresAt?: number | null;
  }): PublicApiKeyRecord {
    const id = input.id ?? randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO api_keys (id, uid, name, key_hash, prefix, scopes, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.uid, input.name, input.keyHash, input.prefix, JSON.stringify(input.scopes), now, input.expiresAt ?? null);

    const row = this.db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id) as ApiKeyRow;
    return mapPublicApiKey(row);
  }

  getApiKeyByPrefix(prefix: string): ApiKeyRecord | null {
    const row = this.db.prepare('SELECT * FROM api_keys WHERE prefix = ?').get(prefix) as ApiKeyRow | undefined;
    return row ? mapApiKey(row) : null;
  }

  listApiKeys(uid: string): PublicApiKeyRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM api_keys WHERE uid = ? ORDER BY created_at DESC')
      .all(uid) as ApiKeyRow[];
    return rows.map(mapPublicApiKey);
  }

  revokeApiKey(id: string, ownerUid?: string): boolean {
    const now = Date.now();
    const res = ownerUid
      ? this.db
          .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND uid = ? AND revoked_at IS NULL')
          .run(now, id, ownerUid)
      : this.db
          .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
          .run(now, id);
    return res.changes > 0;
  }

  touchApiKeyUsage(id: string): void {
    this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(Date.now(), id);
  }

  // ---------------------------------------------------------------------------
  // Audit Log
  // ---------------------------------------------------------------------------
  appendAuditLog(input: AppendAuditInput): AuditLogEntry {
    const id = randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO audit_log (id, uid, action, resource, ip, result, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.uid ?? null,
        input.action,
        input.resource,
        input.ip ?? null,
        input.result,
        input.details ? JSON.stringify(input.details) : null,
        now
      );

    return {
      id,
      uid: input.uid ?? null,
      action: input.action,
      resource: input.resource,
      ip: input.ip ?? null,
      result: input.result,
      details: input.details ?? null,
      createdAt: now,
    };
  }

  queryAuditLogs(options?: { uid?: string; action?: string; limit?: number }): AuditLogEntry[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (options?.uid) {
      conditions.push('uid = ?');
      params.push(options.uid);
    }
    if (options?.action) {
      conditions.push('action = ?');
      params.push(options.action);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 10_000);
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM audit_log ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params) as AuditRow[];
    return rows.map(mapAudit);
  }

  pruneAuditLogs(retentionDays: number): number {
    if (!Number.isFinite(retentionDays) || retentionDays <= 0) return 0;
    const cutoffMs = Date.now() - Math.floor(retentionDays * 86_400_000);
    const res = this.db.prepare('DELETE FROM audit_log WHERE created_at < ?').run(cutoffMs);
    return res.changes;
  }

  exportAuditLogsCsv(entries: AuditLogEntry[]): string {
    const csvEscape = (value: unknown): string => {
      const str = value === null || value === undefined ? '' : String(value);
      // Guard spreadsheet CSV formula injection
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = 'id,uid,action,resource,ip,result,details,created_at';
    const lines = entries.map((e) =>
      [
        csvEscape(e.id),
        csvEscape(e.uid),
        csvEscape(e.action),
        csvEscape(e.resource),
        csvEscape(e.ip),
        csvEscape(e.result),
        csvEscape(e.details ? JSON.stringify(e.details) : ''),
        csvEscape(new Date(e.createdAt).toISOString()),
      ].join(',')
    );
    return [header, ...lines].join('\n');
  }

  // ---------------------------------------------------------------------------
  // Daily Usage / Budgets
  // ---------------------------------------------------------------------------
  incrementDailyTokens(uid: string, tokens: number, date: string = utcDateKey()): UsageDailyRecord {
    const safeTokens = Math.max(0, Math.floor(tokens));
    this.db
      .prepare(
        `INSERT INTO usage_daily (uid, date, tokens)
         VALUES (?, ?, ?)
         ON CONFLICT(uid, date) DO UPDATE SET tokens = tokens + excluded.tokens`
      )
      .run(uid, date, safeTokens);
    return {
      uid,
      date,
      tokens: this.getDailyTokens(uid, date),
    };
  }

  getDailyTokens(uid: string, date: string = utcDateKey()): number {
    const row = this.db
      .prepare('SELECT tokens FROM usage_daily WHERE uid = ? AND date = ?')
      .get(uid, date) as { tokens: number } | undefined;
    return row?.tokens ?? 0;
  }

  // ---------------------------------------------------------------------------
  // Sessions
  // ---------------------------------------------------------------------------
  createSession(input: {
    id?: string;
    ownerUid: string;
    title?: string | null;
    defaultProvider?: string | null;
    defaultModel?: string | null;
    workspaceRoot?: string | null;
  }): SessionRecord {
    const id = input.id ?? randomUUID();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO sessions (id, owner_uid, title, default_provider, default_model, workspace_root, head_node_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 'active', ?, ?)`
      )
      .run(
        id,
        input.ownerUid,
        input.title ?? null,
        input.defaultProvider ?? null,
        input.defaultModel ?? null,
        input.workspaceRoot ?? null,
        now,
        now
      );

    const session = this.getSession(id);
    if (!session) throw new Error(`Failed to create session ${id}`);
    return session;
  }

  updateSessionWorkspace(id: string, workspaceRoot: string): void {
    this.db
      .prepare('UPDATE sessions SET workspace_root = ?, updated_at = ? WHERE id = ?')
      .run(workspaceRoot, Date.now(), id);
  }

  getSession(id: string): SessionRecord | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    return row ? mapSession(row) : null;
  }

  getSessionForActor(id: string, actorUid: string, role: UserRole): SessionRecord | null {
    const session = this.getSession(id);
    if (!session) return null;
    if (role === 'admin' || session.ownerUid === actorUid) {
      return session;
    }
    return null;
  }

  listSessions(actorUid: string, role: UserRole): SessionRecord[] {
    const rows =
      role === 'admin'
        ? (this.db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all() as SessionRow[])
        : (this.db
            .prepare('SELECT * FROM sessions WHERE owner_uid = ? ORDER BY updated_at DESC')
            .all(actorUid) as SessionRow[]);
    return rows.map(mapSession);
  }

  updateSessionStatus(id: string, status: string): void {
    this.db.prepare('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), id);
  }

  deleteSession(id: string): boolean {
    const res = this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // ---------------------------------------------------------------------------
  // Immutable Session DAG
  // ---------------------------------------------------------------------------
  appendNode(input: AppendNodeInput): DagNode {
    const id = input.id ?? randomUUID();
    const now = input.createdAt ?? Date.now();
    const branchLabel = input.branchLabel ?? 'main';

    const insertTx = this.db.transaction(() => {
      const session = this.getSession(input.sessionId);
      if (!session) {
        throw new Error(`Session not found: ${input.sessionId}`);
      }

      if (input.parentId) {
        const parent = this.getNode(input.parentId);
        if (!parent || parent.sessionId !== input.sessionId) {
          throw new Error(`Parent node ${input.parentId} does not belong to session ${input.sessionId}`);
        }
      }

      this.db
        .prepare(
          `INSERT INTO nodes (
            id, session_id, parent_id, type, payload, provider, model,
            tokens_in, tokens_out, latency_ms, actor_uid, created_at, branch_label
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.sessionId,
          input.parentId,
          input.type,
          JSON.stringify(input.payload),
          input.provider ?? null,
          input.model ?? null,
          input.tokensIn ?? 0,
          input.tokensOut ?? 0,
          input.latencyMs ?? 0,
          input.actorUid,
          now,
          branchLabel
        );

      this.db
        .prepare('UPDATE sessions SET head_node_id = ?, updated_at = ? WHERE id = ?')
        .run(id, now, input.sessionId);
    });

    insertTx();
    const node = this.getNode(id);
    if (!node) throw new Error(`Failed to read back inserted node ${id}`);
    return node;
  }

  getNode(nodeId: string): DagNode | null {
    const row = this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(nodeId) as NodeRow | undefined;
    return row ? mapNode(row) : null;
  }

  getChildren(nodeId: string): DagNode[] {
    const rows = this.db
      .prepare('SELECT * FROM nodes WHERE parent_id = ? ORDER BY seq ASC')
      .all(nodeId) as NodeRow[];
    return rows.map(mapNode);
  }

  getPath(nodeId: string): DagNode[] {
    const visited = new Set<string>();
    const path: DagNode[] = [];
    let cursorId: string | null = nodeId;

    while (cursorId) {
      if (visited.has(cursorId)) {
        throw new Error(`Cycle detected in DAG at node ${cursorId}`);
      }
      visited.add(cursorId);
      const node = this.getNode(cursorId);
      if (!node) break;
      path.push(node);
      cursorId = node.parentId;
    }

    path.reverse();
    return path;
  }

  getSessionNodes(sessionId: string): DagNode[] {
    const rows = this.db
      .prepare('SELECT * FROM nodes WHERE session_id = ? ORDER BY seq ASC')
      .all(sessionId) as NodeRow[];
    return rows.map(mapNode);
  }

  getSessionNodesPaged(
    sessionId: string,
    options?: { branch?: string; offset?: number; limit?: number }
  ): PagedNodesResult {
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const limit = Math.min(Math.max(1, Math.floor(options?.limit ?? 500)), 2000);
    const branch = options?.branch?.trim() || undefined;

    const countRow = branch
      ? (this.db
          .prepare('SELECT COUNT(*) AS cnt FROM nodes WHERE session_id = ? AND branch_label = ?')
          .get(sessionId, branch) as { cnt: number })
      : (this.db
          .prepare('SELECT COUNT(*) AS cnt FROM nodes WHERE session_id = ?')
          .get(sessionId) as { cnt: number });

    const totalCount = countRow?.cnt ?? 0;

    const rows = branch
      ? (this.db
          .prepare(
            'SELECT * FROM nodes WHERE session_id = ? AND branch_label = ? ORDER BY seq ASC LIMIT ? OFFSET ?'
          )
          .all(sessionId, branch, limit, offset) as NodeRow[])
      : (this.db
          .prepare('SELECT * FROM nodes WHERE session_id = ? ORDER BY seq ASC LIMIT ? OFFSET ?')
          .all(sessionId, limit, offset) as NodeRow[]);

    const nodes = rows.map(mapNode);
    return {
      nodes,
      totalCount,
      offset,
      limit,
      hasMore: offset + nodes.length < totalCount,
    };
  }

  exportSessionBundle(sessionId: string): SessionExportBundle | null {
    const session = this.getSession(sessionId);
    if (!session) return null;
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      session,
      nodes: this.getSessionNodes(sessionId),
      branches: this.listBranches(sessionId),
    };
  }

  importSessionBundle(bundle: ImportSessionBundleInput, importerUid: string): {
    session: SessionRecord;
    importedNodesCount: number;
  } {
    const idMap = new Map<string, string>();
    const byOldId = new Map(bundle.nodes.map((n) => [n.id, n]));

    // Validate all parent references exist inside bundle and detect cycles
    for (const node of bundle.nodes) {
      if (node.parentId && !byOldId.has(node.parentId)) {
        throw new Error(`Invalid bundle: parentId '${node.parentId}' not found for node '${node.id}'`);
      }
      idMap.set(node.id, randomUUID());
    }

    // Topological sort (parents before children)
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const ordered: typeof bundle.nodes = [];

    const visit = (id: string) => {
      if (visited.has(id)) return;
      if (visiting.has(id)) throw new Error(`Invalid bundle: cycle detected at node '${id}'`);
      visiting.add(id);
      const node = byOldId.get(id)!;
      if (node.parentId) visit(node.parentId);
      visiting.delete(id);
      visited.add(id);
      ordered.push(node);
    };

    for (const node of bundle.nodes) {
      visit(node.id);
    }

    const runTx = this.db.transaction(() => {
      const session = this.createSession({
        ownerUid: importerUid,
        title: bundle.session.title ? `${bundle.session.title} (imported)` : 'Imported Session',
        defaultProvider: bundle.session.defaultProvider ?? null,
        defaultModel: bundle.session.defaultModel ?? null,
      });

      for (const oldNode of ordered) {
        const newId = idMap.get(oldNode.id)!;
        const newParentId = oldNode.parentId ? idMap.get(oldNode.parentId)! : null;
        this.appendNode({
          id: newId,
          sessionId: session.id,
          parentId: newParentId,
          type: oldNode.type,
          payload: oldNode.payload,
          provider: oldNode.provider ?? null,
          model: oldNode.model ?? null,
          tokensIn: oldNode.tokensIn ?? 0,
          tokensOut: oldNode.tokensOut ?? 0,
          latencyMs: oldNode.latencyMs ?? 0,
          actorUid: importerUid,
          branchLabel: oldNode.branchLabel ?? 'main',
          createdAt: oldNode.createdAt,
        });
      }

      if (bundle.session.status && bundle.session.status !== 'active') {
        this.updateSessionStatus(session.id, bundle.session.status);
      }

      const finalSession = this.getSession(session.id)!;
      return { session: finalSession, importedNodesCount: ordered.length };
    });

    return runTx();
  }

  getBranchHead(sessionId: string, branchLabel: string): DagNode | null {
    const row = this.db
      .prepare('SELECT * FROM nodes WHERE session_id = ? AND branch_label = ? ORDER BY seq DESC LIMIT 1')
      .get(sessionId, branchLabel) as NodeRow | undefined;
    return row ? mapNode(row) : null;
  }

  fork(nodeId: string, overrides: ForkOverrides = {}, actorUid?: string): ForkResult {
    const anchor = this.getNode(nodeId);
    if (!anchor) {
      throw new Error(`Cannot fork: node ${nodeId} not found`);
    }

    const baseLabel = overrides.branchLabel?.trim() || `fork-${randomUUID().slice(0, 8)}`;
    const branchLabel = this.getBranchHead(anchor.sessionId, baseLabel)
      ? `${baseLabel}-${randomUUID().slice(0, 4)}`
      : baseLabel;

    const effectiveActor = actorUid ?? anchor.actorUid;

    const snapshotNode = this.appendNode({
      sessionId: anchor.sessionId,
      parentId: anchor.id,
      type: 'snapshot',
      payload: {
        forkedFrom: anchor.id,
        overrides,
      },
      provider: overrides.provider ?? anchor.provider,
      model: overrides.model ?? anchor.model,
      actorUid: effectiveActor,
      branchLabel,
    });

    let promptNode: DagNode | null = null;
    if (overrides.prompt) {
      promptNode = this.appendNode({
        sessionId: anchor.sessionId,
        parentId: snapshotNode.id,
        type: 'user',
        payload: { content: overrides.prompt },
        provider: overrides.provider ?? null,
        model: overrides.model ?? null,
        actorUid: effectiveActor,
        branchLabel,
      });
    }

    return {
      branchLabel,
      headNodeId: promptNode ? promptNode.id : snapshotNode.id,
      parentNodeId: anchor.id,
      snapshotNode,
      promptNode,
      overrides,
    };
  }

  listBranches(sessionId: string): BranchInfo[] {
    const allNodes = this.getSessionNodes(sessionId);
    const byBranch = new Map<string, DagNode[]>();

    for (const node of allNodes) {
      const list = byBranch.get(node.branchLabel) ?? [];
      list.push(node);
      byBranch.set(node.branchLabel, list);
    }

    const branches: BranchInfo[] = [];
    for (const [branchLabel, branchNodes] of byBranch.entries()) {
      const headNode = branchNodes[branchNodes.length - 1];
      const rootNode = branchNodes[0];
      if (!headNode || !rootNode) continue;
      const fullPath = this.getPath(headNode.id);
      const lastProviderNode = [...branchNodes].reverse().find((n) => n.provider !== null);

      branches.push({
        branchLabel,
        headNodeId: headNode.id,
        rootNodeId: rootNode.id,
        provider: lastProviderNode?.provider ?? null,
        model: lastProviderNode?.model ?? null,
        metrics: computeBranchMetrics(fullPath),
        updatedAt: headNode.createdAt,
      });
    }

    return branches;
  }

  diffBranches(sessionId: string, branchA: string, branchB: string): BranchDiff {
    const headA = this.getBranchHead(sessionId, branchA);
    const headB = this.getBranchHead(sessionId, branchB);
    if (!headA) throw new Error(`Branch not found: ${branchA}`);
    if (!headB) throw new Error(`Branch not found: ${branchB}`);

    const pathA = this.getPath(headA.id);
    const pathB = this.getPath(headB.id);

    let commonLen = 0;
    const minLen = Math.min(pathA.length, pathB.length);
    while (commonLen < minLen && pathA[commonLen]?.id === pathB[commonLen]?.id) {
      commonLen += 1;
    }

    const commonAncestorId = commonLen > 0 ? (pathA[commonLen - 1]?.id ?? null) : null;
    const branchAOnlyNodes = pathA.slice(commonLen);
    const branchBOnlyNodes = pathB.slice(commonLen);

    return {
      sessionId,
      branchA,
      branchB,
      commonAncestorId,
      branchAOnlyNodes,
      branchBOnlyNodes,
      metricsA: computeBranchMetrics(branchAOnlyNodes),
      metricsB: computeBranchMetrics(branchBOnlyNodes),
    };
  }

  getProviderMetrics(sessionId: string): Record<string, ProviderBreakdown> {
    const nodes = this.getSessionNodes(sessionId);
    return computeBranchMetrics(nodes).byProvider;
  }

  getSessionCostReport(sessionId: string, pricing: ProviderPricingMap = {}): SessionCostReport {
    const nodes = this.getSessionNodes(sessionId);
    const estimateCost = (provider: string, tokensIn: number, tokensOut: number): number => {
      const rates = pricing[provider] ?? { inputPer1M: 0, outputPer1M: 0 };
      const cost = (tokensIn / 1_000_000) * rates.inputPer1M + (tokensOut / 1_000_000) * rates.outputPer1M;
      return Number(cost.toFixed(8));
    };

    const aggregateNodes = (slice: DagNode[]) => {
      let calls = 0;
      let tokensIn = 0;
      let tokensOut = 0;
      let totalLatencyMs = 0;
      let estimatedCostUsd = 0;
      const byProvider: Record<string, ProviderCostStats> = {};

      for (const n of slice) {
        if (n.type !== 'model' || !n.provider) continue;
        calls += 1;
        tokensIn += n.tokensIn;
        tokensOut += n.tokensOut;
        totalLatencyMs += n.latencyMs;

        const existing = byProvider[n.provider] ?? {
          calls: 0,
          tokensIn: 0,
          tokensOut: 0,
          totalTokens: 0,
          totalLatencyMs: 0,
          avgLatencyMs: 0,
          estimatedCostUsd: 0,
        };
        existing.calls += 1;
        existing.tokensIn += n.tokensIn;
        existing.tokensOut += n.tokensOut;
        existing.totalTokens += n.tokensIn + n.tokensOut;
        existing.totalLatencyMs += n.latencyMs;
        existing.avgLatencyMs = Math.round(existing.totalLatencyMs / existing.calls);
        existing.estimatedCostUsd = estimateCost(n.provider, existing.tokensIn, existing.tokensOut);
        byProvider[n.provider] = existing;
      }

      for (const stats of Object.values(byProvider)) {
        estimatedCostUsd = Number((estimatedCostUsd + stats.estimatedCostUsd).toFixed(8));
      }

      return {
        calls,
        tokensIn,
        tokensOut,
        totalTokens: tokensIn + tokensOut,
        totalLatencyMs,
        estimatedCostUsd,
        byProvider,
      };
    };

    const totalsSummary = aggregateNodes(nodes);
    const byBranchMap = new Map<string, DagNode[]>();
    for (const n of nodes) {
      const arr = byBranchMap.get(n.branchLabel) ?? [];
      arr.push(n);
      byBranchMap.set(n.branchLabel, arr);
    }

    const byBranch = Array.from(byBranchMap.entries()).map(([branchLabel, branchNodes]) => {
      const stats = aggregateNodes(branchNodes);
      return {
        branchLabel,
        tokensIn: stats.tokensIn,
        tokensOut: stats.tokensOut,
        totalTokens: stats.totalTokens,
        totalLatencyMs: stats.totalLatencyMs,
        estimatedCostUsd: stats.estimatedCostUsd,
        byProvider: stats.byProvider,
      };
    });

    return {
      sessionId,
      totals: {
        calls: totalsSummary.calls,
        tokensIn: totalsSummary.tokensIn,
        tokensOut: totalsSummary.tokensOut,
        totalTokens: totalsSummary.totalTokens,
        totalLatencyMs: totalsSummary.totalLatencyMs,
        estimatedCostUsd: totalsSummary.estimatedCostUsd,
      },
      byProvider: totalsSummary.byProvider,
      byBranch,
    };
  }

  rebuildMessages(nodeId: string): RebuiltChatMessage[] {
    const path = this.getPath(nodeId);
    const messages: RebuiltChatMessage[] = [];
    const emittedToolCallIds = new Set<string>();

    for (const node of path) {
      if (node.type === 'system') {
        const content = typeof node.payload.content === 'string' ? node.payload.content : '';
        if (content) {
          messages.push({ role: 'system', content });
        }
      } else if (node.type === 'user') {
        const content = typeof node.payload.content === 'string' ? node.payload.content : '';
        messages.push({ role: 'user', content });
      } else if (node.type === 'model') {
        const content = typeof node.payload.content === 'string' ? node.payload.content : '';
        const rawCalls = Array.isArray(node.payload.toolCalls) ? node.payload.toolCalls : [];
        const toolCalls: DagToolCall[] = [];
        for (const tc of rawCalls) {
          if (tc && typeof tc === 'object') {
            const obj = tc as Record<string, unknown>;
            const id = typeof obj.id === 'string' ? obj.id : randomUUID();
            const name = typeof obj.name === 'string' ? obj.name : '';
            const args =
              typeof obj.arguments === 'string' ? obj.arguments : JSON.stringify(obj.arguments ?? {});
            if (name) {
              emittedToolCallIds.add(id);
              toolCalls.push({ id, name, arguments: args });
            }
          }
        }
        messages.push(
          toolCalls.length > 0
            ? { role: 'assistant', content, toolCalls }
            : { role: 'assistant', content }
        );
      } else if (node.type === 'tool_call') {
        const id = typeof node.payload.callId === 'string' ? node.payload.callId : node.id;
        const name = typeof node.payload.name === 'string' ? node.payload.name : '';
        const args =
          typeof node.payload.arguments === 'string'
            ? node.payload.arguments
            : JSON.stringify(node.payload.arguments ?? {});
        if (name && !emittedToolCallIds.has(id)) {
          emittedToolCallIds.add(id);
          const prev = messages[messages.length - 1];
          if (prev && prev.role === 'assistant') {
            prev.toolCalls = [...(prev.toolCalls ?? []), { id, name, arguments: args }];
          } else {
            messages.push({
              role: 'assistant',
              content: '',
              toolCalls: [{ id, name, arguments: args }],
            });
          }
        }
      } else if (node.type === 'tool_result') {
        const callId = typeof node.payload.callId === 'string' ? node.payload.callId : '';
        const name = typeof node.payload.name === 'string' ? node.payload.name : undefined;
        let content: string;
        if (typeof node.payload.content === 'string') {
          content = node.payload.content;
        } else if (node.payload.error !== undefined) {
          content = JSON.stringify({ error: node.payload.error });
        } else if (typeof node.payload.result === 'string') {
          content = node.payload.result;
        } else {
          content = JSON.stringify(node.payload.result ?? null);
        }
        messages.push({
          role: 'tool',
          content,
          toolCallId: callId,
          name,
        });
      } else if (node.type === 'snapshot') {
        const overrides = node.payload.overrides as ForkOverrides | undefined;
        if (overrides?.systemPrompt) {
          messages.push({ role: 'system', content: overrides.systemPrompt });
        }
      }
    }

    return messages;
  }

  // ---------------------------------------------------------------------------
  // Auto-Update & Provider Model State Persistence
  // ---------------------------------------------------------------------------
  getProviderModelState(providerId: string): ProviderModelStateRecord | null {
    const row = this.db
      .prepare('SELECT * FROM provider_model_states WHERE provider_id = ?')
      .get(providerId) as Record<string, unknown> | undefined;
    return row ? mapProviderModelStateRow(row) : null;
  }

  listProviderModelStates(): ProviderModelStateRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM provider_model_states ORDER BY provider_id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapProviderModelStateRow);
  }

  upsertProviderModelState(state: ProviderModelStateRecord): ProviderModelStateRecord {
    this.db
      .prepare(
        `INSERT INTO provider_model_states (
          provider_id, current_model, previous_model, candidate_model, candidate_streak,
          catalog_models, verified_models, probe_history, last_probed_at, warning_banner,
          promoted_at, trial_until, live_successes, live_errors, consecutive_default_failures, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider_id) DO UPDATE SET
          current_model = excluded.current_model,
          previous_model = excluded.previous_model,
          candidate_model = excluded.candidate_model,
          candidate_streak = excluded.candidate_streak,
          catalog_models = excluded.catalog_models,
          verified_models = excluded.verified_models,
          probe_history = excluded.probe_history,
          last_probed_at = excluded.last_probed_at,
          warning_banner = excluded.warning_banner,
          promoted_at = excluded.promoted_at,
          trial_until = excluded.trial_until,
          live_successes = excluded.live_successes,
          live_errors = excluded.live_errors,
          consecutive_default_failures = excluded.consecutive_default_failures,
          updated_at = excluded.updated_at`
      )
      .run(
        state.providerId,
        state.currentModel,
        state.previousModel,
        state.candidateModel,
        state.candidateStreak,
        JSON.stringify(state.catalogModels),
        JSON.stringify(state.verifiedModels),
        JSON.stringify(state.probeHistory),
        state.lastProbedAt,
        state.warningBanner,
        state.promotedAt,
        state.trialUntil,
        state.liveSuccesses,
        state.liveErrors,
        state.consecutiveDefaultFailures,
        state.updatedAt
      );
    return this.getProviderModelState(state.providerId)!;
  }

  insertAutoUpdateRun(input: {
    id?: string;
    trigger: 'schedule' | 'manual';
    startedAt: number;
    status?: 'running' | 'success' | 'skipped' | 'error';
    summary?: Record<string, unknown>;
  }): AutoUpdateRunRecord {
    const id = input.id ?? randomUUID();
    const status = input.status ?? 'running';
    const summary = input.summary ?? {};
    this.db
      .prepare(
        `INSERT INTO auto_update_runs (id, trigger, started_at, finished_at, status, summary, error)
         VALUES (?, ?, ?, NULL, ?, ?, NULL)`
      )
      .run(id, input.trigger, input.startedAt, status, JSON.stringify(summary));
    return {
      id,
      trigger: input.trigger,
      startedAt: input.startedAt,
      finishedAt: null,
      status,
      summary,
      error: null,
    };
  }

  finishAutoUpdateRun(
    id: string,
    patch: {
      finishedAt: number;
      status: 'success' | 'skipped' | 'error';
      summary: Record<string, unknown>;
      error?: string | null;
    }
  ): void {
    this.db
      .prepare(
        `UPDATE auto_update_runs SET finished_at = ?, status = ?, summary = ?, error = ? WHERE id = ?`
      )
      .run(patch.finishedAt, patch.status, JSON.stringify(patch.summary), patch.error ?? null, id);
  }

  listAutoUpdateRuns(limit = 20): AutoUpdateRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM auto_update_runs ORDER BY started_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      trigger: row.trigger === 'manual' ? 'manual' : 'schedule',
      startedAt: Number(row.started_at),
      finishedAt: typeof row.finished_at === 'number' ? row.finished_at : null,
      status:
        row.status === 'success' || row.status === 'skipped' || row.status === 'error'
          ? row.status
          : 'running',
      summary: safeParseJson<Record<string, unknown>>(String(row.summary ?? '{}'), {}),
      error: typeof row.error === 'string' ? row.error : null,
    }));
  }

  getAutoUpdateMeta<T = unknown>(key: string): T | null {
    const row = this.db
      .prepare('SELECT value FROM auto_update_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    if (!row) return null;
    return safeParseJson<T | null>(row.value, null);
  }

  setAutoUpdateMeta(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO auto_update_meta (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), Date.now());
  }
}

function mapProviderModelStateRow(row: Record<string, unknown>): ProviderModelStateRecord {
  return {
    providerId: String(row.provider_id),
    currentModel: String(row.current_model),
    previousModel: typeof row.previous_model === 'string' ? row.previous_model : null,
    candidateModel: typeof row.candidate_model === 'string' ? row.candidate_model : null,
    candidateStreak: Number(row.candidate_streak ?? 0),
    catalogModels: safeParseJson<DiscoveredCatalogModelRecord[]>(String(row.catalog_models ?? '[]'), []),
    verifiedModels: safeParseJson<string[]>(String(row.verified_models ?? '[]'), []),
    probeHistory: safeParseJson<ModelProbeResultRecord[]>(String(row.probe_history ?? '[]'), []),
    lastProbedAt: typeof row.last_probed_at === 'number' ? row.last_probed_at : null,
    warningBanner: typeof row.warning_banner === 'string' ? row.warning_banner : null,
    promotedAt: typeof row.promoted_at === 'number' ? row.promoted_at : null,
    trialUntil: typeof row.trial_until === 'number' ? row.trial_until : null,
    liveSuccesses: Number(row.live_successes ?? 0),
    liveErrors: Number(row.live_errors ?? 0),
    consecutiveDefaultFailures: Number(row.consecutive_default_failures ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  };
}
