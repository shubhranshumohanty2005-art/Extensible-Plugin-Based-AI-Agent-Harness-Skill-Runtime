import 'dotenv/config';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildHarnessServer, loadConfigFromEnv } from '../packages/server/dist/index.js';
import { MockProvider } from '../packages/core/dist/index.js';

async function readSseStream(url: string, headers: Record<string, string>): Promise<void> {
  const response = await fetch(url, { headers });
  if (!response.ok || !response.body) {
    throw new Error(`SSE connection failed: HTTP ${response.status}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      idx = buffer.indexOf('\n\n');

      const dataLine = block
        .split('\n')
        .find((l) => l.startsWith('data:'));
      if (!dataLine) continue;

      const event = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
      const type = String(event.type);
      if (type === 'text_delta') {
        process.stdout.write(String(event.text ?? ''));
      } else if (type === 'skill_loaded') {
        console.log(
          `\n[event:skill_loaded] skills=${JSON.stringify(event.skills)} tokensSaved=${String(event.tokensSaved)}`
        );
      } else if (type === 'model_routed') {
        console.log(
          `[event:model_routed] provider=${String(event.provider)} model=${String(event.model)} reason="${String(event.reason)}"`
        );
      } else if (type === 'tool_call') {
        console.log(`\n[event:tool_call] ${String(event.name)}(${JSON.stringify(event.args)})`);
      } else if (type === 'tool_result') {
        console.log(`[event:tool_result] ${String(event.name)} -> ${JSON.stringify(event.result ?? event.error).slice(0, 140)}`);
      } else if (type === 'skill_evicted') {
        console.log(
          `\n[event:skill_evicted] skills=${JSON.stringify(event.skills)} reason=${String(event.reason)} tokensFreed=${String(event.tokensFreed)}`
        );
      } else if (type === 'done') {
        console.log(
          `\n[event:done] headNodeId=${String(event.headNodeId)} steps=${String(event.steps)} totalTokens=${String(event.totalTokens)}`
        );
      } else if (type === 'error') {
        console.error(`\n[event:error] ${String(event.message)}`);
      }
    }
  }
}

async function main(): Promise<void> {
  const externalUrl = process.env.HARNESS_SERVER_URL?.trim();
  let apiKey = process.env.HARNESS_API_KEY?.trim() || '';

  let baseUrl = externalUrl || '';
  let cleanupDemoWorkspace: (() => Promise<void>) | null = null;

  if (!externalUrl) {
    // Prepare isolated workspace with sample vulnerable src/ file so the demo stays clean
    const demoRoot = mkdtempSync(path.join(tmpdir(), 'harness-demo-'));
    mkdirSync(path.join(demoRoot, 'src'), { recursive: true });
    writeFileSync(
      path.join(demoRoot, 'src', 'usersRepo.ts'),
      [
        'export async function findUserByEmail(db: { query: (sql: string) => Promise<unknown> }, email: string) {',
        '  // Intentional SQL injection sample for security-audit skill demo',
        '  const sql = `SELECT id, email, role FROM users WHERE email = \'${email}\'`;',
        '  return db.query(sql);',
        '}',
        '',
      ].join('\n'),
      'utf8'
    );

    const hasRealProvider = Boolean(process.env.GROQ_API_KEY || process.env.NVIDIA_API_KEY);
    const config = loadConfigFromEnv({
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      DB_PATH: path.join(demoRoot, 'demo.db'),
      AUTH_DISABLED: 'true',
      MOCK_PROVIDER: hasRealProvider ? process.env.MOCK_PROVIDER || 'false' : 'true',
      WORKSPACE_ROOT: demoRoot,
      PLUGINS_DIR: path.resolve(process.cwd(), 'plugins'),
      SKILLS_DIR: path.resolve(process.cwd(), 'skills'),
    });

    const app = await buildHarnessServer({
      config,
      providers: hasRealProvider ? undefined : [new MockProvider()],
      enablePluginWatcher: false,
    });

    const address = await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    baseUrl = address;

    // Issue a harness API key if HARNESS_API_KEY was not provided in env
    if (!apiKey) {
      const keyRes = await fetch(`${baseUrl}/auth/api-keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'demo-cli', scopes: ['*'] }),
      });
      const keyJson = (await keyRes.json()) as { apiKey: string };
      apiKey = keyJson.apiKey;
      console.log('[cli] Issued ephemeral HARNESS_API_KEY (redacted)');
    }

    cleanupDemoWorkspace = async () => {
      await app.close();
      rmSync(demoRoot, { recursive: true, force: true });
    };
  }

  try {
    const authHeaders: Record<string, string> = apiKey
      ? { Authorization: `Bearer ${apiKey}` }
      : {};

    // 1. Verify identity via /auth/me
    const meRes = await fetch(`${baseUrl}/auth/me`, { headers: authHeaders });
    if (!meRes.ok) throw new Error(`/auth/me failed: ${meRes.status}`);
    const me = (await meRes.json()) as Record<string, unknown>;
    console.log(`[cli] Authenticated as uid=${String(me.uid)} role=${String(me.role)} via=${String(me.via)}`);

    // 2. Create session
    const sessRes = await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Security Audit Demo' }),
    });
    if (!sessRes.ok) throw new Error(`Create session failed: ${sessRes.status}`);
    const { session } = (await sessRes.json()) as { session: { id: string } };
    console.log(`[cli] Created session ${session.id}`);

    // 3. Start agent run with prompt matching security-audit skill
    const prompt = 'Audit src/ for SQL injection';
    console.log(`[cli] Sending prompt: "${prompt}"`);
    const msgRes = await fetch(`${baseUrl}/sessions/${session.id}/messages`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    if (!msgRes.ok) throw new Error(`POST /messages failed: ${msgRes.status}`);
    const { runId } = (await msgRes.json()) as { runId: string };

    // 4. Stream SSE lifecycle events
    await readSseStream(`${baseUrl}/sessions/${session.id}/stream?runId=${runId}`, authHeaders);

    // 5. Inspect committed DAG tree
    const treeRes = await fetch(`${baseUrl}/sessions/${session.id}/tree`, { headers: authHeaders });
    const tree = (await treeRes.json()) as {
      nodes: Array<{ id: string; parentId: string | null; type: string; provider: string | null }>;
      branches: Array<{ branchLabel: string; headNodeId: string }>;
    };
    console.log(`\n[cli] DAG committed ${tree.nodes.length} immutable node(s):`);
    for (const node of tree.nodes) {
      console.log(`  - ${node.id.slice(0, 8)} [${node.type}] parent=${node.parentId?.slice(0, 8) ?? 'null'} provider=${node.provider ?? '-'}`);
    }
  } finally {
    if (cleanupDemoWorkspace) {
      await cleanupDemoWorkspace();
    }
  }
}

main().catch((err) => {
  console.error('[cli] Demo failed:', err);
  process.exit(1);
});
