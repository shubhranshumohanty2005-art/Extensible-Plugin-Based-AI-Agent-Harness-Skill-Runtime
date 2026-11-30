import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Shield } from 'lucide-react';
import {
  downloadAdminAuditExport,
  fetchAdminAudit,
  fetchAdminUsers,
  fetchPlugins,
  fetchProviders,
  fetchSkills,
  reloadPlugin,
  updateAdminUser,
} from '../api.js';
import type {
  AdminUserDto,
  AuditEntryDto,
  PluginInfoDto,
  ProviderStatusDto,
  SkillInfoDto,
  UserRole,
} from '../types.js';

export interface AdminPanelProps {
  baseUrl: string;
  token?: string;
  role: UserRole;
}

export function AdminPanel({ baseUrl, token, role }: AdminPanelProps) {
  const [users, setUsers] = useState<AdminUserDto[]>([]);
  const [audit, setAudit] = useState<AuditEntryDto[]>([]);
  const [plugins, setPlugins] = useState<PluginInfoDto[]>([]);
  const [skills, setSkills] = useState<SkillInfoDto[]>([]);
  const [providers, setProviders] = useState<ProviderStatusDto[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [uidFilter, setUidFilter] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadAll = async () => {
    if (role !== 'admin') return;
    try {
      const [u, a, pl, sk, pr] = await Promise.all([
        fetchAdminUsers(baseUrl, token),
        fetchAdminAudit(baseUrl, token, {
          uid: uidFilter.trim() || undefined,
          action: actionFilter.trim() || undefined,
          limit: 100,
        }),
        fetchPlugins(baseUrl, token),
        fetchSkills(baseUrl, token),
        fetchProviders(baseUrl, token),
      ]);
      setUsers(u);
      setAudit(a);
      setPlugins(pl);
      setSkills(sk);
      setProviders(pr);
      setStatusMsg(null);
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

  return (
    <div className="admin-panel" data-testid="admin-panel">
      <div className="panel-subhead">
        <h3>Admin Governance &amp; Telemetry</h3>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void loadAll()}>
          <RefreshCw size={13} />
          Refresh All
        </button>
      </div>

      {statusMsg && <div className="alert-chip alert-danger">{statusMsg}</div>}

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
              <strong>Model Providers</strong>
              <ul className="compact-list">
                {providers.map((p) => (
                  <li key={p.name}>
                    <code>{p.name}</code> ({p.model}) — {p.configured ? 'configured' : 'unconfigured'}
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
    </div>
  );
}
