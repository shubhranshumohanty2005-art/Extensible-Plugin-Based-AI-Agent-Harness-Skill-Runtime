import React, { useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  Cpu,
  GitBranch,
  Layers,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import {
  buildDagFlow,
  NODE_TYPE_COLORS,
  type CollapsedChainNodeData,
  type DagStudioNodeData,
  type StudioFlowNode,
} from '../dag/layout.js';
import type { ModelRouteAnnotation } from '../state/sseReducer.js';
import type { DagNodeDto } from '../types.js';

function DagNodeCard({ data }: NodeProps) {
  const d = data as DagStudioNodeData;
  const { node, branchColor, preview, signals, highlighted, dimmed, selected } = d;
  const typeColor = NODE_TYPE_COLORS[node.type] ?? '#94a3b8';

  return (
    <div
      className={`dag-node dag-node-${node.type} ${selected ? 'is-selected' : ''} ${highlighted ? 'is-highlighted' : ''} ${dimmed ? 'is-dimmed' : ''}`}
      style={{ borderColor: selected ? branchColor : undefined, borderLeftColor: branchColor }}
      data-testid={`dag-node-${node.id}`}
    >
      <Handle type="target" position={Position.Top} className="dag-handle" />
      <div className="dag-node-head">
        <span className="dag-type-pill" style={{ backgroundColor: `${typeColor}22`, color: typeColor }}>
          {node.type}
        </span>
        <span className="dag-branch-pill" style={{ color: branchColor }}>
          {node.branchLabel}
        </span>
      </div>
      <div className="dag-node-preview">{preview || '(empty)'}</div>
      <div className="dag-node-foot">
        {node.provider && (
          <span
            className={`provider-badge provider-${node.provider}`}
            data-testid={`provider-badge-${node.provider}`}
          >
            <Cpu size={11} />
            {node.provider}
          </span>
        )}
        {node.latencyMs > 0 && <span className="metric-chip">{node.latencyMs}ms</span>}
        {(node.tokensIn > 0 || node.tokensOut > 0) && (
          <span className="metric-chip">{node.tokensIn + node.tokensOut} tok</span>
        )}
        {signals.injectionFlagged && (
          <span
            className="signal-badge signal-danger"
            title="Prompt-injection defense triggered"
            data-testid="node-injection-marker"
          >
            <ShieldAlert size={11} />
          </span>
        )}
        {signals.redactedCount > 0 && (
          <span
            className="signal-badge signal-warn"
            title="Secrets redacted"
            data-testid="node-redaction-marker"
          >
            <AlertTriangle size={11} />
          </span>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="dag-handle" />
    </div>
  );
}

function CollapsedChainCard({ data }: NodeProps) {
  const d = data as CollapsedChainNodeData;
  return (
    <div
      className="dag-node dag-node-collapsed"
      style={{ borderColor: d.branchColor }}
      title="Click to expand collapsed nodes"
      data-testid={`collapsed-chain-${d.groupId}`}
    >
      <Handle type="target" position={Position.Top} className="dag-handle" />
      <div className="collapsed-inner">
        <Layers size={14} />
        <span>+{d.hiddenCount} steps hidden (click to expand)</span>
      </div>
      <Handle type="source" position={Position.Bottom} className="dag-handle" />
    </div>
  );
}

const NODE_TYPES = {
  dagNode: DagNodeCard,
  collapsedChain: CollapsedChainCard,
};

export interface DagCanvasProps {
  nodes: DagNodeDto[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onRequestFork: (node: DagNodeDto) => void;
  branchFilter: string;
  onBranchFilterChange: (branch: string) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  scrubberIndex: number | null;
  onScrubberChange: (index: number | null) => void;
  onReplayStream: () => void;
  replaying: boolean;
  hasMore?: boolean;
  onLoadMore?: () => void;
  activeSkills: string[];
  tokensSaved: number;
  lastModelRoute: ModelRouteAnnotation | null;
}

export function DagCanvas({
  nodes,
  selectedNodeId,
  onSelectNode,
  onRequestFork,
  branchFilter,
  onBranchFilterChange,
  searchQuery,
  onSearchQueryChange,
  searchInputRef,
  scrubberIndex,
  onScrubberChange,
  onReplayStream,
  replaying,
  hasMore,
  onLoadMore,
  activeSkills,
  tokensSaved,
  lastModelRoute,
}: DagCanvasProps) {
  const [collapseLongChains, setCollapseLongChains] = useState(true);
  const [expandedChainIds, setExpandedChainIds] = useState<Set<string>>(() => new Set());
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    node: DagNodeDto;
  } | null>(null);

  const visibleCount = scrubberIndex !== null ? Math.max(0, scrubberIndex) : undefined;

  const flow = useMemo(
    () =>
      buildDagFlow(nodes, {
        branchFilter,
        searchQuery,
        selectedNodeId,
        visibleCount,
        collapseLongChains,
        expandedChainIds,
      }),
    [nodes, branchFilter, searchQuery, selectedNodeId, visibleCount, collapseLongChains, expandedChainIds]
  );

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<StudioFlowNode>(flow.nodes);
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState(flow.edges);

  useEffect(() => {
    setRfNodes((prev) => {
      const prevMeasured = new Map(prev.map((n) => [n.id, n.measured]));
      return flow.nodes.map((n) => {
        const measured = prevMeasured.get(n.id);
        return measured ? { ...n, measured } : n;
      });
    });
    setRfEdges(flow.edges);
  }, [flow.nodes, flow.edges, setRfNodes, setRfEdges]);

  const totalNodes = nodes.length;
  const activeScrubValue = scrubberIndex === null ? totalNodes : Math.min(scrubberIndex, totalNodes);

  return (
    <div className="canvas-shell" onClick={() => setContextMenu(null)}>
      <div className="canvas-toolbar">
        <div className="toolbar-group">
          <div className="search-box">
            <Search size={14} />
            <input
              ref={searchInputRef}
              type="search"
              placeholder="Search nodes (Ctrl+K)..."
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              aria-label="Search DAG nodes"
            />
          </div>

          <label className="inline-select">
            <GitBranch size={14} />
            <select
              value={branchFilter}
              onChange={(e) => onBranchFilterChange(e.target.value)}
              aria-label="Filter by branch"
            >
              <option value="ALL">All branches ({flow.branchNames.length})</option>
              {flow.branchNames.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className={`btn btn-sm ${collapseLongChains ? 'btn-accent-soft' : 'btn-ghost'}`}
            onClick={() => setCollapseLongChains((v) => !v)}
            data-testid="auto-collapse-btn"
          >
            <Layers size={13} />
            {collapseLongChains ? 'Auto-Collapse On' : 'Auto-Collapse Off'}
          </button>

          {hasMore && onLoadMore && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={onLoadMore}>
              Load more nodes
            </button>
          )}
        </div>

        <div className="toolbar-group scrubber-bar">
          <button
            type="button"
            className="btn-icon"
            title="Step back (Left Arrow)"
            aria-label="Step timeline back"
            onClick={() => onScrubberChange(Math.max(1, activeScrubValue - 1))}
            disabled={totalNodes === 0}
          >
            <SkipBack size={14} />
          </button>
          <input
            type="range"
            min={totalNodes > 0 ? 1 : 0}
            max={totalNodes}
            value={activeScrubValue}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value, 10);
              onScrubberChange(val >= totalNodes ? null : val);
            }}
            disabled={totalNodes === 0}
            aria-label="Timeline scrubber"
          />
          <span className="scrubber-label" data-testid="scrubber-label">
            {activeScrubValue}/{totalNodes}
          </span>
          <button
            type="button"
            className="btn-icon"
            title="Step forward (Right Arrow)"
            aria-label="Step timeline forward"
            onClick={() => {
              const next = activeScrubValue + 1;
              onScrubberChange(next >= totalNodes ? null : next);
            }}
            disabled={totalNodes === 0 || scrubberIndex === null}
          >
            <SkipForward size={14} />
          </button>
          {scrubberIndex !== null && (
            <button
              type="button"
              className="btn-icon"
              title="Reset timeline"
              onClick={() => onScrubberChange(null)}
            >
              <RotateCcw size={14} />
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onReplayStream}
            disabled={totalNodes === 0 || replaying}
          >
            <Play size={12} />
            {replaying ? 'Replaying...' : 'Replay SSE'}
          </button>
        </div>
      </div>

      {(activeSkills.length > 0 || lastModelRoute) && (
        <div className="canvas-annotations">
          {activeSkills.length > 0 && (
            <span className="annotation-pill annotation-skill">
              <Sparkles size={12} />
              Skills: {activeSkills.join(', ')}
              {tokensSaved > 0 ? ` (${tokensSaved} tok saved)` : ''}
            </span>
          )}
          {lastModelRoute && (
            <span className="annotation-pill annotation-route">
              <Cpu size={12} />
              Routed: {lastModelRoute.provider} ({lastModelRoute.model}) — {lastModelRoute.reason}
              {lastModelRoute.fallbackFrom ? ` [fallback from ${lastModelRoute.fallbackFrom}]` : ''}
            </span>
          )}
        </div>
      )}

      <div className="reactflow-wrap">
        {nodes.length === 0 ? (
          <div className="empty-canvas">
            <GitBranch size={32} />
            <h4>No DAG nodes yet</h4>
            <p>Select or create a session, then send a prompt in the bottom dock to stream nodes here in real time.</p>
          </div>
        ) : (
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeTypes={NODE_TYPES}
            fitView
            onNodeClick={(_ev, flowNode) => {
              const d = flowNode.data as DagStudioNodeData | CollapsedChainNodeData;
              if (d.kind === 'collapsed_chain') {
                setExpandedChainIds((prev) => {
                  const next = new Set(prev);
                  next.add(d.groupId);
                  return next;
                });
                return;
              }
              onSelectNode(d.node.id);
            }}
            onNodeContextMenu={(ev, flowNode) => {
              ev.preventDefault();
              const d = flowNode.data as DagStudioNodeData | CollapsedChainNodeData;
              if (d.kind === 'dag_node') {
                onSelectNode(d.node.id);
                setContextMenu({
                  x: ev.clientX,
                  y: ev.clientY,
                  node: d.node,
                });
              }
            }}
          >
            <MiniMap zoomable pannable ariaLabel="DAG minimap" />
            <Controls />
            <Background gap={18} size={1} />
          </ReactFlow>
        )}
      </div>

      {contextMenu && (
        <div
          className="context-menu"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRequestFork(contextMenu.node);
              setContextMenu(null);
            }}
          >
            <GitBranch size={13} />
            Fork from here
          </button>
        </div>
      )}
    </div>
  );
}
