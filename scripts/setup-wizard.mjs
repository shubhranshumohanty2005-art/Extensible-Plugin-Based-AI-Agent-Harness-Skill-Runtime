import { existsSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

const ROOT_DIR = process.cwd();
const ENV_PATH = path.join(ROOT_DIR, '.env');
const ENV_EXAMPLE_PATH = path.join(ROOT_DIR, '.env.example');

function parseEnvFile(text) {
  const map = new Map();
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (m) {
      map.set(m[1], m[2].trim());
    }
  }
  return map;
}

function upsertEnvKeys(rawText, updates) {
  const lines = rawText.split(/\r?\n/);
  const seen = new Set();
  const nextLines = lines.map((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (!m) return line;
    const key = m[1];
    if (key in updates) {
      seen.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) {
      nextLines.push(`${k}=${v}`);
    }
  }
  return nextLines.join('\n').replace(/\n*$/, '\n');
}

function promptQuestion(rl, label, currentValue, { secret = false } = {}) {
  return new Promise((resolve) => {
    const hint = currentValue
      ? secret
        ? '[configured; Enter to keep]'
        : `[${currentValue}]`
      : '[optional; Enter to skip]';
    const fullPrompt = `${label} ${hint}: `;

    if (!secret || !process.stdin.isTTY) {
      rl.question(fullPrompt, (ans) => {
        const trimmed = ans.trim();
        resolve(trimmed || currentValue || '');
      });
      return;
    }

    process.stdout.write(fullPrompt);
    const stdin = process.stdin;
    const prevRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    let buffer = '';

    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(Boolean(prevRaw));
    };

    const onData = (chunk) => {
      const ch = chunk.toString('utf8');
      if (ch === '\r' || ch === '\n') {
        cleanup();
        process.stdout.write('\n');
        resolve(buffer.trim() || currentValue || '');
      } else if (ch === '\u0003') {
        cleanup();
        process.stdout.write('\n');
        process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        if (buffer.length > 0) {
          buffer = buffer.slice(0, -1);
        }
      } else {
        buffer += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function pingModelsEndpoint(label, baseUrl, apiKey) {
  if (!apiKey) {
    console.log(`[setup] ${label}: skipped (no API key configured)`);
    return;
  }
  const url = `${baseUrl.replace(/\/+$/, '')}/models`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const body = await res.json();
      const count = Array.isArray(body?.data) ? body.data.length : 0;
      console.log(`[setup] ${label}: reachable (HTTP 200, ${count} models discovered)`);
    } else {
      console.log(`[setup] ${label}: responded HTTP ${res.status} (check key or model configuration)`);
    }
  } catch (err) {
    console.log(`[setup] ${label}: unreachable (${err instanceof Error ? err.message : 'network error'})`);
  }
}

async function main() {
  console.log('============================================================================');
  console.log('  Agent Harness Interactive Setup Wizard');
  console.log('============================================================================');

  if (!existsSync(ENV_PATH)) {
    if (!existsSync(ENV_EXAMPLE_PATH)) {
      console.error('[setup] Neither .env nor .env.example was found.');
      process.exit(1);
    }
    copyFileSync(ENV_EXAMPLE_PATH, ENV_PATH);
    console.log('[setup] Created .env from .env.example');
  }

  const rawEnv = readFileSync(ENV_PATH, 'utf8');
  const existing = parseEnvFile(rawEnv);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const updates = {};
    updates.GROQ_API_KEY = await promptQuestion(rl, 'Groq API Key', existing.get('GROQ_API_KEY') ?? '', {
      secret: true,
    });
    updates.NVIDIA_API_KEY = await promptQuestion(
      rl,
      'NVIDIA NIM API Key',
      existing.get('NVIDIA_API_KEY') ?? '',
      { secret: true }
    );
    updates.FIREBASE_PROJECT_ID = await promptQuestion(
      rl,
      'Firebase Project ID',
      existing.get('FIREBASE_PROJECT_ID') ?? ''
    );
    updates.GOOGLE_APPLICATION_CREDENTIALS = await promptQuestion(
      rl,
      'Firebase Admin JSON path',
      existing.get('GOOGLE_APPLICATION_CREDENTIALS') ?? ''
    );
    updates.BOOTSTRAP_ADMIN_EMAIL = await promptQuestion(
      rl,
      'Bootstrap Admin Email',
      existing.get('BOOTSTRAP_ADMIN_EMAIL') ?? ''
    );
    updates.HARNESS_ALLOWED_PARENTS = await promptQuestion(
      rl,
      'Allowed Workspace Parent Folders (comma-separated)',
      existing.get('HARNESS_ALLOWED_PARENTS') || './workspaces,./samples'
    );

    if (!updates.GROQ_API_KEY && !updates.NVIDIA_API_KEY) {
      updates.MOCK_PROVIDER = 'true';
    } else if (!existing.get('MOCK_PROVIDER')) {
      updates.MOCK_PROVIDER = 'false';
    }

    const updatedEnv = upsertEnvKeys(rawEnv, updates);
    writeFileSync(ENV_PATH, updatedEnv, 'utf8');
    console.log('\n[setup] Updated .env (values never echoed).');

    console.log('[setup] Checking provider connectivity...');
    await pingModelsEndpoint(
      'Groq',
      existing.get('GROQ_BASE_URL') || 'https://api.groq.com/openai/v1',
      updates.GROQ_API_KEY
    );
    await pingModelsEndpoint(
      'NVIDIA NIM',
      existing.get('NVIDIA_BASE_URL') || 'https://integrate.api.nvidia.com/v1',
      updates.NVIDIA_API_KEY
    );

    console.log('\n[setup] Running Firebase auth check (scripts/check-auth-setup.mjs)...');
    try {
      execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'check-auth-setup.mjs')], {
        stdio: 'inherit',
      });
    } catch {
      console.log(
        '[setup] Auth check reported missing Firebase Admin or Web credentials. You can either complete .env or set AUTH_DISABLED=true for loopback dev mode.'
      );
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('[setup] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
