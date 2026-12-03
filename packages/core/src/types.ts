import type { UserRole } from '@agent-harness/store';
import type { PermissionManifest, ToolRiskLevel } from '@agent-harness/sandbox';
import type { z } from 'zod';

export type AgentState =
  | 'IDLE'
  | 'THINKING'
  | 'AWAITING_TOOL'
  | 'AWAITING_APPROVAL'
  | 'STALLED'
  | 'CANCELLED'
  | 'DONE'
  | 'ERROR';

export interface RunActor {
  uid: string;
  email: string | null;
  role: UserRole;
  via: 'firebase' | 'api_key' | 'dev_bypass';
}

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCallRequest[];
  toolCallId?: string;
  name?: string;
}

export interface JsonSchemaProperty {
  type?: string;
  description?: string;
  enum?: unknown[];
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  [key: string]: unknown;
}

export interface JsonSchemaObject {
  type: 'object';
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
}

export interface ToolExecutionContext {
  sessionId: string;
  runId: string;
  actor: RunActor;
  workspaceRoot: string;
  signal: AbortSignal;
}

export interface RegisteredTool {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
  zodSchema?: z.ZodType<Record<string, unknown>>;
  riskLevel: ToolRiskLevel;
  pluginName: string;
  permissions: PermissionManifest;
  execute: (args: Record<string, unknown>, ctx: ToolExecutionContext) => Promise<unknown>;
}

export type ModelChunk =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_delta'; index: number; id?: string; name?: string; argumentsDelta?: string }
  | { type: 'usage'; tokensIn: number; tokensOut: number }
  | { type: 'finish'; reason: string };

export interface ModelChatOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface DiscoveredModelInfo {
  id: string;
  contextWindow?: number;
  ownedBy?: string;
  created?: number;
}

export interface ModelProvider {
  readonly name: string;
  readonly label?: string;
  readonly roles?: string[];
  readonly models?: string[];
  defaultModel: string;
  enabled?: boolean;
  isConfigured(): boolean;
  listModels?: (options?: { timeoutMs?: number }) => Promise<string[]>;
  listModelCatalog?: (options?: { timeoutMs?: number }) => Promise<DiscoveredModelInfo[]>;
  setDefaultModel?: (model: string) => void;
  setEnabled?: (enabled: boolean) => void;
  chat(
    messages: ChatMessage[],
    tools: McpToolDefinition[],
    options?: ModelChatOptions
  ): AsyncIterable<ModelChunk>;
}

export type HookName =
  | 'onSessionStart'
  | 'beforeModelCall'
  | 'afterModelCall'
  | 'beforeToolExecute'
  | 'afterToolExecute'
  | 'onError'
  | 'onSessionEnd';

export type HookResult = void | { block: true; reason: string } | { block?: false };

export interface HookPayloads {
  onSessionStart: {
    sessionId: string;
    runId: string;
    actor: RunActor;
    prompt: string;
    systemPrompt: string;
  };
  beforeModelCall: {
    sessionId: string;
    runId: string;
    step: number;
    actor: RunActor;
    messages: ChatMessage[];
    tools: McpToolDefinition[];
  };
  afterModelCall: {
    sessionId: string;
    runId: string;
    step: number;
    actor: RunActor;
    provider: string;
    model: string;
    text: string;
    toolCalls: ToolCallRequest[];
    tokensIn: number;
    tokensOut: number;
    latencyMs: number;
  };
  beforeToolExecute: {
    sessionId: string;
    runId: string;
    step: number;
    actor: RunActor;
    callId: string;
    toolName: string;
    pluginName: string;
    riskLevel: ToolRiskLevel;
    permissions: PermissionManifest;
    args: Record<string, unknown>;
    workspaceRoot?: string;
    requiresApproval: boolean;
    approvalReason?: string;
    previewDiff?: string;
    taintedByUntrustedOutput?: boolean;
    taintReason?: string;
    taintApproved?: boolean;
  };
  afterToolExecute: {
    sessionId: string;
    runId: string;
    step: number;
    actor: RunActor;
    callId: string;
    toolName: string;
    args: Record<string, unknown>;
    result: unknown;
    error?: string;
  };
  onError: {
    sessionId: string;
    runId: string;
    actor: RunActor;
    error: Error;
  };
  onSessionEnd: {
    sessionId: string;
    runId: string;
    actor: RunActor;
    finalText: string;
    steps: number;
    totalTokens: number;
    state: AgentState;
  };
}

export type HookHandler<K extends HookName> = (
  payload: HookPayloads[K]
) => Promise<HookResult> | HookResult;

export type RuntimeEvent =
  | { type: 'session_start'; sessionId: string; runId: string; timestamp: number; actorUid: string }
  | { type: 'state_change'; sessionId: string; runId: string; timestamp: number; state: AgentState; step: number }
  | {
      type: 'model_routed';
      sessionId: string;
      runId: string;
      timestamp: number;
      provider: string;
      model: string;
      reason: string;
      fallbackFrom?: string;
    }
  | { type: 'text_delta'; sessionId: string; runId: string; timestamp: number; text: string }
  | {
      type: 'tool_call';
      sessionId: string;
      runId: string;
      timestamp: number;
      callId: string;
      name: string;
      args: Record<string, unknown>;
    }
  | {
      type: 'tool_result';
      sessionId: string;
      runId: string;
      timestamp: number;
      callId: string;
      name: string;
      result?: unknown;
      error?: string;
    }
  | {
      type: 'approval_required';
      sessionId: string;
      runId: string;
      timestamp: number;
      callId: string;
      toolName: string;
      args: Record<string, unknown>;
      reason: string;
      previewDiff?: string;
    }
  | {
      type: 'approval_resolved';
      sessionId: string;
      runId: string;
      timestamp: number;
      callId: string;
      approved: boolean;
      approvedBy: string;
    }
  | {
      type: 'loop_detected';
      sessionId: string;
      runId: string;
      timestamp: number;
      reason: string;
      step: number;
      toolName?: string;
    }
  | {
      type: 'budget_update';
      sessionId: string;
      runId: string;
      timestamp: number;
      totalTokens: number;
      runTokenBudget: number;
      ratio: number;
      warning?: string;
    }
  | {
      type: 'cancelled';
      sessionId: string;
      runId: string;
      timestamp: number;
      reason: string;
      step: number;
      headNodeId: string | null;
      partialText?: string;
    }
  | {
      type: 'skill_loaded';
      sessionId: string;
      runId: string;
      timestamp: number;
      skills: string[];
      tokensSaved: number;
      activeBodyTokens: number;
    }
  | {
      type: 'skill_evicted';
      sessionId: string;
      runId: string;
      timestamp: number;
      skills: string[];
      reason: string;
      tokensFreed: number;
    }
  | {
      type: 'hook_blocked';
      sessionId: string;
      runId: string;
      timestamp: number;
      hook: HookName;
      reason: string;
    }
  | { type: 'error'; sessionId: string; runId: string; timestamp: number; message: string }
  | {
      type: 'done';
      sessionId: string;
      runId: string;
      timestamp: number;
      headNodeId: string | null;
      finalText: string;
      steps: number;
      totalTokens: number;
    };
