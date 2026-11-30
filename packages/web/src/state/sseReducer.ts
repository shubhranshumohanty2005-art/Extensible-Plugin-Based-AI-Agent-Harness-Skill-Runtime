import type { DagNodeDto, RuntimeEventDto } from '../types.js';

export interface PendingApprovalState {
  sessionId: string;
  callId: string;
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
  isTaintWarning: boolean;
}

export interface ModelRouteAnnotation {
  provider: string;
  model: string;
  reason: string;
  fallbackFrom?: string;
}

export interface StudioRunState {
  running: boolean;
  agentState: string;
  liveNodes: DagNodeDto[];
  lastLiveNodeId: string | null;
  streamingText: string;
  activeModelNodeId: string | null;
  activeSkills: string[];
  tokensSaved: number;
  lastModelRoute: ModelRouteAnnotation | null;
  pendingApproval: PendingApprovalState | null;
  events: RuntimeEventDto[];
  error: string | null;
}

export type SseReducerAction =
  | {
      type: 'RESET_RUN';
      sessionId: string;
      runId: string;
      prompt: string;
      branchLabel: string;
      parentNodeId: string | null;
    }
  | { type: 'SSE_EVENT'; event: RuntimeEventDto }
  | { type: 'CLEAR_APPROVAL' }
  | { type: 'FINALIZE_RUN' }
  | { type: 'CLEAR_LIVE' };

export const INITIAL_RUN_STATE: StudioRunState = {
  running: false,
  agentState: 'IDLE',
  liveNodes: [],
  lastLiveNodeId: null,
  streamingText: '',
  activeModelNodeId: null,
  activeSkills: [],
  tokensSaved: 0,
  lastModelRoute: null,
  pendingApproval: null,
  events: [],
  error: null,
};

export function sseReducer(state: StudioRunState, action: SseReducerAction): StudioRunState {
  if (action.type === 'CLEAR_APPROVAL') {
    return { ...state, pendingApproval: null };
  }
  if (action.type === 'FINALIZE_RUN') {
    return {
      ...state,
      running: false,
      liveNodes: [],
      lastLiveNodeId: null,
      activeModelNodeId: null,
      pendingApproval: null,
    };
  }
  if (action.type === 'CLEAR_LIVE') {
    return INITIAL_RUN_STATE;
  }
  if (action.type === 'RESET_RUN') {
    const userNode: DagNodeDto = {
      id: `live-user-${action.runId}`,
      sessionId: action.sessionId,
      parentId: action.parentNodeId,
      type: 'user',
      payload: { content: action.prompt },
      provider: null,
      model: null,
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: 0,
      actorUid: 'live',
      createdAt: Date.now(),
      branchLabel: action.branchLabel || 'main',
    };
    return {
      ...INITIAL_RUN_STATE,
      running: true,
      agentState: 'THINKING',
      liveNodes: [userNode],
      lastLiveNodeId: userNode.id,
    };
  }

  const ev = action.event;
  const events = [...state.events, ev].slice(-200);
  const branchLabel = state.liveNodes[0]?.branchLabel ?? 'main';

  switch (ev.type) {
    case 'session_start':
      return { ...state, running: true, error: null, events };

    case 'state_change':
      return { ...state, agentState: String(ev.state ?? state.agentState), events };

    case 'skill_loaded':
      return {
        ...state,
        activeSkills: Array.isArray(ev.skills) ? (ev.skills as string[]) : state.activeSkills,
        tokensSaved: typeof ev.tokensSaved === 'number' ? ev.tokensSaved : state.tokensSaved,
        events,
      };

    case 'skill_evicted': {
      const evicted = new Set(Array.isArray(ev.skills) ? (ev.skills as string[]) : []);
      return {
        ...state,
        activeSkills: state.activeSkills.filter((s) => !evicted.has(s)),
        events,
      };
    }

    case 'model_routed': {
      const route: ModelRouteAnnotation = {
        provider: String(ev.provider ?? ''),
        model: String(ev.model ?? ''),
        reason: String(ev.reason ?? ''),
        ...(typeof ev.fallbackFrom === 'string' ? { fallbackFrom: ev.fallbackFrom } : {}),
      };
      const modelId = `live-model-${ev.runId}-${state.liveNodes.length}`;
      const modelNode: DagNodeDto = {
        id: modelId,
        sessionId: ev.sessionId,
        parentId: state.lastLiveNodeId,
        type: 'model',
        payload: { content: '' },
        provider: route.provider,
        model: route.model,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: 0,
        actorUid: 'live',
        createdAt: ev.timestamp,
        branchLabel,
      };
      return {
        ...state,
        lastModelRoute: route,
        streamingText: '',
        activeModelNodeId: modelId,
        liveNodes: [...state.liveNodes, modelNode],
        lastLiveNodeId: modelId,
        events,
      };
    }

    case 'text_delta': {
      const delta = String(ev.text ?? '');
      const nextText = state.streamingText + delta;
      const updatedNodes = state.liveNodes.map((n) =>
        n.id === state.activeModelNodeId
          ? { ...n, payload: { ...n.payload, content: nextText } }
          : n
      );
      return {
        ...state,
        streamingText: nextText,
        liveNodes: updatedNodes,
        events,
      };
    }

    case 'tool_call': {
      const callId = String(ev.callId ?? ev.timestamp);
      const tcNode: DagNodeDto = {
        id: `live-tc-${callId}`,
        sessionId: ev.sessionId,
        parentId: state.lastLiveNodeId,
        type: 'tool_call',
        payload: {
          callId,
          name: ev.name,
          arguments: ev.args ?? {},
        },
        provider: null,
        model: null,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: 0,
        actorUid: 'live',
        createdAt: ev.timestamp,
        branchLabel,
      };
      return {
        ...state,
        liveNodes: [...state.liveNodes, tcNode],
        lastLiveNodeId: tcNode.id,
        events,
      };
    }

    case 'tool_result': {
      const callId = String(ev.callId ?? ev.timestamp);
      const trNode: DagNodeDto = {
        id: `live-tr-${callId}`,
        sessionId: ev.sessionId,
        parentId: state.lastLiveNodeId,
        type: 'tool_result',
        payload: {
          callId,
          name: ev.name,
          ...(ev.error !== undefined ? { error: ev.error } : { result: ev.result }),
        },
        provider: null,
        model: null,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: 0,
        actorUid: 'live',
        createdAt: ev.timestamp,
        branchLabel,
      };
      return {
        ...state,
        liveNodes: [...state.liveNodes, trNode],
        lastLiveNodeId: trNode.id,
        events,
      };
    }

    case 'approval_required': {
      const reason = String(ev.reason ?? 'High-risk tool execution requires approval');
      const isTaintWarning =
        reason.toLowerCase().includes('prompt-injection') || reason.toLowerCase().includes('taint');
      return {
        ...state,
        agentState: 'AWAITING_APPROVAL',
        pendingApproval: {
          sessionId: ev.sessionId,
          callId: String(ev.callId ?? ''),
          toolName: String(ev.toolName ?? 'unknown_tool'),
          args: (ev.args as Record<string, unknown>) ?? {},
          reason,
          isTaintWarning,
        },
        events,
      };
    }

    case 'approval_resolved':
      return { ...state, pendingApproval: null, events };

    case 'error':
      return {
        ...state,
        running: false,
        agentState: 'ERROR',
        pendingApproval: null,
        error: String(ev.message ?? 'Run failed'),
        events,
      };

    case 'done':
      return {
        ...state,
        running: false,
        agentState: 'DONE',
        pendingApproval: null,
        events,
      };

    default:
      return { ...state, events };
  }
}
