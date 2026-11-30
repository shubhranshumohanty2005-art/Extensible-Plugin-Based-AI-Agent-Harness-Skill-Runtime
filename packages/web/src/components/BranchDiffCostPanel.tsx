import React from 'react';
import type { BranchDiffDto, BranchInfoDto, SessionCostReportDto } from '../types.js';

export interface BranchDiffCostPanelProps {
  branches: BranchInfoDto[];
  branchA: string;
  branchB: string;
  onChangeBranchA: (b: string) => void;
  onChangeBranchB: (b: string) => void;
  diff: BranchDiffDto | null;
  costReport: SessionCostReportDto | null;
  onRefresh: () => void;
}

export function BranchDiffCostPanel({
  branches,
  branchA,
  branchB,
  onChangeBranchA,
  onChangeBranchB,
  diff,
  costReport,
  onRefresh,
}: BranchDiffCostPanelProps) {
  const providers = costReport ? Object.entries(costReport.byProvider) : [];
  const maxLatency = Math.max(1, ...providers.map(([, p]) => p.avgLatencyMs));
  const maxTokens = Math.max(1, ...providers.map(([, p]) => p.totalTokens));

  return (
    <div className="diff-cost-panel" data-testid="branch-diff-cost">
      <div className="panel-subhead">
        <h4>Branch Comparison &amp; Provider Cost Report</h4>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onRefresh}>
          Refresh
        </button>
      </div>

      {costReport && (
        <div className="cost-section">
          <div className="metrics-grid">
            <div className="metric-card">
              <span>Total Calls</span>
              <strong>{costReport.totals.calls}</strong>
            </div>
            <div className="metric-card">
              <span>Total Tokens</span>
              <strong>{costReport.totals.totalTokens}</strong>
            </div>
            <div className="metric-card">
              <span>Est. Cost</span>
              <strong>${costReport.totals.estimatedCostUsd.toFixed(6)}</strong>
            </div>
          </div>

          {providers.length > 0 && (
            <div className="chart-card">
              <h5>Groq vs NIM Latency &amp; Token Chart</h5>
              <svg
                viewBox={`0 0 360 ${Math.max(80, providers.length * 52 + 12)}`}
                className="comparison-svg"
                role="img"
                aria-label="Provider latency and token comparison chart"
              >
                {providers.map(([name, stats], idx) => {
                  const y = idx * 50 + 10;
                  const latWidth = Math.max(8, Math.round((stats.avgLatencyMs / maxLatency) * 180));
                  const tokWidth = Math.max(8, Math.round((stats.totalTokens / maxTokens) * 180));
                  return (
                    <g key={name} transform={`translate(0, ${y})`}>
                      <text x="4" y="14" className="svg-label">
                        {name} (${stats.estimatedCostUsd.toFixed(5)})
                      </text>
                      <rect x="110" y="4" width={latWidth} height="12" rx="3" fill="#38bdf8" />
                      <text x={116 + latWidth} y="14" className="svg-val">
                        {stats.avgLatencyMs}ms
                      </text>
                      <rect x="110" y="21" width={tokWidth} height="12" rx="3" fill="#a78bfa" />
                      <text x={116 + tokWidth} y="31" className="svg-val">
                        {stats.totalTokens} tok
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}

          {costReport.byBranch.length > 0 && (
            <div className="branch-cost-table" data-testid="cost-branch-table">
              <h5>Cost per Branch</h5>
              <table>
                <thead>
                  <tr>
                    <th>Branch</th>
                    <th>Tokens</th>
                    <th>Latency</th>
                    <th>Est. USD</th>
                  </tr>
                </thead>
                <tbody>
                  {costReport.byBranch.map((b) => (
                    <tr key={b.branchLabel}>
                      <td><code>{b.branchLabel}</code></td>
                      <td>{b.totalTokens}</td>
                      <td>{b.totalLatencyMs}ms</td>
                      <td>${b.estimatedCostUsd.toFixed(6)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="diff-controls">
        <label className="field-inline">
          <span>Branch A</span>
          <select value={branchA} onChange={(e) => onChangeBranchA(e.target.value)}>
            {branches.map((b) => (
              <option key={b.branchLabel} value={b.branchLabel}>
                {b.branchLabel}
              </option>
            ))}
          </select>
        </label>
        <label className="field-inline">
          <span>Branch B</span>
          <select value={branchB} onChange={(e) => onChangeBranchB(e.target.value)}>
            {branches.map((b) => (
              <option key={b.branchLabel} value={b.branchLabel}>
                {b.branchLabel}
              </option>
            ))}
          </select>
        </label>
      </div>

      {diff ? (
        <div className="diff-columns" data-testid="branch-diff-columns">
          <div className="diff-col" data-testid="diff-branch-a">
            <h5>{diff.branchA} ({diff.branchAOnlyNodes.length} unique)</h5>
            <p className="muted-sm">
              Tokens: {diff.metricsA.tokensIn + diff.metricsA.tokensOut} | Latency: {diff.metricsA.totalLatencyMs}ms
            </p>
            <ul>
              {diff.branchAOnlyNodes.map((n) => (
                <li key={n.id}>
                  <code>{n.type}</code> {n.provider ? `[${n.provider}]` : ''} — {n.id.slice(0, 8)}
                </li>
              ))}
            </ul>
          </div>
          <div className="diff-col" data-testid="diff-branch-b">
            <h5>{diff.branchB} ({diff.branchBOnlyNodes.length} unique)</h5>
            <p className="muted-sm">
              Tokens: {diff.metricsB.tokensIn + diff.metricsB.tokensOut} | Latency: {diff.metricsB.totalLatencyMs}ms
            </p>
            <ul>
              {diff.branchBOnlyNodes.map((n) => (
                <li key={n.id}>
                  <code>{n.type}</code> {n.provider ? `[${n.provider}]` : ''} — {n.id.slice(0, 8)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="muted-sm">Create a branch fork to compare two branches side-by-side.</p>
      )}
    </div>
  );
}
