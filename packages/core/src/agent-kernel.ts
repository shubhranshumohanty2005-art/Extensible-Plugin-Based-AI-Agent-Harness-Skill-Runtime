import { randomUUID } from 'node:crypto';
import type { HarnessStore } from '@agent-harness/store';
import {
  PolicyInterceptor,
  SecretRedactor,
  UntrustedTaintTracker,
  wrapUntrustedToolOutput,
} from '@agent-harness/sandbox';
import { SkillManager } from '@agent-harness/skills';
import { EventBus } from './event-bus.js';
import { repairToolCallJson } from './providers.js';
import { ModelRouter } from './router.js';
import { ToolRegistry } from './tool-registry.js';
import type { AgentState, ChatMessage, RunActor } from './types.js';

export interface AgentKernelConfig {
  maxSteps: number;
  runTokenBudget: number;
  dailyTokenBudget: number;
  workspaceRoot: string;
  blockTaintedHighRiskWithoutPreApproval?: boolean;
}

export interface AgentRunRequest {
  sessionId: string;
  runId?: string;
  prompt: string;
  actor: RunActor;
  workspaceRoot?: string;
  branchLabel?: string;
  parentNodeId?: string | null;
  preferredProvider?: string;
  preferredModel?: string;
  overrideSkills?: string[];
  signal?: AbortSignal;
}

export interface AgentRunResult {
  runId: string;
  sessionId: string;
  state: AgentState;
  headNodeId: string | null;
  finalText: string;
  steps: number;
  totalTokens: number;
  branchLabel: string;
}

interface PendingApproval {
  sessionId: string;
  callId: string;
  resolve: (approved: boolean, approvedBy: string) => void;
  reject: (err: Error) => void;
}

export class AgentKernel {
  readonly eventBus: EventBus;
  readonly registry: ToolRegistry;
  readonly router: ModelRouter;
  readonly store: HarnessStore;
  readonly policy: PolicyInterceptor;
  readonly skills: SkillManager;
  readonly redactor: SecretRedactor;
  readonly taintTracker: UntrustedTaintTracker;
  private config: AgentKernelConfig;
  private readonly pendingApprovals = new Map<string, PendingApproval>();

  constructor(options: {
    store: HarnessStore;
    router: ModelRouter;
    registry: ToolRegistry;
    eventBus: EventBus;
    policy: PolicyInterceptor;
    skills: SkillManager;
    redactor?: SecretRedactor;
    taintTracker?: UntrustedTaintTracker;
    config: AgentKernelConfig;
  }) {
    this.store = options.store;
    this.router = options.router;
    this.registry = options.registry;
    this.eventBus = options.eventBus;
    this.policy = options.policy;
    this.skills = options.skills;
    this.redactor = options.redactor ?? new SecretRedactor();
    this.taintTracker = options.taintTracker ?? new UntrustedTaintTracker();
    this.config = options.config;

    // Install PolicyInterceptor at priority 10 on beforeToolExecute
    this.eventBus.subscribeHook(
      'beforeToolExecute',
      (payload) => {
        const decision = this.policy.evaluate({
          toolName: payload.toolName,
          pluginName: payload.pluginName,
          riskLevel: payload.riskLevel,
          actor: payload.actor,
          permissions: payload.permissions,
          args: payload.args,
          workspaceRoot: payload.workspaceRoot,
        });

        if (!decision.allowed) {
          this.store.appendAuditLog({
            uid: payload.actor.uid,
            action: 'policy.block',
            resource: `tool:${payload.toolName}`,
            result: 'denied',
            details: { reason: decision.reason, plugin: payload.pluginName },
          });
          return { block: true, reason: decision.reason };
        }

        if (decision.requiresApproval) {
          payload.requiresApproval = true;
          payload.approvalReason = decision.reason;
        }
      },
      { priority: 10 }
    );

    // Priority 15 prompt-injection taint guard: blocks high-risk tool arguments copied verbatim
    // from untrusted tool outputs unless explicitly approved.
    this.eventBus.subscribeHook(
      'beforeToolExecute',
      (payload) => {
        if (payload.riskLevel !== 'high') return;
        const taint = this.taintTracker.checkArgs(payload.sessionId, payload.args);
        if (!taint.tainted) return;

        const reason = `Prompt-injection defense: argument '${taint.matchedArgKey ?? 'unknown'}' originated verbatim from untrusted tool output`;
        payload.taintedByUntrustedOutput = true;
        payload.taintReason = reason;

        this.store.appendAuditLog({
          uid: payload.actor.uid,
          action: 'policy.prompt_injection_taint',
          resource: `tool:${payload.toolName}`,
          result: payload.taintApproved ? 'allowed' : 'blocked_unless_approved',
          details: {
            argKey: taint.matchedArgKey,
            snippet: taint.matchedSnippet,
          },
        });

        if (payload.taintApproved === true) {
          return;
        }

        if (this.config.blockTaintedHighRiskWithoutPreApproval) {
          return { block: true, reason };
        }

        payload.requiresApproval = true;
        payload.approvalReason = `${reason} — explicit approval required`;
      },
      { priority: 15 }
    );
  }

  resolveApproval(
    sessionId: string,
    callId: string,
    approve: boolean,
    actor: RunActor
  ): boolean {
    const key = `${sessionId}:${callId}`;
    const pending = this.pendingApprovals.get(key);
    if (!pending) return false;

    const session = this.store.getSessionForActor(sessionId, actor.uid, actor.role);
    if (!session) return false;

    this.pendingApprovals.delete(key);
    this.store.appendAuditLog({
      uid: actor.uid,
      action: 'tool.approval',
      resource: `session:${sessionId}:call:${callId}`,
      result: approve ? 'approved' : 'rejected',
    });

    pending.resolve(approve, actor.uid);
    return true;
  }

  hasPendingApproval(sessionId: string, callId: string): boolean {
    return this.pendingApprovals.has(`${sessionId}:${callId}`);
  }

  updateConfig(patch: Partial<AgentKernelConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  getConfig(): AgentKernelConfig {
    return { ...this.config };
  }

  async run(request: AgentRunRequest): Promise<AgentRunResult> {
    const runId = request.runId ?? randomUUID();
    const { sessionId, actor, prompt } = request;

    if (actor.role === 'viewer') {
      throw new Error("Role 'viewer' is read-only and cannot run agents");
    }

    const session = this.store.getSessionForActor(sessionId, actor.uid, actor.role);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    const sessionWorkspace = request.workspaceRoot ?? session.workspaceRoot ?? this.config.workspaceRoot;

    const usedToday = this.store.getDailyTokens(actor.uid);
    if (usedToday >= this.config.dailyTokenBudget) {
      throw new Error(`Daily token budget exceeded (${usedToday}/${this.config.dailyTokenBudget})`);
    }

    const branchLabel = request.branchLabel || 'main';
    let headNodeId: string | null =
      request.parentNodeId !== undefined
        ? request.parentNodeId
        : this.store.getBranchHead(sessionId, branchLabel)?.id ?? session.headNodeId;

    let state: AgentState = 'IDLE';
    let steps = 0;
    let totalTokens = 0;
    let finalText = '';

    const setState = (next: AgentState, step: number) => {
      state = next;
      this.eventBus.emitEvent({
        type: 'state_change',
        sessionId,
        runId,
        timestamp: Date.now(),
        state: next,
        step,
      });
    };

    try {
      this.eventBus.emitEvent({
        type: 'session_start',
        sessionId,
        runId,
        timestamp: Date.now(),
        actorUid: actor.uid,
      });

      // Progressive skill matching and hydration (hybrid semantic + BM25 with automatic fallback)
      const skillOutcome =
        request.overrideSkills && request.overrideSkills.length > 0
          ? {
              report: this.skills.hydrate(request.overrideSkills, 0),
            }
          : await this.skills.matchAndHydrateAsync(prompt, 0, { limit: 2 });

      if (skillOutcome.report.newlyHydrated.length > 0) {
        this.eventBus.emitEvent({
          type: 'skill_loaded',
          sessionId,
          runId,
          timestamp: Date.now(),
          skills: skillOutcome.report.newlyHydrated.map((s) => s.metadata.name),
          tokensSaved: skillOutcome.report.tokensSaved,
          activeBodyTokens: skillOutcome.report.activeBodyTokens,
        });
      }

      const baseSystemPrompt = [
        'You are a careful, tool-using AI agent running inside a sandboxed runtime.',
        'Use only verified tool outputs and never invent file contents or execution results.',
        this.skills.renderSystemSkillContext(),
      ]
        .filter(Boolean)
        .join('\n\n');

      const startHookPayload = {
        sessionId,
        runId,
        actor,
        prompt,
        systemPrompt: baseSystemPrompt,
      };
      const startHook = await this.eventBus.runHook('onSessionStart', startHookPayload);
      if (startHook.blocked) {
        this.eventBus.emitEvent({
          type: 'hook_blocked',
          sessionId,
          runId,
          timestamp: Date.now(),
          hook: 'onSessionStart',
          reason: startHook.reason,
        });
        throw new Error(`Blocked by onSessionStart hook: ${startHook.reason}`);
      }

      // Append user prompt node to immutable DAG
      const userNode = this.store.appendNode({
        sessionId,
        parentId: headNodeId,
        type: 'user',
        payload: { content: startHookPayload.prompt },
        actorUid: actor.uid,
        branchLabel,
      });
      headNodeId = userNode.id;

      const historyMessages = this.store.rebuildMessages(headNodeId);
      const wrappedHistory: ChatMessage[] = historyMessages
        .filter((m) => m.role !== 'system')
        .map((m) => {
          if (m.role === 'tool') {
            this.taintTracker.record(sessionId, m.content);
            const { wrapped } = wrapUntrustedToolOutput(m.name ?? 'tool', m.content);
            return { ...m, content: wrapped };
          }
          return m;
        });

      const activeMessages: ChatMessage[] = [
        { role: 'system', content: startHookPayload.systemPrompt },
        ...wrappedHistory,
      ];

      while (steps < this.config.maxSteps) {
        if (request.signal?.aborted) {
          throw new Error('Agent run aborted');
        }
        if (totalTokens >= this.config.runTokenBudget) {
          throw new Error(`Run token budget exceeded (${totalTokens}/${this.config.runTokenBudget})`);
        }
        const dailyUsed = this.store.getDailyTokens(actor.uid);
        if (dailyUsed >= this.config.dailyTokenBudget) {
          throw new Error(`Daily token budget exceeded (${dailyUsed}/${this.config.dailyTokenBudget})`);
        }

        setState('THINKING', steps);

        const mcpTools = this.registry.toMcpTools();
        const beforeModelPayload = {
          sessionId,
          runId,
          step: steps,
          actor,
          messages: activeMessages,
          tools: mcpTools,
        };
        const beforeModelHook = await this.eventBus.runHook('beforeModelCall', beforeModelPayload);
        if (beforeModelHook.blocked) {
          this.eventBus.emitEvent({
            type: 'hook_blocked',
            sessionId,
            runId,
            timestamp: Date.now(),
            hook: 'beforeModelCall',
            reason: beforeModelHook.reason,
          });
          throw new Error(`Blocked by beforeModelCall hook: ${beforeModelHook.reason}`);
        }

        const completion = await this.router.completeWithFallback(
          beforeModelPayload.messages,
          beforeModelPayload.tools,
          {
            sessionId,
            runId,
            prompt,
            step: steps,
            messageCount: beforeModelPayload.messages.length,
            preferredProvider: request.preferredProvider ?? session.defaultProvider ?? undefined,
            preferredModel: request.preferredModel ?? session.defaultModel ?? undefined,
          },
          {
            signal: request.signal,
            onTextDelta: (text) => {
              this.eventBus.emitEvent({
                type: 'text_delta',
                sessionId,
                runId,
                timestamp: Date.now(),
                text,
              });
            },
          }
        );

        const stepTokens = completion.tokensIn + completion.tokensOut;
        totalTokens += stepTokens;
        if (stepTokens > 0) {
          this.store.incrementDailyTokens(actor.uid, stepTokens);
        }

        const afterModelPayload = {
          sessionId,
          runId,
          step: steps,
          actor,
          provider: completion.provider,
          model: completion.model,
          text: completion.text,
          toolCalls: completion.toolCalls,
          tokensIn: completion.tokensIn,
          tokensOut: completion.tokensOut,
          latencyMs: completion.latencyMs,
        };
        const afterModelHook = await this.eventBus.runHook('afterModelCall', afterModelPayload);
        if (afterModelHook.blocked) {
          this.eventBus.emitEvent({
            type: 'hook_blocked',
            sessionId,
            runId,
            timestamp: Date.now(),
            hook: 'afterModelCall',
            reason: afterModelHook.reason,
          });
          throw new Error(`Blocked by afterModelCall hook: ${afterModelHook.reason}`);
        }

        const modelNode = this.store.appendNode({
          sessionId,
          parentId: headNodeId,
          type: 'model',
          payload: {
            content: afterModelPayload.text,
            ...(afterModelPayload.toolCalls.length > 0 ? { toolCalls: afterModelPayload.toolCalls } : {}),
          },
          provider: completion.provider,
          model: completion.model,
          tokensIn: completion.tokensIn,
          tokensOut: completion.tokensOut,
          latencyMs: completion.latencyMs,
          actorUid: actor.uid,
          branchLabel,
        });
        headNodeId = modelNode.id;

        activeMessages.push({
          role: 'assistant',
          content: afterModelPayload.text,
          ...(afterModelPayload.toolCalls.length > 0 ? { toolCalls: afterModelPayload.toolCalls } : {}),
        });

        if (afterModelPayload.toolCalls.length === 0) {
          finalText = afterModelPayload.text;
          break;
        }

        setState('AWAITING_TOOL', steps);

        for (const call of afterModelPayload.toolCalls) {
          const tool = this.registry.get(call.name);
          let parsedArgs: Record<string, unknown> = {};
          let validationError: string | null = null;

          try {
            const repaired = repairToolCallJson(call.arguments);
            parsedArgs = this.registry.validateArgs(call.name, repaired.parsed);
          } catch (err) {
            validationError = err instanceof Error ? err.message : String(err);
          }

          this.eventBus.emitEvent({
            type: 'tool_call',
            sessionId,
            runId,
            timestamp: Date.now(),
            callId: call.id,
            name: call.name,
            args: parsedArgs,
          });

          const callNode = this.store.appendNode({
            sessionId,
            parentId: headNodeId,
            type: 'tool_call',
            payload: { callId: call.id, name: call.name, arguments: parsedArgs },
            actorUid: actor.uid,
            branchLabel,
          });
          headNodeId = callNode.id;

          let toolResultPayload: { result?: unknown; error?: string };

          if (validationError || !tool) {
            toolResultPayload = { error: validationError ?? `Unknown tool: ${call.name}` };
          } else {
            const beforeToolPayload: import('./types.js').HookPayloads['beforeToolExecute'] = {
              sessionId,
              runId,
              step: steps,
              actor,
              callId: call.id,
              toolName: tool.name,
              pluginName: tool.pluginName,
              riskLevel: tool.riskLevel,
              permissions: tool.permissions,
              args: parsedArgs,
              workspaceRoot: sessionWorkspace,
              requiresApproval: tool.riskLevel === 'high',
            };

            const hookOutcome = await this.eventBus.runHook('beforeToolExecute', beforeToolPayload);
            if (hookOutcome.blocked) {
              this.eventBus.emitEvent({
                type: 'hook_blocked',
                sessionId,
                runId,
                timestamp: Date.now(),
                hook: 'beforeToolExecute',
                reason: hookOutcome.reason,
              });
              toolResultPayload = { error: `Blocked: ${hookOutcome.reason}` };
            } else {
              let approved = true;
              if (beforeToolPayload.requiresApproval) {
                setState('AWAITING_APPROVAL', steps);
                const approvalPromise = this.waitForApproval(sessionId, call.id, request.signal);
                this.eventBus.emitEvent({
                  type: 'approval_required',
                  sessionId,
                  runId,
                  timestamp: Date.now(),
                  callId: call.id,
                  toolName: tool.name,
                  args: beforeToolPayload.args,
                  reason: beforeToolPayload.approvalReason ?? `Approval required for high-risk tool '${tool.name}'`,
                });

                const decision = await approvalPromise;
                approved = decision.approved;
                this.eventBus.emitEvent({
                  type: 'approval_resolved',
                  sessionId,
                  runId,
                  timestamp: Date.now(),
                  callId: call.id,
                  approved: decision.approved,
                  approvedBy: decision.approvedBy,
                });
                setState('AWAITING_TOOL', steps);
              }

              if (!approved) {
                toolResultPayload = { error: `Execution of '${tool.name}' was denied by user approval.` };
              } else {
                try {
                  const rawResult = await tool.execute(beforeToolPayload.args, {
                    sessionId,
                    runId,
                    actor,
                    workspaceRoot: sessionWorkspace,
                    signal: request.signal ?? new AbortController().signal,
                  });
                  const redactedResult = this.redactor.redact(rawResult);
                  toolResultPayload = { result: redactedResult };
                } catch (err) {
                  toolResultPayload = {
                    error: this.redactor.redactString(err instanceof Error ? err.message : String(err)),
                  };
                }
              }
            }
          }

          const afterToolPayload = {
            sessionId,
            runId,
            step: steps,
            actor,
            callId: call.id,
            toolName: call.name,
            args: parsedArgs,
            result: toolResultPayload.result,
            error: toolResultPayload.error,
          };
          const afterHook = await this.eventBus.runHook('afterToolExecute', afterToolPayload);
          if (afterHook.blocked) {
            afterToolPayload.result = undefined;
            afterToolPayload.error = `Blocked by afterToolExecute hook: ${afterHook.reason}`;
          }

          this.skills.markToolUsed(call.name, steps);

          const resNode = this.store.appendNode({
            sessionId,
            parentId: headNodeId,
            type: 'tool_result',
            payload: {
              callId: call.id,
              name: call.name,
              ...(afterToolPayload.error !== undefined
                ? { error: afterToolPayload.error }
                : { result: afterToolPayload.result }),
            },
            actorUid: actor.uid,
            branchLabel,
          });
          headNodeId = resNode.id;

          this.eventBus.emitEvent({
            type: 'tool_result',
            sessionId,
            runId,
            timestamp: Date.now(),
            callId: call.id,
            name: call.name,
            ...(afterToolPayload.error !== undefined
              ? { error: afterToolPayload.error }
              : { result: afterToolPayload.result }),
          });

          const serializedContent =
            afterToolPayload.error !== undefined
              ? JSON.stringify({ error: afterToolPayload.error })
              : typeof afterToolPayload.result === 'string'
                ? afterToolPayload.result
                : JSON.stringify(afterToolPayload.result ?? null);

          this.taintTracker.record(sessionId, serializedContent);
          const { wrapped: untrustedWrapped, flags: injectionFlags } = wrapUntrustedToolOutput(
            call.name,
            serializedContent
          );
          if (injectionFlags.length > 0) {
            this.store.appendAuditLog({
              uid: actor.uid,
              action: 'policy.prompt_injection_flagged',
              resource: `tool:${call.name}`,
              result: 'flagged',
              details: { flags: injectionFlags, callId: call.id },
            });
          }

          activeMessages.push({
            role: 'tool',
            toolCallId: call.id,
            name: call.name,
            content: untrustedWrapped,
          });
        }

        steps += 1;
        const idleEvictions = this.skills.evictIdle(steps);
        if (idleEvictions.length > 0) {
          this.eventBus.emitEvent({
            type: 'skill_evicted',
            sessionId,
            runId,
            timestamp: Date.now(),
            skills: idleEvictions.map((e) => e.name),
            reason: 'idle',
            tokensFreed: idleEvictions.reduce((a, b) => a + b.tokensFreed, 0),
          });
        }
      }

      if (!finalText && steps >= this.config.maxSteps) {
        finalText = `Stopped after reaching maxSteps (${this.config.maxSteps}).`;
      }

      const evictedEnd = this.skills.evictAll('subtask_complete');
      if (evictedEnd.length > 0) {
        this.eventBus.emitEvent({
          type: 'skill_evicted',
          sessionId,
          runId,
          timestamp: Date.now(),
          skills: evictedEnd.map((e) => e.name),
          reason: 'subtask_complete',
          tokensFreed: evictedEnd.reduce((a, b) => a + b.tokensFreed, 0),
        });
      }

      setState('DONE', steps);
      await this.eventBus.runHook('onSessionEnd', {
        sessionId,
        runId,
        actor,
        finalText,
        steps,
        totalTokens,
        state: 'DONE',
      });

      this.eventBus.emitEvent({
        type: 'done',
        sessionId,
        runId,
        timestamp: Date.now(),
        headNodeId,
        finalText,
        steps,
        totalTokens,
      });

      return { runId, sessionId, state: 'DONE', headNodeId, finalText, steps, totalTokens, branchLabel };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      setState('ERROR', steps);
      await this.eventBus.runHook('onError', { sessionId, runId, actor, error });
      this.eventBus.emitEvent({
        type: 'error',
        sessionId,
        runId,
        timestamp: Date.now(),
        message: this.redactor.redactString(error.message),
      });
      throw error;
    }
  }

  private waitForApproval(
    sessionId: string,
    callId: string,
    signal?: AbortSignal
  ): Promise<{ approved: boolean; approvedBy: string }> {
    const key = `${sessionId}:${callId}`;
    return new Promise<{ approved: boolean; approvedBy: string }>((resolve, reject) => {
      const cleanup = () => {
        this.pendingApprovals.delete(key);
      };

      if (signal) {
        if (signal.aborted) {
          reject(new Error('Aborted while awaiting tool approval'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            cleanup();
            reject(new Error('Aborted while awaiting tool approval'));
          },
          { once: true }
        );
      }

      this.pendingApprovals.set(key, {
        sessionId,
        callId,
        resolve: (approved, approvedBy) => {
          cleanup();
          resolve({ approved, approvedBy });
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      });
    });
  }
}
