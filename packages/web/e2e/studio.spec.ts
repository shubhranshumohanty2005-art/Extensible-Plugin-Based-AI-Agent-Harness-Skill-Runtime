import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
  let tempRoot = '';
  let page: Page;
  let serverUrl = '';
  let authToken = '';
  let activeSessionWorkspace = '';
  const observedUrls: string[] = [];
  const screenshotsDir = path.resolve(fileURLToPath(new URL('../../../docs/screenshots', import.meta.url)));

  test.beforeAll(async () => {
    const launched = await launchDeterministicBrowser();
    browser = launched.browser;
    skipReason = launched.skipReason;
    if (!browser) return;

    tempRoot = mkdtempSync(path.join(tmpdir(), 'harness-e2e-'));
    const workspacesRoot = path.join(tempRoot, 'workspaces');
    const repoPluginsDir = path.resolve(fileURLToPath(new URL('../../../plugins', import.meta.url)));
    const repoSkillsDir = path.resolve(fileURLToPath(new URL('../../../skills', import.meta.url)));
    const repoSampleDir = path.resolve(fileURLToPath(new URL('../../../samples/vulnerable-app', import.meta.url)));
    const emulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim();

    const baseConfig = loadConfigFromEnv({
      HOST: '127.0.0.1',
      PORT: '0',
      DB_PATH: path.join(tempRoot, 'e2e.db'),
      AUTH_DISABLED: 'false',
      REQUIRE_EMAIL_VERIFIED: 'true',
      BOOTSTRAP_ADMIN_EMAIL: 'e2e-admin@example.com',
      FIREBASE_PROJECT_ID:
        process.env.FIREBASE_PROJECT_ID?.trim() ||
        process.env.GCLOUD_PROJECT?.trim() ||
        'demo-agent-harness',
      ...(emulatorHost ? { FIREBASE_AUTH_EMULATOR_HOST: emulatorHost } : {}),
      SANDBOX_MODE: 'local',
      PLUGINS_DIR: repoPluginsDir,
      SKILLS_DIR: repoSkillsDir,
      HARNESS_WORKSPACES_DIR: workspacesRoot,
      HARNESS_ALLOWED_PARENTS: `${workspacesRoot},${path.dirname(repoSampleDir)}`,
      HARNESS_DEFAULT_SAMPLE_DIR: repoSampleDir,
    });

    const groqModel = baseConfig.providers.find((p) => p.id === 'groq')?.models[0] ?? 'fast-model';
    const nimModel = baseConfig.providers.find((p) => p.id === 'nim')?.models[0] ?? 'reasoning-model';

    const scriptedProvider: ModelProvider = {
      name: 'groq',
      label: 'Groq',
      defaultModel: groqModel,
      models: [groqModel],
      roles: ['fast'],
      enabled: true,
      isConfigured: () => true,
      async *chat(messages, _tools, _ctx, opts) {
        const userPrompts = messages.filter((m) => m.role === 'user').map((m) => m.content);
        const latestUser = userPrompts[userPrompts.length - 1] ?? '';
        const toolResults = messages.filter((m) => m.role === 'tool');

        if (latestUser.toLowerCase().includes('slow cancel')) {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 6_000);
            opts?.signal?.addEventListener('abort', () => {
              clearTimeout(t);
              resolve();
            });
          });
          if (opts?.signal?.aborted) throw new Error('Aborted');
          yield { type: 'text_delta', text: 'Late output' };
          yield { type: 'finish', reason: 'stop' };
          return;
        }

        if (latestUser.includes('notes/summary.md')) {
          if (!toolResults.some((m) => m.name === 'write_file')) {
            yield {
              type: 'tool_call_delta',
              index: 0,
              id: 'e2e_write_summary',
              name: 'write_file',
              argumentsDelta: JSON.stringify({
                path: 'notes/summary.md',
                content: '# Audit Summary\n- SQL injection found in `src/usersRepo.ts` line 13.\n',
              }),
            };
            yield { type: 'usage', tokensIn: 160, tokensOut: 32 };
            yield { type: 'finish', reason: 'tool_calls' };
            return;
          }
          yield { type: 'text_delta', text: 'Created notes/summary.md with the SQL injection finding.' };
          yield { type: 'usage', tokensIn: 210, tokensOut: 22 };
          yield { type: 'finish', reason: 'stop' };
          return;
        }

        // First prompt: "Audit src/ for SQL injection"
        if (toolResults.length === 0) {
          yield {
            type: 'tool_call_delta',
            index: 0,
            id: 'e2e_search_1',
            name: 'search_files',
            argumentsDelta: '{"pattern":"SELECT","directory":"src"}',
          };
          yield { type: 'usage', tokensIn: 110, tokensOut: 20 };
          yield { type: 'finish', reason: 'tool_calls' };
          return;
        }
        yield {
          type: 'text_delta',
          text: 'SQL injection vulnerability found in src/usersRepo.ts (unparameterized email interpolation).',
        };
        yield { type: 'usage', tokensIn: 190, tokensOut: 26 };
        yield { type: 'finish', reason: 'stop' };
      },
    };

    const nimAltProvider: ModelProvider = new MockProvider({
      name: 'nim',
      defaultModel: nimModel,
      handler: () => [
        { type: 'text_delta', text: 'NIM branch secondary verification complete.' },
        { type: 'usage', tokensIn: 180, tokensOut: 32 },
        { type: 'finish', reason: 'stop' },
      ],
    });

    app = await buildHarnessServer({
      config: baseConfig,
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

  test('1. starts on landing, authenticates via login, and creates a sample workspace session', async () => {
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

    await page.getByTestId('new-session-title-input').fill('E2E Sample Audit');
    await page.getByTestId('workspace-mode-select').selectOption('sample');
    await page.getByTestId('create-session-btn').click();
    await expect(page.getByRole('button', { name: /E2E Sample Audit/i })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('active-workspace-path')).toContainText('workspaces', { timeout: 10_000 });
    activeSessionWorkspace = (await page.getByTestId('active-workspace-path').textContent()) ?? '';
    expect(activeSessionWorkspace).toContain('workspaces');
  });

  test('2. audits src/ for SQL injection in sample workspace, creates notes/summary.md with diff modal, and views it in Open files', async () => {
    test.skip(!browser, skipReason);

    await page.getByRole('combobox', { name: 'Provider override' }).selectOption('groq');
    await page.getByRole('textbox', { name: 'Agent prompt' }).fill('Audit src/ for SQL injection');
    await page.getByTestId('send-prompt-btn').click();

    await expect(page.getByTestId('sse-event-feed')).toContainText('SQL injection vulnerability found', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('run-budget-indicator')).toContainText('tok');

    // Now request write_file into nested notes/summary.md -> inspect diff preview -> approve
    await page.getByRole('textbox', { name: 'Agent prompt' }).fill('Create notes/summary.md');
    await page.getByTestId('send-prompt-btn').click();

    const modal = page.getByTestId('approval-modal');
    await expect(modal).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('approval-tool-name')).toHaveText('write_file');
    await expect(page.getByTestId('approval-diff-preview')).toContainText('+++ b/notes/summary.md');

    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      mkdirSync(screenshotsDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotsDir, 'approval-modal.png'), fullPage: false });
    }

    await page.getByTestId('approval-approve-btn').click();
    await expect(modal).toBeHidden({ timeout: 10_000 });
    await expect(page.getByTestId('sse-event-feed')).toContainText(
      'Created notes/summary.md with the SQL injection finding.',
      { timeout: 15_000 }
    );

    // Switch right panel to "Open files" and preview notes/summary.md
    await page.getByTestId('right-tab-files').click();
    await expect(page.getByTestId('open-files-panel')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('open-file-item-notes/summary.md').click();
    await expect(page.getByTestId('open-file-preview')).toContainText('SQL injection found', {
      timeout: 10_000,
    });

    // Switch back to Inspector and verify DAG node & file on disk inside workspaces/<sessionId>
    await page.getByTestId('right-tab-inspector').click();
    const sessions = app?.store.listSessions('e2e-admin', 'admin') ?? [];
    const createdWs = sessions[0]?.workspaceRoot ?? '';
    expect(existsSync(path.join(createdWs, 'notes', 'summary.md'))).toBe(true);
    expect(readFileSync(path.join(createdWs, 'notes', 'summary.md'), 'utf8')).toContain('SQL injection');

    // Toggle to dark mode (if OS prefers light), verify true-black palette, then toggle back to light & check unchanged
    const initialTheme = await page.locator('html').getAttribute('data-theme');
    if (initialTheme !== 'dark') {
      await page.getByTestId('theme-toggle-btn').click();
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const darkPalette = await page.evaluate(() => {
      const els = [
        ['body', document.body],
        ['sidebar', document.querySelector('.studio-sidebar')],
        ['node', document.querySelector('.dag-node')],
      ] as const;
      const out: Record<string, { r: number; g: number; b: number } | null> = {};
      for (const [k, el] of els) {
        if (!el) {
          out[k] = null;
          continue;
        }
        const m = getComputedStyle(el).backgroundColor.match(/\d+/g);
        out[k] = m && m.length >= 3 ? { r: Number(m[0]), g: Number(m[1]), b: Number(m[2]) } : null;
      }
      return out;
    });
    expect(darkPalette.body).toEqual({ r: 0, g: 0, b: 0 });
    expect(darkPalette.sidebar).toEqual({ r: 10, g: 10, b: 10 });
    expect(darkPalette.node).toEqual({ r: 17, g: 17, b: 17 });
    for (const sample of [darkPalette.body!, darkPalette.sidebar!, darkPalette.node!]) {
      expect(sample.b - sample.r).toBeLessThanOrEqual(8);
    }

    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const lightBodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBodyBg).toBe('rgb(241, 245, 249)');
    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      mkdirSync(screenshotsDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotsDir, 'studio-dag.png'), fullPage: false });
    }
  });

  test('3. presses Stop to cancel a slow run and records CANCELLED state', async () => {
    test.skip(!browser, skipReason);

    await page.getByRole('combobox', { name: 'Provider override', exact: true }).selectOption('groq');
    await page.getByRole('textbox', { name: 'Agent prompt' }).fill('slow cancel test');
    await page.getByTestId('send-prompt-btn').click();

    const stopBtn = page.getByTestId('stop-run-btn');
    await expect(stopBtn).toBeVisible({ timeout: 10_000 });
    await stopBtn.click();
    await expect(page.getByTestId('sse-event-feed')).toContainText('[cancelled]', { timeout: 10_000 });
  });

  test('4. forks onto NIM branch, checks Diff & Cost chart, and edits Admin Settings with audit entry', async () => {
    test.skip(!browser, skipReason);

    // Fork first DAG node onto nim-branch and run NIM turn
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

    // Switch to Diff & Cost tab and assert branch diff & Groq vs NIM cost comparison chart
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
    }

    // Switch to Admin tab -> check Auto Fetch & Model Management -> Settings & Registry -> toggle Auto-Update & update Max Steps -> verify audit entry
    await page.getByTestId('tab-admin').click();
    await expect(page.getByTestId('admin-panel')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('auto-update-card')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('model-state-groq')).toBeVisible();
    await page.getByTestId('admin-tab-settings').click();
    await expect(page.getByTestId('admin-settings-panel')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('settings-auto-update-enabled').check();
    await page.getByTestId('settings-auto-model-upgrade').selectOption('auto-upgrade');
    await page.getByTestId('settings-max-steps').fill('12');
    await page.getByTestId('save-settings-btn').click();
    await expect(page.getByTestId('admin-panel')).toContainText('Runtime settings saved and audited.', {
      timeout: 10_000,
    });

    await page.getByTestId('admin-tab-telemetry').click();
    await expect(page.getByTestId('auto-update-card')).toContainText('Scheduler: ON', { timeout: 10_000 });
    await expect(page.getByTestId('auto-update-card')).toContainText('auto-upgrade');
    await expect(page.getByTestId('admin-panel')).toContainText('settings.update', { timeout: 10_000 });

    if (process.env.CAPTURE_SCREENSHOTS === 'true') {
      await page.screenshot({ path: path.join(screenshotsDir, 'admin-panel.png'), fullPage: false });
    }

    for (const url of observedUrls) {
      expect(url).not.toContain('token=');
      expect(url).not.toContain('ticket=');
      expect(url).not.toContain(authToken);
    }
  });
});
