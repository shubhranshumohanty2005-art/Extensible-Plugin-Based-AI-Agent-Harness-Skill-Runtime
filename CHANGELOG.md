# Changelog

All notable changes across Phases 1 through 4 of **Extensible Plugin-Based AI Agent Harness & Skill Runtime**.

## [1.2.1] - 2026-12-03

### True-Black Dark Theme, Persistence & Contrast Polish

### Changed
- **Neutral True-Black Dark Palette (`packages/web/src/styles.css`, `packages/web/src/App.tsx`)**:
  - Replaced blue-tinted navy dark surfaces (`#090e1a`, `#0f1628`, `#131c33`, `#233052`) with neutral true-black and near-black CSS custom properties (`--bg: #000000`, `--surface: #0a0a0a`, `--surface-2: #111111`, `--border: #1f1f1f`, `--border-strong: #2a2a2a`, `--border-control: #636363`, `--text: #f4f4f5`, `--text-muted: #a1a1aa`), matching React Flow `--xy-*` canvas/minimap/controls/edge overrides and dark scrollbars (`color-scheme: dark`), while leaving light mode and semantic branch/node-type/button accents unchanged.
  - Added `localStorage` (`harness_studio_theme`) persistence and `prefers-color-scheme: light` initialization/listener for the Studio theme toggle.
- **Tests & Documentation (`packages/web/src/studio.test.tsx`, `packages/web/vitest.config.ts`, `packages/web/e2e/studio.spec.ts`, `README.md`)**:
  - Added unit/RTL and Playwright E2E assertions verifying neutral true-black computed backgrounds (`b - r <= 8`), unchanged light-mode styles, and persisted theme toggling; documented dark theme tokens in `README.md`.

---

## [1.2.0] - 2026-12-03

### Scheduled Auto Fetch, Automatic Model Failover/Upgrade & Dependency Automation

### Added
- **In-Process Auto Fetch Scheduler & Model Lifecycle Manager (`packages/server/src/cron.ts`, `packages/server/src/model-manager.ts`, `packages/server/src/auto-update.ts`)**:
  - 5-field cron scheduler with IANA timezone evaluation (`AUTO_UPDATE_CRON="0 3 * * *"`, `AUTO_UPDATE_TZ="Asia/Kolkata"`), optional midnight-wrapping quiet hours (`AUTO_UPDATE_QUIET_START` / `AUTO_UPDATE_QUIET_END`), jitter, overlap lock, and exponential backoff; **disabled by default (`AUTO_UPDATE_ENABLED=false`)**.
  - Refreshes `/models` catalogs for Groq, NVIDIA NIM, and configured OpenAI-compatible providers (`OpenAICompatibleProvider.listModelCatalog`), executes capped lightweight `probe_ping` tool-calling checks, re-scans local `./plugins` and `./skills`, and checks GitHub Releases with ETag (`200` / `304`) and rate-limit caching without ever self-updating application binaries.
  - Supports `AUTO_MODEL_UPGRADE=off | failover-only | auto-upgrade` (default `failover-only`): switches away immediately when a default leaves `/models` or fails repeated probes, recovers transparently once on request-time `model_not_found` / decommissioned errors (`ModelRouterHooks`), promotes higher-scoring models only after consecutive passing ticks + margin, and auto-rolls back on elevated trial error rates while leaving `MOCK_PROVIDER` and routing rules untouched.
- **Persistence, API & Studio Admin Controls (`packages/store`, `packages/server`, `packages/web`)**:
  - Added SQLite tables (`provider_model_states`, `auto_update_runs`, `auto_update_meta`), admin routes (`GET /admin/auto-update/status`, `POST /admin/auto-update/run`, `POST /admin/models/rollback`), live `PATCH /admin/settings` schedule/mode reconfiguration, and Studio Admin panel banners, status card, manual run button, and one-click model rollback.
- **GitHub Actions Scheduled Dependency Workflows (`.github/workflows/auto-update.yml`, `.github/workflows/dependabot-auto-merge.yml`)**:
  - Weekly cron + `workflow_dispatch` runner for minor/patch PRs via SHA-pinned `peter-evans/create-pull-request`, plus SHA-pinned Dependabot auto-merge for green patch/minor PRs (`gh pr merge --auto --squash`, majors excluded).
- **Documentation (`docs/AUTO-UPDATE.md`, `.env.example`, `README.md`, `docs/DEPLOY.md`, `docs/PRODUCTION-CHECKLIST.md`)**:
  - Documented scheduler configuration, cron examples, scoring/guardrails, rollback, GitHub Actions PR permission prerequisite, and manual GHCR container upgrades.

---

## [1.1.13] - 2026-12-03

### Production Readiness Documentation & Dependency Security Patch

### Added
- **Production Readiness Checklist (`docs/PRODUCTION-CHECKLIST.md`, `docs/DEPLOY.md`, `README.md`)**:
  - Documented required environment variables and safe production defaults (`AUTH_DISABLED=false`, `CORS_ORIGINS`, Fastify rate limits, token/step budgets), persistent volume mounts (`/app/data`, `/app/workspaces`), SQLite/workspace backup & restore commands, `/health` & `/admin/audit*` operational endpoints, Caddy & nginx HTTPS/SSE configs, Firebase Authorized domains setup, and GHCR tag rollback procedures.

### Fixed
- **Transitive Security Override (`pnpm-workspace.yaml`, `pnpm-lock.yaml`)**:
  - Pinned `websocket-driver` to `>=0.8.2` (`0.8.3` resolved) to remediate `GHSA-j7r2-xppq-m353` (high severity memory exhaustion).

---

## [1.1.12] - 2026-12-03

### GitHub Artifact Attestations & Scheduled GHCR Image Re-Scanning

### Added
- **GitHub Artifact Attestations (`.github/workflows/release.yml`, `docs/DEPLOY.md`)**:
  - Attached `actions/attest-build-provenance` (`push-to-registry: true`) on non-dry-run GHCR releases using the pushed image digest and least-privilege `id-token: write` / `attestations: write` job permissions, and documented `gh attestation verify` usage.
- **Weekly Scheduled GHCR Image Scan (`.github/workflows/image-scan.yml`, `README.md`)**:
  - Added weekly Monday cron plus `workflow_dispatch` workflow to anonymously pull `:latest`, generate & upload Trivy SARIF to GitHub Code Scanning, and gate on fixable `HIGH`/`CRITICAL` CVEs.

---

## [1.1.11] - 2026-12-02

### Lockfile Drift Guard, Container Supply-Chain Hardening & Image Attestations

### Added
- **Lockfile & Manifest Drift Guard (`run.bat`, `run.sh`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `CONTRIBUTING.md`)**:
  - Enforced `pnpm install --frozen-lockfile` and `git diff --exit-code -- pnpm-lock.yaml package.json "packages/*/package.json"` across local checks and CI/Release pipelines to catch unstaged or out-of-sync manifests before push or tag.
- **Container Vulnerability Gate & Attestations (`.github/workflows/ci.yml`, `.github/workflows/release.yml`, `docs/DEPLOY.md`)**:
  - Added `aquasecurity/trivy-action` (`CRITICAL,HIGH`, `--ignore-unfixed`) pre-push scanning in CI and Release, enabled Buildx SLSA provenance (`provenance: true`) and SPDX SBOM (`sbom: true`) OCI attestations on GHCR releases, and documented `docker buildx imagetools inspect` verification steps.

### Changed
- **Runtime Container Hardening (`Dockerfile`)**:
  - Pruned devDependencies after build (`CI=true pnpm prune --prod`), upgraded Alpine OS runtime packages (`apk upgrade --no-cache`), and removed unused bundled `npm`/`corepack` from the runtime image (`0` HIGH/CRITICAL Trivy findings).

---

## [1.1.10] - 2026-12-02

### Minor Tooling Upgrades, Governance & Transitive Deprecation Documentation

### Changed
- **Tooling & UI Minor Updates (`package.json`, `packages/web/package.json`, `pnpm-workspace.yaml`, `Dockerfile`, `.github/ISSUE_TEMPLATE/bug_report.yml`, `README.md`)**:
  - Updated `lucide-react` from `^1.83.0` to `^1.86.0` (with `minimumReleaseAgeExclude` entry in `pnpm-workspace.yaml`) and `pnpm` from `12.23.0` to `12.25.1`.

### Added
- **Governance & Known Advisories (`.github/CODEOWNERS`, `README.md`, `docs/DEPLOY.md`)**:
  - Added `.github/CODEOWNERS` (`* @shubhranshumohanty2005-art`), documented the zero-CVE `node-domexception@1.0.0` transitive deprecation under `Known advisories`, and updated GHCR `v1.1.10` image references.

---

## [1.1.9] - 2026-12-02

### Vite 8 React Plugin Upgrade, Clean Audit & Documentation Sync

### Changed
- **`@vitejs/plugin-react` (`packages/web/package.json`, `pnpm-lock.yaml`)**:
  - Upgraded `@vitejs/plugin-react` from `4.3.4` to `6.3.0` alongside `vite@8.4.0`, removing peer dependency warnings, `vite:react-babel` esbuild deprecation warnings, and 38 obsolete Babel/transitive dev dependencies.
- **Documentation Consistency (`README.md`, `docs/DEPLOY.md`)**:
  - Updated documented Vitest workspace test counts (`69/69`: `store` 6, `auth` 4, `web` 16, `sandbox` 14, `skills` 5, `core` 14, `server` 10) and GHCR/Docker image tags.
- **Dependency Health**:
  - Confirmed `0` vulnerabilities across both full `pnpm audit` (prod + dev) and `pnpm audit --prod`.

---

## [1.1.8] - 2026-12-01

### Restored Auth Test Coverage, Tightened Dependabot Policy, Safe Dependency Upgrades & GHCR Docs

### Added
- **Firebase Auth Unit Coverage (`packages/web/src/firebase.test.ts`)**:
  - Restored the 3 original Web Studio Firebase Auth configuration tests (`firebaseConfig`, `createGoogleAuthProvider`, `initFirebaseAnalytics`) alongside the runtime emulator config test (`16/16` web tests, `69/69` total workspace suite).
- **GHCR Image Documentation (`README.md`, `docs/DEPLOY.md`)**:
  - Added public `docker pull ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:...` and `docker run` deployment examples.

### Changed
- **Dependabot Policy (`.github/dependabot.yml`)**:
  - Scoped `workspace-dependencies` npm grouping to `minor` and `patch` updates so major releases open separate PRs; configured `docker` updates to ignore `node` `semver-major` bumps so base images stay on the configured LTS line.
- **Verified Workspace Dependency Upgrades (`package.json`, `packages/*/package.json`, `pnpm-lock.yaml`)**:
  - Upgraded `10` individually-verified dependencies from PR `#7`: `@types/node` (`^26.6.11`), `dotenv` (`^18.0.10`), `chokidar` (`^6.0.0`), `@fastify/cors` (`^11.4.3`), `@fastify/rate-limit` (`^11.3.0`), `@types/better-sqlite3` (`^9.6.0`), `vite` (`^8.4.0`), `vitest` (`^5.1.2`), `firebase-admin` (`^14.5.1`), and `typescript` (`^7.0.2`). Left `@vitejs/plugin-react` at `4.3.4` until paired cleanly.

---

## [1.1.7] - 2026-11-30

### GHCR Release Automation, Dry-Run Validation & Node 24 Action Updates

### Fixed
- **Release Workflow GHCR Lowercase Image Tag (`.github/workflows/release.yml`)**:
  - Computed lowercase `IMAGE_REPO` via `tr '[:upper:]' '[:lower:]'` once per run in `$GITHUB_ENV` and applied `${{ env.IMAGE_REPO }}` across `docker/build-push-action` tags, OCI image labels, and `gh release` operations so mixed-case repository names build and push to GHCR cleanly.
  - Added least-privilege job permissions (`contents: write`, `packages: write`) and idempotent `gh release view` guard before `gh release create` so existing manual releases are never duplicated.

### Added
- **Release Workflow Dry-Run Dispatch (`.github/workflows/release.yml`)**:
  - Added `workflow_dispatch` with a `dry_run` boolean input (default `true`) that builds and verifies the locally loaded Docker tag without logging into GHCR, pushing, or creating a GitHub Release.
  - Updated pinned GitHub Actions across `.github/workflows/ci.yml` and `.github/workflows/release.yml` to Node 24 compatible major releases (`actions/checkout@v7.0.1`, `actions/setup-node@v7.1.0`, `actions/setup-java@v6.3.0`, `pnpm/action-setup@v6.1.1`, `docker/setup-buildx-action@v4.4.1`, `docker/login-action@v4.8.0`, `docker/build-push-action@v7.4.0`), validated cleanly with `actionlint`.

---

## [1.1.6] - 2026-11-30

### CI Emulator Auth Fix & Production Deployment Guide

### Fixed
- **Firebase Auth Emulator CI Initialization (`packages/web/src/firebase.ts`, `packages/web/src/App.tsx`, `packages/web/src/firebase.test.ts`)**:
  - Populated `authDomain` (`<projectId>.firebaseapp.com`) alongside `apiKey`, `appId`, and `projectId` in `getFirebaseApp()` when `packages/web/dist` is built without `VITE_FIREBASE_*` env vars (avoiding `auth/auth-domain-config-required` during `signInWithPopup` in Playwright CI).
  - Deferred `watchAuthState` and `resolveGoogleRedirectResult` subscription until `configureRuntimeAuthEmulator` completes after `GET /auth/config` loads.

### Added
- **Production Deployment Guide (`docs/DEPLOY.md`, `README.md`)**:
  - Added [`docs/DEPLOY.md`](./docs/DEPLOY.md) covering required secrets & build-time `VITE_FIREBASE_*` variables, Firebase production Authorized Domains & service-account setup, `docker compose` / `docker run` recipes (including the opt-in `docker-sandbox` socket warning), reverse-proxy HTTPS / SSE buffering settings, and a post-deploy smoke checklist, linked from `README.md`.

---

## [1.1.5] - 2026-11-30

### GitHub Repository URLs & Package Manifest Metadata

### Changed
- **Repository Links (`README.md`, `.github/ISSUE_TEMPLATE/config.yml`)**: Replaced `OWNER/REPO` placeholders with `shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime` for CI status badges, clone URL, and private security advisory link.
- **Package Manifests (`package.json`, `packages/*/package.json`)**: Added `repository`, `bugs`, and `homepage` metadata across the root and all 7 workspace packages (`1.1.5`).

---

## [1.1.4] - 2026-11-30

### Licensing Attribution, Linux DinD Sandbox Fix & Publish Checklist

### Changed
- **License & Package Attribution (`LICENSE`, `package.json`, `packages/*/package.json`)**:
  - Updated copyright holder in `LICENSE` to `Shubhranshu Mohanty` (MIT, 2026) and added matching `"author"` and `"license"` fields across root and workspace package manifests.
- **POSIX Docker-in-Docker & Container Readability (`packages/sandbox`, `README.md`)**:
  - Fixed `DockerExecutor` (`makeTreeReadableByContainer`) and `docker.test.ts` workspace directory permissions (`0755` / `0644` on POSIX) so non-root container UID `65534:65534` traverses ephemeral CoW and RO workspace mounts on Linux without `EACCES`.
  - Verified full `68/68` test suite (`REQUIRE_DOCKER=1`, zero skips) inside `node:22-bookworm` with `/var/run/docker.sock` and a shared host `TMPDIR`, and documented DinD requirements in `README.md`.

### Added
- **First-Publish Runbook & Placeholder Utility (`docs/PUBLISH-CHECKLIST.md`, `scripts/replace-placeholders.mjs`)**:
  - Added ordered pre-publish checklist targeting `shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime` plus `--dry-run`-capable placeholder replacer script.

---

## [1.1.3] - 2026-11-30

### Linux Verification, SHA-Pinned CI, Actionlint & Publish Metadata

### Added
- **SHA-Pinned CI & Dependabot (`.github/workflows/ci.yml`, `.github/dependabot.yml`)**:
  - Pinned all third-party GitHub Actions to full commit SHAs with version comments, added explicit least-privilege `permissions: contents: read` and `concurrency` cancellation, removed the conflicting explicit pnpm version input in favor of `packageManager`, fixed the `actionlint`-flagged `secrets` context reference in step `if:` (`HAS_LIVE_LLM_KEYS`), and validated `.github/workflows/ci.yml` cleanly with `rhysd/actionlint:latest`.
  - Added weekly Dependabot update schedules for `npm` (pnpm workspace), `github-actions`, and `docker`.
- **Community & Package Hygiene (`README.md`, `.github/ISSUE_TEMPLATE/`, `.github/PULL_REQUEST_TEMPLATE.md`, `packages/*/package.json`)**:
  - Added README CI/License/Node badges (with `OWNER/REPO` placeholders for remote setup), structured bug/feature issue forms + PR template, and `"files": ["dist"]` allowlists across all 7 workspace packages so `pnpm pack --dry-run` excludes tests, `.env*`, workspaces data, and live transcripts.
- **Native Linux Container Verification (`node:22-bookworm`)**:
  - Aligned `packageManager` (`pnpm@12.23.0`) and `engines` (`node >= 22.0.0`, `pnpm >= 12.0.0`) across `package.json`, `README.md`, and CI, and verified `./run.sh check` cleanly inside a native `node:22-bookworm` container (with Docker-in-Docker limitations documented).

### Security
- Sanitized developer prefix paths (`<custom-npm-prefix>`, `<USER_HOME>`) and legacy project identifiers in `docs/HARDCODED-AUDIT.md` (`secret-scan` CLEAN).

---

## [1.1.2] - 2026-11-30

### Public Publish Readiness, Cross-Platform Launchers & CI Hardening

### Security
- Verified all commits and tags (`22` commits, `286` unique blobs) contain zero leaked API keys, tokens, `.env` files, private keys, or Firebase service-account JSONs.
- Redacted all session, run, node, and tool-call UUIDs from `docs/live-runs/*.md` transcripts and expanded `.gitignore` to cover `harness.config.local.json`, `.firebase/`, and debug logs.
- Upgraded `vitest` across all workspace packages from `^3.0.4` to `^4.1.12`, eliminating all 5 dev-dependency vulnerabilities (`2` critical in `tinypool`, `3` moderate in `vitest` / `@vitest/mocker`) so full `pnpm audit` reports **0 known vulnerabilities**.
- Enforced blocking `pnpm audit --prod --audit-level=high` inside `run.bat check`, `run.sh check`, and GitHub Actions CI.

### Added
- **Cross-Platform Launcher (`run.sh`, `scripts/e2e-exec.sh`)**: Added Bash 3.2+ compatible launcher matching `run.bat` (`start`, `dev`, `demo`, `check`, `smoke`, `e2e`, `docker [probe]`, `setup`) with automatic `REQUIRE_DOCKER=1` export when Docker Engine is reachable and LF line endings via `.gitattributes`.
- **Hardened GitHub Actions CI (`.github/workflows/ci.yml`)**: Runs frozen-lockfile install, secret-scan, high/critical production audit gate, build, typecheck, lint, `REQUIRE_DOCKER=1` test suite with `node:22-alpine` pre-pull, and `./run.sh docker probe` (`GET /` and `GET /auth/config` -> `200`). Moved live Groq/NIM smoke (skipped when `GROQ_API_KEY` / `NVIDIA_API_KEY` secrets are absent) and Playwright + Firebase Auth Emulator E2E to a dedicated `workflow_dispatch` job.
- **Publish Documentation & Fresh-Clone Hygiene**: Updated `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, and `.env.example` with cross-platform Quickstart commands, `1.x` security support scope, relative links, and verified clean-clone bootstrap.

---

## [1.1.1] - 2026-11-30

### Security Patching, Docker Test Determinism & Regression Safety

### Security
- Eliminated all 4 production dependency vulnerabilities reported by `pnpm audit --prod` (2 high, 1 moderate, 1 low -> **0 known vulnerabilities**):
  - Upgraded `zod` across `@agent-harness/{auth,core,sandbox,server,skills,store}` from `^3.24.2` to `^4.6.7` and updated `ImportSessionSchema` (`z.record(z.string(), z.unknown())`) in `packages/server/src/config.ts` for Zod v4 compatibility.
  - Upgraded `firebase` in `@agent-harness/web` from `^11.4.0` to `^13.4.0`.
  - Added `pnpm-workspace.yaml` overrides pinning `@grpc/grpc-js` (`^1.14.7`) and `uuid` (`^11.1.1`).

### Fixed
- **Deterministic Live Docker Container Tests (`packages/sandbox`, `packages/server`, `run.bat`)**:
  - Updated `DockerExecutor.isAvailable(timeoutMs = 4000, retries = 2)` with proper `clearTimeout` cleanup and transient retry backoff so parallel workspace test execution does not falsely mark Docker unavailable under Windows worker contention.
  - Added `REQUIRE_DOCKER=1` enforcement to `docker.test.ts` and `app.test.ts` (and automatic `REQUIRE_DOCKER=1` propagation in `run.bat check` when Docker Engine is detected) so Docker container suites fail loudly instead of silently skipping when Docker is required.

### Added
- **v1.1.0 Reliability Regression Tests (`packages/core/src/agent-kernel.test.ts`)**:
  - Added unit/integration coverage for Groq HTTP `429` body `"try again in X.XXXs"` `retry-after` parsing, `12,000 ms` capped single-provider `429` cooldown wait, immediate multi-provider failover on `429`, empty toolless response nudge retry, and catch-path `finalizeCancelledRun` `{ cancelled: true }` DAG persistence.

---

## [1.1.0] - 2026-11-30

### Configuration Architecture, Workspace Isolation & Live Reliability Hardening

### Added
- **Unified Zod Configuration & 4-Tier Precedence (`harness.config.ts`, `packages/server`)**:
  - Added single Zod-validated `HarnessConfigSchema` with fail-fast `ConfigValidationError` (never exposing secret values), merging schema defaults -> env/`.env` -> optional `harness.config.json` / `harness.config.local.json` -> SQLite `runtime_settings`.
  - Generalized provider registry supporting custom OpenAI-compatible endpoints (`HARNESS_PROVIDERS_JSON` / JSON `providers[]`), startup `/models` discovery with automatic 404 fallback + `provider.model_fallback` auditing, `POST /providers/refresh`, masked `GET /config`, and audited `PATCH /admin/settings`.
- **Per-Session Workspaces & `${workspace}` Sandbox Policies (`packages/server`, `packages/sandbox`, `plugins/`, `packages/web`)**:
  - Sessions now isolate runs under `./workspaces/<sessionId>` (with `workspaceMode: "sample" | "empty" | "path"` and `samples/vulnerable-app` bundled cleanly), never defaulting to the harness repository root.
  - Enforced `workspace.allowedParents` (`HARNESS_ALLOWED_PARENTS` / `WORKSPACE_ALLOWED_PARENTS`), symlink/traversal checks, `${workspace}` manifest glob expansion across `fs-tools`, `git-auditor`, and `test-runner-plugin`, read-only `GET /sessions/:id/files` + `/files/read`, and Studio workspace picker + **Open files** preview panel.
- **Agent Kernel Reliability & Studio Controls (`packages/core`, `plugins/fs-tools`, `packages/web`)**:
  - Added loop detection (`loopIdenticalThreshold`, `loopNoNewInfoSteps` -> `loop_detected` event + forced toolless summary), tool output truncation (`maxToolOutputChars`), capped directory listings (`maxDirEntries`), history compaction (`historyCompactAfterMessages`), 80% token budget wrap-up warning (`budget_update`) + graceful partial result on exceeded budget, virtual `finish` tool, unified diff previews on `write_file` approvals, `STALLED` inactivity detection (`stallTimeoutMs`), and `POST /sessions/:id/runs/:runId/cancel` wired to Studio's **Stop** button (recording `system` cancellation nodes in the DAG).
  - Added `search_files` and line-ranged `read_file` (`startLine` / `endLine`) to `plugins/fs-tools`.
- **Portable Launcher & Setup Wizard (`run.bat`, `scripts/setup-wizard.mjs`)**:
  - Removed hardcoded developer binary paths, Firebase project IDs, and fixed ports across `run.bat`, Vite config, CI, scripts, and docs; added interactive `.\run.bat setup` `.env` & provider connectivity wizard.
- **Live & Automated Verification (`docs/live-runs/*.md`, `packages/server/src/config-workspace.test.ts`, `packages/web/e2e/studio.spec.ts`)**:
  - Verified live Groq (`openai/gpt-oss-20b`) + NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b`) multi-step SQL audits, `notes/summary.md` approval diff, loop detection forced summary, Stop cancellation, and key-blanked provider fallback, plus `pnpm` TPM rate-limit recovery (`retry-after` parsing) and 4-test Playwright Studio E2E suite.

### Fixed
- Cleared stale `setStatusMsg(null)` wipe after `PATCH /admin/settings` reload in `AdminPanel.tsx`.
- Fixed Firebase emulator web SDK initialization when `.env` contains real web SDK keys (`packages/web/src/firebase.ts`) so emulator tokens always match the configured server `projectId`.
- Added retry nudge for empty toolless LLM responses and ensured `CANCELLED` runs record `system` DAG nodes across all abort paths.

---

## [1.0.0] - 2026-11-30

### Phase 4 — React Flow DAG Studio, Portability, Security Hardening & Release Automation

### Added
- **React Flow DAG Studio (`packages/web`)**:
  - Four-pane workspace layout: left sidebar (Firebase Google Sign-In, Bearer/Emulator auth drawer, minted CLI API keys, session management, provider status), center React Flow + Dagre canvas, right Node Inspector (payload, parent path, injection/redaction alerts), and bottom live SSE console + composer dock.
  - Canvas controls: node-type color badges, Groq/NIM provider/token/latency badges, auto-collapse/expand for linear chains (`>= 4` nodes), zoom/pan, minimap, `Ctrl+K` search, branch filter, timeline scrubber, dark/light theme toggle, and keyboard shortcuts (`Ctrl+K`, `Ctrl+Enter`, `ArrowLeft`/`ArrowRight`, `Escape`).
  - Right-click **Fork from here** workflow with prompt, provider, model, and skills overrides.
  - **Diff & Cost** comparison view (`GET /sessions/:id/cost-report` and branch diff) with side-by-side unique node lists and Groq vs. NIM latency/token SVG chart.
  - **ApprovalModal** displaying high-risk tool details and prompt-injection taint warnings with Approve/Deny controls.
  - Role-gated **Admin** telemetry panel (`Users & Roles`, filterable `Audit Log` with JSON/CSV export, `Plugins` reload, `Skills` token stats, `Providers` status).
  - Real-browser manual verification checklist (`docs/MANUAL-TEST.md`) and explicit `PW_CHANNEL=chromium` / `msedge` Playwright configuration.
- **Server & Store Extensions (`packages/server`, `packages/store`)**:
  - `GET /sessions/:id/tree`: added `?branch=` filter alongside `?offset=` and `?limit=` pagination metadata (`totalCount`, `hasMore`).
  - `POST /sessions/:id/replay`: read-only SSE replay stream (`replay_start`, `replay_node`, `replay_end`) for timeline playback.
  - `GET /sessions/:id/export` & `POST /sessions/import`: portable JSON DAG bundles (`SecretRedactor`-scrubbed on export; Zod-validated, cycle-checked, topologically re-ordered, assigned fresh session/node IDs, and re-keyed to importer's `uid` on import).
- **Security, Testing, Containers & Release CI**:
  - Added `SECURITY.md` (vulnerability reporting and key rotation guide for Groq, NVIDIA NIM, Firebase Service Account, Firebase Web API key, and `hk_` keys), `scripts/secret-scan.mjs`, and `.githooks/pre-commit` (`core.hooksPath`) scanning staged files without printing secret values.
  - Added Vitest + React Testing Library suite (`packages/web/src/studio.test.tsx`) covering DAG layout/collapse, SSE reducer, `ForkDialog`, `ApprovalModal`, `AdminPanel`, Fetch Bearer SSE header/URL guarantees, keyboard shortcuts, and theme switching.
  - Added sequential Playwright E2E suite (`packages/web/e2e/studio.spec.ts`) against Firebase Auth Emulator + `MockProvider` using deterministic `PW_CHANNEL` selection and `data-testid`/`role` selectors, capturing Studio screenshots (`approval-modal.png`, `studio-dag.png`, `branch-diff-cost.png`, `admin-panel.png`).
  - Added `LICENSE`, `CONTRIBUTING.md`, `.dockerignore`, multi-stage non-root `Dockerfile`, `docker-compose.yml` (opt-in `docker-sandbox` profile with root-equivalent socket warning), `.github/workflows/ci.yml` (with non-blocking `pnpm audit --prod` and manual `workflow_dispatch` Emulator E2E), `.github/workflows/release.yml` (tag `v*` build + optional GHCR push behind `ENABLE_GHCR_PUSH`), and `.github/dependabot.yml`.
  - Bumped root and all workspace package manifests to `1.0.0`.

### Removed
- Removed legacy Phase 1 DOM script (`packages/web/src/main.ts`), `main.tsx` indirection (making `packages/web/src/App.tsx` the single Vite entry point via `index.html`), `buildStreamUrl`, and the server's `POST /sessions/:id/stream-ticket` / `?ticket=` query-string SSE flow; all SSE streams now require `Authorization: Bearer ...` headers and reject `?token=`, `?apiKey=`, `?access_token=`, and `?ticket=` with HTTP `401`.
- Moved Firebase web client keys (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MEASUREMENT_ID`) out of source (`packages/web/src/firebase.ts`) into Vite env vars loaded from `.env`.

### Fixed
- **React Flow live-node visibility**: Switched `DagCanvas` to `useNodesState` / `useEdgesState` preserving `measured` dimensions across live SSE updates so earlier nodes never revert to `visibility: hidden` during streaming.
- **Same-origin CORS for Vite module scripts**: Updated `@fastify/cors` in `packages/server` to dynamically allow same-origin `http(s)://${host}` requests for `<script type="module" crossorigin>` assets on ephemeral/custom ports.
- **Cost report accuracy**: Restricted `HarnessStore.getSessionCostReport` call counting to `type === 'model'` nodes (excluding `snapshot` fork anchors).
- **Completed console state**: Updated `FINALIZE_RUN` in `sseReducer` so streamed console events remain visible after a run completes and persisted DAG nodes reload.
- **Secret logging hygiene**: Redacted API key slice prefixes in `examples/cli.ts` and `scripts/smoke-emulator.ts` terminal logs.

---

## Phase 3 — Hardened Docker Sandbox & Prompt-Injection Defense

### Added
- **`DockerExecutor` (`packages/sandbox`)**: Hardened ephemeral container execution via `dockerode` with `--network=none`, `--read-only` root filesystem, `--cap-drop=ALL`, `no-new-privileges`, non-root `65534:65534`, CPU/memory/PIDs limits, hard timeout kill, byte-capped output truncation, and automatic container cleanup on `app.close()`.
- **Auto-fallback (`SANDBOX_MODE=auto|docker|local`)**: Auto-detects Docker Engine availability and falls back to `LocalExecutor` with a warning, requiring approval for high-risk shell tools.
- **`test-runner-plugin` & flow**: Runs `node --test` inside isolated Copy-on-Write (`workspaceMode: 'cow'`) or read-only (`'ro'`) containers end-to-end.
- **Hardening & Reporting (`packages/sandbox`, `packages/server`, `packages/store`)**:
  - `UntrustedTaintTracker` + prompt-injection delimiter wrapping (`<<<UNTRUSTED_TOOL_OUTPUT ...>>>`) and high-risk argument taint blocking at `beforeToolExecute`.
  - Admin audit export endpoint (`GET /admin/audit/export?format=json|csv` with CSV formula-injection neutralization) and `AUDIT_RETENTION_DAYS` pruning.
  - Per-session provider & branch cost comparison endpoint (`GET /sessions/:id/cost-report`).

---

## Phase 2 — Hybrid Semantic Skill Matching

### Added
- **`NimEmbeddingProvider` (`packages/skills`)**: Calls NVIDIA NIM `/v1/embeddings` (`nvidia/nemotron-3.5-embed-1b`) with an on-disk SHA-256 content-hash cache (`SKILL_EMBEDDING_CACHE_PATH`).
- **Hybrid Skill Matcher**: Combines configurable BM25 (`0.45`), trigger/name boosts (`0.25`), and cosine similarity (`0.30`), falling back gracefully to BM25-only when `NVIDIA_API_KEY` is absent or the endpoint fails.
- **Expanded Skill Catalog & Relevance Benchmark**: Added `docker-debugging`, `sql-optimization`, and `pr-review` skills alongside `security-audit` and `test-runner`, verified with a 15-prompt precision/recall suite.

---

## Phase 1 — Event-Driven Kernel, Auth, Store & Plugins

### Added
- **Kernel & Router (`packages/core`)**: Typed priority-ordered async `EventBus`, state-machine `AgentKernel` (`IDLE -> THINKING -> AWAITING_TOOL -> AWAITING_APPROVAL -> DONE/ERROR`), Groq + NVIDIA NIM + `MockProvider` streaming router with exponential-backoff fallback, and `chokidar` hot-reloading `PluginManager`.
- **SQLite Session DAG & Auth (`packages/store`, `packages/auth`)**: Immutable parent-linked session DAG supporting forks and diffs; Firebase ID token verification (with `checkRevoked` support), SHA-256 `hk_` API keys with `timingSafeEqual`, RBAC (`admin | user | viewer`), and single-use SSE tickets.
- **API, Plugins & Tooling (`packages/server`, `plugins/`, `scripts/`)**: Fastify HTTP + SSE API with `@fastify/helmet`, `@fastify/cors`, and `@fastify/rate-limit`; `git-auditor` and `fs-tools` plugins; CLI demo and live/emulator verification scripts.

### Fixed During Live Verification
- Updated default model IDs to active endpoints (`openai/gpt-oss-20b`, `nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/nemotron-3.5-embed-1b`) after upstream 404 checks.
- Fixed Windows path-with-spaces spawning in `scripts/smoke-emulator.ts` by invoking `process.execPath` directly on `tsx/dist/cli.mjs` with `shell: false`.
- Registered `pendingApprovals` in `AgentKernel.run` prior to synchronously emitting `approval_required` events.
- Updated `MockProvider` to unwrap `<<<UNTRUSTED_TOOL_OUTPUT ...>>>` delimiters cleanly during structured JSON parsing.
