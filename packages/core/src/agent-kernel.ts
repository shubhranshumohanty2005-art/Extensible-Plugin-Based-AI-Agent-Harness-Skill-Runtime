import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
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
import type { AgentState, ChatMessage, McpToolDefinition, RunActor } from './types.js';

export interface AgentKernelConfig {
  maxSteps: number;
  runTokenBudget: number;
  dailyTokenBudget: number;
  workspaceRoot: string;
  blockTaintedHighRiskWithoutPreApproval?: boolean;
  systemPrompt?: string;
  toolTimeoutMs?: number;
  stepTimeoutMs?: number;
  runTimeoutMs?: number;
  stallTimeoutMs?: number;
  maxToolOutputChars?: number;
  maxDirEntries?: number;
  historyCompactAfterMessages?: number;
  budgetWarnRatio?: number;
  loopIdenticalThreshold?: number;
  loopNoNewInfoSteps?: number;
}

const DEFAULT_BASE_SYSTEM_PROMPT = [
  'You are a careful, tool-using AI agent running inside a sandboxed runtime.',
  'Use only verified tool outputs and never invent file contents or execution results.',
  'Stop exploring as soon as you have verified evidence, or call the finish tool with your concise answer.',
].join(' ');

const FINISH_TOOL_DEF: McpToolDefinition = {
  name: 'finish',
  description: 'Complete the run with a final concise answer once findings or requested edits are verified.',
  inputSchema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'Final concise response to return to the user' },
    },
    required: ['summary'],
    additionalProperties: false,
  },
};

function stableStringify(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map((v) => stableStringify(v)).join(',')}]`;
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

function truncateToolOutput(serialized: string, maxChars: number): string {
  if (serialized.length <= maxChars) return serialized;
  const omitted = serialized.length - maxChars;
  return `${serialized.slice(0, maxChars)}\n... [truncated ${omitted} chars]`;
}

function compactMessages(messages: ChatMessage[], compactAfter: number): ChatMessage[] {
  if (messages.length <= compactAfter) return messages;
  const keepTailStart = Math.max(1, messages.length - 6);
  return messages.map((msg, idx) => {
    if (idx === 0 || idx >= keepTailStart || msg.role !== 'tool') {
      return msg;
    }
    if (msg.content.length <= 320) return msg;
    const firstLine = msg.content.split(/\r?\n/).find((l) => l.trim().length > 0)?.slice(0, 140) ?? '';
    return {
      ...msg,
      content: `[compacted tool output (${msg.content.length} chars) for ${msg.name ?? 'tool'}: ${firstLine}]`,
    };
  });
}

function computeWriteDiffPreview(
  workspaceRoot: string,
  relPath: string,
  nextContent: string,
  redactor: SecretRedactor
): string {
  const absRoot = path.resolve(workspaceRoot);
  const absTarget = path.resolve(absRoot, relPath);
  const relCheck = path.relative(absRoot, absTarget);
  let oldLines: string[] = [];
  let isNew = true;
  if (
    relCheck !== '..' &&
    !relCheck.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relCheck) &&
    existsSync(absTarget) &&
    statSync(absTarget).isFile()
  ) {
    isNew = false;
    oldLines = readFileSync(absTarget, 'utf8').split(/\r?\n/);
  }
  const newLines = nextContent.split(/\r?\n/);
  const diffLines = [
    `--- ${isNew ? '/dev/null' : `a/${relPath}`}`,
    `+++ b/${relPath}`,
    `@@ -${isNew ? 0 : 1},${oldLines.length} +1,${newLines.length} @@`,
  ];
  for (const line of oldLines.slice(0, 40)) {
    diffLines.push(`-${line}`);
  }
  if (oldLines.length > 40) {
    diffLines.push(`... (${oldLines.length - 40} more removed lines)`);
  }
  for (const line of newLines.slice(0, 60)) {
    diffLines.push(`+${line}`);
  }
  if (newLines.length > 60) {
    diffLines.push(`... (${newLines.length - 60} more added lines)`);
  }
  return redactor.redactString(diffLines.join('\n'));
}

async function runWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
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
    let lastAssistantText = '';
    let lastProgressAt = Date.now();
    let timedOutRun = false;

    const cfg = this.config;
    const toolTimeoutMs = cfg.toolTimeoutMs ?? 15_000;
    const stepTimeoutMs = cfg.stepTimeoutMs ?? 60_000;
    const runTimeoutMs = cfg.runTimeoutMs ?? 300_000;
    const stallTimeoutMs = cfg.stallTimeoutMs ?? 30_000;
    const maxToolOutputChars = cfg.maxToolOutputChars ?? 8_000;
    const maxDirEntries = cfg.maxDirEntries ?? 100;
    const historyCompactAfter = cfg.historyCompactAfterMessages ?? 14;
    const budgetWarnRatio = cfg.budgetWarnRatio ?? 0.8;
    const loopIdenticalThreshold = cfg.loopIdenticalThreshold ?? 3;
    const loopNoNewInfoSteps = cfg.loopNoNewInfoSteps ?? 4;

    const runAbortCtrl = new AbortController();
    const onExternalAbort = () => runAbortCtrl.abort();
    if (request.signal) {
      if (request.signal.aborted) {
        runAbortCtrl.abort();
      } else {
        request.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const runTimeoutHandle =
      runTimeoutMs > 0
        ? setTimeout(() => {
            timedOutRun = true;
            runAbortCtrl.abort();
          }, runTimeoutMs)
        : null;
    runTimeoutHandle?.unref?.();

    const setState = (next: AgentState, step: number) => {
      if (next !== 'STALLED') {
        lastProgressAt = Date.now();
      }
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

    const markProgress = () => {
      lastProgressAt = Date.now();
      if (state === 'STALLED') {
        setState('THINKING', steps);
      }
    };

    const stallTimer =
      stallTimeoutMs > 0
        ? setInterval(() => {
            if (
              (state === 'THINKING' || state === 'AWAITING_TOOL') &&
              Date.now() - lastProgressAt >= stallTimeoutMs
            ) {
              setState('STALLED', steps);
            }
          }, Math.min(2_000, Math.max(250, Math.floor(stallTimeoutMs / 3))))
        : null;
    stallTimer?.unref?.();

    const cleanupTimers = () => {
      if (stallTimer) clearInterval(stallTimer);
      if (runTimeoutHandle) clearTimeout(runTimeoutHandle);
      if (request.signal) {
        request.signal.removeEventListener('abort', onExternalAbort);
      }
    };

    const buildSystemPrompt = () =>
      [cfg.systemPrompt?.trim() || DEFAULT_BASE_SYSTEM_PROMPT, this.skills.renderSystemSkillContext()]
        .filter(Boolean)
        .join('\n\n');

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

      const startHookPayload = {
        sessionId,
        runId,
        actor,
        prompt,
        systemPrompt: buildSystemPrompt(),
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

      let budgetWarned = false;
      let lastToolSig = '';
      let consecutiveIdentical = 0;
      let noNewInfoSteps = 0;
      const seenToolDigests = new Set<string>();
      let terminatedReason: string | null = null;

      const buildToolsForModel = (): McpToolDefinition[] => {
        const regTools = this.registry.toMcpTools();
        if (regTools.some((t) => t.name === 'finish')) {
          return regTools;
        }
        return [...regTools, FINISH_TOOL_DEF];
      };

      const runForcedSummaryCall = async (reasonNote: string): Promise<string> => {
        activeMessages.push({
          role: 'system',
          content: `${reasonNote} Do NOT call any more tools. Provide your best concise final answer using only already verified evidence.`,
        });
        const compacted = compactMessages(activeMessages, historyCompactAfter);
        try {
          const summaryRes = await runWithTimeout(
            this.router.completeWithFallback(
              compacted,
              [],
              {
                sessionId,
                runId,
                prompt,
                step: steps,
                messageCount: compacted.length,
                preferredProvider: request.preferredProvider ?? session.defaultProvider ?? undefined,
                preferredModel: request.preferredModel ?? session.defaultModel ?? undefined,
              },
              {
                signal: runAbortCtrl.signal,
                onTextDelta: (text) => {
                  markProgress();
                  this.eventBus.emitEvent({
                    type: 'text_delta',
                    sessionId,
                    runId,
                    timestamp: Date.now(),
                    text,
                  });
                },
              }
            ),
            stepTimeoutMs,
            'Forced summary step'
          );
          const sumTokens = summaryRes.tokensIn + summaryRes.tokensOut;
          totalTokens += sumTokens;
          if (sumTokens > 0) this.store.incrementDailyTokens(actor.uid, sumTokens);
          const textOut = summaryRes.text.trim();
          if (textOut) {
            const sumNode = this.store.appendNode({
              sessionId,
              parentId: headNodeId,
              type: 'model',
              payload: { content: textOut },
              provider: summaryRes.provider,
              model: summaryRes.model,
              tokensIn: summaryRes.tokensIn,
              tokensOut: summaryRes.tokensOut,
              latencyMs: summaryRes.latencyMs,
              actorUid: actor.uid,
              branchLabel,
            });
            headNodeId = sumNode.id;
            return textOut;
          }
        } catch {
          // Fall back gracefully if summary model call fails or times out
        }
        return lastAssistantText
          ? `${lastAssistantText}\n\n[${reasonNote}]`
          : `Run stopped early (${reasonNote}).`;
      };

      while (steps < cfg.maxSteps) {
        if (runAbortCtrl.signal.aborted) {
          if (request.signal?.aborted) {
            terminatedReason = 'cancelled';
            break;
          }
          if (timedOutRun) {
            finalText = await runForcedSummaryCall(`Run wall-clock timeout (${runTimeoutMs}ms) reached.`);
            terminatedReason = 'timeout';
            break;
          }
        }

        const dailyUsed = this.store.getDailyTokens(actor.uid);
        if (dailyUsed >= cfg.dailyTokenBudget) {
          if (steps > 0) {
            finalText = lastAssistantText
              ? `${lastAssistantText}\n\n[Partial result: daily token budget reached (${dailyUsed}/${cfg.dailyTokenBudget})]`
              : `Daily token budget reached (${dailyUsed}/${cfg.dailyTokenBudget}).`;
            terminatedReason = 'daily_budget';
            break;
          }
          throw new Error(`Daily token budget exceeded (${dailyUsed}/${cfg.dailyTokenBudget})`);
        }

        if (totalTokens >= cfg.runTokenBudget) {
          this.eventBus.emitEvent({
            type: 'budget_update',
            sessionId,
            runId,
            timestamp: Date.now(),
            totalTokens,
            runTokenBudget: cfg.runTokenBudget,
            ratio: totalTokens / cfg.runTokenBudget,
            warning: `Run token budget reached (${totalTokens}/${cfg.runTokenBudget}); returning partial summary.`,
          });
          finalText = lastAssistantText
            ? `${lastAssistantText}\n\n[Partial result: run token budget reached (${totalTokens}/${cfg.runTokenBudget})]`
            : `Run token budget reached (${totalTokens}/${cfg.runTokenBudget}). Returning partial results collected across ${steps} step(s).`;
          terminatedReason = 'run_budget';
          break;
        }

        setState('THINKING', steps);

        const compactedMessages = compactMessages(activeMessages, historyCompactAfter);
        const mcpTools = buildToolsForModel();
        const beforeModelPayload = {
          sessionId,
          runId,
          step: steps,
          actor,
          messages: compactedMessages,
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

        const completion = await runWithTimeout(
          this.router.completeWithFallback(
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
              signal: runAbortCtrl.signal,
              onTextDelta: (text) => {
                markProgress();
                this.eventBus.emitEvent({
                  type: 'text_delta',
                  sessionId,
                  runId,
                  timestamp: Date.now(),
                  text,
                });
              },
            }
          ),
          stepTimeoutMs,
          `Model step ${steps}`
        );

        markProgress();
        const stepTokens = completion.tokensIn + completion.tokensOut;
        totalTokens += stepTokens;
        if (stepTokens > 0) {
          this.store.incrementDailyTokens(actor.uid, stepTokens);
        }

        const budgetRatio = cfg.runTokenBudget > 0 ? totalTokens / cfg.runTokenBudget : 0;
        let budgetWarning: string | undefined;
        if (!budgetWarned && budgetRatio >= budgetWarnRatio) {
          budgetWarned = true;
          const pct = Math.min(100, Math.round(budgetRatio * 100));
          budgetWarning = `Token budget is at ${pct}% (${totalTokens}/${cfg.runTokenBudget}). Wrap up now.`;
          activeMessages.push({
            role: 'system',
            content: `${budgetWarning} Stop exploring new files and produce your final concise answer now.`,
          });
        }
        this.eventBus.emitEvent({
          type: 'budget_update',
          sessionId,
          runId,
          timestamp: Date.now(),
          totalTokens,
          runTokenBudget: cfg.runTokenBudget,
          ratio: budgetRatio,
          ...(budgetWarning ? { warning: budgetWarning } : {}),
        });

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

        if (afterModelPayload.text.trim()) {
          lastAssistantText = afterModelPayload.text.trim();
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

        let finishCalled = false;
        let loopTriggeredReason: string | null = null;
        let sawNewInfoThisStep = false;

        for (const call of afterModelPayload.toolCalls) {
          if (runAbortCtrl.signal.aborted && request.signal?.aborted) {
            terminatedReason = 'cancelled';
            break;
          }

          if (call.name === 'finish' || call.name === 'final_answer') {
            let parsedFinish: Record<string, unknown> = {};
            try {
              parsedFinish = repairToolCallJson(call.arguments).parsed;
            } catch {
              parsedFinish = {};
            }
            const summaryText =
              typeof parsedFinish.summary === 'string'
                ? parsedFinish.summary
                : typeof parsedFinish.answer === 'string'
                  ? parsedFinish.answer
                  : lastAssistantText || 'Completed.';
            this.eventBus.emitEvent({
              type: 'tool_call',
              sessionId,
              runId,
              timestamp: Date.now(),
              callId: call.id,
              name: call.name,
              args: parsedFinish,
            });
            const finishCallNode = this.store.appendNode({
              sessionId,
              parentId: headNodeId,
              type: 'tool_call',
              payload: { callId: call.id, name: call.name, arguments: parsedFinish },
              actorUid: actor.uid,
              branchLabel,
            });
            headNodeId = finishCallNode.id;
            const finishResNode = this.store.appendNode({
              sessionId,
              parentId: headNodeId,
              type: 'tool_result',
              payload: { callId: call.id, name: call.name, result: { finished: true } },
              actorUid: actor.uid,
              branchLabel,
            });
            headNodeId = finishResNode.id;
            this.eventBus.emitEvent({
              type: 'tool_result',
              sessionId,
              runId,
              timestamp: Date.now(),
              callId: call.id,
              name: call.name,
              result: { finished: true },
            });
            if (summaryText && !afterModelPayload.text.trim()) {
              this.eventBus.emitEvent({
                type: 'text_delta',
                sessionId,
                runId,
                timestamp: Date.now(),
                text: summaryText,
              });
            }
            finalText = summaryText;
            finishCalled = true;
            break;
          }

          const tool = this.registry.get(call.name);
          let parsedArgs: Record<string, unknown> = {};
          let validationError: string | null = null;

          try {
            const repaired = repairToolCallJson(call.arguments);
            parsedArgs = this.registry.validateArgs(call.name, repaired.parsed);
          } catch (err) {
            validationError = err instanceof Error ? err.message : String(err);
          }

          const sig = `${call.name}:${stableStringify(parsedArgs)}`;
          if (sig === lastToolSig) {
            consecutiveIdentical += 1;
          } else {
            lastToolSig = sig;
            consecutiveIdentical = 1;
          }
          if (consecutiveIdentical >= loopIdenticalThreshold) {
            loopTriggeredReason = `Identical tool call repeated ${consecutiveIdentical} times (${call.name})`;
            this.eventBus.emitEvent({
              type: 'loop_detected',
              sessionId,
              runId,
              timestamp: Date.now(),
              reason: loopTriggeredReason,
              step: steps,
              toolName: call.name,
            });
            break;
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
                if (tool.name === 'write_file' && typeof beforeToolPayload.args.path === 'string') {
                  beforeToolPayload.previewDiff = computeWriteDiffPreview(
                    sessionWorkspace,
                    beforeToolPayload.args.path,
                    String(beforeToolPayload.args.content ?? ''),
                    this.redactor
                  );
                }

                setState('AWAITING_APPROVAL', steps);
                const approvalPromise = this.waitForApproval(sessionId, call.id, runAbortCtrl.signal);
                this.eventBus.emitEvent({
                  type: 'approval_required',
                  sessionId,
                  runId,
                  timestamp: Date.now(),
                  callId: call.id,
                  toolName: tool.name,
                  args: beforeToolPayload.args,
                  reason: beforeToolPayload.approvalReason ?? `Approval required for high-risk tool '${tool.name}'`,
                  ...(beforeToolPayload.previewDiff ? { previewDiff: beforeToolPayload.previewDiff } : {}),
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
                const toolAbort = new AbortController();
                const onRunAbortForTool = () => toolAbort.abort();
                runAbortCtrl.signal.addEventListener('abort', onRunAbortForTool, { once: true });
                try {
                  const rawResult = await runWithTimeout(
                    tool.execute(beforeToolPayload.args, {
                      sessionId,
                      runId,
                      actor,
                      workspaceRoot: sessionWorkspace,
                      signal: toolAbort.signal,
                    }),
                    toolTimeoutMs,
                    `Tool '${tool.name}'`
                  );
                  let normalizedResult = rawResult;
                  if (
                    tool.name === 'list_dir' &&
                    normalizedResult &&
                    typeof normalizedResult === 'object' &&
                    Array.isArray((normalizedResult as { entries?: unknown[] }).entries)
                  ) {
                    const obj = normalizedResult as { entries: unknown[]; truncated?: boolean };
                    if (obj.entries.length > maxDirEntries) {
                      normalizedResult = {
                        ...obj,
                        entries: obj.entries.slice(0, maxDirEntries),
                        truncated: true,
                      };
                    }
                  }
                  const redactedResult = this.redactor.redact(normalizedResult);
                  toolResultPayload = { result: redactedResult };
                } catch (err) {
                  toolResultPayload = {
                    error: this.redactor.redactString(err instanceof Error ? err.message : String(err)),
                  };
                } finally {
                  runAbortCtrl.signal.removeEventListener('abort', onRunAbortForTool);
                }
              }
            }
          }

          markProgress();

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

          const rawSerialized =
            afterToolPayload.error !== undefined
              ? JSON.stringify({ error: afterToolPayload.error })
              : typeof afterToolPayload.result === 'string'
                ? afterToolPayload.result
                : JSON.stringify(afterToolPayload.result ?? null);

          const digest = `${call.name}:${rawSerialized.slice(0, 500)}`;
          if (!seenToolDigests.has(digest)) {
            seenToolDigests.add(digest);
            sawNewInfoThisStep = true;
          }

          const truncatedSerialized = truncateToolOutput(rawSerialized, maxToolOutputChars);
          this.taintTracker.record(sessionId, truncatedSerialized);
          const { wrapped: untrustedWrapped, flags: injectionFlags } = wrapUntrustedToolOutput(
            call.name,
            truncatedSerialized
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

        if (terminatedReason || finishCalled) {
          break;
        }

        if (loopTriggeredReason) {
          finalText = await runForcedSummaryCall(loopTriggeredReason);
          terminatedReason = 'loop_detected';
          break;
        }

        if (sawNewInfoThisStep) {
          noNewInfoSteps = 0;
        } else {
          noNewInfoSteps += 1;
          if (noNewInfoSteps >= loopNoNewInfoSteps) {
            const staleReason = `No new tool information across ${noNewInfoSteps} consecutive steps`;
            this.eventBus.emitEvent({
              type: 'loop_detected',
              sessionId,
              runId,
              timestamp: Date.now(),
              reason: staleReason,
              step: steps,
            });
            finalText = await runForcedSummaryCall(staleReason);
            terminatedReason = 'loop_detected';
            break;
          }
        }

        steps += 1;
        const idleEvictions = this.skills.evictIdle(steps);
        if (idleEvictions.length > 0) {
          activeMessages[0] = { role: 'system', content: buildSystemPrompt() };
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

      if (terminatedReason === 'cancelled' || request.signal?.aborted) {
        const cancelMsg = lastAssistantText
          ? `${lastAssistantText}\n\n[Run cancelled by user]`
          : 'Run cancelled by user.';
        const cancelNode = this.store.appendNode({
          sessionId,
          parentId: headNodeId,
          type: 'system',
          payload: { cancelled: true, message: cancelMsg, step: steps },
          actorUid: actor.uid,
          branchLabel,
        });
        headNodeId = cancelNode.id;

        this.skills.evictAll('subtask_complete');
        setState('CANCELLED', steps);
        await this.eventBus.runHook('onSessionEnd', {
          sessionId,
          runId,
          actor,
          finalText: cancelMsg,
          steps,
          totalTokens,
          state: 'CANCELLED',
        });
        this.eventBus.emitEvent({
          type: 'cancelled',
          sessionId,
          runId,
          timestamp: Date.now(),
          reason: 'Cancelled by user',
          step: steps,
          headNodeId,
          ...(lastAssistantText ? { partialText: lastAssistantText } : {}),
        });
        return {
          runId,
          sessionId,
          state: 'CANCELLED',
          headNodeId,
          finalText: cancelMsg,
          steps,
          totalTokens,
          branchLabel,
        };
      }

      if (!finalText && steps >= cfg.maxSteps) {
        finalText = await runForcedSummaryCall(`Reached maxSteps (${cfg.maxSteps}).`);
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
      if (request.signal?.aborted) {
        const cancelMsg = lastAssistantText
          ? `${lastAssistantText}\n\n[Run cancelled by user]`
          : 'Run cancelled by user.';
        this.skills.evictAll('subtask_complete');
        setState('CANCELLED', steps);
        await this.eventBus.runHook('onSessionEnd', {
          sessionId,
          runId,
          actor,
          finalText: cancelMsg,
          steps,
          totalTokens,
          state: 'CANCELLED',
        });
        this.eventBus.emitEvent({
          type: 'cancelled',
          sessionId,
          runId,
          timestamp: Date.now(),
          reason: 'Cancelled by user',
          step: steps,
          headNodeId,
          ...(lastAssistantText ? { partialText: lastAssistantText } : {}),
        });
        return {
          runId,
          sessionId,
          state: 'CANCELLED',
          headNodeId,
          finalText: cancelMsg,
          steps,
          totalTokens,
          branchLabel,
        };
      }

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
    } finally {
      cleanupTimers();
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
