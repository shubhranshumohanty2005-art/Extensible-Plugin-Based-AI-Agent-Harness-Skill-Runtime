# Auto Fetch, Scheduled Dependency Updates & Automatic Model Failover Guide

The harness includes two complementary automation layers:

1. **In-process Auto Fetch & Model Management (`AUTO_UPDATE_*` / `AUTO_MODEL_UPGRADE`)**: Optional scheduled ticks that refresh provider catalogs, verify tool-calling models, automatically fail over retired/broken defaults, and notify admins of new GitHub releases without mutating running code.
2. **GitHub Actions Scheduled Updates (`.github/workflows/auto-update.yml`, `.github/workflows/dependabot-auto-merge.yml`)**: Weekly PR-based dependency updates (minor/patch only) and auto-merge for green patch/minor Dependabot PRs.

> [!IMPORTANT]
> To allow `.github/workflows/auto-update.yml` to open PRs using `GITHUB_TOKEN`, enable **Settings -> Actions -> General -> Workflow permissions -> Allow GitHub Actions to create and approve pull requests** in the GitHub repository settings (least-privilege `contents: read` default remains safe because `auto-update.yml` scopes `contents: write` and `pull-requests: write` to the PR job).

---

## 1. Scheduler Configuration

Auto-fetch scheduling is **disabled by default** (`AUTO_UPDATE_ENABLED=false`) so production instances never perform background model probes unless explicitly opted in.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `AUTO_UPDATE_ENABLED` | `false` | Enables (`true`) or disables (`false`) the background 5-field cron scheduler. |
| `AUTO_UPDATE_CRON` | `0 3 * * *` | 5-field cron expression (`minute hour dom month dow`) evaluated in `AUTO_UPDATE_TZ`. |
| `AUTO_UPDATE_TZ` | `Asia/Kolkata` | Valid IANA timezone used when evaluating cron ticks and quiet hours. |
| `AUTO_UPDATE_QUIET_START` | *(unset)* | Optional `HH:MM` (24h) start of quiet window; scheduled ticks inside quiet hours record `skipped: quiet_hours`. |
| `AUTO_UPDATE_QUIET_END` | *(unset)* | Optional `HH:MM` (24h) end of quiet window (supports midnight wrap, e.g. `22:00`–`06:00`). |
| `AUTO_MODEL_UPGRADE` | `failover-only` | Model policy: `off` \| `failover-only` \| `auto-upgrade`. |
| `AUTO_UPDATE_PROBE_TIMEOUT_MS` | `12000` | Timeout per lightweight `probe_ping` tool-calling probe (`<= 30000`). |
| `AUTO_UPDATE_PROBE_MAX_TOKENS` | `48` | Max output tokens per candidate probe (`<= 256`). |
| `AUTO_UPDATE_MAX_PROBE_CANDIDATES` | `5` | Max allowed catalog candidates probed per provider per tick (`<= 20`). |
| `AUTO_UPDATE_FAILURE_THRESHOLD` | `2` | Consecutive failed probes on the active default before failover triggers (`<= 10`). |
| `AUTO_UPDATE_PROMOTION_STREAK` | `3` | Consecutive passes a higher-scored challenger needs before `auto-upgrade` switches (`<= 10`). |
| `AUTO_UPDATE_PROMOTION_MARGIN` | `5` | Minimum score advantage over the current default required to promote. |
| `AUTO_UPDATE_TRIAL_WINDOW_MS` | `86400000` | Post-promotion live monitoring window (default 24h) for automatic rollback. |
| `AUTO_UPDATE_ROLLBACK_ERROR_RATE` | `0.35` | Live error-rate threshold (during trial window) triggering auto-rollback. |
| `AUTO_UPDATE_ROLLBACK_MIN_SAMPLES` | `3` | Minimum completed trial requests required before evaluating auto-rollback. |
| `AUTO_UPDATE_GITHUB_REPO` | `shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime` | Repository queried via GitHub Releases API for non-destructive version alerts. |

All schedule/mode fields can also be updated at runtime by an admin via `PATCH /admin/settings` (`autoUpdate`) or the **Admin -> Settings / Auto Fetch** panel, and immediately reschedule cleanly without restarting the server.

### Cron Examples

- **Daily at 03:00 IST (default when enabled)**:
  ```env
  AUTO_UPDATE_ENABLED=true
  AUTO_UPDATE_CRON=0 3 * * *
  AUTO_UPDATE_TZ=Asia/Kolkata
  AUTO_MODEL_UPGRADE=failover-only
  ```
- **Weekly every Sunday at 04:30 UTC**:
  ```env
  AUTO_UPDATE_ENABLED=true
  AUTO_UPDATE_CRON=30 4 * * 0
  AUTO_UPDATE_TZ=UTC
  AUTO_MODEL_UPGRADE=auto-upgrade
  ```
- **Nightly tick skipping peak traffic quiet hours (`22:00`–`06:00` IST)**:
  ```env
  AUTO_UPDATE_ENABLED=true
  AUTO_UPDATE_CRON=0 * * * *
  AUTO_UPDATE_TZ=Asia/Kolkata
  AUTO_UPDATE_QUIET_START=22:00
  AUTO_UPDATE_QUIET_END=06:00
  ```

> [!NOTE]
> Each scheduled tick adds up to 30 seconds of random jitter, holds an in-process overlap lock (`already_running`), and backs off exponentially (1m, 2m, 4m, ... up to 60m) if all network checks fail.

---

## 2. What Each Tick Does

1. **Refresh & probe model catalogs (`groq`, `nim`, and configured OpenAI-compatible providers)**:
   - Queries `/models` for each configured non-mock provider.
   - Unless `AUTO_MODEL_UPGRADE=off`, runs capped lightweight `probe_ping` tool-calling probes on up to `AUTO_UPDATE_MAX_PROBE_CANDIDATES` eligible candidates (`probeMaxTokens=48`, temperature `0`).
   - Evaluates retirement failover (`failover-only` / `auto-upgrade`) or streak promotion (`auto-upgrade`), persists state in SQLite (`provider_model_states`, `auto_update_runs`, `auto_update_meta`), and synchronizes `runtime_settings` (`defaultModels`) so changes survive server restarts.
2. **Re-scan local plugins & skills**:
   - Reloads `./plugins` (`pluginManager.loadAll()`) and re-indexes `./skills` (`skillManager.index.loadFromDirectory(...)`) so newly dropped or updated extensions take effect cleanly.
3. **Read-only GitHub Release check**:
   - Fetches `https://api.github.com/repos/<owner>/<repo>/releases/latest` using `If-None-Match` ETag caching (`200` / `304`) and respects `X-RateLimit-Remaining: 0`.
   - Surfaces an **Update available** banner and audit log (`auto_update.app_update_available`) when a newer release exists—never self-updating running code.

---

## 3. Model Policy Modes

| Mode | Catalog Sync | Probes (`probe_ping`) | Retirement Failover | Request-Time `model_not_found` Retry | Proactive Upgrade |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `off` | Yes | No | No | No | No |
| `failover-only` *(default)* | Yes | Yes | Yes (immediately if missing from `/models`, after `AUTO_UPDATE_FAILURE_THRESHOLD` failed probes, or on runtime 404 / decommissioned) | Yes (single automatic retry on next verified model) | No |
| `auto-upgrade` | Yes | Yes | Yes | Yes | Yes (after `3` passing ticks and `>= 5` score margin) |

- **Request-time recovery**: If a live request hits `model_not_found`, `model_decommissioned`, or a 404/410 model-missing error (while failover is enabled), `ModelRouter` calls `handleModelNotFound`, switches that provider to the best verified model, updates runtime settings, logs `provider.model_failover`, and retries the failed step **once** transparently.

---

## 4. Candidate Scoring & Guardrails

Verified tool-calling candidates are scored on a **0–100 scale**:

| Signal | Max Points | Basis |
| :--- | :--- | :--- |
| Probe Latency | `35` | `35 * (1 - min(latencyMs, 5000) / 5000)` |
| Context Window | `20` | `>=128k: 20`, `>=64k: 16`, `>=32k: 12`, `>=8k: 8`, otherwise `4` (unknown: `10`) |
| Rate-Limit Headroom | `15` | From `x-ratelimit-remaining-tokens / limit-tokens` (fallback: remaining requests / default `10`) |
| Recency & Model Tier | `30` | Version numbers, `YYYYMMDD` date tags, and chat parameter tier (`>=70B` / `>=20B` / `>=7B`) |

### Safety Guardrails

- **Blocked specialty/unstable classes**: `isBlockedModelClass` rejects `preview`, `experimental`, `exp`, `vision`, `vl`, `vlm`, `llava`, `pixtral`, `paligemma`, `internvl`, `embed`, `embedding`, `whisper`, `tts`, `audio`, `speech`, `guard`, `shield`, `moderation`, `rerank`, `safety`, `prompt-guard`, and `reward`.
- **Per-provider allowlists / denylists**: Configure glob or `/regex/` patterns under `autoUpdate.allowlists` and `autoUpdate.denylists` in `harness.config.json` or `PATCH /admin/settings`.
- **Mock & routing untouched**: `MOCK_PROVIDER` (`mock-harness-v1`) is never modified or probed; explicit routing rules (`fast` / `reasoning`, retries, fallback chains) are preserved.
- **Anti-thrashing hysteresis**: `auto-upgrade` requires `promotionStreakRequired` (`3`) consecutive winning ticks and at least `promotionMargin` (`5`) points above the current model.
- **Trial auto-rollback**: During `trialWindowMs` (24h), if `liveErrors / total >= rollbackErrorRateThreshold` (`0.35`) with at least `rollbackMinSamples` (`3`) requests, the provider automatically reverts to `previousModel` and logs `provider.model_auto_rollback`.

---

## 5. Rollback & Admin Controls

- **Admin Panel (`#/studio` -> Admin -> Auto Fetch & Model Management)**:
  - View next scheduled tick, recent run history (`trigger`, `status`, probed/verified counts, failovers/upgrades), and warning banners (`Failover` / `Auto-rollback` / `Update available`).
  - Trigger an immediate check with **Run Check Now** (`POST /admin/auto-update/run`).
  - Revert any switched provider back to `previousModel` with one click via **Rollback to `<previous>`** (`POST /admin/models/rollback`).
- **RBAC**: Non-admin roles receive HTTP `403` on `/admin/auto-update/*`, `/admin/models/rollback`, and `/admin/settings`.

---

## 6. What Auto-Update Does NOT Do

To keep production containers immutable and avoid unexpected restarts or breaking changes:

- It **does NOT** run `git pull`, `npm`/`pnpm install`, rebuild assets, or overwrite the running application inside containers.
- It **does NOT** upgrade major dependency versions (`Dependabot` and `.github/workflows/auto-update.yml` open PRs; major bumps stay manual).
- It **does NOT** modify `MOCK_PROVIDER` or rewrite routing rules.
- It **does NOT** bypass branch protection—even patch/minor PRs only auto-merge after `build-test-and-docker` passes cleanly.

---

## 7. Manual App Update & Container Rollback (GHCR)

When the Admin banner reports a newer GitHub Release (`vX.Y.Z`):

1. **Verify cryptographic build provenance before pulling**:
   ```bash
   gh attestation verify oci://ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:vX.Y.Z \
     --owner shubhranshumohanty2005-art
   ```
2. **Pull, back up `/app/data`, and recreate the container**:
   ```bash
   docker pull ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:vX.Y.Z
   docker compose up -d harness-server
   ```
   *(Or see [`DEPLOY.md`](./DEPLOY.md#3-container-deployment-docker-run--docker-compose) and [`PRODUCTION-CHECKLIST.md`](./PRODUCTION-CHECKLIST.md#7-rollback-procedure-previous-ghcr-tag) for `docker run`, volume backup, and instant tag rollback steps.)*
