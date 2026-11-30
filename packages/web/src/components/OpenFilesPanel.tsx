import React from 'react';
import { FileCode2, Folder, RefreshCw } from 'lucide-react';
import type { WorkspaceFileEntryDto, WorkspaceFilePreviewDto } from '../types.js';

export interface OpenFilesPanelProps {
  workspaceRoot: string | null | undefined;
  entries: WorkspaceFileEntryDto[];
  selectedFile: WorkspaceFilePreviewDto | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSelectFile: (relPath: string) => void;
}

export const OpenFilesPanel: React.FC<OpenFilesPanelProps> = ({
  workspaceRoot,
  entries,
  selectedFile,
  loading,
  error,
  onRefresh,
  onSelectFile,
}) => {
  return (
    <div className="open-files-panel" data-testid="open-files-panel">
      <div className="open-files-header">
        <span className="open-files-root" title={workspaceRoot ?? 'No workspace'}>
          {workspaceRoot || 'No active workspace'}
        </span>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Refresh workspace files"
          data-testid="refresh-files-btn"
        >
          <RefreshCw size={12} />
          Refresh
        </button>
      </div>

      {error && <div className="err-text">{error}</div>}

      <div className="open-files-list">
        {entries.length === 0 ? (
          <div className="empty-sub">No files in workspace yet.</div>
        ) : (
          entries.map((entry) =>
            entry.type === 'dir' ? (
              <div key={entry.path} className="open-file-row is-dir">
                <Folder size={12} />
                <span>{entry.path}/</span>
              </div>
            ) : (
              <button
                key={entry.path}
                type="button"
                className={`open-file-row is-file ${selectedFile?.path === entry.path ? 'is-selected' : ''}`}
                onClick={() => onSelectFile(entry.path)}
                data-testid={`open-file-item-${entry.path}`}
              >
                <FileCode2 size={12} />
                <span>{entry.path}</span>
              </button>
            )
          )
        )}
      </div>

      {selectedFile && (
        <div className="open-file-preview" data-testid="open-file-preview">
          <div className="open-file-preview-head">
            <strong>{selectedFile.path}</strong>
            <span>{selectedFile.totalLines} lines{selectedFile.truncated ? ' (truncated)' : ''}</span>
          </div>
          <pre className="open-file-code">{selectedFile.content}</pre>
        </div>
      )}
    </div>
  );
};
