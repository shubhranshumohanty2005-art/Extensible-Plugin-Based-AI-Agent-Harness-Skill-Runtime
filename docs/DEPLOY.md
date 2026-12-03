# Production Deployment Guide

This guide covers deploying **Extensible Plugin-Based AI Agent Harness & Skill Runtime** safely to production (Docker, VPS, Render, Fly.io, or split static web + API hosting). See also the pre-flight **[Production Readiness Checklist](./PRODUCTION-CHECKLIST.md)** for backups, volume mounts, rate limits, Caddy/nginx configs, and tag rollback steps.

---

## 1. Environment Variables Checklist

Configure secrets via your host's secret manager or a root `.env` file excluded from version control (see [`.env.example`](../.env.example)).

### Required Secrets & Auth Policy
- `GROQ_API_KEY` and/or `NVIDIA_API_KEY`: LLM provider keys (`MOCK_PROVIDER=false` in production).
- `AUTH_DISABLED=false`: Mandatory in production (`packages/server` refuses non-loopback `HOST` startup if `AUTH_DISABLED=true`).
- `REQUIRE_EMAIL_VERIFIED=true`, `ALLOW_SELF_SERVE=false`, `STUDIO_REQUIRE_LANDING=true`.
- `BOOTSTRAP_ADMIN_EMAIL`: Initial admin user promoted automatically on verified sign-in.
- Firebase Admin SDK (choose **one**):
  - Inline service account credentials: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (with escaped `\n` newlines).
  - Or file path outside git/image layers: `FIREBASE_PROJECT_ID` + `GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json`.

### Build-Time Web Studio Variables (`VITE_FIREBASE_*`)
`packages/web/dist` is bundled by Vite (`vite.config.ts`, `envDir: '../..'`), so public Firebase Web SDK settings must be present **when running `pnpm --filter @agent-harness/web build`** (or `docker build`):
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN` (e.g., `<your-firebase-project-id>.firebaseapp.com`)
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- Optional: `VITE_FIREBASE_MEASUREMENT_ID`
- Leave `VITE_FIREBASE_AUTH_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` **unset** in production.

### Server, Paths, Sandbox & Budgets
- Networking & SQLite: `HOST=0.0.0.0`, `PORT=3100`, `DB_PATH=/app/data/harness.db`, `CORS_ORIGINS=https://your-studio-domain.example`.
- Workspaces & plugins: `HARNESS_WORKSPACES_DIR=./workspaces`, `HARNESS_ALLOWED_PARENTS=./workspaces,./samples`, `HARNESS_DEFAULT_SAMPLE_DIR=./samples/vulnerable-app`, `PLUGINS_DIR=./plugins`, `SKILLS_DIR=./skills`, `SKILL_EMBEDDING_CACHE_PATH=./data/skill-embeddings-cache.json`.
- Models & hybrid skills: `GROQ_MODEL=openai/gpt-oss-20b`, `NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b`, `NVIDIA_EMBEDDING_MODEL=nvidia/nemotron-3.5-embed-1b`, `SKILL_BM25_WEIGHT=0.45`, `SKILL_TRIGGER_WEIGHT=0.25`, `SKILL_SEMANTIC_WEIGHT=0.30`, `SKILL_MIN_SCORE=0.20`.
- Sandbox & Governance: `SANDBOX_MODE=local` (default hardened container mode without Docker socket) or `auto` / `docker` (requires Docker daemon access), `DOCKER_SANDBOX_IMAGE=node:22-alpine`, `DOCKER_SANDBOX_CPUS=1`, `DOCKER_SANDBOX_MEMORY_MB=512`, `DOCKER_SANDBOX_PIDS_LIMIT=64`, `DOCKER_SANDBOX_WORKSPACE_MODE=ro`, `AUDIT_RETENTION_DAYS=90`, `RUN_TOKEN_BUDGET=50000`, `DAILY_TOKEN_BUDGET=200000`, `MAX_STEPS=16`.

---

## 2. Firebase Production Setup

1. In Firebase Console -> **Authentication -> Sign-in method**, enable **Google**.
2. In **Authentication -> Settings -> Authorized domains**, add your exact production hostname (for example `harness.yourdomain.com`). Keep `localhost` enabled for local development; note Firebase does **not** authorize `127.0.0.1` by default.
3. Validate local Admin + Web SDK `.env` wiring cleanly before building:
   ```bash
   pnpm check:auth
   ```
4. Promote additional admins after first sign-in using:
   ```bash
   pnpm set-role --email admin@example.com --role admin
   ```

---

## 3. Container Deployment (`docker run` & `docker compose`)

[`Dockerfile`](../Dockerfile) builds the TypeScript monorepo and React Flow Studio into a non-root `node:22-alpine` (`USER node`) image exposing port `3100`, persisting `/app/data`, and probing `GET /health`.

### Option A: `docker compose` (Recommended Hardened Default)

Runs `harness-server` with `SANDBOX_MODE=local`, `AUTH_DISABLED=false`, named volume `harness_data:/app/data`, and **no** host Docker socket mounted:

```bash
docker compose up -d --build harness-server
```

**Opt-in sibling containers (`docker-sandbox` profile):**

> [!WARNING]
> Mounting `/var/run/docker.sock` grants **root-equivalent** access to the host Docker daemon. Only enable `harness-server-docker` on dedicated, single-tenant sandbox hosts where container escape isolation is managed at the VM boundary.

```bash
COMPOSE_PROFILES=docker-sandbox docker compose up -d --build harness-server-docker
```

### Option B: Pre-built GHCR Image or Local `docker build` & `docker run`

Pull the published multi-stage container image directly from GHCR:

```bash
docker pull ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.13

docker run -d \
  --name agent-harness \
  -p 127.0.0.1:3100:3100 \
  --env-file .env \
  -e HOST=0.0.0.0 \
  -e PORT=3100 \
  -e DB_PATH=/app/data/harness.db \
  -e AUTH_DISABLED=false \
  -e SANDBOX_MODE=local \
  -v harness_data:/app/data \
  --restart unless-stopped \
  ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.13
```

Or build locally from source:

```bash
docker build -t agent-harness:v1.1.13 .

docker run -d \
  --name agent-harness \
  -p 127.0.0.1:3100:3100 \
  --env-file .env \
  -e HOST=0.0.0.0 \
  -e PORT=3100 \
  -e DB_PATH=/app/data/harness.db \
  -e AUTH_DISABLED=false \
  -e SANDBOX_MODE=local \
  -v harness_data:/app/data \
  --restart unless-stopped \
  agent-harness:v1.1.13
```

If deploying `packages/web/dist` separately on Firebase Hosting or Cloudflare Pages, set `CORS_ORIGINS` on the API container to that exact `https://` origin.

---

## 4. Reverse Proxy, HTTPS & SSE Streaming

Terminate TLS in front of port `3100` (Caddy, Nginx, Cloudflare Tunnel, or platform load balancer):

- **Bind container/server to `127.0.0.1:3100`** when running behind a host reverse proxy on a VPS.
- **Disable proxy response buffering** so Fastify Bearer SSE streams (`text/event-stream`) arrive in real time instead of stalling until run completion:
  ```nginx
  location / {
      proxy_pass http://127.0.0.1:3100;
      proxy_http_version 1.1;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-Proto $scheme;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      proxy_buffering off;
      proxy_cache off;
      proxy_read_timeout 300s;
  }
  ```
- Confirm `CORS_ORIGINS` matches your HTTPS origin (`https://harness.yourdomain.com`).

---

## 5. Post-Deploy Smoke Verification Checklist

Run these checks right after rollout:

1. **Liveness & UI**:
   - `curl -fsS https://your-domain.example/health` -> HTTP `200` (`authDisabled: false`).
   - `curl -fsSI https://your-domain.example/` -> HTTP `200` (`text/html`).
2. **Public Auth Discovery (No Secrets)**:
   - `curl -fsS https://your-domain.example/auth/config` -> HTTP `200` showing `"mode": "firebase"` and `"googleEnabled": true` (zero API keys or private key material).
3. **End-to-End Studio Flow**:
   - Open `https://your-domain.example/#/login` in a browser -> verify **Sign in with Google** completes cleanly against your authorized domain.
   - Create a **Sample project** session -> submit a short prompt (`Audit src/ for SQL injection`) -> confirm SSE tokens stream onto the DAG canvas and complete with persisted nodes.
   - Restart the container (`docker compose restart harness-server`) and reload the page to verify SQLite DAG state persisted on `/app/data`.

---

## 6. Verify the Image

Release container images pushed to GHCR by [`.github/workflows/release.yml`](../.github/workflows/release.yml) are scanned before push with Trivy (`HIGH,CRITICAL`, `--ignore-unfixed`), attested via GitHub Artifact Attestations (`actions/attest-build-provenance`, `push-to-registry: true`), and published with embedded Docker Buildx SLSA provenance (`provenance: true`) and SPDX SBOM (`sbom: true`) OCI attestations. Published `:latest` images are also re-scanned weekly by [`.github/workflows/image-scan.yml`](../.github/workflows/image-scan.yml).

Verify cryptographic build provenance and inspect the OCI manifest index and SBOM descriptors for any published tag:

```bash
# Verify GitHub Artifact Attestation / Sigstore provenance against the OCI registry
gh attestation verify oci://ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.13 --owner shubhranshumohanty2005-art

# Show multi-platform index entries, SLSA provenance, and SPDX SBOM attestation digests
docker buildx imagetools inspect ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.13

# Inspect raw OCI manifest / attestation descriptors
docker buildx imagetools inspect --raw ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.13
```

---

## 7. Auto Fetch & Scheduled Maintenance

For optional in-process model catalog sync, retirement failover, and weekly dependency update workflows, see [`AUTO-UPDATE.md`](./AUTO-UPDATE.md) (`AUTO_UPDATE_ENABLED=false` by default; container binaries never self-update).
