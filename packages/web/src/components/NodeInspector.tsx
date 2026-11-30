import React from 'react';
import { AlertTriangle, GitBranch, ShieldAlert } from 'lucide-react';
import { detectSecuritySignals } from '../dag/layout.js';
import type { DagNodeDto } from '../types.js';

export interface NodeInspectorProps {
  node: DagNodeDto | null;
  allNodes: DagNodeDto[];
  onSelectNode: (nodeId: string) => void;
  onRequestFork: (node: DagNodeDto) => void;
}

export function NodeInspector({
  node,
  allNodes,
  onSelectNode,
  onRequestFork,
}: NodeInspectorProps) {
  if (!node) {
    return (
      <div className="inspector-empty">
        <p>Click any node on the DAG canvas to inspect its payload, lineage, metrics, and security markers.</p>
      </div>
    );
  }

  const byId = new Map(allNodes.map((n) => [n.id, n]));
  const parentChain: DagNodeDto[] = [];
  let cursor: DagNodeDto | undefined = node;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    parentChain.push(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  parentChain.reverse();

  const signals = detectSecuritySignals(node);

  return (
    <div className="inspector-body" data-testid="node-inspector">
      <div className="inspector-header">
        <div>
          <span className="dag-type-pill">{node.type}</span>
          <span className="inspector-id">{node.id.slice(0, 12)}</span>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => onRequestFork(node)}
        >
          <GitBranch size={13} />
          Fork from here
        </button>
      </div>

      {(signals.injectionFlagged || signals.redactedCount > 0) && (
        <div className="inspector-alerts">
          {signals.injectionFlagged && (
            <div className="alert-chip alert-danger" data-testid="inspector-injection-alert">
              <ShieldAlert size={14} />
              Prompt-injection guard flagged or stripped content in this node
            </div>
          )}
          {signals.redactedCount > 0 && (
            <div className="alert-chip alert-warn" data-testid="inspector-redaction-alert">
              <AlertTriangle size={14} />
              {signals.redactedCount} secret redaction marker(s) (`[REDACTED]`)
            </div>
          )}
        </div>
      )}

      <div className="metrics-grid">
        <div className="metric-card">
          <span>Branch</span>
          <strong>{node.branchLabel}</strong>
        </div>
        <div className="metric-card">
          <span>Provider</span>
          <strong>{node.provider ?? '—'}</strong>
        </div>
        <div className="metric-card">
          <span>Model</span>
          <strong>{node.model ?? '—'}</strong>
        </div>
        <div className="metric-card">
          <span>Latency</span>
          <strong>{node.latencyMs} ms</strong>
        </div>
        <div className="metric-card">
          <span>Tokens In</span>
          <strong>{node.tokensIn}</strong>
        </div>
        <div className="metric-card">
          <span>Tokens Out</span>
          <strong>{node.tokensOut}</strong>
        </div>
      </div>

      <div className="inspector-section">
        <h4>Parent Path ({parentChain.length} steps)</h4>
        <div className="breadcrumb-list">
          {parentChain.map((step, i) => (
            <React.Fragment key={step.id}>
              {i > 0 && <span className="crumb-sep">→</span>}
              <button
                type="button"
                className={`crumb-btn ${step.id === node.id ? 'is-active' : ''}`}
                onClick={() => onSelectNode(step.id)}
              >
                {step.type}:{step.id.slice(0, 6)}
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      <div className="inspector-section">
        <h4>Payload</h4>
        <pre className="json-view">{JSON.stringify(node.payload, null, 2)}</pre>
      </div>
    </div>
  );
}
