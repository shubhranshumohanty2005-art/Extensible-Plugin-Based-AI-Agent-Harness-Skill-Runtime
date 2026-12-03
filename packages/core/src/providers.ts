import { unwrapUntrustedToolOutput } from '@agent-harness/sandbox';
import type {
  ChatMessage,
  DiscoveredModelInfo,
  McpToolDefinition,
  ModelChatOptions,
  ModelChunk,
  ModelProvider,
  ToolCallRequest,
} from './types.js';

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly provider: string;

  constructor(provider: string, status: number, message: string, retryAfterMs?: number) {
    super(message);
    this.name = 'ProviderHttpError';
    this.provider = provider;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }

  isRetryable(): boolean {
    return this.status === 429 || this.status >= 500 || this.status === 408;
  }
}

export function isModelNotFoundError(err: unknown): boolean {
  if (!(err instanceof ProviderHttpError)) {
    if (err instanceof Error) {
      return /model_not_found|model[_\s-]*decommissioned|does not exist.*model/i.test(err.message);
    }
    return false;
  }
  if (![400, 404, 410, 422].includes(err.status)) {
    return false;
  }
  const msg = err.message.toLowerCase();
  return (
    msg.includes('model_not_found') ||
    msg.includes('decommissioned') ||
    msg.includes('model_decommissioned') ||
    msg.includes('does not exist') ||
    msg.includes('unknown model') ||
    msg.includes('invalid model') ||
    (err.status === 404 && msg.includes('model')) ||
    /model\s+['"`]?[^\s'"`]+['"`]?\s+(is\s+)?(not found|deprecated|retired|unavailable)/i.test(err.message)
  );
}

export interface ProviderRateState {
  remainingRequests: number | null;
  remainingTokens: number | null;
  limitTokens: number | null;
  resetAtMs: number | null;
  cooldownUntilMs: number;
}

export class ProviderRateTracker {
  private readonly states = new Map<string, ProviderRateState>();

  getState(provider: string): ProviderRateState {
    return (
      this.states.get(provider) ?? {
        remainingRequests: null,
        remainingTokens: null,
        limitTokens: null,
        resetAtMs: null,
        cooldownUntilMs: 0,
      }
    );
  }

  updateFromHeaders(provider: string, headers: Headers): void {
    const state = this.getState(provider);
    const remaining = headers.get('x-ratelimit-remaining-requests');
    if (remaining !== null) {
      const parsed = Number.parseInt(remaining, 10);
      if (Number.isFinite(parsed)) state.remainingRequests = parsed;
    }
    const remainingTokens = headers.get('x-ratelimit-remaining-tokens');
    if (remainingTokens !== null) {
      const parsed = Number.parseInt(remainingTokens, 10);
      if (Number.isFinite(parsed)) state.remainingTokens = parsed;
    }
    const limitTokens = headers.get('x-ratelimit-limit-tokens');
    if (limitTokens !== null) {
      const parsed = Number.parseInt(limitTokens, 10);
      if (Number.isFinite(parsed)) state.limitTokens = parsed;
    }
    const retryAfter = parseRetryAfterMs(headers.get('retry-after'));
    if (retryAfter !== undefined) {
      state.cooldownUntilMs = Math.max(state.cooldownUntilMs, Date.now() + retryAfter);
    }
    this.states.set(provider, state);
  }

  markRateLimited(provider: string, durationMs = 10_000): void {
    const state = this.getState(provider);
    state.cooldownUntilMs = Math.max(state.cooldownUntilMs, Date.now() + durationMs);
    state.remainingRequests = 0;
    this.states.set(provider, state);
  }

  isCoolingDown(provider: string): boolean {
    const state = this.states.get(provider);
    if (!state) return false;
    return state.cooldownUntilMs > Date.now();
  }
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const seconds = Number.parseFloat(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

/**
 * Repairs common malformed JSON payloads returned by streamed LLM tool calls:
 * - markdown code fences
 * - leading/trailing prose around a JSON object
 * - trailing commas
 * - unclosed braces/brackets/quotes from truncated streams
 */
export function repairToolCallJson(raw: string): {
  parsed: Record<string, unknown>;
  repaired: boolean;
  normalizedJson: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { parsed: {}, repaired: false, normalizedJson: '{}' };
  }

  try {
    const direct = JSON.parse(trimmed) as unknown;
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return { parsed: direct as Record<string, unknown>, repaired: false, normalizedJson: trimmed };
    }
  } catch {
    // Fall through to repair pipeline
  }

  let candidate = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = candidate.indexOf('{');
  if (firstBrace > 0) {
    candidate = candidate.slice(firstBrace);
  }

  // Remove trailing commas before closing } or ]
  candidate = candidate.replace(/,\s*([}\]])/g, '$1');

  // Balance unclosed strings, brackets, and braces
  let inString = false;
  let escaped = false;
  const stack: string[] = [];

  for (let i = 0; i < candidate.length; i += 1) {
    const ch = candidate[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if ((ch === '}' || ch === ']') && stack[stack.length - 1] === ch) {
      stack.pop();
    }
  }

  if (inString) {
    candidate += '"';
  }
  candidate = candidate.replace(/,\s*$/, '');
  while (stack.length > 0) {
    candidate += stack.pop();
  }
  candidate = candidate.replace(/,\s*([}\]])/g, '$1');

  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        parsed: parsed as Record<string, unknown>,
        repaired: true,
        normalizedJson: JSON.stringify(parsed),
      };
    }
  } catch {
    // Try single-quote conversion as final fallback
    const singleQuoteFixed = candidate.replace(/'/g, '"');
    try {
      const parsed = JSON.parse(singleQuoteFixed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return {
          parsed: parsed as Record<string, unknown>,
          repaired: true,
          normalizedJson: JSON.stringify(parsed),
        };
      }
    } catch {
      // Unrecoverable
    }
  }

  throw new Error(`Unable to parse or repair tool call JSON arguments: ${raw}`);
}

export class ToolCallAssembler {
  private readonly slots = new Map<number, { id: string; name: string; arguments: string }>();

  pushDelta(delta: { index: number; id?: string; name?: string; argumentsDelta?: string }): void {
    const existing = this.slots.get(delta.index) ?? {
      id: delta.id || `call_${delta.index}`,
      name: '',
      arguments: '',
    };
    if (delta.id) existing.id = delta.id;
    if (delta.name) existing.name += delta.name;
    if (delta.argumentsDelta) existing.arguments += delta.argumentsDelta;
    this.slots.set(delta.index, existing);
  }

  finalize(): ToolCallRequest[] {
    const ordered = Array.from(this.slots.entries()).sort((a, b) => a[0] - b[0]);
    return ordered.map(([, entry]) => {
      let normalizedArgs = entry.arguments || '{}';
      try {
        normalizedArgs = repairToolCallJson(normalizedArgs).normalizedJson;
      } catch {
        // Keep raw string if unrepairable; kernel validation will report structured tool error to model
      }
      return {
        id: entry.id,
        name: entry.name.trim(),
        arguments: normalizedArgs,
      };
    });
  }
}

export interface OpenAICompatibleConfig {
  name: string;
  label?: string;
  baseUrl: string;
  apiKey?: string;
  defaultModel: string;
  models?: string[];
  roles?: string[];
  enabled?: boolean;
  timeoutMs?: number;
  rateTracker?: ProviderRateTracker;
  fetchFn?: typeof fetch;
}

export class OpenAICompatibleProvider implements ModelProvider {
  readonly name: string;
  readonly label: string;
  readonly roles: string[];
  readonly models: string[];
  defaultModel: string;
  enabled: boolean;
  protected readonly baseUrl: string;
  protected readonly apiKey?: string;
  protected readonly timeoutMs: number;
  protected readonly rateTracker: ProviderRateTracker;
  protected readonly fetchFn: typeof fetch;

  constructor(config: OpenAICompatibleConfig) {
    this.name = config.name;
    this.label = config.label ?? config.name;
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.defaultModel = config.defaultModel;
    this.models = config.models && config.models.length > 0 ? [...config.models] : [config.defaultModel];
    this.roles = config.roles ?? [];
    this.enabled = config.enabled ?? true;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.rateTracker = config.rateTracker ?? new ProviderRateTracker();
    this.fetchFn = config.fetchFn ?? fetch;
  }

  setDefaultModel(model: string): void {
    this.defaultModel = model;
    if (!this.models.includes(model)) {
      this.models.unshift(model);
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isConfigured(): boolean {
    return this.enabled && Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async listModelCatalog(options?: { timeoutMs?: number }): Promise<DiscoveredModelInfo[]> {
    if (!this.apiKey || !this.apiKey.trim()) {
      return [];
    }
    const timeoutMs = options?.timeoutMs ?? Math.min(this.timeoutMs, 10_000);
    const response = await this.fetchFn(`${this.baseUrl}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    this.rateTracker.updateFromHeaders(this.name, response.headers);
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new ProviderHttpError(
        this.name,
        response.status,
        `${this.name} /models HTTP ${response.status}: ${errText.slice(0, 200)}`
      );
    }
    const payload = (await response.json()) as {
      data?: Array<Record<string, unknown>>;
      models?: Array<Record<string, unknown>>;
    };
    const rawList = Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(payload.models)
        ? payload.models
        : [];
    const byId = new Map<string, DiscoveredModelInfo>();
    for (const item of rawList) {
      if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
      const id = item.id.trim();
      if (byId.has(id)) continue;
      const ctxRaw = item.context_window ?? item.max_model_len ?? item.context_length;
      const contextWindow =
        typeof ctxRaw === 'number' && Number.isFinite(ctxRaw) && ctxRaw > 0 ? ctxRaw : undefined;
      const ownedBy = typeof item.owned_by === 'string' && item.owned_by.trim() ? item.owned_by.trim() : undefined;
      const created =
        typeof item.created === 'number' && Number.isFinite(item.created) ? item.created : undefined;
      byId.set(id, {
        id,
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(ownedBy !== undefined ? { ownedBy } : {}),
        ...(created !== undefined ? { created } : {}),
      });
    }
    return Array.from(byId.values());
  }

  async listModels(options?: { timeoutMs?: number }): Promise<string[]> {
    const items = await this.listModelCatalog(options);
    return items.map((item) => item.id);
  }

  async *chat(
    messages: ChatMessage[],
    tools: McpToolDefinition[],
    options?: ModelChatOptions
  ): AsyncIterable<ModelChunk> {
    if (!this.apiKey) {
      throw new ProviderHttpError(this.name, 401, `Provider '${this.name}' API key is not configured.`);
    }

    const model = options?.model || this.defaultModel;
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort(new Error('Provider request timeout')), options?.timeoutMs ?? this.timeoutMs);
    const signal = options?.signal
      ? AbortSignal.any([options.signal, timeoutController.signal])
      : timeoutController.signal;

    const payloadMessages = messages.map((m) => {
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: 'assistant',
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.arguments },
          })),
        };
      }
      if (m.role === 'tool') {
        return {
          role: 'tool',
          content: m.content,
          tool_call_id: m.toolCallId,
          ...(m.name ? { name: m.name } : {}),
        };
      }
      return { role: m.role, content: m.content };
    });

    const body: Record<string, unknown> = {
      model,
      messages: payloadMessages,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (options?.temperature !== undefined) body.temperature = options.temperature;
    if (options?.maxTokens !== undefined) body.max_tokens = options.maxTokens;
    if (tools.length > 0) {
      body.tools = tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));
      body.tool_choice = 'auto';
    }

    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const isAbort = err instanceof Error && (err.name === 'AbortError' || err.message.includes('timeout'));
      throw new ProviderHttpError(
        this.name,
        isAbort ? 408 : 503,
        `${this.name} request failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    this.rateTracker.updateFromHeaders(this.name, response.headers);

    if (!response.ok) {
      clearTimeout(timeoutId);
      const errText = await response.text().catch(() => '');
      let retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
      if (retryAfterMs === undefined) {
        const secMatch = errText.match(/try again in\s+([0-9]+(?:\.[0-9]+)?)s/i);
        const msMatch = errText.match(/try again in\s+([0-9]+(?:\.[0-9]+)?)ms/i);
        if (secMatch?.[1]) {
          retryAfterMs = Math.ceil(Number.parseFloat(secMatch[1]) * 1000);
        } else if (msMatch?.[1]) {
          retryAfterMs = Math.ceil(Number.parseFloat(msMatch[1]));
        }
      }
      if (response.status === 429) {
        this.rateTracker.markRateLimited(this.name, retryAfterMs ?? 10_000);
      }
      throw new ProviderHttpError(
        this.name,
        response.status,
        `${this.name} HTTP ${response.status}: ${errText.slice(0, 300)}`,
        retryAfterMs
      );
    }

    if (!response.body) {
      clearTimeout(timeoutId);
      throw new ProviderHttpError(this.name, 502, `${this.name} returned empty response stream`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).trim();
          buffer = buffer.slice(newlineIdx + 1);
          newlineIdx = buffer.indexOf('\n');

          if (!line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;

          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(dataStr) as Record<string, unknown>;
          } catch {
            continue;
          }

          const usage = (parsed.usage ??
            (parsed.x_groq as { usage?: { prompt_tokens?: number; completion_tokens?: number } } | undefined)
              ?.usage) as { prompt_tokens?: number; completion_tokens?: number } | undefined;
          if (usage && (typeof usage.prompt_tokens === 'number' || typeof usage.completion_tokens === 'number')) {
            yield {
              type: 'usage',
              tokensIn: usage.prompt_tokens ?? 0,
              tokensOut: usage.completion_tokens ?? 0,
            };
          }

          const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
          const choice = choices[0] as
            | {
                delta?: {
                  content?: string | null;
                  tool_calls?: Array<{
                    index?: number;
                    id?: string;
                    function?: { name?: string; arguments?: string };
                  }>;
                };
                finish_reason?: string | null;
              }
            | undefined;

          if (!choice) continue;

          const delta = choice.delta;
          if (delta?.content) {
            yield { type: 'text_delta', text: delta.content };
          }
          if (Array.isArray(delta?.tool_calls)) {
            for (const tc of delta.tool_calls) {
              yield {
                type: 'tool_call_delta',
                index: tc.index ?? 0,
                id: tc.id,
                name: tc.function?.name,
                argumentsDelta: tc.function?.arguments,
              };
            }
          }
          if (choice.finish_reason) {
            yield { type: 'finish', reason: choice.finish_reason };
          }
        }
      }
    } finally {
      clearTimeout(timeoutId);
      reader.releaseLock();
    }
  }
}

export class GroqProvider extends OpenAICompatibleProvider {
  constructor(options?: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    timeoutMs?: number;
    rateTracker?: ProviderRateTracker;
    fetchFn?: typeof fetch;
  }) {
    super({
      name: 'groq',
      baseUrl: options?.baseUrl || 'https://api.groq.com/openai/v1',
      apiKey: options?.apiKey,
      defaultModel: options?.model || 'openai/gpt-oss-20b',
      timeoutMs: options?.timeoutMs ?? 30_000,
      rateTracker: options?.rateTracker,
      fetchFn: options?.fetchFn,
    });
  }
}

export class NimProvider extends OpenAICompatibleProvider {
  constructor(options?: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    timeoutMs?: number;
    rateTracker?: ProviderRateTracker;
    fetchFn?: typeof fetch;
  }) {
    super({
      name: 'nim',
      baseUrl: options?.baseUrl || 'https://integrate.api.nvidia.com/v1',
      apiKey: options?.apiKey,
      defaultModel: options?.model || 'nvidia/nemotron-3.5-lightning-30b-a3b',
      timeoutMs: options?.timeoutMs ?? 45_000,
      rateTracker: options?.rateTracker,
      fetchFn: options?.fetchFn,
    });
  }
}

export type MockTurnHandler = (
  messages: ChatMessage[],
  tools: McpToolDefinition[],
  options?: ModelChatOptions
) => AsyncIterable<ModelChunk> | ModelChunk[];

export class MockProvider implements ModelProvider {
  readonly name: string;
  readonly label: string;
  readonly defaultModel: string;
  enabled: boolean;
  private readonly handler?: MockTurnHandler;

  constructor(options?: { name?: string; label?: string; defaultModel?: string; enabled?: boolean; handler?: MockTurnHandler }) {
    this.name = options?.name ?? 'mock';
    this.label = options?.label ?? 'MockProvider';
    this.defaultModel = options?.defaultModel ?? 'mock-harness-v1';
    this.enabled = options?.enabled ?? true;
    this.handler = options?.handler;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isConfigured(): boolean {
    return this.enabled;
  }

  async *chat(
    messages: ChatMessage[],
    tools: McpToolDefinition[],
    options?: ModelChatOptions
  ): AsyncIterable<ModelChunk> {
    if (this.handler) {
      const result = this.handler(messages, tools, options);
      if (Symbol.asyncIterator in result) {
        for await (const chunk of result) yield chunk;
      } else {
        for (const chunk of result) yield chunk;
      }
      return;
    }

    // Default smart demo behavior: inspect src/ via list_dir and read_file, then synthesize findings
    const toolResults = messages.filter((m) => m.role === 'tool');
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const hasListTool = tools.some((t) => t.name === 'list_dir');
    const hasReadTool = tools.some((t) => t.name === 'read_file');

    if (toolResults.length === 0 && hasListTool) {
      const dirArg = lastUser.toLowerCase().includes('src') ? 'src' : '.';
      yield {
        type: 'tool_call_delta',
        index: 0,
        id: 'mock_call_1',
        name: 'list_dir',
        argumentsDelta: `{"path":"${dirArg}"}`,
      };
      yield { type: 'usage', tokensIn: 140, tokensOut: 22 };
      yield { type: 'finish', reason: 'tool_calls' };
      return;
    }

    if (toolResults.length === 1 && hasReadTool) {
      let targetFile = 'src/app.ts';
      try {
        const unwrapped = unwrapUntrustedToolOutput(toolResults[0]?.content ?? '{}');
        const parsed = JSON.parse(unwrapped) as { entries?: Array<{ name: string; type: string }> };
        const firstFile = parsed.entries?.find((e) => e.type === 'file')?.name;
        if (firstFile) {
          const baseDir = lastUser.toLowerCase().includes('src') ? 'src' : '.';
          targetFile = baseDir === '.' ? firstFile : `${baseDir}/${firstFile}`;
        }
      } catch {
        // fallback to src/app.ts
      }

      yield {
        type: 'tool_call_delta',
        index: 0,
        id: 'mock_call_2',
        name: 'read_file',
        argumentsDelta: `{"path":"${targetFile}"}`,
      };
      yield { type: 'usage', tokensIn: 210, tokensOut: 24 };
      yield { type: 'finish', reason: 'tool_calls' };
      return;
    }

    const lastToolOutput = unwrapUntrustedToolOutput(toolResults[toolResults.length - 1]?.content ?? '');
    const summary = lastToolOutput.includes('${') || lastToolOutput.includes('SELECT')
      ? `Audit complete (MockProvider): inspected target source files and found potential string-interpolated SQL query patterns. Use parameterized prepared statements instead of string concatenation.\n\nObserved snippet:\n${lastToolOutput.slice(0, 200)}`
      : `Completed analysis (MockProvider) after ${toolResults.length} tool call(s). Summary of observed workspace context:\n${lastToolOutput.slice(0, 240)}`;

    for (const part of summary.match(/.{1,36}/gs) ?? [summary]) {
      yield { type: 'text_delta', text: part };
    }
    yield { type: 'usage', tokensIn: 280, tokensOut: Math.ceil(summary.length / 4) };
    yield { type: 'finish', reason: 'stop' };
  }
}
