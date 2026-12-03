import { EventBus } from './event-bus.js';
import {
  isModelNotFoundError,
  ProviderHttpError,
  ProviderRateTracker,
  ToolCallAssembler,
} from './providers.js';
import type {
  ChatMessage,
  McpToolDefinition,
  ModelChatOptions,
  ModelProvider,
  ToolCallRequest,
} from './types.js';

export interface ModelRoutingRules {
  fastProvider: string;
  reasoningProvider: string;
  complexityCharThreshold: number;
  maxRetriesPerProvider: number;
  baseBackoffMs: number;
  reasoningKeywords: string[];
}

export interface RoutingContext {
  sessionId: string;
  runId: string;
  prompt: string;
  step: number;
  messageCount: number;
  preferredProvider?: string;
  preferredModel?: string;
  complexity?: 'low' | 'high';
}

export interface RoutedCompletionResult {
  provider: string;
  model: string;
  reason: string;
  fallbackFrom?: string;
  text: string;
  toolCalls: ToolCallRequest[];
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}

const DEFAULT_RULES: ModelRoutingRules = {
  fastProvider: 'groq',
  reasoningProvider: 'nim',
  complexityCharThreshold: 400,
  maxRetriesPerProvider: 2,
  baseBackoffMs: 200,
  reasoningKeywords: [
    'audit',
    'architecture',
    'design',
    'analyze',
    'security',
    'vulnerability',
    'sql injection',
    'plan',
    'refactor',
    'debug',
  ],
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error('Aborted during backoff'));
      };
      if (signal.aborted) {
        clearTimeout(timer);
        reject(new Error('Aborted during backoff'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export interface ModelRouterHooks {
  onModelNotFound?: (
    providerName: string,
    failedModel: string,
    error: Error
  ) => Promise<string | null> | string | null;
  onChatSuccess?: (providerName: string, model: string, latencyMs: number) => void;
  onChatError?: (providerName: string, model: string, error: Error) => void;
}

export class ModelRouter {
  private readonly providers = new Map<string, ModelProvider>();
  private readonly rules: ModelRoutingRules;
  private readonly rateTracker: ProviderRateTracker;
  private readonly eventBus?: EventBus;
  private hooks: ModelRouterHooks;

  constructor(options: {
    providers: ModelProvider[];
    rules?: Partial<ModelRoutingRules>;
    rateTracker?: ProviderRateTracker;
    eventBus?: EventBus;
    hooks?: ModelRouterHooks;
  }) {
    for (const p of options.providers) {
      this.providers.set(p.name, p);
    }
    this.rules = { ...DEFAULT_RULES, ...options.rules };
    this.rateTracker = options.rateTracker ?? new ProviderRateTracker();
    this.eventBus = options.eventBus;
    this.hooks = options.hooks ?? {};
  }

  setHooks(hooks: ModelRouterHooks): void {
    this.hooks = hooks;
  }

  updateRules(patch: Partial<ModelRoutingRules>): void {
    Object.assign(this.rules, patch);
  }

  getRules(): ModelRoutingRules {
    return { ...this.rules, reasoningKeywords: [...this.rules.reasoningKeywords] };
  }

  setProviders(providers: ModelProvider[]): void {
    this.providers.clear();
    for (const p of providers) {
      this.providers.set(p.name, p);
    }
  }

  getProviders(): ModelProvider[] {
    return Array.from(this.providers.values());
  }

  getConfiguredProviders(): ModelProvider[] {
    return Array.from(this.providers.values()).filter(
      (p) => p.enabled !== false && p.isConfigured()
    );
  }

  selectProviderChain(ctx: RoutingContext): Array<{ provider: ModelProvider; reason: string }> {
    const configured = this.getConfiguredProviders();
    if (configured.length === 0) {
      throw new Error(
        'No model provider configured. Set GROQ_API_KEY and/or NVIDIA_API_KEY in .env (or MOCK_PROVIDER=true for offline demo).'
      );
    }

    if (configured.length === 1) {
      const only = configured[0]!;
      return [{ provider: only, reason: `single configured provider (${only.name})` }];
    }

    // Explicit provider override
    if (ctx.preferredProvider) {
      const preferred = configured.find((p) => p.name === ctx.preferredProvider);
      if (preferred) {
        const rest = configured.filter((p) => p.name !== preferred.name);
        return [
          { provider: preferred, reason: `explicit override (${preferred.name})` },
          ...rest.map((p) => ({ provider: p, reason: `fallback from ${preferred.name}` })),
        ];
      }
    }

    const promptLower = ctx.prompt.toLowerCase();
    const isComplex =
      ctx.complexity === 'high' ||
      ctx.prompt.length >= this.rules.complexityCharThreshold ||
      (ctx.step === 0 &&
        this.rules.reasoningKeywords.some((kw) => promptLower.includes(kw.toLowerCase())));

    const primaryName = isComplex ? this.rules.reasoningProvider : this.rules.fastProvider;
    const primaryReason = isComplex
      ? 'complex multi-step reasoning/planning heuristic'
      : 'fast low-latency tool-routing step';

    const primary = configured.find((p) => p.name === primaryName) ?? configured[0]!;
    const secondaries = configured.filter((p) => p.name !== primary.name);

    const chain = [
      { provider: primary, reason: primaryReason },
      ...secondaries.map((p) => ({ provider: p, reason: `fallback from ${primary.name}` })),
    ];

    // If primary is currently rate-limit cooling down, rotate healthy fallback first
    if (this.rateTracker.isCoolingDown(primary.name) && secondaries.length > 0) {
      const healthy = secondaries.find((p) => !this.rateTracker.isCoolingDown(p.name));
      if (healthy) {
        return [
          { provider: healthy, reason: `rerouted while ${primary.name} is rate-limit cooling down` },
          ...chain.filter((c) => c.provider.name !== healthy.name),
        ];
      }
    }

    return chain;
  }

  async completeWithFallback(
    messages: ChatMessage[],
    tools: McpToolDefinition[],
    routingCtx: RoutingContext,
    options?: ModelChatOptions & { onTextDelta?: (text: string) => void }
  ): Promise<RoutedCompletionResult> {
    const chain = this.selectProviderChain(routingCtx);
    let lastError: Error | null = null;
    let firstFailedProvider: string | undefined;

    for (const candidate of chain) {
      const provider = candidate.provider;
      let activeModel =
        routingCtx.preferredModel && provider.name === routingCtx.preferredProvider
          ? routingCtx.preferredModel
          : provider.defaultModel;
      let routeReason = candidate.reason;
      let retriedModelFailover = false;

      const maxAttempts = this.rules.maxRetriesPerProvider + 1;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (options?.signal?.aborted) {
          throw new Error('Agent run aborted');
        }

        const startedAt = Date.now();
        this.eventBus?.emitEvent({
          type: 'model_routed',
          sessionId: routingCtx.sessionId,
          runId: routingCtx.runId,
          timestamp: startedAt,
          provider: provider.name,
          model: activeModel,
          reason: routeReason,
          ...(firstFailedProvider ? { fallbackFrom: firstFailedProvider } : {}),
        });

        try {
          let text = '';
          let tokensIn = 0;
          let tokensOut = 0;
          const assembler = new ToolCallAssembler();

          for await (const chunk of provider.chat(messages, tools, { ...options, model: activeModel })) {
            if (chunk.type === 'text_delta') {
              text += chunk.text;
              options?.onTextDelta?.(chunk.text);
            } else if (chunk.type === 'tool_call_delta') {
              assembler.pushDelta(chunk);
            } else if (chunk.type === 'usage') {
              tokensIn = chunk.tokensIn;
              tokensOut = chunk.tokensOut;
            }
          }

          const latencyMs = Date.now() - startedAt;
          this.hooks.onChatSuccess?.(provider.name, activeModel, latencyMs);

          return {
            provider: provider.name,
            model: activeModel,
            reason: routeReason,
            fallbackFrom: firstFailedProvider,
            text,
            toolCalls: assembler.finalize(),
            tokensIn,
            tokensOut,
            latencyMs,
          };
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          if (!options?.signal?.aborted) {
            this.hooks.onChatError?.(provider.name, activeModel, lastError);
          }

          if (!retriedModelFailover && isModelNotFoundError(err) && !options?.signal?.aborted) {
            const replacement = await this.hooks.onModelNotFound?.(provider.name, activeModel, lastError);
            if (replacement && replacement !== activeModel) {
              retriedModelFailover = true;
              const failedModel = activeModel;
              activeModel = replacement;
              routeReason = `model failover from retired ${failedModel}`;
              attempt -= 1;
              continue;
            }
          }

          const isHttp = err instanceof ProviderHttpError;
          const retryable = isHttp ? err.isRetryable() : true;

          if (attempt + 1 < maxAttempts && retryable && !options?.signal?.aborted) {
            if (isHttp && err.status === 429 && chain.length > 1) {
              // Fast failover to another healthy provider instead of stalling behind a TPM cooldown
              break;
            }
            const jitter = Math.floor(Math.random() * 50);
            const delayMs =
              isHttp && err.retryAfterMs !== undefined
                ? Math.min(err.retryAfterMs + 350, chain.length === 1 ? 12_000 : 5_000)
                : this.rules.baseBackoffMs * Math.pow(2, attempt) + jitter;
            await sleep(delayMs, options?.signal);
            continue;
          }
          break;
        }
      }

      if (!firstFailedProvider) {
        firstFailedProvider = provider.name;
      }
    }

    throw lastError ?? new Error('All configured model providers failed');
  }
}
