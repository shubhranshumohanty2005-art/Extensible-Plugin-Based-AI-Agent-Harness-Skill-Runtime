import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Shield } from 'lucide-react';
import {
  downloadAdminAuditExport,
  fetchAdminAudit,
  fetchAdminUsers,
  fetchConfig,
  fetchPlugins,
  fetchProviders,
  fetchSkills,
  patchAdminSettings,
  refreshProviderModels,
  reloadPlugin,
  updateAdminUser,
} from '../api.js';
import type {
  AdminUserDto,
  AuditEntryDto,
  MaskedHarnessConfigDto,
  PluginInfoDto,
  ProviderStatusDto,
  SkillInfoDto,
  UserRole,
} from '../types.js';

export interface AdminPanelProps {
  baseUrl: string;
  token?: string;
  role: UserRole;
  onProvidersChanged?: (providers: ProviderStatusDto[]) => void;
}

export function AdminPanel({ baseUrl, token, role, onProvidersChanged }: AdminPanelProps) {
  const [users, setUsers] = useState<AdminUserDto[]>([]);
  const [audit, setAudit] = useState<AuditEntryDto[]>([]);
  const [plugins, setPlugins] = useState<PluginInfoDto[]>([]);
  const [skills, setSkills] = useState<SkillInfoDto[]>([]);
  const [providers, setProviders] = useState<ProviderStatusDto[]>([]);
  const [configData, setConfigData] = useState<MaskedHarnessConfigDto | null>(null);
  const [adminSubTab, setAdminSubTab] = useState<'overview' | 'settings'>('overview');

  const [maxStepsDraft, setMaxStepsDraft] = useState('');
  const [runBudgetDraft, setRunBudgetDraft] = useState('');
  const [dailyBudgetDraft, setDailyBudgetDraft] = useState('');
  const [toolTimeoutDraft, setToolTimeoutDraft] = useState('');
  const [fastProviderDraft, setFastProviderDraft] = useState('');
  const [reasoningProviderDraft, setReasoningProviderDraft] = useState('');
  const [enabledDraft, setEnabledDraft] = useState<Record<string, boolean>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);

  const [actionFilter, setActionFilter] = useState('');
  const [uidFilter, setUidFilter] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const syncDrafts = (cfg: MaskedHarnessConfigDto) => {
    setMaxStepsDraft(String(cfg.limits.maxSteps));
    setRunBudgetDraft(String(cfg.limits.runTokenBudget));
    setDailyBudgetDraft(String(cfg.limits.dailyTokenBudget));
    setToolTimeoutDraft(String(cfg.limits.toolTimeoutMs));
    setFastProviderDraft(cfg.routing.fastProvider);
    setReasoningProviderDraft(cfg.routing.reasoningProvider);
    const map: Record<string, boolean> = {};
    for (const p of cfg.providers) map[p.id] = p.enabled;
    setEnabledDraft(map);
  };

  const loadAll = async (opts?: { preserveStatus?: boolean }) => {
    if (role !== 'admin') return;
    try {
      const [u, a, pl, sk, pr, cfg] = await Promise.all([
        fetchAdminUsers(baseUrl, token),
        fetchAdminAudit(baseUrl, token, {
          uid: uidFilter.trim() || undefined,
          action: actionFilter.trim() || undefined,
          limit: 100,
        }),
        fetchPlugins(baseUrl, token),
        fetchSkills(baseUrl, token),
        fetchProviders(baseUrl, token),
        fetchConfig(baseUrl, token).catch(() => null),
      ]);
      setUsers(u);
      setAudit(a);
      setPlugins(pl);
      setSkills(sk);
      setProviders(pr);
      onProvidersChanged?.(pr);
      if (cfg) {
        setConfigData(cfg);
        syncDrafts(cfg);
      }
      if (!opts?.preserveStatus) {
        setStatusMsg(null);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to load admin telemetry');
    }
  };

  useEffect(() => {
    void loadAll();
  }, [baseUrl, token, role]);

  if (role !== 'admin') {
    return (
      <div className="admin-locked" role="alert">
        <Shield size={28} />
        <h3>Admin Access Required</h3>
        <p>Your account role is <code>{role}</code>. Admin endpoints require the <code>admin</code> custom claim.</p>
      </div>
    );
  }

  const handleExport = async (format: 'json' | 'csv') => {
    const content = await downloadAdminAuditExport(baseUrl, token, format, {
      uid: uidFilter.trim() || undefined,
      action: actionFilter.trim() || undefined,
    });
    const blob = new Blob([content], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-log.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRefreshModels = async () => {
    setRefreshingModels(true);
    try {
      const updated = await refreshProviderModels(baseUrl, token);
      setProviders(updated);
      onProvidersChanged?.(updated);
      setStatusMsg(null);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to refresh provider models');
    } finally {
      setRefreshingModels(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await patchAdminSettings(baseUrl, token, {
        limits: {
          maxSteps: Number.parseInt(maxStepsDraft, 10) || undefined,
          runTokenBudget: Number.parseInt(runBudgetDraft, 10) || undefined,
          dailyTokenBudget: Number.parseInt(dailyBudgetDraft, 10) || undefined,
          toolTimeoutMs: Number.parseInt(toolTimeoutDraft, 10) || undefined,
        },
        routing: {
          fastProvider: fastProviderDraft || undefined,
          reasoningProvider: reasoningProviderDraft || undefined,
        },
        enabledProviders: enabledDraft,
      });
      setConfigData(res.config);
      syncDrafts(res.config);
      setProviders(res.providers);
      onProvidersChanged?.(res.providers);
      setStatusMsg('Runtime settings saved and audited.');
      await loadAll({ preserveStatus: true });
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save runtime settings');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="admin-panel" data-testid="admin-panel">
      <div className="panel-subhead">
        <div className="row-gap">
          <h3>Admin Governance &amp; Telemetry</h3>
          <button
            type="button"
            className={`tab-btn ${adminSubTab === 'overview' ? 'is-active' : ''}`}
            onClick={() => setAdminSubTab('overview')}
            data-testid="admin-tab-telemetry"
          >
            Telemetry &amp; Audit
          </button>
          <button
            type="button"
            className={`tab-btn ${adminSubTab === 'settings' ? 'is-active' : ''}`}
            onClick={() => setAdminSubTab('settings')}
            data-testid="admin-tab-settings"
          >
            Settings &amp; Registry
          </button>
        </div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void loadAll()}>
          <RefreshCw size={13} />
          Refresh All
        </button>
      </div>

      {statusMsg && (
        <div
          className={`alert-chip ${statusMsg.includes('saved and audited') ? '' : 'alert-danger'}`}
          data-testid="admin-status-msg"
        >
          {statusMsg}
        </div>
      )}

      {adminSubTab === 'settings' ? (
        <section className="card" data-testid="admin-settings-panel">
          <h4>Runtime Settings (`PATCH /admin/settings`)</h4>
          {!configData ? (
            <p className="muted-sm">Loading active masked configuration...</p>
          ) : (
            <form onSubmit={(e) => void handleSaveSettings(e)} className="stack">
              <div className="admin-grid">
                <div className="stack">
                  <label className="field">
                    <span>Max Steps per Run</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={maxStepsDraft}
                      onChange={(e) => setMaxStepsDraft(e.target.value)}
                      data-testid="settings-max-steps"
                    />
                  </label>
                  <label className="field">
                    <span>Run Token Budget</span>
                    <input
                      type="number"
                      min={100}
                      value={runBudgetDraft}
                      onChange={(e) => setRunBudgetDraft(e.target.value)}
                      data-testid="settings-run-budget"
                    />
                  </label>
                  <label className="field">
                    <span>Daily Token Budget</span>
                    <input
                      type="number"
                      min={100}
                      value={dailyBudgetDraft}
                      onChange={(e) => setDailyBudgetDraft(e.target.value)}
                      data-testid="settings-daily-budget"
                    />
                  </label>
                  <label className="field">
                    <span>Tool Timeout (ms)</span>
                    <input
                      type="number"
                      min={500}
                      value={toolTimeoutDraft}
                      onChange={(e) => setToolTimeoutDraft(e.target.value)}
                    />
                  </label>
                </div>
                <div className="stack">
                  <label className="field">
                    <span>Fast Routing Provider ID</span>
                    <select
                      value={fastProviderDraft}
                      onChange={(e) => setFastProviderDraft(e.target.value)}
                    >
                      {configData.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} ({p.id})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Reasoning Routing Provider ID</span>
                    <select
                      value={reasoningProviderDraft}
                      onChange={(e) => setReasoningProviderDraft(e.target.value)}
                    >
                      {configData.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} ({p.id})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="field">
                    <span>Enabled Providers (Registry)</span>
                    <div className="stack">
                      {configData.providers.map((p) => (
                        <label key={p.id} className="row-gap">
                          <input
                            type="checkbox"
                            checked={enabledDraft[p.id] ?? p.enabled}
                            onChange={(e) =>
                              setEnabledDraft((prev) => ({ ...prev, [p.id]: e.target.checked }))
                            }
                          />
                          <span>
                            {p.label} (<code>{p.id}</code>) — {p.defaultModel} [{p.configured ? 'key set' : 'no key'}]
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              <div className="row-gap">
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={savingSettings}
                  data-testid="save-settings-btn"
                >
                  {savingSettings ? 'Saving...' : 'Save Runtime Settings'}
                </button>
              </div>
            </form>
          )}
        </section>
      ) : (
      <>
      <div className="admin-grid">
        <section className="card">
          <h4>Users &amp; Roles</h4>
          <table>
            <thead>
              <tr>
                <th>UID</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.uid}>
                  <td><code>{u.uid.slice(0, 10)}</code></td>
                  <td>{u.email ?? '—'}</td>
                  <td>
                    <select
                      aria-label={`Role for ${u.uid}`}
                      value={u.role}
                      onChange={async (e) => {
                        const nextRole = e.target.value as UserRole;
                        await updateAdminUser(baseUrl, token, u.uid, { role: nextRole });
                        await loadAll();
                      }}
                    >
                      <option value="viewer">viewer</option>
                      <option value="user">user</option>
                      <option value="admin">admin</option>
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={async () => {
                        await updateAdminUser(baseUrl, token, u.uid, { disabled: !u.disabled });
                        await loadAll();
                      }}
                    >
                      {u.disabled ? 'Disabled (Enable)' : 'Active (Disable)'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card">
          <h4>Providers, Plugins &amp; Skills</h4>
          <div className="stack">
            <div>
              <div className="row-between">
                <strong>Model Providers</strong>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => void handleRefreshModels()}
                  disabled={refreshingModels}
                  data-testid="refresh-models-btn"
                >
                  <RefreshCw size={12} />
                  {refreshingModels ? 'Discovering...' : 'Refresh models'}
                </button>
              </div>
              <ul className="compact-list">
                {providers.map((p) => (
                  <li key={p.name}>
                    <code>{p.label ?? p.name}</code> ({p.model}) —{' '}
                    {p.configured ? 'configured' : 'unconfigured'}
                    {p.validationStatus ? ` [${p.validationStatus}]` : ''}
                    {p.warning ? ` — ${p.warning}` : ''}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <strong>Plugins ({plugins.length})</strong>
              <ul className="compact-list">
                {plugins.map((pl) => (
                  <li key={pl.name} className="row-between">
                    <span>
                      <code>{pl.name}</code> v{pl.version} [{pl.tools.join(', ')}]
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={async () => {
                        await reloadPlugin(baseUrl, token, pl.name);
                        await loadAll();
                      }}
                    >
                      Reload
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <strong>Indexed Skills ({skills.length})</strong>
              <ul className="compact-list">
                {skills.map((s) => (
                  <li key={s.name}>
                    <code>{s.name}</code> (~{s.metaTokens} idx / {s.bodyTokens} body tok)
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="panel-subhead">
          <h4>Audit Log ({audit.length})</h4>
          <div className="row-gap">
            <input
              type="text"
              placeholder="Filter UID..."
              value={uidFilter}
              onChange={(e) => setUidFilter(e.target.value)}
            />
            <input
              type="text"
              placeholder="Filter action..."
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
            />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void loadAll()}>
              Filter
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void handleExport('json')}>
              <Download size={13} />
              JSON
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void handleExport('csv')}>
              <Download size={13} />
              CSV
            </button>
          </div>
        </div>
        <div className="audit-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>UID</th>
                <th>Action</th>
                <th>Resource</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((entry) => (
                <tr key={entry.id}>
                  <td>{new Date(entry.createdAt).toLocaleTimeString()}</td>
                  <td><code>{entry.uid ?? 'anon'}</code></td>
                  <td><code>{entry.action}</code></td>
                  <td><code>{entry.resource}</code></td>
                  <td>{entry.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </>
      )}
    </div>
  );
}
