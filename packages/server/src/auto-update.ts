import type { PluginManager } from '@agent-harness/core';
import type { SkillManager } from '@agent-harness/skills';
import type {
  AppUpdateStatusRecord,
  AutoUpdateRunRecord,
  HarnessStore,
  ProviderModelStateRecord,
} from '@agent-harness/store';
import type { ServerRuntimeConfig } from './config.js';
import { computeNextCronRunMs, isWithinQuietHours } from './cron.js';
import type { ModelManager } from './model-manager.js';

export interface AutoUpdateStatusSnapshot {
  enabled: boolean;
  schedule: {
    cron: string;
    timezone: string;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
    nextRunAt: number | null;
    lastRunAt: number | null;
    isRunning: boolean;
    backoffMs: number;
    consecutiveFailures: number;
  };
  mode: 'off' | 'failover-only' | 'auto-upgrade';
  appVersion: AppUpdateStatusRecord;
  providers: ProviderModelStateRecord[];
  history: AutoUpdateRunRecord[];
}

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]!
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export class AutoUpdateCoordinator {
  private readonly store: HarnessStore;
  private readonly modelManager: ModelManager;
  private readonly pluginManager: PluginManager;
  private readonly skillManager: SkillManager;
  private readonly skillsDir: string;
  private readonly getConfig: () => ServerRuntimeConfig;
  private readonly currentAppVersion: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly jitterMaxMs: number;
  private readonly redact: (msg: string) => string;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextRunAt: number | null = null;
  private isRunning = false;
  private consecutiveFailures = 0;
  private backoffMs = 0;
  private rateLimitResetAtMs = 0;

  constructor(options: {
    store: HarnessStore;
    modelManager: ModelManager;
    pluginManager: PluginManager;
    skillManager: SkillManager;
    skillsDir?: string;
    getConfig: () => ServerRuntimeConfig;
    currentAppVersion: string;
    fetchFn?: typeof fetch;
    now?: () => number;
    jitterMaxMs?: number;
    redact?: (msg: string) => string;
  }) {
    this.store = options.store;
    this.modelManager = options.modelManager;
    this.pluginManager = options.pluginManager;
    this.skillManager = options.skillManager;
    this.skillsDir = options.skillsDir ?? options.getConfig().paths.skillsDir;
    this.getConfig = options.getConfig;
    this.currentAppVersion = options.currentAppVersion;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => Date.now());
    this.jitterMaxMs = options.jitterMaxMs ?? 30_000;
    this.redact = options.redact ?? ((m) => m);
  }

  start(): void {
    this.scheduleNext();
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextRunAt = null;
  }

  reschedule(): void {
    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const cfg = this.getConfig().autoUpdate;
    if (!cfg.enabled) {
      this.nextRunAt = null;
      return;
    }

    const baseNow = this.now();
    let targetMs = computeNextCronRunMs(cfg.cron, cfg.timezone, baseNow);
    const jitter = this.jitterMaxMs > 0 ? Math.floor(Math.random() * this.jitterMaxMs) : 0;
    targetMs = Math.max(targetMs + jitter, baseNow + this.backoffMs);
    this.nextRunAt = targetMs;

    const maxSetTimeout = 2_147_483_647;
    const delay = Math.min(Math.max(100, targetMs - baseNow), maxSetTimeout);
    this.timer = setTimeout(() => {
      if (this.now() < targetMs) {
        // Long-horizon timer stepped cleanly
        this.scheduleNext();
        return;
      }
      void this.runTick('schedule', 'system').finally(() => {
        if (this.getConfig().autoUpdate.enabled) {
          this.scheduleNext();
        }
      });
    }, delay);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  private async checkGitHubRelease(): Promise<AppUpdateStatusRecord> {
    const cfg = this.getConfig().autoUpdate;
    const cached =
      this.store.getAutoUpdateMeta<AppUpdateStatusRecord>('app_release') ?? {
        currentVersion: this.currentAppVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: null,
        releaseName: null,
        checkedAt: null,
        etag: null,
      };

    const nowMs = this.now();
    if (this.rateLimitResetAtMs > nowMs) {
      return { ...cached, currentVersion: this.currentAppVersion };
    }

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'agent-harness-auto-update',
    };
    if (cached.etag) {
      headers['If-None-Match'] = cached.etag;
    }

    const res = await this.fetchFn(`https://api.github.com/repos/${cfg.githubRepo}/releases/latest`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10_000),
    });

    const remaining = res.headers.get('x-ratelimit-remaining');
    const resetHeader = res.headers.get('x-ratelimit-reset');
    if (remaining === '0' && resetHeader) {
      const resetSec = Number.parseInt(resetHeader, 10);
      if (Number.isFinite(resetSec)) {
        this.rateLimitResetAtMs = resetSec * 1000;
      }
    }

    if (res.status === 304) {
      const next: AppUpdateStatusRecord = {
        ...cached,
        currentVersion: this.currentAppVersion,
        checkedAt: nowMs,
      };
      this.store.setAutoUpdateMeta('app_release', next);
      return next;
    }

    if (res.status === 403 || res.status === 429) {
      return { ...cached, currentVersion: this.currentAppVersion };
    }

    if (!res.ok) {
      throw new Error(`GitHub releases check HTTP ${res.status}`);
    }

    const body = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      name?: string;
    };
    const rawTag = typeof body.tag_name === 'string' ? body.tag_name.trim() : '';
    const latestVersion = rawTag ? rawTag.replace(/^v/i, '') : null;
    const updateAvailable = Boolean(latestVersion && compareSemver(latestVersion, this.currentAppVersion) > 0);
    const next: AppUpdateStatusRecord = {
      currentVersion: this.currentAppVersion,
      latestVersion,
      updateAvailable,
      releaseUrl: typeof body.html_url === 'string' ? body.html_url : null,
      releaseName: typeof body.name === 'string' ? body.name : rawTag || null,
      checkedAt: nowMs,
      etag: res.headers.get('etag') ?? cached.etag ?? null,
    };
    this.store.setAutoUpdateMeta('app_release', next);

    if (updateAvailable && (!cached.updateAvailable || cached.latestVersion !== latestVersion)) {
      this.store.appendAuditLog({
        uid: 'system',
        action: 'auto_update.app_update_available',
        resource: `github:${cfg.githubRepo}`,
        result: 'allowed',
        details: {
          currentVersion: this.currentAppVersion,
          latestVersion,
          releaseUrl: next.releaseUrl,
        },
      });
    }

    return next;
  }

  async runTick(
    trigger: 'schedule' | 'manual',
    actorUid: string,
    ip?: string | null
  ): Promise<{ locked: boolean; skipped?: string; run?: AutoUpdateRunRecord; status: AutoUpdateStatusSnapshot }> {
    if (this.isRunning) {
      return { locked: true, skipped: 'already_running', status: this.getStatus() };
    }

    const cfg = this.getConfig();
    const startedAt = this.now();

    if (
      trigger === 'schedule' &&
      isWithinQuietHours(startedAt, cfg.autoUpdate.timezone, cfg.autoUpdate.quietHoursStart, cfg.autoUpdate.quietHoursEnd)
    ) {
      const skippedRun = this.store.insertAutoUpdateRun({
        trigger,
        startedAt,
        status: 'skipped',
        summary: { reason: 'quiet_hours' },
      });
      this.store.finishAutoUpdateRun(skippedRun.id, {
        finishedAt: this.now(),
        status: 'skipped',
        summary: { reason: 'quiet_hours' },
      });
      return { locked: false, skipped: 'quiet_hours', status: this.getStatus() };
    }

    this.isRunning = true;
    const run = this.store.insertAutoUpdateRun({ trigger, startedAt });

    try {
      // (a) Refresh Groq/NIM catalogs, run capped model probe & handle retirement/upgrade
      const modelRes = await this.modelManager.runTick(actorUid);

      // (b) Re-scan plugins and skills directories cleanly
      const plugins = await this.pluginManager.loadAll();
      const skills = this.skillManager.index.loadFromDirectory(this.skillsDir);

      // (c) Read-only ETag-cached GitHub Releases check
      let appUpdateError: string | null = null;
      let appRelease: AppUpdateStatusRecord | null = null;
      try {
        appRelease = await this.checkGitHubRelease();
      } catch (err) {
        appUpdateError = this.redact(err instanceof Error ? err.message : String(err));
      }

      const combinedErrors = [...modelRes.errors, ...(appUpdateError ? [`github: ${appUpdateError}`] : [])];
      const summary = {
        probed: modelRes.probed,
        verified: modelRes.verified,
        failovers: modelRes.failovers.length,
        upgrades: modelRes.upgrades.length,
        pluginsCount: plugins.length,
        skillsCount: skills.length,
        updateAvailable: appRelease?.updateAvailable ?? false,
        latestVersion: appRelease?.latestVersion ?? null,
        errors: combinedErrors,
      };

      const hasFatalFailure =
        (appUpdateError !== null && modelRes.verified === 0) ||
        (modelRes.errors.length > 0 && modelRes.verified === 0);
      if (hasFatalFailure) {
        this.consecutiveFailures += 1;
        this.backoffMs = Math.min(3_600_000, 60_000 * Math.pow(2, this.consecutiveFailures - 1));
      } else {
        this.consecutiveFailures = 0;
        this.backoffMs = 0;
      }

      const finishedAt = this.now();
      const statusVal = hasFatalFailure ? 'error' : 'success';
      this.store.finishAutoUpdateRun(run.id, {
        finishedAt,
        status: statusVal,
        summary,
        error: combinedErrors.length > 0 ? combinedErrors.join('; ') : null,
      });

      this.store.appendAuditLog({
        uid: actorUid,
        action: trigger === 'manual' ? 'auto_update.manual_run' : 'auto_update.scheduled_run',
        resource: 'auto_update',
        ip: ip ?? null,
        result: statusVal === 'error' ? 'error' : 'allowed',
        details: summary,
      });

      return {
        locked: false,
        run: {
          ...run,
          finishedAt,
          status: statusVal,
          summary,
          error: combinedErrors.length > 0 ? combinedErrors.join('; ') : null,
        },
        status: this.getStatus(),
      };
    } catch (err) {
      const msg = this.redact(err instanceof Error ? err.message : String(err));
      this.consecutiveFailures += 1;
      this.backoffMs = Math.min(3_600_000, 60_000 * Math.pow(2, this.consecutiveFailures - 1));
      const finishedAt = this.now();
      this.store.finishAutoUpdateRun(run.id, {
        finishedAt,
        status: 'error',
        summary: { errors: [msg] },
        error: msg,
      });
      this.store.appendAuditLog({
        uid: actorUid,
        action: trigger === 'manual' ? 'auto_update.manual_run' : 'auto_update.scheduled_run',
        resource: 'auto_update',
        ip: ip ?? null,
        result: 'error',
        details: { error: msg },
      });
      throw new Error(msg);
    } finally {
      this.isRunning = false;
    }
  }

  getStatus(): AutoUpdateStatusSnapshot {
    const cfg = this.getConfig().autoUpdate;
    const history = this.store.listAutoUpdateRuns(10);
    const appRelease =
      this.store.getAutoUpdateMeta<AppUpdateStatusRecord>('app_release') ?? {
        currentVersion: this.currentAppVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: null,
        releaseName: null,
        checkedAt: null,
        etag: null,
      };
    return {
      enabled: cfg.enabled,
      schedule: {
        cron: cfg.cron,
        timezone: cfg.timezone,
        quietHoursStart: cfg.quietHoursStart ?? null,
        quietHoursEnd: cfg.quietHoursEnd ?? null,
        nextRunAt: cfg.enabled ? this.nextRunAt : null,
        lastRunAt: history[0]?.startedAt ?? null,
        isRunning: this.isRunning,
        backoffMs: this.backoffMs,
        consecutiveFailures: this.consecutiveFailures,
      },
      mode: cfg.modelUpgradeMode,
      appVersion: {
        ...appRelease,
        currentVersion: this.currentAppVersion,
      },
      providers: this.modelManager.listStates(),
      history,
    };
  }
}
