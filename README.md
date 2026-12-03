# Extensible Plugin-Based AI Agent Harness & Skill Runtime

[![CI](https://github.com/shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime/actions/workflows/ci.yml/badge.svg)](https://github.com/shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >=22](https://img.shields.io/badge/Node.js-%3E%3D22.0.0-339933.svg)](./package.json)

A model-agnostic, event-driven agent runtime ("harness") and **React Flow DAG Studio** built as a TypeScript monorepo. It turns cloud OpenAI-compatible LLMs (**Groq** and **NVIDIA NIM**) into a modular, containerized, multi-user, tool-using agent runtime with hybrid semantic `SKILL.md` loading, hot-reloaded plugins, prompt-injection taint guards, an immutable SQLite session DAG, and **Firebase Authentication (Google Sign-In)**.

---

## Architecture

```mermaid
flowchart LR
  Studio["DAG Studio UI\n(React Flow + Firebase Google Auth)"]
  CLI["CLI Client\n(HARNESS_API_KEY)"]
  FB["Firebase Auth\n(Google Sign-In & Emulator)"]
  Server["Fastify API + SSE + Static UI\n(@agent-harness/server)"]
  Auth["Auth & RBAC\n(@agent-harness/auth)"]
  Kernel["Agent Kernel & Router\n(@agent-harness/core)"]
  Skills["Hybrid Skill Loader\n(BM25 + NIM Embeddings Cache)"]
  Sandbox["PolicyInterceptor, Taint Guard\n& SecretRedactor"]
  Docker["DockerExecutor (--network=none)\nor LocalExecutor Fallback"]
  Plugins["Hot-Loaded Plugins\n(git-auditor, fs-tools, test-runner)"]
  Store["Immutable SQLite DAG\n(Branches, Diffs, Cost, Audit)"]
  Groq["Groq Cloud API"]
  NIM["NVIDIA NIM Cloud API\n(Chat + Embeddings)"]

  Studio -->|"1. Sign in -> Firebase ID Token"| FB
  Studio -->|"2. Fetch Bearer SSE + Replay + Export/Import"| Server
  CLI -->|"Bearer hk_* API Key"| Server
  Server --> Auth
  Auth -->|"verifyIdToken / SHA-256 hk_*"| FB
  Auth --> Store
  Server --> Kernel
  Kernel --> Skills
  Skills -->|"Embed & cache miss"| NIM
  Kernel -->|"beforeToolExecute (p10 Policy, p15 Taint)"| Sandbox
  Sandbox --> Plugins
  Plugins --> Docker
  Kernel --> Store
  Kernel -->|"Fast tool steps / fallback"| Groq
  Kernel -->|"Complex reasoning / fallback"| NIM
```

---

## Monorepo Layout

```
packages/
  store/     # SQLite session DAG + branches, cost report, export/import, users, api_keys, audit_log
  auth/      # Firebase Admin verifier, SHA-256 API keys, RBAC, Fastify plugin
  sandbox/   # PolicyInterceptor, prompt-injection sanitizer/taint tracker, SecretRedactor, DockerExecutor
  skills/    # SKILL.md YAML parser, BM25 + NimEmbeddingProvider hybrid matcher, SHA-256 disk cache
  core/      # Typed EventBus hooks, state-machine AgentKernel, Groq/NIM/Mock router, chokidar plugins
  server/    # Fastify HTTP + SSE + replay/export/import + static DAG Studio server
  web/       # React + Vite + React Flow DAG Studio + Firebase Google Auth + RTL & Playwright E2E
plugins/
  git-auditor/         # Read-only git_status, git_log, git_diff
  fs-tools/            # read_file, list_dir, write_file (high-risk approval gated)
  test-runner-plugin/  # run_container_tests inside isolated DockerExecutor
skills/
  security-audit/SKILL.md
  test-runner/SKILL.md
  docker-debugging/SKILL.md
  sql-optimization/SKILL.md
  pr-review/SKILL.md
examples/
  cli.ts               # End-to-end demo client using HARNESS_API_KEY + SSE + DAG inspection
scripts/
  set-role.ts          # Assign Firebase custom claim role + revoke refresh tokens
  check-auth-setup.mjs # Validate Firebase Admin + Web SDK .env setup cleanly (no secrets)
  smoke-live.ts        # Live Groq + NIM streaming, tool-call, and router fallback verification
  smoke-emulator.ts    # Firebase Auth Emulator Google Sign-In + API key + CLI demo verification
  secret-scan.mjs      # History-safe regex & high-entropy secret scanner for pre-commit and CI
```

---

## Quickstart

### 1. Clone, Install, and Verify (Cross-Platform)

Requires **Node.js >= 22.0.0** (Node `22` LTS is tested in CI and Docker; matching `engines.node` in `package.json`), **pnpm `12.25.1`** (`>= 12.0.0`, declared via `packageManager` in `package.json`), and optionally **Docker Desktop / Docker Engine** (for hardened container tests and sandboxing):

> **Linux & Docker-in-Docker Note**: Running `./run.sh check` on a Linux host (including GitHub Actions `ubuntu-latest`) or inside `node:22-bookworm` with `-v /var/run/docker.sock:/var/run/docker.sock`, `docker.io` CLI, and a host-shared `-v /tmp/harness-dind:/tmp/harness-dind -e TMPDIR=/tmp/harness-dind` passes all **69/69** Vitest tests (`store` 6, `auth` 4, `web` 16, `sandbox` 14, `skills` 5, `core` 14, `server` 10) with `REQUIRE_DOCKER=1` and zero skips (`DockerExecutor` sets world-readable traversal permissions on POSIX CoW copies so UID `65534:65534` can execute workspace tests). Running inside an isolated container *without* `/var/run/docker.sock` sets `DOCKER_AVAILABLE=0`, falls back to `LocalExecutor`, and skips live container tests.

```bash
git clone https://github.com/shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime.git agent-harness
cd agent-harness

# Windows launcher (PowerShell / CMD) or POSIX launcher (Linux / macOS / Git Bash)
.\run.bat check        # Windows
./run.sh check         # Linux / macOS / Git Bash
```

Or run the workspace checks manually:

```bash
pnpm install
pnpm -r build
pnpm -r typecheck
pnpm run lint
pnpm -r test
pnpm run secret-scan
pnpm audit --prod --audit-level=high
```

For an interactive menu launcher (`1=Studio, 2=Dev, 3=CLI Demo, 4=Checks, 5=Live Smoke, 6=Emulator E2E, 7=Docker, S=Setup`), run `.\run.bat` (Windows) or `./run.sh` (Linux / macOS). Both launchers auto-detect `pnpm`, copy `.env.example` to `.env` if missing, and export `REQUIRE_DOCKER=1` during `check` when Docker Engine is reachable.

### 2. Configure Environment & `harness.config.json`

Use the interactive setup wizard (writes `.env`, validates Groq/NIM `/models`, checks Firebase auth):

```powershell
.\run.bat setup
```

Or copy `.env.example`:

```bash
cp .env.example .env
```

**Configuration Precedence** (lowest -> highest, validated via Zod in [`harness.config.ts`](./harness.config.ts)):
1. **Schema defaults** (`HarnessConfigSchema`)
2. **Environment variables / `.env`** (`PORT`, `GROQ_API_KEY`, `NVIDIA_API_KEY`, `HARNESS_PROVIDERS_JSON`, `HARNESS_ALLOWED_PARENTS`, etc.)
3. **Config JSON file** (`./harness.config.json`, `HARNESS_CONFIG_PATH`, or untracked `./harness.config.local.json`)
4. **Runtime DB overrides** (`runtime_settings` persisted via **Admin -> Settings & Registry** / `PATCH /admin/settings`)

To run against your own project folder outside `./workspaces` and `./samples`, add its parent folder to `HARNESS_ALLOWED_PARENTS` (comma-separated) or `workspace.allowedParents` in `harness.config.local.json`, then choose **Custom folder path** when creating a session in the Studio (or use **Sample project** / **Empty workspace**).

> **Credential Rotation Warning:** Local `.env` files are gitignored and must never be committed. If your repository archive or local `.env` was ever shared, **rotate your `GROQ_API_KEY`, `NVIDIA_API_KEY`, Firebase service account key, and `VITE_FIREBASE_API_KEY` immediately** following [`SECURITY.md`](./SECURITY.md). Also populate `VITE_FIREBASE_API_KEY` and `VITE_FIREBASE_APP_ID` in `.env` for live Firebase Google Sign-In in the Studio.

For a zero-key local offline demo (runs on `127.0.0.1` only):

```bash
AUTH_DISABLED=true MOCK_PROVIDER=true pnpm demo
```

To run the Fastify server + built landing page (`http://127.0.0.1:3100/`) or Vite frontend dev server (`http://localhost:5173`):

```bash
# Terminal 1: Start harness API + landing page
HOST=127.0.0.1 AUTH_DISABLED=true MOCK_PROVIDER=true pnpm --filter @agent-harness/server start

# Optional Terminal 2: Hot-reloading web landing page & Firebase console
pnpm dev:web
```

> **Security Guard:** `AUTH_DISABLED=true` is strictly refused unless `HOST=127.0.0.1`.

---

## Running with Cloud Model Providers

### Groq Only (fast low-latency execution)
```bash
GROQ_API_KEY=gsk_... GROQ_MODEL=openai/gpt-oss-20b HOST=127.0.0.1 AUTH_DISABLED=true pnpm --filter @agent-harness/server start
```

### NVIDIA NIM Only (reasoning & planning)
```bash
NVIDIA_API_KEY=nvapi-... NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b HOST=127.0.0.1 AUTH_DISABLED=true pnpm --filter @agent-harness/server start
```

### Both Providers with Automatic Routing & Fallback
Set both `GROQ_API_KEY` and `NVIDIA_API_KEY` in `.env`:
- Complex reasoning prompts (e.g. `"Audit src/ for SQL injection"`, long inputs, planning tasks) route to **NVIDIA NIM**, automatically falling back to **Groq** on 429/5xx/timeout with exponential backoff.
- Fast tool-routing and short turns route to **Groq**, automatically falling back to **NVIDIA NIM** on failure.

### Verified Tool-Calling Models & Token Budgets
Tested live tool calling across configured OpenAI-compatible registries:
- **Groq defaults**: `openai/gpt-oss-20b` (default), `qwen/qwen3.8-27b`, `openai/gpt-oss-120b` (note: Groq free-tier on-demand shares an `8,000` TPM quota, so single-provider bursts honor server `retry-after` hints automatically).
- **NVIDIA NIM defaults**: `nvidia/nemotron-3.5-lightning-30b-a3b` (default), `nvidia/nemotron-3.5-bolt-e4b`, `nvidia/nemotron-3.5-super-vl-120b-a12b`.
- **Verified Tool-Calling Models & Token Budgets**: See [`docs/AUTO-UPDATE.md`](./docs/AUTO-UPDATE.md) for optional scheduled model probes, retirement failover, and weekly GitHub Actions dependency updates (`AUTO_UPDATE_ENABLED=false` by default).
- **Default token budgets**: `RUN_TOKEN_BUDGET=50000` (`limits.runTokenBudget`) with an 80% (`budgetWarnRatio: 0.8`) wrap-up system hint (live multi-step audits typically consume `4,300–12,000` tokens), and `DAILY_TOKEN_BUDGET=200000` (`limits.dailyTokenBudget`) per user. Both can be changed via `.env`, `harness.config.json`, or **Admin -> Settings & Registry**.

---

## Firebase Authentication Setup (Free Spark Plan)

### Enable Google login

Follow these exact Firebase Console steps to enable real Google Sign-In instead of local dev bypass:

1. Open the [Firebase Console](https://console.firebase.google.com/) and select (or create) your project on the free Spark plan.
2. **Enable Google Provider**: Go to **Build → Authentication → Sign-in method → Add new provider → Google**, toggle **Enable**, select your Project support email, and click **Save**.
3. **Allow Localhost & Loopback Domains**: Go to **Build → Authentication → Settings → Authorized domains → Add domain** and confirm both `localhost` and `127.0.0.1` are listed (required for Chrome/Edge popups on `http://localhost:3100/`).
4. **Web SDK Keys (`VITE_FIREBASE_*`)**: Open **Project Settings (gear icon) → General → Your apps → Web app (`</>`)**, copy `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, and `appId` into `.env` as `VITE_FIREBASE_*` variables, and set `AUTH_DISABLED=false` (with `STUDIO_REQUIRE_LANDING=true`).
5. **Admin Service Account (`GOOGLE_APPLICATION_CREDENTIALS`)**: Open **Project Settings → Service accounts → Generate new private key**, save the downloaded JSON file **outside** the repository (e.g., `~/.secrets/firebase-admin.json` on POSIX or `%USERPROFILE%\.secrets\firebase-admin.json` on Windows), and set `GOOGLE_APPLICATION_CREDENTIALS` and `FIREBASE_PROJECT_ID` in `.env`.
6. **Bootstrap Admin**: Set `BOOTSTRAP_ADMIN_EMAIL=you@yourdomain.com` in `.env` so your first verified Google sign-in receives the `admin` role automatically.
7. **Validate Configuration**:
   ```powershell
   pnpm check:auth
   pnpm -r build
   .\run.bat start
   ```

> **Local Dev Bypass (Loopback Only)**: If Firebase Admin credentials are missing in `.env`, `run.bat` no longer enables `AUTH_DISABLED=true` silently — interactive runs prompt `Enable local dev bypass? [y/N]` and non-interactive runs require `HARNESS_DEV_BYPASS=1` (otherwise exiting with code `2`). Even in `dev_bypass`, `STUDIO_REQUIRE_LANDING=true` routes visitors through `#/` Landing -> `#/login` (**Continue as local admin**) -> `#/studio` (persisted in `sessionStorage` only) with an explicit `DEV MODE` banner.

### Using the Firebase Auth Emulator (Local Dev / Testing)

```bash
firebase emulators:start --only auth
```

Then set in `.env`:

```env
FIREBASE_PROJECT_ID=demo-agent-harness
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
```

---

## Assigning Roles (`scripts/set-role.ts`)

Roles are stored in Firebase custom claims (`admin | user | viewer`) and mirrored into SQLite. Missing claims default to `viewer` (least privilege) unless `ALLOW_SELF_SERVE=true`.

```bash
pnpm set-role --email alice@example.com --role user
pnpm set-role --uid firebaseUid123 --role admin
```

`scripts/set-role.ts` calls `setCustomUserClaims` and `revokeRefreshTokens` so the new role takes effect immediately upon token refresh.

---

## API Keys & Bearer SSE Streaming

### Creating and Using a Harness API Key (`hk_...`)
Creating an API key **requires a valid Firebase ID token** (`POST /auth/api-keys`). The plaintext secret is returned once and stored only as a SHA-256 hash (`prefix` + constant-time `timingSafeEqual` verification).

```bash
# 1. Create API key with a Firebase ID token
curl -X POST http://127.0.0.1:3100/auth/api-keys \
  -H "Authorization: Bearer $FIREBASE_ID_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"cli-agent","scopes":["sessions:read","sessions:write"],"expiresInDays":30}'

# 2. Run the CLI demo with HARNESS_API_KEY
HARNESS_API_KEY=hk_... HARNESS_SERVER_URL=http://127.0.0.1:3100 pnpm demo
```

### Bearer-Only Fetch SSE Flow
Both **DAG Studio (`packages/web`)** and **`examples/cli.ts`** stream via `fetch` (`GET /sessions/:id/stream?runId=...` and `POST /sessions/:id/replay`) with `Authorization: Bearer <token>` headers — **zero tokens or tickets are ever placed in URLs**. Any `?token=`, `?apiKey=`, `?access_token=`, or `?ticket=` query parameter is rejected with HTTP `401`.

---

## Writing a Plugin or Skill

### Plugin (`plugins/<name>/plugin.json` + `index.ts`)
```json
{
  "plugin": "my-plugin",
  "version": "0.1.0",
  "permissions": {
    "filesystem": ["read:./src/**"],
    "network": ["deny:*"],
    "shell": ["allow:git status"]
  }
}
```
Export `activate(ctx)` and register tools via `ctx.registerTool(...)` using `ctx.fs` / `ctx.shell` so all operations pass through `PolicyInterceptor` and `SecretRedactor`. Any edits inside `plugins/` hot-reload automatically via `chokidar`.

### Skill (`skills/<name>/SKILL.md`)
Include YAML frontmatter (`name`, one-line `description`, `triggers`, `tools`, `permissions`, `idleEvictSteps`) followed by step-by-step markdown instructions. Only `name` and `description` (~30 tokens) stay in the startup index; the body hydrates on demand when a user prompt matches via BM25 + trigger scoring and evicts after task completion or `N` idle steps.

---

## Threat Model Summary

- **Auth & RBAC**: Server never trusts client-supplied roles; verifies Firebase ID tokens via `firebase-admin` (with `checkRevoked: true` on key/admin mutations), rejects unverified emails, uses SHA-256 + `timingSafeEqual` for `hk_` keys, returns `403` on non-admin access to `/admin/*`, `/plugins/:name/*` mutations, and `/providers`, and enforces strict ownership (`404` on cross-user access).
- **SSE & Session Portability**: DAG Studio and CLI use fetch-based Bearer SSE (`Authorization` header only; zero tokens or tickets in URLs), while any query-string `?token=`, `?apiKey=`, `?access_token=`, or `?ticket=` parameter returns `401`. `GET /sessions/:id/export` passes bundles through `SecretRedactor`, and `POST /sessions/import` rejects cycles, re-keys ownership (`ownerUid` and `actorUid`) exclusively to the authenticated importer, and assigns fresh session/node IDs.
- **Prompt-Injection Defenses**: Every tool output entering the LLM context is stripped of chat-template tokens (`<|im_start|>`, `<|system|>`, etc.), scanned for instruction-override phrases (`[PROMPT_INJECTION_FLAGGED]`), and wrapped in `<<<UNTRUSTED_TOOL_OUTPUT ...>>>` delimiters. `UntrustedTaintTracker` inspects `beforeToolExecute` (priority 15) and blocks high-risk tool calls whose arguments originate verbatim from prior untrusted tool outputs unless explicitly approved in the UI/API.
- **Path Escapes & Container Isolation**: `PolicyInterceptor` (priority 10) normalizes paths, resolves symlinks (`realpathSync`) to block escapes, rejects `.env` / `.pem` / key access regardless of manifest, and delegates shell execution to `DockerExecutor` (`--network=none`, `--read-only` rootfs, `--cap-drop=ALL`, `no-new-privileges`, CPU/RAM/PIDs limits, non-root `65534:65534`, hard timeout kill, byte-capped stream truncation). In `docker-compose.yml`, `/var/run/docker.sock` is excluded by default and isolated behind the opt-in `docker-sandbox` profile because Docker socket access is root-equivalent on the host. When Docker is unavailable, `LocalExecutor` runs with `shell: false` and refuses high-risk shell tools unless approved.
- **Data & Secret Exfiltration**: Child processes strip `GROQ_API_KEY`, `NVIDIA_API_KEY`, and `FIREBASE_PRIVATE_KEY` from env; `SecretRedactor` scrubs secret patterns from tool outputs, HTTP errors, SSE streams, exports, and the SQLite DAG. CLI demos and smoke scripts never print plaintext API keys or tokens.
- **Audit Retention & Export**: `audit_log` retention is enforced via `AUDIT_RETENTION_DAYS` (default `90`). Admins can export filtered logs via `GET /admin/audit/export?format=json|csv` (with CSV formula-injection neutralization).
- **Cost & Abuse Controls**: `GET /sessions/:id/cost-report` compares token/latency/USD costs per provider and branch; Helmet headers, strict `CORS_ORIGINS` allowlist, 1 MiB body caps, per-IP/per-uid rate limits, and per-user daily token budgets protect the server.

---

## Phase 2: Hybrid Semantic Skill Matching

- **`NimEmbeddingProvider`** (`packages/skills/src/embeddings.ts`) calls NVIDIA NIM `/v1/embeddings` (`nvidia/nemotron-3.5-embed-1b`, configurable via `NVIDIA_EMBEDDING_MODEL`) with `input_type: "query" | "passage"`.
- **On-disk embedding cache** (`SKILL_EMBEDDING_CACHE_PATH=./data/skill-embeddings-cache.json`) caches skill passage vectors keyed by `<model>:<sha256(content)>` to avoid re-embedding unchanged skills.
- **Hybrid Matcher** (`harness.config.ts` -> `skillMatching`): combines normalized BM25 (`0.45`), trigger/name boosts (`0.25`), and cosine similarity (`0.30`). Falls back automatically to BM25-only whenever `NVIDIA_API_KEY` is missing or the embeddings request fails.
- **Catalog Skills**: `security-audit`, `test-runner`, `docker-debugging`, `sql-optimization`, and `pr-review`.

---

## Phase 3: Real Docker Sandbox (`DockerExecutor`)

- **Docker Requirements**: Docker Desktop / Docker Engine running (`\\.\pipe\docker_engine` on Windows or `/var/run/docker.sock` on Linux/macOS) with `node:22-alpine` (auto-pulled if missing).
- **Modes (`SANDBOX_MODE=auto|docker|local`)**:
  - `auto` (default): pings Docker Engine; uses `DockerExecutor` if reachable, otherwise falls back to `LocalExecutor` with a warning and requires explicit approval for high-risk shell tools.
  - `DOCKER_SANDBOX_WORKSPACE_MODE=ro|cow`: read-only `/workspace:ro` bind mount or copy-on-write temporary workspace copy (automatically excluding `.git`, `node_modules`, `.env*`, and `*.pem`/`*.key`).
- **End-to-End Container Test Flow**: `plugins/test-runner-plugin` exposes `run_container_tests` (`riskLevel: 'high'`) paired with `skills/test-runner/SKILL.md` to execute `node --test` inside the ephemeral container and clean up active containers on `app.close()`.

---

## Phase 4: React Flow DAG Studio

The web studio (`packages/web`) renders an interactive 4-pane IDE served directly by Fastify (`/`) or via Vite dev proxy (`http://localhost:5173`):

- **DAG Canvas (`@xyflow/react` + `@dagrejs/dagre`)**: Auto-laid-out node graph colored by branch with node-type badges, provider/token/latency chips, security/redaction alerts, auto-collapse/expand for long linear chains, minimap, zoom/pan, search (`Ctrl+K`), branch filtering, and a node-by-node timeline scrubber (`POST /sessions/:id/replay`).
- **Real-Time Fetch Bearer SSE & Approvals**: Sends prompts via fetch-based Bearer SSE, streams live nodes onto the canvas with `skill_loaded`/`model_routed` annotations, and raises an accessible approval modal (highlighting prompt-injection taint warnings) when `approval_required` fires.
- **Branching, Diff & Cost Comparison**: Right-click any node -> **Fork from here** with prompt/provider/model/skills overrides; inspect side-by-side branch diffs and Groq vs. NIM latency/token/USD comparison charts (`GET /sessions/:id/cost-report`).
- **Portable Sessions & Admin Views**: Export/import DAG JSON bundles (`GET /sessions/:id/export`, `POST /sessions/import`, re-keyed to importer's `uid`), dark/light theme toggle, keyboard shortcuts (`Ctrl+K`, `Ctrl+Enter`, `ArrowLeft`/`ArrowRight`, `Escape`), and role-gated Admin views (Users & Roles, Audit Log filter + JSON/CSV export, Plugins, Skills, Providers).

### Studio Screenshots

![Landing Page Hero & Capabilities](docs/screenshots/landing.png)
![Login Page with Auth Mode & Google Sign-In](docs/screenshots/login.png)
![High-Risk Tool Approval Modal](docs/screenshots/approval-modal.png)
![DAG Studio Canvas & Inspector](docs/screenshots/studio-dag.png)
![Branch Diff & Groq vs NIM Cost Chart](docs/screenshots/branch-diff-cost.png)
![Admin Governance & Audit Export](docs/screenshots/admin-panel.png)

### Theming

Studio supports neutral true-black dark mode (`[data-theme="dark"]`, default unless OS `prefers-color-scheme: light` matches) and crisp light mode (`[data-theme="light"]`), persisted in `localStorage` (`harness_studio_theme`) via the header sun/moon toggle.

Dark tokens are defined as CSS custom properties in [`packages/web/src/styles.css`](./packages/web/src/styles.css):

| Token | Value | Purpose |
| :--- | :--- | :--- |
| `--bg` | `#000000` | Page background, React Flow canvas (`--xy-background-color`), console & JSON views |
| `--surface` | `#0a0a0a` | Topbar, sidebars, inspector, composer dock, panels, cards & React Flow controls/minimap |
| `--surface-2` | `#111111` | DAG node cards, inputs, selects, inner sidebar/metric cards & active tabs |
| `--border` | `#1f1f1f` | Structural panel & divider borders |
| `--border-strong` | `#2a2a2a` | Card, modal, node-card borders & dark scrollbar thumbs |
| `--border-control` | `#636363` | High-contrast (`>= 3:1` WCAG AA) interactive input, select & ghost-button borders |
| `--text` | `#f4f4f5` | Primary body text (`>= 17:1` contrast across all black surfaces) |
| `--text-muted` | `#a1a1aa` | Secondary labels & timestamps (`>= 7.3:1` contrast) |

To customize the palette, update `:root, [data-theme="dark"]` (and the `--xy-*` React Flow variables inside it) in [`packages/web/src/styles.css`](./packages/web/src/styles.css) without altering light-mode (`[data-theme="light"]`) or semantic badge/branch accent colors, then rebuild the bundle with `pnpm --filter @agent-harness/web build`.

---

## Deployment Notes

See [`docs/DEPLOY.md`](./docs/DEPLOY.md) for Firebase authorized-domain & service-account setup, `docker run` / `docker compose` recipes, reverse-proxy SSE configuration, and image verification, and [`docs/PRODUCTION-CHECKLIST.md`](./docs/PRODUCTION-CHECKLIST.md) for safe defaults, backup/restore commands, Caddy/nginx configs, and GHCR tag rollback.

### Web Studio Bundle (`packages/web/dist`)
- **Firebase Hosting / Cloudflare Pages**: Build via `pnpm --filter @agent-harness/web build` and deploy `packages/web/dist`. Set `CORS_ORIGINS` on the API server to your hosting origin.
- **Bundled with Fastify**: Fastify automatically serves `packages/web/dist` on `/` and `/assets/*` with dynamic same-origin CORS support.

### API Server (Pre-built GHCR Image, `Dockerfile` & `docker-compose.yml`)
```bash
# Pre-built public image from GitHub Container Registry
docker pull ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.2.1

docker run -d \
  --name agent-harness \
  -p 127.0.0.1:3100:3100 \
  --env-file .env \
  -e HOST=0.0.0.0 \
  -e DB_PATH=/app/data/harness.db \
  -e AUTH_DISABLED=false \
  -e SANDBOX_MODE=local \
  -v harness_data:/app/data \
  ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.2.1
```

```powershell
# Default hardened deployment (no host Docker socket mounted, SANDBOX_MODE=local)
docker compose up --build

# OPT-IN ONLY: Enable Docker-in-Docker sibling container execution
# WARNING: Mounting /var/run/docker.sock grants root-equivalent access to the host Docker daemon.
$env:COMPOSE_PROFILES="docker-sandbox"; docker compose up --build harness-server-docker
```
Deploy on **Render**, **Fly.io**, or a **VPS** with persistent volume `/app/data` for SQLite (`DB_PATH=/app/data/harness.db`) and Firebase Admin credentials set in environment variables (`AUTH_DISABLED=false`).

### When you are ready to host
- **Pick a hosting target**: Choose a VM/VPS (with Caddy or nginx) or a container PaaS (Render, Fly.io, or split static Studio on Firebase Hosting / Cloudflare Pages + container API).
- **Note the `docker.sock` sandbox limitation**: Most PaaS hosts prohibit mounting `/var/run/docker.sock`, so keep `SANDBOX_MODE=local` there (or use a VM/VPS if sibling container execution is needed).
- **Mount persistent volumes**: Persist both `/app/data` (`DB_PATH=/app/data/harness.db` for SQLite/embeddings) and `/app/workspaces` (`HARNESS_WORKSPACES_DIR=/app/workspaces`).
- **Update Firebase Authorized domains**: Add your live hostname under Firebase Console **Authentication -> Settings -> Authorized domains** and verify Google OAuth login per [`docs/MANUAL-TEST.md`](./docs/MANUAL-TEST.md).
- **Set production secrets on the host**: Configure live `GROQ_API_KEY` / `NVIDIA_API_KEY`, Firebase Admin SDK credentials, `BOOTSTRAP_ADMIN_EMAIL`, `CORS_ORIGINS`, and `AUTH_DISABLED=false` / `MOCK_PROVIDER=false` following [`docs/PRODUCTION-CHECKLIST.md`](./docs/PRODUCTION-CHECKLIST.md).

---

## Launcher & CLI Reference (`run.bat` / `run.sh` / `pnpm`)

```bash
# POSIX (Linux / macOS / Git Bash) or Windows (.\run.bat)
./run.sh setup            # interactive .env wizard + provider /models check
./run.sh check            # build, typecheck, lint, test (REQUIRE_DOCKER=1), secret-scan, prod audit
./run.sh start            # start built Studio on http://localhost:<PORT>/
./run.sh dev              # launch server + Vite dev UI
./run.sh demo             # run CLI security-audit demo
./run.sh smoke            # live Groq + NIM + router fallback smoke test
./run.sh e2e              # Firebase Auth Emulator + Playwright Studio E2E
./run.sh docker probe     # docker build + container health & /auth/config probe
```

```powershell
# Windows interactive & all-stages modes
.\run.bat
.\run.bat all             # run setup, checks, demo, smoke, E2E, docker build, and start Studio
.\run.bat all --no-start  # run all verification stages without starting Studio

# Install, build, typecheck, lint, and unit/RTL tests
pnpm install
pnpm -r build
pnpm -r typecheck
pnpm run lint
pnpm -r test

# Playwright E2E against Firebase Auth Emulator (defaults to msedge on Windows, chromium elsewhere)
firebase emulators:exec --only auth --project demo-agent-harness "pnpm --filter @agent-harness/web test:e2e"
# Optional: use bundled Playwright Chromium (requires `pnpm --filter @agent-harness/web exec playwright install chromium`)
$env:PW_CHANNEL="chromium"; firebase emulators:exec --only auth --project demo-agent-harness "pnpm --filter @agent-harness/web test:e2e"

# Pre-commit hook, secret scanner & Firebase auth checker
git config core.hooksPath .githooks
pnpm run secret-scan
pnpm check:auth

# Live cloud LLM verification (Groq + NIM + router fallback)
pnpm smoke:live

# Firebase Auth Emulator + API key + CLI demo smoke test
firebase emulators:exec --only auth --project demo-agent-harness "pnpm smoke:emulator"

# Real Docker container sandbox tests (requires Docker Desktop)
pnpm --filter @agent-harness/sandbox test
pnpm --filter @agent-harness/server test

# End-to-end CLI demo & local server + Studio dev
pnpm demo
$env:HOST="127.0.0.1"; pnpm --filter @agent-harness/server start
pnpm dev:web
```

---

## Known advisories

- **`pnpm audit` / `pnpm audit --prod`**: `0` known vulnerabilities.
- **Container & Weekly Image Scanning**: [`.github/workflows/release.yml`](./.github/workflows/release.yml) gates GHCR pushes with Trivy (`CRITICAL,HIGH`, `--ignore-unfixed`) and attaches GitHub Artifact Attestations + Buildx provenance/SBOM; [`.github/workflows/image-scan.yml`](./.github/workflows/image-scan.yml) re-scans the published `:latest` GHCR image weekly on Mondays (plus manual `workflow_dispatch`).
- **Transitive deprecation warning (`node-domexception@1.0.0`)**: Pulled transitively by `firebase-admin@14.5.1` -> `@google-cloud/storage` / `google-auth-library` -> `gaxios` / `teeny-request` -> `node-fetch@3.3.2` -> `fetch-blob@3.2.0` / `formdata-polyfill@4.0.10`. It carries no security advisory (deprecated solely because Node 17+ provides global `DOMException`), and is kept without an artificial `pnpm.overrides` replacement so `fetch-blob` module resolution remains intact until upstream migrates to native `fetch`.

---

## Changelog, License & Manual QA

See [`CHANGELOG.md`](./CHANGELOG.md) for the release history (`v1.0.0` through `v1.2.1`), [`LICENSE`](./LICENSE) for the MIT license, [`SECURITY.md`](./SECURITY.md) for key rotation and vulnerability reporting, and [`docs/MANUAL-TEST.md`](./docs/MANUAL-TEST.md) for the real-browser manual checklist. Highlights:

1. **Updated live model defaults**: Replaced upstream `404` model IDs with `openai/gpt-oss-20b` (Groq), `nvidia/nemotron-3.5-lightning-30b-a3b` (NIM chat), and `nvidia/nemotron-3.5-embed-1b` (NIM embeddings).
2. **Windows path-with-spaces spawning fix**: `scripts/smoke-emulator.ts` invokes `process.execPath` directly on `tsx/dist/cli.mjs` (`shell: false`).
3. **Approval registration ordering & Mock delimiter unwrapping**: `AgentKernel.run` registers pending approvals before synchronous emit; `MockProvider` unwraps `<<<UNTRUSTED_TOOL_OUTPUT ...>>>`.
4. **Phase 4 Studio & API fixes**: Preserved React Flow `measured` dimensions across live SSE updates in `DagCanvas`, allowed dynamic same-origin CORS for Vite assets in `packages/server`, excluded `snapshot` nodes from `getSessionCostReport` model call counts, preserved completed console logs in `sseReducer`, and redacted CLI/smoke API key output.
