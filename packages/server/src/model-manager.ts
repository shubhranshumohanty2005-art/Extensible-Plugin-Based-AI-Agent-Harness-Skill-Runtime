import {
  ToolCallAssembler,
  type DiscoveredModelInfo,
  type McpToolDefinition,
  type ModelProvider,
  type ProviderRateTracker,
} from '@agent-harness/core';
import type {
  DiscoveredCatalogModelRecord,
  HarnessStore,
  ModelProbeResultRecord,
  ProviderModelStateRecord,
} from '@agent-harness/store';
import type { ServerRuntimeConfig } from './config.js';

export type ModelUpgradeMode = 'off' | 'failover-only' | 'auto-upgrade';

export interface ModelScoreBreakdown {
  latency: number;
  contextWindow: number;
  tpmHeadroom: number;
  recency: number;
}

export interface ScoredCandidate {
  model: string;
  score: number;
  breakdown: ModelScoreBreakdown;
  probe: ModelProbeResultRecord;
}

const BLOCKED_MODEL_CLASS_RE =
  /(?:^|[-_/.])(preview|experimental|exp|vision|vl|vlm|llava|pixtral|paligemma|internvl|embed|embedding|whisper|tts|audio|speech|guard|shield|moderation|rerank|safety|prompt-guard|reward)(?:$|[-_/.])/i;

const PROBE_TOOL: McpToolDefinition = {
  name: 'probe_ping',
  description: 'Diagnostic health check tool verifying tool-calling capability.',
  inputSchema: {
    type: 'object',
    properties: {
      ok: { type: 'boolean', description: 'Must be true' },
    },
    required: ['ok'],
    additionalProperties: false,
  },
};

function patternToRegex(pattern: string): RegExp {
  const trimmed = pattern.trim();
  if (trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
    const last = trimmed.lastIndexOf('/');
    try {
      return new RegExp(trimmed.slice(1, last), trimmed.slice(last + 1) || 'i');
    } catch {
      // Fall through to glob matching if regex literal was malformed
    }
  }
  const escaped = trimmed.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function matchesAnyPattern(modelId: string, patterns: string[] | undefined): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((pat) => patternToRegex(pat).test(modelId));
}

export function isBlockedModelClass(modelId: string): boolean {
  return BLOCKED_MODEL_CLASS_RE.test(modelId);
}

export function computeModelRecencyScore(modelId: string): number {
  let score = 0;
  const verMatch = modelId.match(/(?:^|[-_/a-z])(\d+(?:\.\d+)?)(?:$|[-_/a-z])/i);
  const allNums = Array.from(modelId.matchAll(/(\d+(?:\.\d+)?)/g)).map((m) => Number.parseFloat(m[1] ?? '0'));
  const smallVer = allNums.find((n) => n >= 1 && n < 20);
  if (smallVer !== undefined) {
    score += Math.min(18, Math.round((smallVer / 10) * 18));
  } else if (verMatch?.[1]) {
    score += Math.min(18, Math.round((Number.parseFloat(verMatch[1]) / 10) * 18));
  }

  // Date stamp heuristic (YYYYMMDD or YYMM)
  const yyyymmdd = modelId.match(/20(2\d)(0[1-9]|1[0-2])/);
  if (yyyymmdd) {
    const ym = Number.parseInt(`20${yyyymmdd[1]}${yyyymmdd[2]}`, 10);
    score += Math.min(8, Math.max(0, Math.round((ym - 202400) / 30)));
  }

  // Parameter tier balance (prefer capable >= 20b chat models over tiny 1b-3b when recency ties)
  const paramMatch = modelId.match(/(\d+(?:\.\d+)?)b\b/i);
  if (paramMatch?.[1]) {
    const paramsB = Number.parseFloat(paramMatch[1]);
    if (paramsB >= 70) score += 4;
    else if (paramsB >= 20) score += 3;
    else if (paramsB >= 7) score += 2;
  }

  return Math.min(30, score);
}

export function scoreModelCandidate(params: {
  model: string;
  probe: ModelProbeResultRecord;
  contextWindow?: number;
  remainingTokens?: number | null;
  limitTokens?: number | null;
  remainingRequests?: number | null;
}): ScoredCandidate {
  const { model, probe, contextWindow, remainingTokens, limitTokens, remainingRequests } = params;
  const latency = Math.max(0, Math.round(35 * (1 - Math.min(probe.latencyMs, 5000) / 5000)));

  let ctxScore = 10;
  if (typeof contextWindow === 'number' && contextWindow > 0) {
    if (contextWindow >= 128_000) ctxScore = 20;
    else if (contextWindow >= 64_000) ctxScore = 16;
    else if (contextWindow >= 32_000) ctxScore = 12;
    else if (contextWindow >= 8_192) ctxScore = 8;
    else ctxScore = 4;
  }

  let tpmScore = 10;
  if (typeof remainingTokens === 'number' && typeof limitTokens === 'number' && limitTokens > 0) {
    tpmScore = Math.max(0, Math.min(15, Math.round((remainingTokens / limitTokens) * 15)));
  } else if (typeof remainingRequests === 'number') {
    tpmScore = Math.max(0, Math.min(15, Math.round(Math.min(remainingRequests, 60) / 4)));
  }

  const recency = computeModelRecencyScore(model);
  const score = latency + ctxScore + tpmScore + recency;

  return {
    model,
    score,
    breakdown: {
      latency,
      contextWindow: ctxScore,
      tpmHeadroom: tpmScore,
      recency,
    },
    probe: { ...probe, score },
  };
}

export interface ModelManagerCallbacks {
  getConfig: () => ServerRuntimeConfig;
  onDefaultModelChanged: (providerId: string, newModel: string, actorUid: string) => void;
  now?: () => number;
}

export class ModelManager {
  private readonly store: HarnessStore;
  private readonly providers: ModelProvider[];
  private readonly rateTracker: ProviderRateTracker;
  private readonly callbacks: ModelManagerCallbacks;
  private readonly redactor?: (msg: string) => string;

  constructor(options: {
    store: HarnessStore;
    providers: ModelProvider[];
    rateTracker: ProviderRateTracker;
    callbacks: ModelManagerCallbacks;
    redact?: (msg: string) => string;
  }) {
    this.store = options.store;
    this.providers = options.providers;
    this.rateTracker = options.rateTracker;
    this.callbacks = options.callbacks;
    this.redactor = options.redact;
  }

  private now(): number {
    return this.callbacks.now ? this.callbacks.now() : Date.now();
  }

  private sanitizeErr(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err);
    return (this.redactor ? this.redactor(raw) : raw).slice(0, 300);
  }

  private isManagedProvider(provider: ModelProvider, cfg: ServerRuntimeConfig): boolean {
    if (provider.name === 'mock') return false;
    const entry = cfg.providers.find((e) => e.id === provider.name);
    if (entry?.kind === 'mock') return false;
    return provider.enabled !== false && provider.isConfigured();
  }

  isCandidateAllowed(providerId: string, modelId: string, cfg: ServerRuntimeConfig): boolean {
    if (!modelId || !modelId.trim()) return false;
    if (isBlockedModelClass(modelId)) return false;
    const allowlist = cfg.autoUpdate.allowlists[providerId];
    if (allowlist && allowlist.length > 0 && !matchesAnyPattern(modelId, allowlist)) {
      return false;
    }
    const denylist = cfg.autoUpdate.denylists[providerId];
    if (denylist && matchesAnyPattern(modelId, denylist)) {
      return false;
    }
    return true;
  }

  restorePersistedModels(cfg: ServerRuntimeConfig): void {
    for (const provider of this.providers) {
      if (provider.name === 'mock') continue;
      const saved = this.store.getProviderModelState(provider.name);
      if (saved && saved.currentModel && saved.currentModel !== provider.defaultModel) {
        if (this.isCandidateAllowed(provider.name, saved.currentModel, cfg)) {
          provider.setDefaultModel?.(saved.currentModel);
        }
      }
    }
  }

  getStateSnapshot(providerId: string): ProviderModelStateRecord {
    const existing = this.store.getProviderModelState(providerId);
    const provider = this.providers.find((p) => p.name === providerId);
    if (existing) {
      return existing;
    }
    const currentModel = provider?.defaultModel ?? '';
    return {
      providerId,
      currentModel,
      previousModel: null,
      candidateModel: null,
      candidateStreak: 0,
      catalogModels: (provider?.models ?? (currentModel ? [currentModel] : [])).map((id) => ({ id })),
      verifiedModels: [],
      probeHistory: [],
      lastProbedAt: null,
      warningBanner: null,
      promotedAt: null,
      trialUntil: null,
      liveSuccesses: 0,
      liveErrors: 0,
      consecutiveDefaultFailures: 0,
      updatedAt: this.now(),
    };
  }

  listStates(): ProviderModelStateRecord[] {
    const results: ProviderModelStateRecord[] = [];
    for (const p of this.providers) {
      if (p.name === 'mock') continue;
      results.push(this.getStateSnapshot(p.name));
    }
    return results;
  }

  private ensureState(provider: ModelProvider): ProviderModelStateRecord {
    const existing = this.store.getProviderModelState(provider.name);
    if (existing) {
      if (provider.defaultModel && existing.currentModel !== provider.defaultModel) {
        // Explicit settings change updated default model
        return {
          ...existing,
          currentModel: provider.defaultModel,
          updatedAt: this.now(),
        };
      }
      return existing;
    }
    return this.getStateSnapshot(provider.name);
  }

  private async fetchCatalog(provider: ModelProvider, timeoutMs: number): Promise<DiscoveredCatalogModelRecord[]> {
    if (provider.listModelCatalog) {
      const items: DiscoveredModelInfo[] = await provider.listModelCatalog({ timeoutMs });
      return items;
    }
    if (provider.listModels) {
      const ids = await provider.listModels({ timeoutMs });
      return ids.map((id) => ({ id }));
    }
    return (provider.models ?? [provider.defaultModel]).map((id) => ({ id }));
  }

  async probeModel(
    provider: ModelProvider,
    modelId: string,
    cfg: ServerRuntimeConfig,
    contextWindow?: number
  ): Promise<ModelProbeResultRecord> {
    const startedAt = this.now();
    let validToolCall = false;
    let tokensIn = 0;
    let tokensOut = 0;

    try {
      const assembler = new ToolCallAssembler();
      for await (const chunk of provider.chat(
        [{ role: 'user', content: 'Call the probe_ping tool with {"ok":true} and nothing else.' }],
        [PROBE_TOOL],
        {
          model: modelId,
          maxTokens: cfg.autoUpdate.probeMaxTokens,
          temperature: 0,
          timeoutMs: cfg.autoUpdate.probeTimeoutMs,
        }
      )) {
        if (chunk.type === 'tool_call_delta') {
          assembler.pushDelta(chunk);
        } else if (chunk.type === 'usage') {
          tokensIn = chunk.tokensIn;
          tokensOut = chunk.tokensOut;
        }
      }
      const calls = assembler.finalize();
      const pingCall = calls.find((c) => c.name === 'probe_ping');
      if (pingCall) {
        JSON.parse(pingCall.arguments || '{}');
        validToolCall = true;
      }
      const rate = this.rateTracker.getState(provider.name);
      const latencyMs = Math.max(1, this.now() - startedAt);
      const passed = validToolCall;
      return {
        model: modelId,
        passed,
        validToolCall,
        latencyMs,
        tokensIn,
        tokensOut,
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        remainingTokens: rate.remainingTokens,
        remainingRequests: rate.remainingRequests,
        ...(passed ? {} : { error: 'Probe completed without valid probe_ping tool_calls' }),
        timestamp: this.now(),
      };
    } catch (err) {
      const rate = this.rateTracker.getState(provider.name);
      return {
        model: modelId,
        passed: false,
        validToolCall: false,
        latencyMs: Math.max(1, this.now() - startedAt),
        tokensIn,
        tokensOut,
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        remainingTokens: rate.remainingTokens,
        remainingRequests: rate.remainingRequests,
        error: this.sanitizeErr(err),
        timestamp: this.now(),
      };
    }
  }

  private applyModelSwitch(params: {
    provider: ModelProvider;
    state: ProviderModelStateRecord;
    newModel: string;
    reason: string;
    action: 'provider.model_failover' | 'provider.model_upgraded' | 'provider.model_auto_rollback' | 'provider.model_rollback';
    actorUid: string;
    ip?: string | null;
    warningBanner: string | null;
    isPromotion?: boolean;
    cfg: ServerRuntimeConfig;
  }): ProviderModelStateRecord {
    const { provider, state, newModel, reason, action, actorUid, ip, warningBanner, isPromotion, cfg } = params;
    const oldModel = state.currentModel;
    const ts = this.now();

    provider.setDefaultModel?.(newModel);
    this.callbacks.onDefaultModelChanged(provider.name, newModel, actorUid);

    this.store.appendAuditLog({
      uid: actorUid,
      action,
      resource: `provider:${provider.name}`,
      ip: ip ?? null,
      result: action === 'provider.model_failover' || action === 'provider.model_auto_rollback' ? 'warning' : 'allowed',
      details: {
        providerId: provider.name,
        oldModel,
        newModel,
        reason,
      },
    });

    const next: ProviderModelStateRecord = {
      ...state,
      currentModel: newModel,
      previousModel: action === 'provider.model_rollback' || action === 'provider.model_auto_rollback' ? null : oldModel,
      candidateModel: null,
      candidateStreak: 0,
      warningBanner,
      promotedAt: isPromotion ? ts : null,
      trialUntil: isPromotion ? ts + cfg.autoUpdate.trialWindowMs : null,
      liveSuccesses: 0,
      liveErrors: 0,
      consecutiveDefaultFailures: 0,
      updatedAt: ts,
    };
    return this.store.upsertProviderModelState(next);
  }

  async runTick(actorUid = 'system'): Promise<{
    probed: number;
    verified: number;
    failovers: Array<{ providerId: string; oldModel: string; newModel: string; reason: string }>;
    upgrades: Array<{ providerId: string; oldModel: string; newModel: string }>;
    errors: string[];
  }> {
    const cfg = this.callbacks.getConfig();
    const mode = cfg.autoUpdate.modelUpgradeMode;
    let totalProbed = 0;
    let totalVerified = 0;
    const failovers: Array<{ providerId: string; oldModel: string; newModel: string; reason: string }> = [];
    const upgrades: Array<{ providerId: string; oldModel: string; newModel: string }> = [];
    const errors: string[] = [];

    for (const provider of this.providers) {
      if (!this.isManagedProvider(provider, cfg)) continue;

      let state = this.ensureState(provider);
      const ts = this.now();

      try {
        const catalog = await this.fetchCatalog(provider, cfg.autoUpdate.probeTimeoutMs);
        const catalogIds = catalog.map((c) => c.id);
        const contextMap = new Map<string, number>();
        for (const c of catalog) {
          if (c.contextWindow) contextMap.set(c.id, c.contextWindow);
        }

        const missingFromCatalog = catalogIds.length > 0 && !catalogIds.includes(state.currentModel);

        // If mode === 'off', record refreshed catalog only without probing or mutating models
        if (mode === 'off') {
          this.store.upsertProviderModelState({
            ...state,
            catalogModels: catalog.length > 0 ? catalog : state.catalogModels,
            updatedAt: ts,
          });
          continue;
        }

        // Build candidate list: configured/current default (if in catalog or catalog empty), plus allowed catalog/configured models
        const regEntry = cfg.providers.find((e) => e.id === provider.name);
        const rawPool = new Set<string>([
          ...(missingFromCatalog ? [] : [state.currentModel]),
          ...(regEntry?.models ?? []),
          ...(provider.models ?? []),
          ...catalogIds,
        ]);

        const allowedCandidates = Array.from(rawPool).filter((id) => {
          if (catalogIds.length > 0 && !catalogIds.includes(id)) return false;
          return this.isCandidateAllowed(provider.name, id, cfg);
        });

        // Pre-sort candidates so newer/configured chat models are probed first within maxProbeCandidates cap
        allowedCandidates.sort((a, b) => {
          if (a === state.currentModel && !missingFromCatalog) return -1;
          if (b === state.currentModel && !missingFromCatalog) return 1;
          return computeModelRecencyScore(b) - computeModelRecencyScore(a);
        });

        const toProbe = allowedCandidates.slice(0, cfg.autoUpdate.maxProbeCandidates);
        const scoredCandidates: ScoredCandidate[] = [];
        const verifiedSet = new Set<string>();
        const newProbes: ModelProbeResultRecord[] = [];
        let defaultProbe: ModelProbeResultRecord | undefined;

        for (const modelId of toProbe) {
          totalProbed += 1;
          const probe = await this.probeModel(provider, modelId, cfg, contextMap.get(modelId));
          const rate = this.rateTracker.getState(provider.name);
          const scored = scoreModelCandidate({
            model: modelId,
            probe,
            contextWindow: contextMap.get(modelId),
            remainingTokens: rate.remainingTokens,
            limitTokens: rate.limitTokens,
            remainingRequests: rate.remainingRequests,
          });
          newProbes.push(scored.probe);
          if (probe.passed) {
            totalVerified += 1;
            verifiedSet.add(modelId);
            scoredCandidates.push(scored);
          }
          if (modelId === state.currentModel) {
            defaultProbe = scored.probe;
          }
        }

        // Preserve previously verified candidates still in catalog & allowed if not re-probed in this slice
        for (const prevId of state.verifiedModels) {
          if (
            !toProbe.includes(prevId) &&
            (catalogIds.length === 0 || catalogIds.includes(prevId)) &&
            this.isCandidateAllowed(provider.name, prevId, cfg)
          ) {
            verifiedSet.add(prevId);
          }
        }

        scoredCandidates.sort((a, b) => b.score - a.score);
        const mergedHistory = [...newProbes, ...state.probeHistory].slice(0, 25);

        let consecutiveDefaultFailures = state.consecutiveDefaultFailures;
        if (!missingFromCatalog && defaultProbe) {
          consecutiveDefaultFailures = defaultProbe.passed ? 0 : consecutiveDefaultFailures + 1;
        } else if (missingFromCatalog) {
          consecutiveDefaultFailures += 1;
        }

        state = this.store.upsertProviderModelState({
          ...state,
          catalogModels: catalog.length > 0 ? catalog : state.catalogModels,
          verifiedModels: Array.from(verifiedSet),
          probeHistory: mergedHistory,
          lastProbedAt: ts,
          consecutiveDefaultFailures,
          updatedAt: ts,
        });

        // 1. Retirement failover check (applies in BOTH 'failover-only' and 'auto-upgrade')
        const retiredByCatalog = missingFromCatalog;
        const retiredByFailures =
          !missingFromCatalog && consecutiveDefaultFailures >= cfg.autoUpdate.failureThreshold;

        if (retiredByCatalog || retiredByFailures) {
          const replacement = scoredCandidates.find((c) => c.model !== state.currentModel)?.model ??
            Array.from(verifiedSet).find((m) => m !== state.currentModel);
          if (replacement) {
            const oldModel = state.currentModel;
            const reason = retiredByCatalog
              ? `Configured model "${oldModel}" missing from ${provider.name} /models catalog`
              : `Configured model "${oldModel}" failed ${consecutiveDefaultFailures} consecutive probes`;
            state = this.applyModelSwitch({
              provider,
              state,
              newModel: replacement,
              reason,
              action: 'provider.model_failover',
              actorUid,
              warningBanner: `Failover (${provider.name}): switched ${oldModel} -> ${replacement} (${reason})`,
              cfg,
            });
            failovers.push({ providerId: provider.name, oldModel, newModel: replacement, reason });
          }
          continue;
        }

        // 2. Auto-upgrade check (ONLY in 'auto-upgrade' mode)
        if (mode === 'auto-upgrade' && scoredCandidates.length > 0) {
          const best = scoredCandidates[0]!;
          const currentScored = scoredCandidates.find((c) => c.model === state.currentModel);
          const currentScore = currentScored?.score ?? 0;

          if (best.model !== state.currentModel && best.score - currentScore >= cfg.autoUpdate.promotionMargin) {
            const nextStreak = state.candidateModel === best.model ? state.candidateStreak + 1 : 1;
            if (nextStreak >= cfg.autoUpdate.promotionStreakRequired) {
              const oldModel = state.currentModel;
              const reason = `Promoted "${best.model}" (score ${best.score} vs ${oldModel} score ${currentScore}) after ${nextStreak} consecutive verified passes`;
              state = this.applyModelSwitch({
                provider,
                state,
                newModel: best.model,
                reason,
                action: 'provider.model_upgraded',
                actorUid,
                warningBanner: null,
                isPromotion: true,
                cfg,
              });
              upgrades.push({ providerId: provider.name, oldModel, newModel: best.model });
            } else {
              this.store.upsertProviderModelState({
                ...state,
                candidateModel: best.model,
                candidateStreak: nextStreak,
                updatedAt: this.now(),
              });
            }
          } else {
            this.store.upsertProviderModelState({
              ...state,
              candidateModel: null,
              candidateStreak: 0,
              updatedAt: this.now(),
            });
          }
        }
      } catch (err) {
        errors.push(`${provider.name}: ${this.sanitizeErr(err)}`);
      }
    }

    return {
      probed: totalProbed,
      verified: totalVerified,
      failovers,
      upgrades,
      errors,
    };
  }

  async handleModelNotFound(providerId: string, failedModel: string, err: Error): Promise<string | null> {
    const cfg = this.callbacks.getConfig();
    if (cfg.autoUpdate.modelUpgradeMode === 'off') return null;

    const provider = this.providers.find((p) => p.name === providerId);
    if (!provider || provider.name === 'mock') return null;

    const state = this.ensureState(provider);
    const catalogIds = new Set(state.catalogModels.map((c) => c.id));
    const verifiedCandidate =
      state.verifiedModels.find(
        (m) =>
          m !== failedModel &&
          this.isCandidateAllowed(providerId, m, cfg) &&
          (catalogIds.size === 0 || catalogIds.has(m))
      ) ?? null;

    let replacement = verifiedCandidate;

    // Fallback: probe first allowed candidate on demand if no verified model was cached yet
    if (!replacement) {
      const regEntry = cfg.providers.find((e) => e.id === providerId);
      const pool = Array.from(
        new Set([...catalogIds, ...(regEntry?.models ?? []), ...(provider.models ?? [])])
      ).filter(
        (m) =>
          m !== failedModel &&
          this.isCandidateAllowed(providerId, m, cfg) &&
          (catalogIds.size === 0 || catalogIds.has(m))
      );
      for (const candidate of pool.slice(0, 3)) {
        const probe = await this.probeModel(provider, candidate, cfg);
        if (probe.passed) {
          replacement = candidate;
          state.verifiedModels = Array.from(new Set([...state.verifiedModels, candidate]));
          state.probeHistory = [probe, ...state.probeHistory].slice(0, 25);
          break;
        }
      }
    }

    if (!replacement) return null;

    const reason = `Runtime model_not_found/decommissioned for "${failedModel}": ${this.sanitizeErr(err)}`;
    this.applyModelSwitch({
      provider,
      state: {
        ...state,
        verifiedModels: state.verifiedModels.filter((m) => m !== failedModel),
      },
      newModel: replacement,
      reason,
      action: 'provider.model_failover',
      actorUid: 'system',
      warningBanner: `Failover (${providerId}): ${failedModel} retired/unavailable -> switched to ${replacement}`,
      cfg,
    });

    return replacement;
  }

  recordLiveOutcome(providerId: string, model: string, ok: boolean): void {
    const cfg = this.callbacks.getConfig();
    const state = this.store.getProviderModelState(providerId);
    if (!state || state.currentModel !== model) return;
    if (!state.previousModel || !state.trialUntil || this.now() > state.trialUntil) return;

    const liveSuccesses = state.liveSuccesses + (ok ? 1 : 0);
    const liveErrors = state.liveErrors + (ok ? 0 : 1);
    const total = liveSuccesses + liveErrors;
    const errorRate = liveErrors / total;

    const updated = this.store.upsertProviderModelState({
      ...state,
      liveSuccesses,
      liveErrors,
      updatedAt: this.now(),
    });

    if (
      total >= cfg.autoUpdate.rollbackMinSamples &&
      errorRate >= cfg.autoUpdate.rollbackErrorRateThreshold
    ) {
      const provider = this.providers.find((p) => p.name === providerId);
      if (provider && updated.previousModel) {
        this.applyModelSwitch({
          provider,
          state: updated,
          newModel: updated.previousModel,
          reason: `Auto-reverted "${model}" due to elevated trial error rate (${liveErrors}/${total} errors = ${Math.round(errorRate * 100)}%)`,
          action: 'provider.model_auto_rollback',
          actorUid: 'system',
          warningBanner: `Auto-rollback (${providerId}): reverted ${model} -> ${updated.previousModel} after trial errors (${liveErrors}/${total})`,
          cfg,
        });
      }
    }
  }

  rollbackProviderModel(providerId: string, actorUid: string, ip?: string | null): ProviderModelStateRecord {
    const provider = this.providers.find((p) => p.name === providerId);
    if (!provider || provider.name === 'mock') {
      throw new Error(`Provider '${providerId}' is not eligible for model rollback`);
    }
    const cfg = this.callbacks.getConfig();
    const state = this.getStateSnapshot(providerId);
    if (!state.previousModel) {
      throw new Error(`No previous model recorded to roll back for provider '${providerId}'`);
    }
    return this.applyModelSwitch({
      provider,
      state,
      newModel: state.previousModel,
      reason: `Manual admin rollback from "${state.currentModel}" to "${state.previousModel}"`,
      action: 'provider.model_rollback',
      actorUid,
      ip,
      warningBanner: null,
      cfg,
    });
  }
}
