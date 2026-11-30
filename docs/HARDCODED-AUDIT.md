# Hardcoded Values Audit (`docs/HARDCODED-AUDIT.md`)

Generated in Step 1 across all tracked repository files prior to migrating configuration into the single Zod-validated schema and provider registry.

## Summary Counts
- **Categories audited**: 13
- **Tracked occurrences identified**: 94 groups across source packages, plugins, skills, scripts, launcher, Docker, CI, tests, and docs
- **Plan**: Fixed in Steps 2–6 below unless explicitly justified (for example, template placeholders, immutable changelog history, or security fail-closed loopback constants).

---

## 1. Absolute Paths (Developer npm prefix & user/OS paths)
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `run.bat` | 209–213 | `<custom-npm-prefix>/pnpm.cmd` | Fix in Step 5: resolve via `HARNESS_PNPM` override and dynamic `PATH` scan |
| `run.bat` | 436–437 | `<custom-npm-prefix>/firebase.cmd` | Fix in Step 5: resolve via `HARNESS_FIREBASE` override and `where firebase` |
| `README.md` | 161, 165–166, 296, 312–354 | `<custom-npm-prefix>/...`, `<USER_HOME>/...` | Fix in Step 5: use `pnpm` / `firebase` and portable path placeholders |
| `CONTRIBUTING.md` | 9, 12, 15, 84–85 | `<custom-npm-prefix>/pnpm.cmd` | Fix in Step 5: replace with portable `pnpm` commands |
| `SECURITY.md` | 65 | `<custom-npm-prefix>/pnpm.cmd run secret-scan` | Fix in Step 5: replace with `pnpm run secret-scan` |
| `docs/MANUAL-TEST.md` | 16–17, 59–60 | `<custom-npm-prefix>/pnpm.cmd`, `<custom-npm-prefix>/firebase.cmd` | Fix in Step 5: replace with portable CLI commands |

## 2. Firebase Project IDs & App Metadata
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `.env.example` | 34, 42–45 | `<legacy-firebase-project-id>`, `<legacy-sender-id>` | Justified: `.env.example` template placeholders (clarify as placeholders in Step 5) |
| `.github/workflows/ci.yml` | 95 | `--project <legacy-firebase-project-id>` | Fix in Step 5: read `FIREBASE_PROJECT_ID` from env with fallback |
| `packages/web/src/firebase.ts` | 24–27 | `'<legacy-firebase-project-id>...'`, `'<legacy-sender-id>'` | Fix in Step 2/5: read from runtime `/auth/config` + `VITE_FIREBASE_*` without silent fallback IDs |
| `packages/web/src/firebase.test.ts` | 6–7 | `'<legacy-firebase-project-id>'` | Fix in Step 5: test against injected/env config |
| `packages/web/e2e/studio.spec.ts` | 173 | `FIREBASE_PROJECT_ID: '<legacy-firebase-project-id>'` | Fix in Step 5: read `process.env.FIREBASE_PROJECT_ID` dynamically |
| `run.bat` | 458 | `--project <legacy-firebase-project-id>` | Fix in Step 5: read `FIREBASE_PROJECT_ID` from `.env` or env |
| `scripts/smoke-emulator.ts` | 64 | `process.env.FIREBASE_PROJECT_ID?.trim() \|\| '<legacy-firebase-project-id>'` | Fix in Step 5: require/read from `.env` or generic demo project ID when unset |
| `README.md` | 157, 181 | `<legacy-firebase-project-id>`, `demo-agent-harness` | Fix in Step 5: clarify placeholder vs `.env` lookup |
| `SECURITY.md` | 38 | `<legacy-firebase-project-id>` | Fix in Step 5: `<your-firebase-project-id>` |
| `docs/MANUAL-TEST.md` | 27, 60 | `<legacy-firebase-project-id>` | Fix in Step 5: `<FIREBASE_PROJECT_ID>` |

## 3. Ports and Hosts
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` | 103–104 | `'127.0.0.1'`, `3100` | Fix in Step 2: validated defaults in unified Zod config |
| `packages/server/src/config.ts` | 112–113 | `'127.0.0.1'`, `3100` | Fix in Step 2: delegate directly to unified config loader |
| `packages/web/package.json` | 7, 10 | `vite --port 5173`, `vite preview --port 5173` | Fix in Step 2/5: allow `VITE_PORT` override cleanly |
| `packages/web/vite.config.ts` | 22, 28–34 | `5173`, `http://127.0.0.1:3100` | Fix in Step 5: read `VITE_PORT` and `VITE_API_ORIGIN` / `PORT` from env |
| `packages/web/src/App.tsx` | 107 | `'http://127.0.0.1:3100'` | Fix in Step 2/5: derive from `window.location.origin` / `VITE_API_ORIGIN` |
| `packages/web/src/components/Login.tsx` | 89, 328 | `'3100'`, `'http://127.0.0.1:3100'` | Fix in Step 5: derive dynamically from `window.location` / prop |
| `run.bat` | 45, 285, 353, 386, 622, 628 | `3100`, `5173`, `127.0.0.1` | Fix in Step 5: read `PORT` / `VITE_PORT` dynamically everywhere |
| `scripts/smoke-emulator.ts` | 62 | `'127.0.0.1:9099'` | Fix in Step 5: read `FIREBASE_AUTH_EMULATOR_HOST` or parse dynamically |
| `Dockerfile` / `docker-compose.yml` | 33, 48, 51 / 8, 14, 32, 38 | `3100`, `0.0.0.0` | Justified: standard container EXPOSE/compose default port mapping (`PORT` overridable) |
| `packages/auth/src/service.ts` | 45 | `config.host !== '127.0.0.1'` | Justified: fail-closed security guard blocking `AUTH_DISABLED=true` off loopback |

## 4. Model IDs
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` | 129, 135, 166 | `'openai/gpt-oss-20b'`, `'nvidia/nemotron-3.5-lightning-30b-a3b'`, `'nvidia/nemotron-3.5-embed-1b'` | Fix in Step 2: move into unified provider registry config defaults |
| `packages/server/src/config.ts` | 146, 152, 183 | same 3 model IDs duplicated | Fix in Step 2: single config source (`harness.config.ts`), remove duplication |
| `packages/core/src/providers.ts` | 454, 475, 496 | `'openai/gpt-oss-20b'`, `'nvidia/nemotron-3.5-lightning-30b-a3b'`, `'mock-harness-v1'` | Fix in Step 2: generic `OpenAICompatibleProvider` driven by registry config |
| `packages/skills/src/embeddings.ts` | 130 | `'nvidia/nemotron-3.5-embed-1b'` | Fix in Step 2: accept from unified config without silent fallback mismatch |
| `scripts/smoke-live.ts` | 213, 235 | `'llama-3.3-70b-versatile'`, `'meta/llama-3.3-70b-instruct'` | Fix in Step 5: read from unified `loadHarnessConfig()` instead of stale literals |
| `packages/web/src/components/ForkDialog.tsx` | 100 | `placeholder="openai/gpt-oss-20b"` | Fix in Step 2: generic placeholder + model list from `/providers` |
| `packages/web/e2e/studio.spec.ts` | 118, 158 | `'openai/gpt-oss-20b'`, `'nvidia/nemotron-3.5-lightning-30b-a3b'` | Fix in Step 5: resolve from config defaults in E2E setup |
| `packages/store/src/store.test.ts`, `packages/web/src/studio.test.tsx`, `packages/skills/src/relevance.test.ts` | various | literal model strings in fixtures | Fix in Step 5: use config defaults or clearly marked mock fixture names |
| `CHANGELOG.md` | 58, 72 | historical model IDs | Justified: immutable historical release notes for v1.0.0 |

## 5. Provider Base URLs
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` | 128, 134 | `'https://api.groq.com/openai/v1'`, `'https://integrate.api.nvidia.com/v1'` | Fix in Step 2: move into Zod-validated provider registry defaults |
| `packages/server/src/config.ts` | 145, 151 | same URLs duplicated | Fix in Step 2: remove duplication, consume unified config |
| `packages/core/src/providers.ts` | 452, 473 | same URLs hardcoded in `GroqProvider` / `NimProvider` | Fix in Step 2: drive from config registry entry |
| `packages/skills/src/embeddings.ts` | 129 | `'https://integrate.api.nvidia.com/v1'` | Fix in Step 2: pass embedding provider base URL from unified config |

## 6. Token Budgets & Step Limits
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` | 160–163 | `maxSteps: 15`, `runTokenBudget: 50_000`, `dailyTokenBudget: 200_000`, `skillIdleEvictSteps: 3` | Fix in Step 2/4: Zod config + DB runtime override + warning/compaction/loop limits |
| `packages/server/src/config.ts` | 177–180 | duplicated limits (`15`, `50_000`, `200_000`, `3`) | Fix in Step 2: remove duplication |
| `packages/core/src/agent-kernel.ts` | 639–650 (in `run`) | `0` hardcoded loop detection / output truncation / 80% warning thresholds | Fix in Step 4: configurable truncation, history compaction, loop N/M, 80% wrap-up |
| `.env.example` | 55 | `DAILY_TOKEN_BUDGET=200000` | Justified: documented default example matching schema |

## 7. Rate Limits & Pricing Tables
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` | 107–112, 185–187 | `globalMax: 120`, `runMax: 20`, `apiKeyMax: 10`, `60_000`; `groq`/`nim`/`mock` pricing | Fix in Step 2: move to unified registry pricing + Zod rateLimit config |
| `packages/server/src/config.ts` | 116–122, 202–204 | duplicated rate limits & pricing | Fix in Step 2: deduplicate |
| `packages/store/src/store.ts` | 954–956 | `defaultPricing` for `groq`, `nim`, `mock` | Fix in Step 2: accept pricing map from server/config, fallback only for missing keys |
| `packages/server/src/app.ts` | 69 | `MAX_BUFFERED_EVENTS_PER_SESSION = 500` | Fix in Step 2: read from config (`limits.eventBufferSize`) |

## 8. Docker Image Names & Resource Limits
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` / `packages/server/src/config.ts` | 175–179 / 192–196 | `node:22-alpine`, `cpus: 1`, `memoryMb: 512`, `pidsLimit: 64`, `workspaceMode: 'ro'` | Fix in Step 2: single Zod-validated `sandbox` section |
| `packages/sandbox/src/executor.ts` | 167–174 | `'node:22-alpine'`, `cpus: 1`, `memoryMb: 512`, `pidsLimit: 64`, `'65534:65534'`, `65_536` | Fix in Step 2/4: configure via server/config (`maxBufferBytes`, resource limits) |
| `Dockerfile` | 2, 27 | `FROM node:22-alpine` | Justified: Docker base image statement in Dockerfile |
| `packages/sandbox/src/docker.test.ts` / `packages/server/src/app.test.ts` | various | `'node:22-alpine'`, `512` | Fix in Step 5: read sandbox image/limits from config helper |

## 9. Timeouts
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` / `packages/server/src/config.ts` | 130, 136 / 147, 153 | Groq `30_000`ms, NIM `45_000`ms | Fix in Step 2: registry `timeoutMs` + global tool/step/run/stall timeouts |
| `packages/core/src/providers.ts` | 250, 455, 476 | `30_000`, `45_000` | Fix in Step 2: injected from provider registry entry |
| `packages/sandbox/src/executor.ts` | 52, 186, 271 | `15_000`ms execution timeout, `2000`ms Docker ping | Fix in Step 2/4: read tool timeout from config |
| `packages/skills/src/embeddings.ts` | 131 | `12_000`ms embedding timeout | Fix in Step 2: configurable via `skillMatching.embeddingTimeoutMs` |
| `packages/auth/src/service.ts` | 42 | `tokenCacheTtlMs ?? 30_000` | Fix in Step 2: pass from unified auth config |

## 10. Workspace Paths & Permission Globs
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` / `packages/server/src/config.ts` | 190 / 207 | `workspaceRoot: env.WORKSPACE_ROOT \|\| process.cwd()` | Fix in Step 3: default sessions to `./workspaces/<sessionId>`, enforce allowlist; never default session files to harness repo |
| `plugins/fs-tools/plugin.json` | 8 | `"filesystem": ["read:./**", "write:./**"]` | Fix in Step 3: parameterize with `${workspace}` (`read:${workspace}/**`, `write:${workspace}/**`) |
| `plugins/git-auditor/plugin.json` | 8 | `"filesystem": ["read:./**"]` | Fix in Step 3: parameterize with `${workspace}` |
| `plugins/test-runner-plugin/plugin.json` | 8 | `"filesystem": ["read:./**"]` | Fix in Step 3: parameterize with `${workspace}` |
| `packages/core/src/agent-kernel.test.ts`, `plugin-manager.test.ts`, `packages/sandbox/src/policy.test.ts` | various | `'read:./src/**'`, `'write:./**'` | Keep unit coverage for literal globs + add `${workspace}` expansion tests in Step 3/6 |
| `CONTRIBUTING.md`, `README.md`, `skills/*/SKILL.md` | various | `read:./src/**`, `read:./**` | Update plugin guidelines & skills in Step 3/5 to document `${workspace}` |

## 11. Skill Trigger Lists & Routing Keywords
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` / `packages/server/src/config.ts` | 146–157 / 163–174 | `reasoningKeywords` array (`['audit', 'architecture', ...]`) | Fix in Step 2: unified config + editable via `PATCH /admin/settings` |
| `packages/core/src/router.ts` | 49 | fallback `reasoningKeywords` array | Fix in Step 2: inject from unified config |
| `skills/*/SKILL.md` | frontmatter `triggers:` | domain triggers per modular skill file | Justified: skill packs are modular user-editable content folders |

## 12. UI Strings & Provider Labels (`groq` / `nim` / `MockProvider`)
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `packages/web/src/App.tsx` | 1019–1025 | `<option value="groq">Groq</option>`, `<option value="nim">NVIDIA NIM</option>`, `<option value="mock">MockProvider</option>` | Fix in Step 2: populate dynamically from `GET /providers` registry (`label`, `id`, `configured`) |
| `packages/web/src/components/ForkDialog.tsx` | 89–91 | `<option value="groq">`, `<option value="nim">`, `<option value="mock">` | Fix in Step 2: pass registry providers from `App.tsx` |
| `packages/web/src/components/BranchDiffCostPanel.tsx` | check UI | fixed Groq vs NIM labels | Fix in Step 2: render dynamically per provider present in report/registry |
| `packages/web/src/components/OverviewModal.tsx`, `Landing.tsx`, `BranchDiffCostPanel.tsx` | prose | descriptive Groq / NIM examples | Update in Step 2/5 to reflect configured provider registry cleanly |

## 13. CORS Origins
| File | Line(s) | Hardcoded Value | Action / Justification |
| --- | --- | --- | --- |
| `harness.config.ts` / `packages/server/src/config.ts` | 94–95 / 103–104 | `'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173'` | Fix in Step 2: single default list in unified Zod config schema (`CORS_ORIGINS` env + JSON override) |
| `.env.example` | 27 | `CORS_ORIGINS=...` | Justified: template example matching default config |
