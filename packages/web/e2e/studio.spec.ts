import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, chromium, type Browser, type Page } from '@playwright/test';
import { buildHarnessServer, loadConfigFromEnv, type HarnessApp } from '../../server/dist/index.js';
import { MockProvider, type ModelProvider } from '../../core/dist/index.js';
import type { DecodedFirebaseToken, FirebaseAuthVerifier } from '../../auth/dist/index.js';

async function launchDeterministicBrowser(): Promise<{
  browser: Browser | null;
  skipReason?: string;
}> {
  const configuredChannel = process.env.PW_CHANNEL?.trim();
  const channel =
    configuredChannel === 'chromium'
      ? undefined
      : configuredChannel || (process.platform === 'win32' ? 'msedge' : undefined);
  const label = configuredChannel || (channel ?? 'bundled-chromium');
  try {
    const browser = await chromium.launch({
      headless: true,
      ...(channel ? { channel } : {}),
      timeout: 30_000,
    });
    return { browser };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const skipReason = `Playwright browser unavailable (PW_CHANNEL=${label}): ${msg}`;
    console.warn(`[e2e] ${skipReason}`);
    return {
      browser: null,
      skipReason,
    };
  }
}

async function signInEmulatorAdmin(emulatorHost: string): Promise<string> {
  const res = await fetch(
    `http://${emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestUri: 'http://127.0.0.1',
        postBody: `id_token=${JSON.stringify({
          sub: 'e2e-google-admin',
          email: 'e2e-admin@example.com',
          email_verified: true,
          name: 'E2E Admin',
        })}&providerId=google.com`,
        returnSecureToken: true,
        returnIdpCredential: true,
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`Emulator sign-in failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { idToken: string };
  return data.idToken;
}

function makeMockVerifier(): FirebaseAuthVerifier {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  return {
    async verifyIdToken(token: string): Promise<DecodedFirebaseToken> {
      if (token === 'e2e-admin-token') {
        return {
          uid: 'e2e-admin',
          email: 'e2e-admin@example.com',
          email_verified: true,
          role: 'admin',
          exp: futureExp,
        };
      }
      throw new Error('Invalid token');
    },
    async setCustomUserClaims() {},
    async revokeRefreshTokens() {},
    async updateUser() {},
    async getUser(uid) {
      return { uid };
    },
    async getUserByEmail(email) {
      return { uid: 'e2e-admin', email };
    },
  };
}

test.describe.serial('Phase 4 DAG Studio E2E', () => {
  let browser: Browser | null = null;
  let skipReason: string | undefined;
  let app: HarnessApp | undefined;
  let page: Page;
  let tempRoot = '';
  let serverUrl = '';
  let authToken = '';
  const observedUrls: string[] = [];
  const screenshotsDir = path.resolve(fileURLToPath(new URL('../../../docs/screenshots', import.meta.url)));

  test.beforeAll(async () => {
    const launched = await launchDeterministicBrowser();
    browser = launched.browser;
    skipReason = launched.skipReason;
    if (!browser) return;

    tempRoot = mkdtempSync(path.join(tmpdir(), 'harness-e2e-'));
    mkdirSync(path.join(tempRoot, 'src'), { recursive: true });
    writeFileSync(path.join(tempRoot, 'src', 'app.ts'), 'export const ok = true;\n', 'utf8');

    const repoPluginsDir = path.resolve(fileURLToPath(new URL('../../../plugins', import.meta.url)));
    const repoSkillsDir = path.resolve(fileURLToPath(new URL('../../../skills', import.meta.url)));
    const emulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim();

    const scriptedProvider: ModelProvider = new MockProvider({
      name: 'groq',
      defaultModel: 'openai/gpt-oss-20b',
      handler: (messages) => {
        const toolResults = messages.filter((m) => m.role === 'tool');
        if (toolResults.length === 0) {
          return [
            {
              type: 'tool_call_delta',
              index: 0,
              id: 'e2e_read_1',
              name: 'read_file',
              argumentsDelta: '{"path":"src/app.ts"}',
            },
            { type: 'usage', tokensIn: 120, tokensOut: 25 },
            { type: 'finish', reason: 'tool_calls' },
          ];
        }
        if (toolResults.length === 1) {
          return [
            {
              type: 'tool_call_delta',
              index: 0,
              id: 'e2e_write_2',
              name: 'write_file',
              argumentsDelta:
                '{"path":"src/audit-report.md","content":"# Audit Report\\nAll checks verified."}',
            },
            { type: 'usage', tokensIn: 200, tokensOut: 35 },
            { type: 'finish', reason: 'tool_calls' },
          ];
        }
        return [
          { type: 'text_delta', text: 'Completed audit and wrote src/audit-report.md after approval.' },
          { type: 'usage', tokensIn: 240, tokensOut: 18 },
          { type: 'finish', reason: 'stop' },
        ];
      },
    });

    const nimAltProvider: ModelProvider = new MockProvider({
      name: 'nim',
      defaultModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      handler: () => [
        { type: 'text_delta', text: 'NIM branch secondary verification complete.' },
        { type: 'usage', tokensIn: 180, tokensOut: 32 },
        { type: 'finish', reason: 'stop' },
      ],
    });

    const config = loadConfigFromEnv({
      HOST: '127.0.0.1',
      PORT: '0',
      DB_PATH: path.join(tempRoot, 'e2e.db'),
      AUTH_DISABLED: 'false',
      REQUIRE_EMAIL_VERIFIED: 'true',
      BOOTSTRAP_ADMIN_EMAIL: 'e2e-admin@example.com',
      FIREBASE_PROJECT_ID: 'extensible-plugin-based-ai',
      ...(emulatorHost ? { FIREBASE_AUTH_EMULATOR_HOST: emulatorHost } : {}),
      SANDBOX_MODE: 'local',
      WORKSPACE_ROOT: tempRoot,
      PLUGINS_DIR: repoPluginsDir,
      SKILLS_DIR: repoSkillsDir,
    });

    app = await buildHarnessServer({
      config,
      firebaseVerifier: emulatorHost ? undefined : makeMockVerifier(),
      providers: [scriptedProvider, nimAltProvider],
      enablePluginWatcher: false,
    });

    serverUrl = await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    authToken = emulatorHost ? await signInEmulatorAdmin(emulatorHost) : 'e2e-admin-token';

    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('request', (req) => {
      observedUrls.push(req.url());
    });
    await page.goto(serverUrl, { waitUntil: 'domcontentloaded' });
  });

  test.afterAll(async () => {
    await page?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await app?.close().catch(() => {});
    if (tempRoot) {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test('1. starts on landing, navigates to login, completes Google auth, and creates a session', async () => {
    test.skip(!browser, skipReason);

    await expect(page.getByTestId('landing-page')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('landing-signin-btn')).toBeVisible();
    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      mkdirSync(screenshotsDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotsDir, 'landing.png'), fullPage: false });
    }

    await page.getByTestId('landing-signin-btn').click();
    await expect(page.getByTestId('login-card')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('google-signin-btn')).toBeVisible();
    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      mkdirSync(screenshotsDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotsDir, 'login.png'), fullPage: false });
    }

    const emulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
    if (emulatorHost) {
      await expect(page.getByTestId('auth-mode-badge')).toContainText(/Emulator/i);
      const [popup] = await Promise.all([
        page.waitForEvent('popup', { timeout: 15_000 }),
        page.getByTestId('google-signin-btn').click(),
      ]);
      await popup.waitForLoadState('domcontentloaded');
      const existingAccount = popup.getByText('e2e-admin@example.com').first();
      await expect(existingAccount).toBeVisible({ timeout: 10_000 });
      await existingAccount.click();
    } else {
      await page.getByTestId('dev-auth-toggle').click();
      await page.getByTestId('bearer-token-input').fill(authToken);
      await page.getByTestId('connect-token-btn').click();
    }

    await expect(page.getByTestId('studio-shell')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('actor-email')).toHaveText('e2e-admin@example.com', { timeout: 10_000 });
    await expect(page.getByTestId('actor-role-badge')).toHaveText('admin', { timeout: 10_000 });
    await expect(page.getByTestId('tab-admin')).toBeVisible();

    await page.getByTestId('new-session-title-input').fill('E2E Studio Audit');
    await page.getByRole('button', { name: 'Create new session' }).click();
    await expect(page.getByRole('button', { name: /E2E Studio Audit/i })).toBeVisible({ timeout: 10_000 });
  });

  test('2. sends prompt, streams initial nodes onto DAG canvas, and pauses for high-risk write_file approval', async () => {
    test.skip(!browser, skipReason);

    await page.getByRole('combobox', { name: 'Provider override' }).selectOption('groq');
    await page.getByRole('textbox', { name: 'Agent prompt' }).fill('Read src/app.ts and write src/audit-report.md');
    await page.getByTestId('send-prompt-btn').click();

    const modal = page.getByTestId('approval-modal');
    await expect(modal).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('approval-tool-name')).toHaveText('write_file');
    await expect(modal).toContainText('RISK: HIGH');
    await expect(page.getByTestId(/^dag-node-/).first()).toBeVisible({ timeout: 10_000 });

    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      mkdirSync(screenshotsDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotsDir, 'approval-modal.png'), fullPage: false });
    }
  });

  test('3. clicks Approve, verifies high-risk tool_result node on canvas and inspector, and captures DAG screenshot', async () => {
    test.skip(!browser, skipReason);

    await page.getByTestId('approval-approve-btn').click();
    await expect(page.getByTestId('approval-modal')).toBeHidden({ timeout: 10_000 });

    await expect(page.getByTestId('sse-event-feed')).toContainText('[done]', { timeout: 15_000 });
    await expect(page.getByTestId('sse-event-feed')).toContainText(
      'Completed audit and wrote src/audit-report.md after approval.'
    );

    // Expand collapsed chain so all intermediate tool_call and tool_result nodes are visible on the DAG canvas
    const autoCollapseBtn = page.getByTestId('auto-collapse-btn');
    if ((await autoCollapseBtn.textContent())?.includes('On')) {
      await autoCollapseBtn.click();
    }

    const writeResultNode = page
      .getByTestId(/^dag-node-/)
      .filter({ hasText: 'tool_result' })
      .filter({ hasText: 'write_file' });
    await expect(writeResultNode).toBeVisible({ timeout: 10_000 });
    await writeResultNode.click();

    await expect(page.getByTestId('node-inspector')).toContainText('src/audit-report.md');
    await expect(page.getByTestId('provider-badge-groq').first()).toBeVisible();
    expect(existsSync(path.join(tempRoot, 'src', 'audit-report.md'))).toBe(true);
    expect(readFileSync(path.join(tempRoot, 'src', 'audit-report.md'), 'utf8')).toContain('All checks verified');

    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      mkdirSync(screenshotsDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotsDir, 'studio-dag.png'), fullPage: false });
    }
  });

  test('4. forks branch via right-click, runs NIM turn, verifies branch diff view, cost comparison chart, and admin view', async () => {
    test.skip(!browser, skipReason);

    const firstNode = page.getByTestId(/^dag-node-/).first();
    await firstNode.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Fork from here/i }).click();

    const forkDialog = page.getByRole('dialog');
    await expect(forkDialog).toBeVisible();
    await forkDialog.getByRole('textbox', { name: /Branch Label/i }).fill('nim-branch');
    await forkDialog.getByRole('textbox', { name: /Override Prompt/i }).fill('Verify via NIM');
    await forkDialog.getByRole('combobox', { name: /Provider Override/i }).selectOption('nim');
    await forkDialog.getByRole('button', { name: /Create Fork Branch/i }).click();
    await expect(forkDialog).toBeHidden({ timeout: 10_000 });

    await expect(page.getByRole('combobox', { name: 'Target branch' })).toHaveValue('nim-branch', {
      timeout: 10_000,
    });
    await page.getByRole('combobox', { name: 'Provider override', exact: true }).selectOption('nim');
    await page.getByRole('textbox', { name: 'Agent prompt' }).fill('Double-check with NIM');
    await page.getByTestId('send-prompt-btn').click();

    await expect(page.getByTestId('sse-event-feed')).toContainText('NIM branch secondary verification complete.', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('provider-badge-nim').first()).toBeVisible({ timeout: 10_000 });

    // Switch to Diff & Cost tab and assert real diff & Groq vs NIM chart entries
    await page.getByTestId('tab-compare').click();
    await expect(page.getByTestId('branch-diff-cost')).toBeVisible();
    await expect(page.getByTestId('branch-diff-columns')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('diff-branch-a')).toContainText('main');
    await expect(page.getByTestId('diff-branch-b')).toContainText('nim-branch');
    await expect(page.getByTestId('cost-branch-table')).toContainText('main');
    await expect(page.getByTestId('cost-branch-table')).toContainText('nim-branch');

    const chartImg = page.getByRole('img', { name: /Provider latency and token comparison chart/i });
    await expect(chartImg).toBeVisible();
    await expect(chartImg).toContainText('groq');
    await expect(chartImg).toContainText('nim');

    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      await page.screenshot({ path: path.join(screenshotsDir, 'branch-diff-cost.png'), fullPage: false });
      await page.getByTestId('tab-admin').click();
      await expect(page.getByTestId('admin-panel')).toBeVisible({ timeout: 10_000 });
      await page.screenshot({ path: path.join(screenshotsDir, 'admin-panel.png'), fullPage: false });
    }

    // Confirm no request URL ever leaked a token or ticket in query string
    for (const url of observedUrls) {
      expect(url).not.toContain('token=');
      expect(url).not.toContain('ticket=');
      expect(url).not.toContain(authToken);
    }
  });
});
