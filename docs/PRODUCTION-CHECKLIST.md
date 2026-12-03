# Production Readiness Checklist

Use this checklist before exposing **Extensible Plugin-Based AI Agent Harness & Skill Runtime** to live users. For deployment commands (`docker compose`, `docker run`, image verification), see [DEPLOY.md](./DEPLOY.md).

---

## 1. Required Environment Variables & Safe Defaults

Never commit `.env` or Firebase service-account JSONs. Non-loopback binding (`HOST=0.0.0.0`) refuses to start if `AUTH_DISABLED=true`.

| Category | Variable | Safe Production Value / Default | Purpose |
| :--- | :--- | :--- | :--- |
| Server & Auth | `HOST` | `0.0.0.0` | Bind address inside container |
| Server & Auth | `PORT` | `3100` | HTTP / SSE listen port |
| Server & Auth | `AUTH_DISABLED` | `false` | Enforce Firebase ID token / API key auth |
| Server & Auth | `REQUIRE_EMAIL_VERIFIED` | `true` | Require verified email claim on login |
| Server & Auth | `ALLOW_SELF_SERVE` | `false` | Prevent unapproved sign-ups from gaining `user` role (`viewer` by default) |
| Server & Auth | `STUDIO_REQUIRE_LANDING` | `true` | Render landing view before studio shell |
| Server & Auth | `BOOTSTRAP_ADMIN_EMAIL` | `<your-admin-email>` | First verified user promoted to `admin` |
| Firebase Admin | `FIREBASE_PROJECT_ID` | `<project-id>` | Firebase project (plus `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` or `GOOGLE_APPLICATION_CREDENTIALS`) |
| CORS | `CORS_ORIGINS` | `https://harness.yourdomain.com` | Exact allowed HTTPS Web Studio origins (comma-separated) |
| Providers | `MOCK_PROVIDER` | `false` | Disable mock provider; supply `GROQ_API_KEY` and/or `NVIDIA_API_KEY` |
| Sandbox | `SANDBOX_MODE` | `local` | Default hardened mode with no `/var/run/docker.sock` mount |
| Rate Limits | `RATE_LIMIT_GLOBAL_MAX` | `120` | Max requests per window (`RATE_LIMIT_GLOBAL_WINDOW_MS=60000`) |
| Rate Limits | `RATE_LIMIT_RUN_MAX` | `20` | Max `/sessions/:id/messages` runs per window (`RATE_LIMIT_RUN_WINDOW_MS=60000`) |
| Rate Limits | `RATE_LIMIT_API_KEY_MAX` | `10` | Max `POST /auth/api-keys` creations per window (`RATE_LIMIT_API_KEY_WINDOW_MS=60000`) |
| Token & Step Budgets | `RUN_TOKEN_BUDGET` | `50000` | Max tokens per single agent run |
| Token & Step Budgets | `DAILY_TOKEN_BUDGET` | `200000` | Max tokens per 24h rolling window |
| Token & Step Budgets | `MAX_STEPS` | `15` | Max agent reasoning/tool steps per run |
| Governance | `AUDIT_RETENTION_DAYS` | `90` | SQLite audit log retention window |

---

## 2. Persistent Volume Paths

Mount both persistent paths outside ephemeral container layers so SQLite DAG history and session workspaces survive restarts and upgrades:

| Container Path | Env Variable(s) | Contents |
| :--- | :--- | :--- |
| `/app/data` | `DB_PATH=/app/data/harness.db`, `SKILL_EMBEDDING_CACHE_PATH=/app/data/skill-embeddings-cache.json` | SQLite WAL database (`sessions`, `dag_nodes`, `audit_log`, `api_keys`, `runtime_settings`), skill embedding cache |
| `/app/workspaces` | `HARNESS_WORKSPACES_DIR=/app/workspaces` | Per-session workspace directories (`HARNESS_ALLOWED_PARENTS=./workspaces,./samples`) |

Example `docker run` mount flags:
```bash
-v harness_data:/app/data \
-v harness_workspaces:/app/workspaces
```

---

## 3. Backup & Restore

### Backup (Docker named volumes)
Take a consistent SQLite backup before upgrades or scheduled snapshots:

```bash
# Back up /app/data and /app/workspaces into timestamped archives in ./backups
mkdir -p backups
TS=$(date -u +%Y%m%dT%H%M%SZ)

# Consistent SQLite snapshot if sqlite3 is available, or quiesced volume archive:
docker stop agent-harness
docker run --rm -v harness_data:/data:ro -v "$PWD/backups:/out" alpine \
  tar -czf "/out/harness-data-${TS}.tar.gz" -C /data .
docker run --rm -v harness_workspaces:/ws:ro -v "$PWD/backups:/out" alpine \
  tar -czf "/out/harness-workspaces-${TS}.tar.gz" -C /ws .
docker start agent-harness
```

### Restore

```bash
# Stop the service, clear/restore volumes from archive, fix ownership for node (uid 1000), and restart
docker stop agent-harness
docker run --rm -v harness_data:/data -v "$PWD/backups:/in:ro" alpine \
  sh -c "rm -rf /data/* && tar -xzf /in/harness-data-<TS>.tar.gz -C /data && chown -R 1000:1000 /data"
docker run --rm -v harness_workspaces:/ws -v "$PWD/backups:/in:ro" alpine \
  sh -c "rm -rf /ws/* && tar -xzf /in/harness-workspaces-<TS>.tar.gz -C /ws && chown -R 1000:1000 /ws"
docker start agent-harness
```

---

## 4. Health-Check & Log / Audit Endpoints

- **Container `HEALTHCHECK`**: Configured in [Dockerfile](../Dockerfile) (`GET http://127.0.0.1:3100/health` every `30s`). Inspect with `docker inspect --format='{{json .State.Health}}' agent-harness`.
- **Liveness & Provider Status (`GET /health`)**: Unauthenticated JSON response `{ status: "ok", authDisabled, sandboxMode, providers }` (no secret fields).
- **Public Auth Discovery (`GET /auth/config`)**: Unauthenticated JSON response `{ mode, googleEnabled, projectId, requireLogin }`.
- **Runtime Container Logs**: `docker logs -f --tail 200 agent-harness` (structured Fastify logs and `SecretRedactor`-scrubbed outputs).
- **Admin Audit Log (`GET /admin/audit`)**: Requires `admin` Firebase ID token (`checkRevoked: true`). Supports `?uid=...&action=...&limit=100`.
- **Admin Audit Export (`GET /admin/audit/export?format=json|csv`)**: Requires `admin` Firebase ID token (`checkRevoked: true`); logs `audit.export` on each download.

---

## 5. Reverse Proxy & HTTPS (Caddy & nginx)

Keep the container bound to loopback (`-p 127.0.0.1:3100:3100`) behind a TLS-terminating reverse proxy with response buffering disabled so SSE token streams (`/sessions/:id/stream`) arrive immediately.

### Caddy (`Caddyfile`, automatic Let's Encrypt HTTPS)

```caddyfile
harness.yourdomain.com {
    reverse_proxy 127.0.0.1:3100 {
        flush_interval -1
    }
}
```

### nginx (`/etc/nginx/sites-available/agent-harness.conf`)

```nginx
server {
    listen 443 ssl http2;
    server_name harness.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/harness.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/harness.yourdomain.com/privkey.pem;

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
}
```

---

## 6. Firebase Authorized Domains Setup

1. Open **Firebase Console -> Authentication -> Sign-in method** and ensure **Google** is enabled.
2. Open **Firebase Console -> Authentication -> Settings -> Authorized domains**.
3. Click **Add domain** and enter your exact production hostname (for example `harness.yourdomain.com`, without `https://` or paths).
4. Leave `localhost` for local testing (`127.0.0.1` is rejected by Google OAuth unless explicitly handled via `localhost`).
5. Verify locally with `pnpm check:auth` against your production config before launch, and complete the real-browser checks in [MANUAL-TEST.md](./MANUAL-TEST.md) after DNS/TLS cutover.

---

## 7. Rollback Procedure (Previous GHCR Tag)

All release images remain tagged immutably in GHCR (`v1.1.11`, `v1.1.12`, etc.). To roll back from a bad rollout:

1. **Verify and pull the known-good previous tag** (for example `v1.1.12`; tags `v1.1.12+` include `gh attestation verify`, earlier tags `v1.1.11` use `docker buildx imagetools inspect`):
   ```bash
   gh attestation verify oci://ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.12 --owner shubhranshumohanty2005-art
   docker pull ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.12
   ```
2. **Stop the failing container and optionally restore the pre-upgrade data backup**:
   ```bash
   docker stop agent-harness && docker rm agent-harness
   # If schema or state rollback is needed, restore /app/data from the pre-deploy archive (Section 3)
   ```
3. **Start the previous pinned tag** with your `.env` and persistent volumes:
   ```bash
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
     -v harness_workspaces:/app/workspaces \
     --restart unless-stopped \
     ghcr.io/shubhranshumohanty2005-art/extensible-plugin-based-ai-agent-harness-skill-runtime:v1.1.12
   ```
4. **Confirm recovery**:
   ```bash
   curl -fsS http://127.0.0.1:3100/health
   curl -fsS http://127.0.0.1:3100/auth/config
   ```

For scheduled model health checks, automatic model failover, and release alert banners, see [`AUTO-UPDATE.md`](./AUTO-UPDATE.md).
