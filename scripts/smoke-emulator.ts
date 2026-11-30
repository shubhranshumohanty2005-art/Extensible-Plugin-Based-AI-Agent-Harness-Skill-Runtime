import 'dotenv/config';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildHarnessServer, loadConfigFromEnv } from '../packages/server/dist/index.js';
import { MockProvider } from '../packages/core/dist/index.js';

const execFileAsync = promisify(execFile);

interface EmulatorIdpResponse {
  idToken: string;
  localId: string;
  email: string;
  refreshToken: string;
}

async function signInGoogleEmulatorUser(emulatorHost: string, email: string): Promise<EmulatorIdpResponse> {
  const url = `http://${emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-emulator-api-key`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestUri: 'http://127.0.0.1',
      postBody: `id_token=${JSON.stringify({
        sub: 'google-test-sub-1001',
        email,
        email_verified: true,
        name: 'Harness Emulator User',
      })}&providerId=google.com`,
      returnSecureToken: true,
      returnIdpCredential: true,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Emulator Google sign-in failed (${res.status}): ${body}`);
  }
  return (await res.json()) as EmulatorIdpResponse;
}

async function refreshEmulatorToken(emulatorHost: string, refreshToken: string): Promise<string> {
  const url = `http://${emulatorHost}/securetoken.googleapis.com/v1/token?key=fake-emulator-api-key`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`Emulator token refresh failed (${res.status}): ${await res.text()}`);
  }
  const json = (await res.json()) as { id_token: string };
  return json.id_token;
}

async function main(): Promise<void> {
  const emulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim() || '127.0.0.1:9099';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = emulatorHost;
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || 'extensible-plugin-based-ai';
  process.env.FIREBASE_PROJECT_ID = projectId;

  // Probe emulator reachability first
  try {
    await fetch(`http://${emulatorHost}/`);
  } catch (err) {
    console.error(
      `Firebase Auth Emulator is not reachable at http://${emulatorHost}. Start it via:\n` +
        `  firebase emulators:exec --only auth --project ${projectId} "tsx scripts/smoke-emulator.ts"`
    );
    process.exit(1);
  }

  const tempRoot = mkdtempSync(path.join(tmpdir(), 'harness-emu-'));
  mkdirSync(path.join(tempRoot, 'src'), { recursive: true });
  writeFileSync(
    path.join(tempRoot, 'src', 'usersRepo.ts'),
    'export const findUser = (id: string) => `SELECT * FROM users WHERE id = \'${id}\'`;\n',
    'utf8'
  );

  const testEmail = 'emulator-google@example.com';

  const config = loadConfigFromEnv({
    ...process.env,
    HOST: '127.0.0.1',
    PORT: '0',
    DB_PATH: path.join(tempRoot, 'emu.db'),
    AUTH_DISABLED: 'false',
    REQUIRE_EMAIL_VERIFIED: 'true',
    ALLOW_SELF_SERVE: 'true',
    FIREBASE_PROJECT_ID: projectId,
    FIREBASE_AUTH_EMULATOR_HOST: emulatorHost,
    BOOTSTRAP_ADMIN_EMAIL: '',
    MOCK_PROVIDER: 'true',
    WORKSPACE_ROOT: tempRoot,
    PLUGINS_DIR: path.resolve(process.cwd(), 'plugins'),
    SKILLS_DIR: path.resolve(process.cwd(), 'skills'),
  });

  const app = await buildHarnessServer({
    config,
    providers: [new MockProvider()],
    enablePluginWatcher: false,
  });

  try {
    const serverUrl = await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    console.log(`[smoke-emulator] Server listening on ${serverUrl} (emulator=${emulatorHost})`);

    // 1. Sign in Google test user in Firebase Auth Emulator
    const signedIn = await signInGoogleEmulatorUser(emulatorHost, testEmail);
    const verifier = app.authService.getFirebaseVerifier();
    if (verifier) {
      await verifier.setCustomUserClaims(signedIn.localId, { role: 'user' });
    }
    const idToken = await refreshEmulatorToken(emulatorHost, signedIn.refreshToken);
    console.log(`[smoke-emulator] Signed in emulator Google user uid=${signedIn.localId} email=${signedIn.email}`);

    // 2. Call GET /auth/me with Firebase ID token
    const meRes = await fetch(`${serverUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!meRes.ok) {
      throw new Error(`GET /auth/me failed (${meRes.status}): ${await meRes.text()}`);
    }
    const me = (await meRes.json()) as { uid: string; email: string; role: string; via: string };
    console.log(`[smoke-emulator] GET /auth/me -> uid=${me.uid} email=${me.email} role=${me.role} via=${me.via}`);

    // 3. Mint an API key using the verified Firebase ID token
    const keyRes = await fetch(`${serverUrl}/auth/api-keys`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'emulator-smoke-cli', scopes: ['*'] }),
    });
    if (!keyRes.ok) {
      throw new Error(`POST /auth/api-keys failed (${keyRes.status}): ${await keyRes.text()}`);
    }
    const { apiKey } = (await keyRes.json()) as { apiKey: string };
    console.log('[smoke-emulator] Minted ephemeral HARNESS_API_KEY (redacted)');

    // 4. Execute examples/cli.ts against the authenticated server using that API key
    const tsxCli = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [tsxCli, path.resolve(process.cwd(), 'examples', 'cli.ts')],
      {
        cwd: process.cwd(),
        shell: false,
        env: {
          ...process.env,
          HARNESS_SERVER_URL: serverUrl,
          HARNESS_API_KEY: apiKey,
        },
      }
    );
    console.log('\n=== CLI Demo Output (via Emulator-minted API Key) ===');
    console.log(stdout);
    if (stderr.trim()) console.error(stderr);
  } finally {
    await app.close();
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[smoke-emulator] FAILED:', err);
  process.exit(1);
});
