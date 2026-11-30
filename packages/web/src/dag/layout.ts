import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import type { DagNodeDto, DagNodeType } from '../types.js';

export const BRANCH_PALETTE = [
  '#38bdf8', // main - sky
  '#34d399', // fork 1 - emerald
  '#fbbf24', // fork 2 - amber
  '#a78bfa', // fork 3 - violet
  '#f472b6', // fork 4 - pink
  '#fb7185', // fork 5 - rose
];

export function getBranchColor(branchLabel: string, branchOrder: string[]): string {
  if (branchLabel === 'main') return BRANCH_PALETTE[0]!;
  const idx = branchOrder.indexOf(branchLabel);
  const safeIdx = idx >= 0 ? idx : Math.abs(branchLabel.split('').reduce((a, c) => a + c.charCodeAt(0), 0));
  return BRANCH_PALETTE[(safeIdx % (BRANCH_PALETTE.length - 1)) + 1]!;
}

export interface NodeSecuritySignals {
  injectionFlagged: boolean;
  redactedCount: number;
}

export function detectSecuritySignals(node: DagNodeDto): NodeSecuritySignals {
  const raw = JSON.stringify(node.payload);
  const injectionFlagged =
    raw.includes('[PROMPT_INJECTION_FLAGGED]') ||
    raw.includes('[STRIPPED_TOKEN:') ||
    raw.includes('PROMPT_INJECTION_TAINT') ||
    raw.includes('Prompt-injection defense');
  const redactedMatches = raw.match(/\[REDACTED\]/g);
  return {
    injectionFlagged,
    redactedCount: redactedMatches ? redactedMatches.length : 0,
  };
}

export function summarizeNodePayload(node: DagNodeDto): string {
  const p = node.payload;
  if (node.type === 'user' || node.type === 'system' || node.type === 'model') {
    const content = typeof p.content === 'string' ? p.content.trim() : '';
    if (content) return content.slice(0, 72);
    if (Array.isArray(p.toolCalls) && p.toolCalls.length > 0) {
      return `Calls: ${p.toolCalls.map((c) => (c as { name?: string }).name ?? 'tool').join(', ')}`;
    }
  }
  if (node.type === 'tool_call') {
    return `${String(p.name ?? 'tool')}(${JSON.stringify(p.arguments ?? {}).slice(0, 44)})`;
  }
  if (node.type === 'tool_result') {
    if (p.error !== undefined) return `Error: ${String(p.error).slice(0, 56)}`;
    const txt = typeof p.result === 'string' ? p.result : JSON.stringify(p.result ?? '');
    return `${String(p.name ?? 'result')}: ${txt.slice(0, 52)}`;
  }
  if (node.type === 'snapshot') {
    return `Forked -> ${node.branchLabel}`;
  }
  return JSON.stringify(p).slice(0, 64);
}

export interface DagStudioNodeData extends Record<string, unknown> {
  kind: 'dag_node';
  node: DagNodeDto;
  branchColor: string;
  preview: string;
  signals: NodeSecuritySignals;
  highlighted: boolean;
  dimmed: boolean;
  selected: boolean;
}

export interface CollapsedChainNodeData extends Record<string, unknown> {
  kind: 'collapsed_chain';
  groupId: string;
  branchLabel: string;
  branchColor: string;
  hiddenNodeIds: string[];
  hiddenCount: number;
}

export type StudioFlowNode = Node<DagStudioNodeData | CollapsedChainNodeData>;

export interface BuildDagFlowOptions {
  branchFilter?: string;
  searchQuery?: string;
  selectedNodeId?: string | null;
  visibleCount?: number;
  collapseLongChains?: boolean;
  expandedChainIds?: Set<string>;
}

const NODE_WIDTH = 256;
const NODE_HEIGHT = 104;
const COLLAPSED_HEIGHT = 56;

export function buildDagFlow(
  allNodes: DagNodeDto[],
  options: BuildDagFlowOptions = {}
): { nodes: StudioFlowNode[]; edges: Edge[]; branchNames: string[] } {
  const sliced =
    options.visibleCount !== undefined && options.visibleCount >= 0
      ? allNodes.slice(0, options.visibleCount)
      : allNodes;

  const branchNames = Array.from(new Set(allNodes.map((n) => n.branchLabel)));
  const filtered =
    options.branchFilter && options.branchFilter !== 'ALL'
      ? sliced.filter((n) => n.branchLabel === options.branchFilter)
      : sliced;

  const byId = new Map(filtered.map((n) => [n.id, n]));
  const childrenMap = new Map<string, string[]>();
  for (const n of filtered) {
    if (n.parentId && byId.has(n.parentId)) {
      const list = childrenMap.get(n.parentId) ?? [];
      list.push(n.id);
      childrenMap.set(n.parentId, list);
    }
  }

  // Collapse linear chains of >= 4 same-branch nodes when requested
  const hiddenIds = new Set<string>();
  const collapsedSpecs: Array<{
    groupId: string;
    afterId: string;
    beforeId: string;
    hiddenNodeIds: string[];
    branchLabel: string;
  }> = [];

  if (options.collapseLongChains) {
    const visitedInChain = new Set<string>();
    for (const start of filtered) {
      if (visitedInChain.has(start.id)) continue;
      const chain: DagNodeDto[] = [start];
      let cursor = start;
      while (true) {
        const kids = childrenMap.get(cursor.id) ?? [];
        if (kids.length !== 1) break;
        const nextNode = byId.get(kids[0]!);
        if (!nextNode || nextNode.branchLabel !== start.branchLabel) break;
        const nextKids = childrenMap.get(nextNode.id) ?? [];
        chain.push(nextNode);
        cursor = nextNode;
        if (nextKids.length !== 1) break;
      }

      if (chain.length >= 4) {
        const middle = chain.slice(1, -1);
        const first = chain[0]!;
        const last = chain[chain.length - 1]!;
        const groupId = `collapsed:${first.id}:${last.id}`;
        const containsSelected = middle.some((m) => m.id === options.selectedNodeId);

        for (const n of chain) visitedInChain.add(n.id);
        if (!containsSelected && !options.expandedChainIds?.has(groupId)) {
          for (const m of middle) hiddenIds.add(m.id);
          collapsedSpecs.push({
            groupId,
            afterId: first.id,
            beforeId: last.id,
            hiddenNodeIds: middle.map((m) => m.id),
            branchLabel: start.branchLabel,
          });
        }
      }
    }
  }

  const query = options.searchQuery?.trim().toLowerCase() ?? '';
  const dagreGraph = new dagre.graphlib.Graph();
  dagreGraph.setDefaultEdgeLabel(() => ({}));
  dagreGraph.setGraph({ rankdir: 'TB', nodesep: 42, ranksep: 60 });

  const flowNodes: StudioFlowNode[] = [];
  const flowEdges: Edge[] = [];

  for (const node of filtered) {
    if (hiddenIds.has(node.id)) continue;
    const branchColor = getBranchColor(node.branchLabel, branchNames);
    const haystack = `${node.id} ${node.type} ${node.branchLabel} ${node.provider ?? ''} ${node.model ?? ''} ${JSON.stringify(node.payload)}`.toLowerCase();
    const highlighted = Boolean(query && haystack.includes(query));
    const dimmed = Boolean(query && !highlighted);

    dagreGraph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
    flowNodes.push({
      id: node.id,
      type: 'dagNode',
      position: { x: 0, y: 0 },
      data: {
        kind: 'dag_node',
        node,
        branchColor,
        preview: summarizeNodePayload(node),
        signals: detectSecuritySignals(node),
        highlighted,
        dimmed,
        selected: node.id === options.selectedNodeId,
      },
    });

    if (node.parentId && byId.has(node.parentId) && !hiddenIds.has(node.parentId)) {
      dagreGraph.setEdge(node.parentId, node.id);
      flowEdges.push({
        id: `edge-${node.parentId}-${node.id}`,
        source: node.parentId,
        target: node.id,
        animated: node.type === 'tool_call',
        style: { stroke: branchColor, strokeWidth: 2 },
        label: node.type === 'snapshot' ? node.branchLabel : undefined,
      });
    }
  }

  for (const spec of collapsedSpecs) {
    const branchColor = getBranchColor(spec.branchLabel, branchNames);
    dagreGraph.setNode(spec.groupId, { width: NODE_WIDTH, height: COLLAPSED_HEIGHT });
    flowNodes.push({
      id: spec.groupId,
      type: 'collapsedChain',
      position: { x: 0, y: 0 },
      data: {
        kind: 'collapsed_chain',
        groupId: spec.groupId,
        branchLabel: spec.branchLabel,
        branchColor,
        hiddenNodeIds: spec.hiddenNodeIds,
        hiddenCount: spec.hiddenNodeIds.length,
      },
    });

    dagreGraph.setEdge(spec.afterId, spec.groupId);
    dagreGraph.setEdge(spec.groupId, spec.beforeId);
    flowEdges.push(
      {
        id: `edge-${spec.afterId}-${spec.groupId}`,
        source: spec.afterId,
        target: spec.groupId,
        style: { stroke: branchColor, strokeWidth: 2, strokeDasharray: '5 4' },
      },
      {
        id: `edge-${spec.groupId}-${spec.beforeId}`,
        source: spec.groupId,
        target: spec.beforeId,
        style: { stroke: branchColor, strokeWidth: 2, strokeDasharray: '5 4' },
      }
    );
  }

  dagre.layout(dagreGraph);

  for (const fn of flowNodes) {
    const pos = dagreGraph.node(fn.id);
    if (pos) {
      const h = fn.type === 'collapsedChain' ? COLLAPSED_HEIGHT : NODE_HEIGHT;
      fn.position = {
        x: pos.x - NODE_WIDTH / 2,
        y: pos.y - h / 2,
      };
    }
  }

  return { nodes: flowNodes, edges: flowEdges, branchNames };
}

export const NODE_TYPE_COLORS: Record<DagNodeType, string> = {
  user: '#38bdf8',
  model: '#a78bfa',
  tool_call: '#fbbf24',
  tool_result: '#34d399',
  system: '#94a3b8',
  snapshot: '#f472b6',
};
