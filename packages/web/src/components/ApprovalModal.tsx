import React from 'react';
import { ShieldAlert } from 'lucide-react';
import type { PendingApprovalState } from '../state/sseReducer.js';

export interface ApprovalModalProps {
  approval: PendingApprovalState | null;
  onDecision: (callId: string, approve: boolean) => Promise<void> | void;
}

export function ApprovalModal({ approval, onDecision }: ApprovalModalProps) {
  if (!approval) return null;

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal-card modal-approval"
        role="dialog"
        aria-modal="true"
        aria-labelledby="approval-modal-title"
        data-testid="approval-modal"
      >
        <div className="modal-head">
          <h3 id="approval-modal-title">
            <ShieldAlert size={18} />
            High-Risk Tool Approval Required
          </h3>
          <span className="badge badge-danger">RISK: HIGH</span>
        </div>

        {approval.isTaintWarning && (
          <div className="alert-chip alert-danger" role="alert">
            <ShieldAlert size={15} />
            <span>
              <strong>Prompt-Injection Taint Warning:</strong> Arguments originated verbatim from untrusted tool output.
            </span>
          </div>
        )}

        <div className="stack">
          <div>
            <strong>Tool:</strong> <code data-testid="approval-tool-name">{approval.toolName}</code>
          </div>
          <div>
            <strong>Reason:</strong> <span>{approval.reason}</span>
          </div>
          <div>
            <strong>Arguments:</strong>
            <pre className="json-view">{JSON.stringify(approval.args, null, 2)}</pre>
          </div>
          {approval.previewDiff && (
            <div>
              <strong>Diff Preview:</strong>
              <pre className="diff-preview" data-testid="approval-diff-preview">
                {approval.previewDiff}
              </pre>
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => void onDecision(approval.callId, false)}
            data-testid="approval-deny-btn"
          >
            Deny
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void onDecision(approval.callId, true)}
            data-testid="approval-approve-btn"
          >
            Approve Execution
          </button>
        </div>
      </div>
    </div>
  );
}
