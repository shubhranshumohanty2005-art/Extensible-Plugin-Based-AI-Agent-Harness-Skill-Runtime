import React, { useState } from 'react';
import { GitBranch, X } from 'lucide-react';
import type { DagNodeDto, ForkOverridesDto } from '../types.js';

export interface ForkProviderOption {
  id: string;
  label: string;
  defaultModel?: string;
}

export interface ForkDialogProps {
  anchorNode: DagNodeDto | null;
  providers?: ForkProviderOption[];
  onClose: () => void;
  onSubmit: (nodeId: string, overrides: ForkOverridesDto) => Promise<void> | void;
}

export function ForkDialog({ anchorNode, providers = [], onClose, onSubmit }: ForkDialogProps) {
  const [branchLabel, setBranchLabel] = useState(() => `fork-${Math.random().toString(36).slice(2, 6)}`);
  const [prompt, setPrompt] = useState('');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!anchorNode) return null;

  const selectedProviderMeta = providers.find((p) => p.id === provider);
  const modelPlaceholder = selectedProviderMeta?.defaultModel || 'provider/model-id';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const skills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const overrides: ForkOverridesDto = {
        ...(branchLabel.trim() ? { branchLabel: branchLabel.trim() } : {}),
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        ...(provider ? { provider } : {}),
        ...(model.trim() ? { model: model.trim() } : {}),
        ...(skills.length > 0 ? { skills } : {}),
      };
      await onSubmit(anchorNode.id, overrides);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fork-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h3 id="fork-dialog-title">
            <GitBranch size={16} />
            Fork DAG Branch from {anchorNode.type}:{anchorNode.id.slice(0, 8)}
          </h3>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close fork dialog">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack">
          <label className="field">
            <span>Branch Label</span>
            <input
              type="text"
              value={branchLabel}
              onChange={(e) => setBranchLabel(e.target.value)}
              placeholder="nim-audit-branch"
              required
            />
          </label>

          <label className="field">
            <span>Override Prompt (optional)</span>
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Continue with an alternative prompt..."
            />
          </label>

          <div className="row-gap">
            <label className="field" style={{ flex: 1 }}>
              <span>Provider Override</span>
              <select value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="">Auto / Inherit</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Model Override (optional)</span>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={modelPlaceholder}
              />
            </label>
          </div>

          <label className="field">
            <span>Skills Override (comma-separated, optional)</span>
            <input
              type="text"
              value={skillsText}
              onChange={(e) => setSkillsText(e.target.value)}
              placeholder="security-audit, pr-review"
            />
          </label>

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Forking...' : 'Create Fork Branch'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
