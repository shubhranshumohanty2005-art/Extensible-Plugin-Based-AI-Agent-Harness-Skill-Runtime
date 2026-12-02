# Contributing to Agent Harness

Thank you for contributing to the **Extensible Plugin-Based AI Agent Harness & Skill Runtime**.

## Development Setup

```powershell
# Install dependencies (outside sandbox on Windows)
pnpm install

# Build all workspace packages
pnpm -r build

# Run unit & integration tests
pnpm -r test
```

## Coding Standards

- **Strict TypeScript**: `noImplicitAny`, `strictNullChecks`, and no `any` in public APIs.
- **Validation**: Validate all external inputs, manifests, and API payloads with Zod.
- **Security**: Never commit `.env`, Firebase service-account JSONs, private keys, or live `gsk_`/`nvapi-`/`hk_` credentials. Always sanitize and redact tool outputs before they enter LLM context or logs.

---

## Authoring a Plugin

Plugins live in `plugins/<plugin-name>/` and hot-load automatically via `chokidar`.

1. **Create `plugin.json`** with least-privilege permissions:
   ```json
   {
     "plugin": "my-plugin",
     "version": "0.1.0",
     "description": "Concise summary of plugin capabilities",
     "tools": ["my_tool"],
     "hooks": [],
     "permissions": {
       "filesystem": ["read:./src/**"],
       "network": ["deny:*"],
       "shell": ["allow:git status"]
     }
   }
   ```
2. **Create `index.ts`** (or `index.js`) exporting `activate(ctx)`:
   - Register tools using `ctx.registerTool({ name, description, inputSchema, riskLevel, execute })`.
   - Use `ctx.fs` and `ctx.shell` instead of raw `node:fs` or `node:child_process` so every operation is checked by `PolicyInterceptor`, executed inside `DockerExecutor` (when available), and scrubbed by `SecretRedactor`.
   - Mark any mutating, shell, or state-changing tool `riskLevel: "high"` so it pauses at `AWAITING_APPROVAL`.
   - Return `deactivate()` if your plugin allocates timers or external handles so hot-reloading cleans up gracefully.

---

## Authoring a Skill

Skills live in `skills/<skill-name>/SKILL.md` and use progressive on-demand loading.

1. **Keep the startup index compact**: Write a crisp one-line `description` (~15–30 tokens) and targeted `triggers` in YAML frontmatter:
   ```yaml
   ---
   name: my-skill
   description: One-line summary used for startup indexing and matching.
   triggers:
     - keyword one
     - phrase two
   tools:
     - read_file
     - list_dir
   permissions:
     filesystem:
       - "read:./**"
     network:
       - "deny:*"
     shell: []
   idleEvictSteps: 3
   ---
   ```
2. **Write step-by-step instructions** below the frontmatter (`---`) referencing declared tools and concrete verification checks.
3. **Add relevance tests**: Add labeled prompts to `packages/skills/src/relevance.test.ts` verifying both BM25 fallback and hybrid matching retrieve the skill accurately.

---

## Pull Request Checklist

- [ ] Lockfile & manifests are in sync and clean (`pnpm install --frozen-lockfile` and `git diff --exit-code -- pnpm-lock.yaml package.json "packages/*/package.json"`, enforced by `./run.sh check` / `.\run.bat check`, CI, and Release)
- [ ] `pnpm -r build` and `pnpm -r typecheck` pass cleanly
- [ ] `pnpm -r test` passes with no relaxed assertions
- [ ] `pnpm run secret-scan` and `pnpm audit --prod --audit-level=high` pass (or run `./run.sh check` / `.\run.bat check`)
- [ ] New API routes validate inputs with Zod and enforce ownership/RBAC + audit logging
- [ ] No secrets or local artifacts (`data/`, `.env`, caches) staged
