import 'dotenv/config';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HarnessStore } from '../packages/store/dist/index.js';
import { PolicyInterceptor, SecretRedactor } from '../packages/sandbox/dist/index.js';
import { SkillManager } from '../packages/skills/dist/index.js';
import { loadConfigFromEnv } from '../packages/server/dist/index.js';
import {
  AgentKernel,
  EventBus,
  ModelRouter,
  OpenAICompatibleProvider,
  ProviderRateTracker,
  ToolRegistry,
  type ModelProvider,
  type RuntimeEvent,
} from '../packages/core/dist/index.js';

interface ProviderSmokeReport {
  provider: string;
  model: string;
  streamedChunks: number;
  toolCallsExecuted: number;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  finalPreview: string;
}

async function runProviderSmoke(provider: ModelProvider, workspaceRoot: string): Promise<ProviderSmokeReport> {
  const store = new HarnessStore(':memory:');
  store.upsertUser({ uid: 'smoke-user', email: 'smoke@example.com', role: 'user' });

  const eventBus = new EventBus();
  const registry = new ToolRegistry();
  const policy = new PolicyInterceptor(workspaceRoot);
  const skills = new SkillManager();
  const redactor = new SecretRedactor();

  let toolCallsExecuted = 0;
  let streamedChunks = 0;
  let tokensIn = 0;
  let tokensOut = 0;

  registry.register({
    name: 'read_status_note',
    description: 'Read a small diagnostic note file from the workspace to answer the user.',
    inputSchema: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'Relative path inside src/' },
      },
      required: ['filename'],
      additionalProperties: false,
    },
    riskLevel: 'low',
    pluginName: 'smoke-tools',
    permissions: { filesystem: ['read:./**'], network: ['deny:*'], shell: [] },
    execute: async (args) => {
      toolCallsExecuted += 1;
      const fn = String(args.filename ?? '');
      if (fn.includes('status')) {
        return { filename: fn, code: 'HARNESS_OK_42', message: 'All subsystems nominal.' };
      }
      return { filename: fn, code: 'UNKNOWN', message: 'Try src/status.txt' };
    },
  });

  const router = new ModelRouter({
    providers: [provider],
    rules: { maxRetriesPerProvider: 1, baseBackoffMs: 200 },
    eventBus,
  });

  const kernel = new AgentKernel({
    store,
    router,
    registry,
    eventBus,
    policy,
    skills,
    redactor,
    config: {
      maxSteps: 4,
      runTokenBudget: 20_000,
      dailyTokenBudget: 100_000,
      workspaceRoot,
    },
  });

  eventBus.onEvent((ev) => {
    if (ev.type === 'text_delta') streamedChunks += 1;
  });

  const session = store.createSession({ ownerUid: 'smoke-user', title: `Smoke ${provider.name}` });
  const startedAt = Date.now();
  try {
    const result = await kernel.run({
      sessionId: session.id,
      prompt:
        'Call the read_status_note tool with filename "src/status.txt", then reply in one sentence stating the exact code you read.',
      actor: { uid: 'smoke-user', email: 'smoke@example.com', role: 'user', via: 'firebase' },
    });
    const latencyMs = Date.now() - startedAt;

    const nodes = store.getSessionNodes(session.id);
    for (const node of nodes) {
      if (node.type === 'model') {
        tokensIn += node.tokensIn;
        tokensOut += node.tokensOut;
      }
    }

    if (streamedChunks === 0) {
      throw new Error(`${provider.name}: expected streamed text_delta chunks, got 0`);
    }
    if (toolCallsExecuted === 0) {
      throw new Error(`${provider.name}: expected at least 1 tool call round-trip, got 0`);
    }
    if (!result.finalText.includes('HARNESS_OK_42')) {
      console.warn(`[warn] ${provider.name} finalText did not echo HARNESS_OK_42 literally: ${result.finalText}`);
    }

    return {
      provider: provider.name,
      model: provider.defaultModel,
      streamedChunks,
      toolCallsExecuted,
      tokensIn,
      tokensOut,
      latencyMs,
      finalPreview: result.finalText.replace(/\s+/g, ' ').slice(0, 140),
    };
  } finally {
    store.close();
  }
}

async function runLiveFallbackTest(
  groqBaseUrl: string,
  groqModel: string,
  nimBaseUrl: string,
  nimApiKey: string,
  nimModel: string
): Promise<void> {
  const eventBus = new EventBus();
  const events: RuntimeEvent[] = [];
  eventBus.onEvent((ev) => events.push(ev));

  const badGroq = new OpenAICompatibleProvider({
    name: 'groq',
    label: 'Groq',
    baseUrl: groqBaseUrl,
    apiKey: 'gsk_invalid_forced_fallback_test_00000000',
    defaultModel: groqModel,
  });
  const goodNim = new OpenAICompatibleProvider({
    name: 'nim',
    label: 'NVIDIA NIM',
    baseUrl: nimBaseUrl,
    apiKey: nimApiKey,
    defaultModel: nimModel,
  });

  const router = new ModelRouter({
    providers: [badGroq, goodNim],
    rules: {
      fastProvider: 'groq',
      reasoningProvider: 'nim',
      maxRetriesPerProvider: 0,
      baseBackoffMs: 100,
    },
    rateTracker: new ProviderRateTracker(),
    eventBus,
  });

  // Short non-reasoning prompt intentionally selects Groq first -> 401 fails -> NIM takes over
  const res = await router.completeWithFallback(
    [{ role: 'user', content: 'Say "fallback ok" and nothing else.' }],
    [],
    {
      sessionId: 'smoke-fallback',
      runId: 'run-fallback-1',
      prompt: 'hi',
      step: 0,
      messageCount: 1,
      complexity: 'low',
    }
  );

  const fallbackEvent = events.find(
    (e): e is Extract<RuntimeEvent, { type: 'model_routed' }> =>
      e.type === 'model_routed' && e.provider === 'nim' && e.fallbackFrom === 'groq'
  );

  if (!fallbackEvent) {
    throw new Error(`Expected model_routed fallback event from groq -> nim, got: ${JSON.stringify(events)}`);
  }

  console.log(
    `[fallback-live] PASS: primary=groq failed -> provider=${res.provider} model=${res.model} reason="${fallbackEvent.reason}" fallbackFrom=${fallbackEvent.fallbackFrom} latencyMs=${res.latencyMs} tokens=${res.tokensIn}+${res.tokensOut} text="${res.text.trim()}"`
  );
}

async function main(): Promise<void> {
  const config = loadConfigFromEnv(process.env);
  const groqEntry = config.providers.find((p) => p.id === 'groq');
  const nimEntry = config.providers.find((p) => p.id === 'nim');
  const groqKey = groqEntry?.apiKey?.trim();
  const nimKey = nimEntry?.apiKey?.trim();

  if (!groqKey && !nimKey) {
    console.error('Set GROQ_API_KEY and/or NVIDIA_API_KEY in .env to run live smoke tests.');
    process.exit(1);
  }

  const tempRoot = mkdtempSync(path.join(tmpdir(), 'harness-live-smoke-'));
  mkdirSync(path.join(tempRoot, 'src'), { recursive: true });
  writeFileSync(path.join(tempRoot, 'src', 'status.txt'), 'HARNESS_OK_42', 'utf8');

  try {
    const reports: ProviderSmokeReport[] = [];

    if (groqKey && groqEntry) {
      const groq = new OpenAICompatibleProvider({
        name: groqEntry.id,
        label: groqEntry.label,
        baseUrl: groqEntry.baseUrl,
        apiKey: groqKey,
        defaultModel: groqEntry.models[0]!,
      });
      reports.push(await runProviderSmoke(groq, tempRoot));
    }

    if (nimKey && nimEntry) {
      const nim = new OpenAICompatibleProvider({
        name: nimEntry.id,
        label: nimEntry.label,
        baseUrl: nimEntry.baseUrl,
        apiKey: nimKey,
        defaultModel: nimEntry.models[0]!,
      });
      reports.push(await runProviderSmoke(nim, tempRoot));
    }

    console.log('\n=== Live Provider Smoke Results ===');
    for (const r of reports) {
      console.log(
        `[${r.provider}] model=${r.model} latencyMs=${r.latencyMs} tokensIn=${r.tokensIn} tokensOut=${r.tokensOut} streamedChunks=${r.streamedChunks} toolCalls=${r.toolCallsExecuted} reply="${r.finalPreview}"`
      );
    }

    if (nimKey && nimEntry && groqEntry) {
      console.log('\n=== Live Router Fallback Test (bad Groq key -> NIM) ===');
      await runLiveFallbackTest(
        groqEntry.baseUrl,
        groqEntry.models[0]!,
        nimEntry.baseUrl,
        nimKey,
        nimEntry.models[0]!
      );
    } else {
      console.log('\n[fallback-live] Skipped: NVIDIA_API_KEY is not set.');
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[smoke-live] FAILED:', err);
  process.exit(1);
});
