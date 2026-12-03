import type {
  ActorProfile,
  AdminUserDto,
  AuditEntryDto,
  AuthConfigResponse,
  AutoUpdateStatusDto,
  DagNodeDto,
  DagTreeResponse,
  ForkOverridesDto,
  HealthResponse,
  MaskedHarnessConfigDto,
  PluginInfoDto,
  ProviderStatusDto,
  RuntimeEventDto,
  RuntimeSettingsPatchDto,
  SessionCostReportDto,
  SessionExportBundleDto,
  SessionInfo,
  SkillInfoDto,
  UserRole,
  WorkspaceFilePreviewDto,
  WorkspaceFilesResponseDto,
  WorkspaceMode,
} from './types.js';

export type { ActorProfile, AuthConfigResponse, DagTreeResponse, HealthResponse, SessionInfo };

export async function apiRequest<T>(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {}
): Promise<T> {
  const normalized = baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${normalized}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${response.status}`);
  }
  return data as T;
}

async function consumeFetchSse(
  response: Response,
  onEvent: (eventName: string, payload: unknown) => void
): Promise<void> {
  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    throw new Error(`SSE HTTP ${response.status}: ${errText}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      idx = buffer.indexOf('\n\n');

      const lines = block.split(/\r?\n/);
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr) as unknown;
        onEvent(eventName, parsed);
      } catch {
        // Skip unparseable heartbeat or comment chunks
      }
    }
  }
}

/**
 * Fetch-based Bearer SSE client so authorization headers work natively without EventSource query-string hacks.
 */
export async function streamSessionWithBearer(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  runId: string,
  onEvent: (ev: RuntimeEventDto) => void,
  signal?: AbortSignal
): Promise<void> {
  const normalized = baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const url = `${normalized}/sessions/${encodeURIComponent(sessionId)}/stream?runId=${encodeURIComponent(runId)}`;
  const res = await fetch(url, { headers, signal });
  await consumeFetchSse(res, (_name, payload) => {
    if (payload && typeof payload === 'object') {
      onEvent(payload as RuntimeEventDto);
    }
  });
}

export async function replaySessionStream(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  options: { branch?: string; upToNodeId?: string; delayMs?: number },
  onNode: (info: { index: number; total: number; node: DagNodeDto }) => void,
  signal?: AbortSignal
): Promise<void> {
  const normalized = baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${normalized}/sessions/${encodeURIComponent(sessionId)}/replay`, {
    method: 'POST',
    headers,
    body: JSON.stringify(options),
    signal,
  });

  await consumeFetchSse(res, (eventName, payload) => {
    if (eventName === 'replay_node' && payload && typeof payload === 'object') {
      onNode(payload as { index: number; total: number; node: DagNodeDto });
    }
  });
}

export async function fetchHealth(baseUrl: string): Promise<HealthResponse> {
  return apiRequest<HealthResponse>(baseUrl, '/health');
}

export async function fetchAuthConfig(baseUrl: string): Promise<AuthConfigResponse> {
  return apiRequest<AuthConfigResponse>(baseUrl, '/auth/config');
}

export async function fetchMe(baseUrl: string, token?: string): Promise<ActorProfile> {
  return apiRequest<ActorProfile>(baseUrl, '/auth/me', { token });
}

export async function createApiKey(
  baseUrl: string,
  token: string | undefined,
  name: string,
  scopes: string[] = ['*']
): Promise<{ apiKey: string }> {
  return apiRequest<{ apiKey: string }>(baseUrl, '/auth/api-keys', {
    method: 'POST',
    token,
    body: { name, scopes },
  });
}

export async function listSessions(baseUrl: string, token?: string): Promise<SessionInfo[]> {
  const res = await apiRequest<{ sessions: SessionInfo[] }>(baseUrl, '/sessions', { token });
  return res.sessions;
}

export async function createSession(
  baseUrl: string,
  token: string | undefined,
  title: string,
  workspaceOpts?: { workspaceMode?: WorkspaceMode; workspaceRoot?: string }
): Promise<SessionInfo> {
  const res = await apiRequest<{ session: SessionInfo }>(baseUrl, '/sessions', {
    method: 'POST',
    token,
    body: {
      title,
      ...(workspaceOpts?.workspaceMode ? { workspaceMode: workspaceOpts.workspaceMode } : {}),
      ...(workspaceOpts?.workspaceRoot ? { workspaceRoot: workspaceOpts.workspaceRoot } : {}),
    },
  });
  return res.session;
}

export async function fetchSessionFiles(
  baseUrl: string,
  token: string | undefined,
  sessionId: string
): Promise<WorkspaceFilesResponseDto> {
  return apiRequest<WorkspaceFilesResponseDto>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/files`,
    { token }
  );
}

export async function readSessionFile(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  filePath: string
): Promise<WorkspaceFilePreviewDto> {
  return apiRequest<WorkspaceFilePreviewDto>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/files/read?path=${encodeURIComponent(filePath)}`,
    { token }
  );
}

export async function deleteSession(
  baseUrl: string,
  token: string | undefined,
  sessionId: string
): Promise<void> {
  await apiRequest(baseUrl, `/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    token,
  });
}

export async function fetchTree(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  opts?: { branch?: string; offset?: number; limit?: number; compareA?: string; compareB?: string }
): Promise<DagTreeResponse> {
  const params = new URLSearchParams();
  if (opts?.branch) params.set('branch', opts.branch);
  if (opts?.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts?.compareA) params.set('compareA', opts.compareA);
  if (opts?.compareB) params.set('compareB', opts.compareB);
  const qs = params.toString();
  return apiRequest<DagTreeResponse>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/tree${qs ? `?${qs}` : ''}`,
    { token }
  );
}

export async function fetchCostReport(
  baseUrl: string,
  token: string | undefined,
  sessionId: string
): Promise<SessionCostReportDto> {
  return apiRequest<SessionCostReportDto>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/cost-report`,
    { token }
  );
}

export async function startMessageRun(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  payload: {
    prompt: string;
    branchLabel?: string;
    parentNodeId?: string;
    provider?: string;
    model?: string;
  }
): Promise<{ runId: string; sessionId: string; status: string }> {
  return apiRequest<{ runId: string; sessionId: string; status: string }>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      method: 'POST',
      token,
      body: payload,
    }
  );
}

export async function cancelMessageRun(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  runId: string
): Promise<{ cancelled: boolean; sessionId: string; runId: string }> {
  return apiRequest<{ cancelled: boolean; sessionId: string; runId: string }>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/runs/${encodeURIComponent(runId)}/cancel`,
    {
      method: 'POST',
      token,
      body: {},
    }
  );
}

export async function forkSessionNode(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  nodeId: string,
  overrides: ForkOverridesDto
): Promise<{ fork: { branchLabel: string; headNodeId: string } }> {
  return apiRequest<{ fork: { branchLabel: string; headNodeId: string } }>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/fork`,
    {
      method: 'POST',
      token,
      body: { nodeId, overrides },
    }
  );
}

export async function resolveToolApproval(
  baseUrl: string,
  token: string | undefined,
  sessionId: string,
  callId: string,
  approve: boolean
): Promise<void> {
  await apiRequest(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(callId)}`,
    {
      method: 'POST',
      token,
      body: { approve },
    }
  );
}

export async function exportSessionBundle(
  baseUrl: string,
  token: string | undefined,
  sessionId: string
): Promise<SessionExportBundleDto> {
  return apiRequest<SessionExportBundleDto>(
    baseUrl,
    `/sessions/${encodeURIComponent(sessionId)}/export`,
    { token }
  );
}

export async function importSessionBundle(
  baseUrl: string,
  token: string | undefined,
  bundle: unknown
): Promise<{ session: SessionInfo; importedNodesCount: number }> {
  return apiRequest<{ session: SessionInfo; importedNodesCount: number }>(
    baseUrl,
    '/sessions/import',
    {
      method: 'POST',
      token,
      body: bundle,
    }
  );
}

export async function fetchPlugins(baseUrl: string, token?: string): Promise<PluginInfoDto[]> {
  const res = await apiRequest<{ plugins: PluginInfoDto[] }>(baseUrl, '/plugins', { token });
  return res.plugins;
}

export async function fetchSkills(baseUrl: string, token?: string): Promise<SkillInfoDto[]> {
  const res = await apiRequest<{ skills: SkillInfoDto[] }>(baseUrl, '/skills', { token });
  return res.skills;
}

export async function fetchProviders(baseUrl: string, token?: string): Promise<ProviderStatusDto[]> {
  const res = await apiRequest<{ providers?: ProviderStatusDto[] }>(baseUrl, '/providers', { token });
  return Array.isArray(res.providers) ? res.providers : [];
}

export async function refreshProviderModels(baseUrl: string, token?: string): Promise<ProviderStatusDto[]> {
  const res = await apiRequest<{ providers?: ProviderStatusDto[] }>(baseUrl, '/providers/refresh', {
    method: 'POST',
    token,
  });
  return Array.isArray(res.providers) ? res.providers : [];
}

export async function fetchConfig(baseUrl: string, token?: string): Promise<MaskedHarnessConfigDto> {
  const res = await apiRequest<{ config: MaskedHarnessConfigDto }>(baseUrl, '/config', { token });
  return res.config;
}

export async function fetchAutoUpdateStatus(baseUrl: string, token?: string): Promise<AutoUpdateStatusDto> {
  return apiRequest<AutoUpdateStatusDto>(baseUrl, '/admin/auto-update/status', { token });
}

export async function triggerAutoUpdateRun(
  baseUrl: string,
  token?: string
): Promise<{ status: AutoUpdateStatusDto; skipped?: string | null }> {
  return apiRequest<{ status: AutoUpdateStatusDto; skipped?: string | null }>(
    baseUrl,
    '/admin/auto-update/run',
    {
      method: 'POST',
      token,
    }
  );
}

export async function rollbackProviderModel(
  baseUrl: string,
  token: string | undefined,
  providerId: string
): Promise<{ status: AutoUpdateStatusDto; providers: ProviderStatusDto[] }> {
  return apiRequest<{ status: AutoUpdateStatusDto; providers: ProviderStatusDto[] }>(
    baseUrl,
    '/admin/models/rollback',
    {
      method: 'POST',
      token,
      body: { providerId },
    }
  );
}

export async function patchAdminSettings(
  baseUrl: string,
  token: string | undefined,
  patch: RuntimeSettingsPatchDto
): Promise<{ config: MaskedHarnessConfigDto; providers: ProviderStatusDto[] }> {
  return apiRequest<{ config: MaskedHarnessConfigDto; providers: ProviderStatusDto[] }>(
    baseUrl,
    '/admin/settings',
    {
      method: 'PATCH',
      token,
      body: patch,
    }
  );
}

export async function reloadPlugin(
  baseUrl: string,
  token: string | undefined,
  name: string
): Promise<void> {
  await apiRequest(baseUrl, `/plugins/${encodeURIComponent(name)}/reload`, {
    method: 'POST',
    token,
  });
}

export async function fetchAdminUsers(baseUrl: string, token?: string): Promise<AdminUserDto[]> {
  const res = await apiRequest<{ users: AdminUserDto[] }>(baseUrl, '/admin/users', { token });
  return res.users;
}

export async function updateAdminUser(
  baseUrl: string,
  token: string | undefined,
  uid: string,
  payload: { role?: UserRole; disabled?: boolean; revokeTokens?: boolean }
): Promise<AdminUserDto> {
  const res = await apiRequest<{ user: AdminUserDto }>(
    baseUrl,
    `/admin/users/${encodeURIComponent(uid)}`,
    {
      method: 'PATCH',
      token,
      body: payload,
    }
  );
  return res.user;
}

export async function fetchAdminAudit(
  baseUrl: string,
  token: string | undefined,
  filters?: { uid?: string; action?: string; limit?: number }
): Promise<AuditEntryDto[]> {
  const params = new URLSearchParams();
  if (filters?.uid) params.set('uid', filters.uid);
  if (filters?.action) params.set('action', filters.action);
  if (filters?.limit) params.set('limit', String(filters.limit));
  const qs = params.toString();
  const res = await apiRequest<{ entries: AuditEntryDto[] }>(
    baseUrl,
    `/admin/audit${qs ? `?${qs}` : ''}`,
    { token }
  );
  return res.entries;
}

export async function downloadAdminAuditExport(
  baseUrl: string,
  token: string | undefined,
  format: 'json' | 'csv',
  filters?: { uid?: string; action?: string }
): Promise<string> {
  const normalized = baseUrl.replace(/\/+$/, '');
  const params = new URLSearchParams({ format });
  if (filters?.uid) params.set('uid', filters.uid);
  if (filters?.action) params.set('action', filters.action);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${normalized}/admin/audit/export?${params.toString()}`, { headers });
  if (!res.ok) throw new Error(`Audit export failed (${res.status})`);
  return res.text();
}
