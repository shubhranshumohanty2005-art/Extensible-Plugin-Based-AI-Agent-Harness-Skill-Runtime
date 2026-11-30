# Scenario 1: Live SQL Injection Audit (Sample Workspace)

## Run Metadata
- **Prompt**: Audit src/ for SQL injection
- **Outcome**: DONE
- **Steps**: 3
- **Total Tokens**: 7895
- **Wall Time (ms)**: 13242
- **Providers Per Step**: [{"step":0,"provider":"nim","model":"nvidia/nemotron-3.5-lightning-30b-a3b","tokensIn":1959,"tokensOut":40,"latencyMs":737},{"step":1,"provider":"groq","model":"openai/gpt-oss-20b","tokensIn":1380,"tokensOut":49,"latencyMs":2718},{"step":2,"provider":"groq","model":"openai/gpt-oss-20b","tokensIn":1767,"tokensOut":48,"latencyMs":2412},{"step":3,"provider":"groq","model":"openai/gpt-oss-20b","tokensIn":2097,"tokensOut":555,"latencyMs":6849}]

## Final Answer

**SQL Injection audit – `src/`**

| File | Vulnerability | Line(s) | Severity | Exploit scenario | Fix |
|------|---------------|---------|----------|------------------|-----|
| `authController.ts` | Direct string interpolation of `user.id` and raw `password` into SQL | 18 | **CRITICAL** | An attacker can send a crafted `password` containing SQL that will be appended directly, e.g., `password = "'; DROP TABLE users; --"`. | Use parameterized queries: `const checkSql = 'SELECT id FROM credentials WHERE user_id = ? AND password_hash = ?'; const matches = await db.query(checkSql, [user.id, password]);` |
| `authController.ts` | No sanitization of `email` in `findUserByEmail` call, but already vulnerable there | 15 | **CRITICAL** | Same injection via email in login | See `usersRepo.ts` fix |
| `usersRepo.ts` | Interpolated `email` into SQL | 10 | **CRITICAL** | `email = "' OR 1=1; --"` would return all users | Replace with parameterized: `const sql = 'SELECT id, email, role FROM users WHERE email = ? LIMIT 1'; const rows = await db.query<UserRow>(sql, [email]);` |
| `usersRepo.ts` | Interpolated `roleFilter` and unsanitized `sortCol` into SQL | 15 | **CRITICAL** | `roleFilter = "' OR 1=1; --"` or `sortCol = 'id; DROP TABLE users; --'` | Use whitelist for `sortCol` (e.g., `['id','email','role']`) and parameterize `roleFilter`:<br>`const validSort = ['id','email','role']; const col = validSort.includes(sortCol) ? sortCol : 'id'; const sql = 'SELECT id, email, role FROM users WHERE role = ? ORDER BY ' + col; const rows = await db.query<UserRow>(sql, [roleFilter]);` |

### Summary
All SQL queries in `src/` are built via string interpolation and are vulnerable to injection. The recommended remediation is to **parameterize all user‑supplied values** and **whitelist any identifier** (e.g., column names) used in the query. This eliminates the injection surface and protects the database from malicious input.

## Redacted SSE Transcript
```json
[
  {
    "type": "session_start",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023457231,
    "actorUid": "live-verifier-user"
  },
  {
    "type": "skill_loaded",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023457731,
    "skills": [
      "security-audit",
      "sql-optimization"
    ],
    "tokensSaved": 640,
    "activeBodyTokens": 491
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023457733,
    "state": "THINKING",
    "step": 0
  },
  {
    "type": "model_routed",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023457733,
    "provider": "nim",
    "model": "nvidia/nemotron-3.5-lightning-30b-a3b",
    "reason": "complex multi-step reasoning/planning heuristic"
  },
  {
    "type": "budget_update",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023458471,
    "totalTokens": 1999,
    "runTokenBudget": 50000,
    "ratio": 0.03998
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023458471,
    "state": "AWAITING_TOOL",
    "step": 0
  },
  {
    "type": "tool_call",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023458471,
    "callId": "call-e12c90d4-ad9e-42e8-aad2-c82ac58028e3",
    "name": "list_dir",
    "args": {
      "path": "src"
    }
  },
  {
    "type": "tool_result",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023458480,
    "callId": "call-e12c90d4-ad9e-42e8-aad2-c82ac58028e3",
    "name": "list_dir",
    "result": {
      "path": "src",
      "entries": [
        {
          "name": "authController.ts",
          "type": "file"
        },
        {
          "name": "usersRepo.ts",
          "type": "file"
        }
      ],
      "totalEntries": 2,
      "truncated": false
    }
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023458481,
    "state": "THINKING",
    "step": 1
  },
  {
    "type": "model_routed",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023458481,
    "provider": "groq",
    "model": "openai/gpt-oss-20b",
    "reason": "fast low-latency tool-routing step"
  },
  {
    "type": "budget_update",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023461199,
    "totalTokens": 3428,
    "runTokenBudget": 50000,
    "ratio": 0.06856
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023461200,
    "state": "AWAITING_TOOL",
    "step": 1
  },
  {
    "type": "tool_call",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023461200,
    "callId": "fc_375bb6e3-3a93-44c8-9899-85828d260f11",
    "name": "read_file",
    "args": {
      "endLine": 200,
      "path": "src/authController.ts",
      "startLine": 1
    }
  },
  {
    "type": "tool_result",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023461202,
    "callId": "fc_375bb6e3-3a93-44c8-9899-85828d260f11",
    "name": "read_file",
    "result": {
      "path": "src/authController.ts",
      "content": "import type { SqlExecutor } from './usersRepo.js';\nimport { findUserByEmail } from './usersRepo.js';\n\nexport async function handleLogin(\n  db: SqlExecutor,\n  body: { email?: string; password?: string }\n): Promise<{ status: number; message: string }> {\n  const email = body.email ?? '';\n  const password = [REDACTED] ?? '';\n\n  if (!email || !password) {\n    return { status: 400, message: 'Email and password are required' };\n  }\n\n  const user = await findUserByEmail(db, email);\n  if (!user) {\n    return { status: 401, message: 'Invalid credentials' };\n  }\n\n  // Vulnerable: password check query concatenates raw user input\n  const checkSql = `SELECT id FROM credentials WHERE user_id = ${user.id} AND password_hash = '${password}'`;\n  const matches = await db.query<{ id: number }>(checkSql);\n  if (matches.length === 0) {\n    return { status: 401, message: 'Invalid credentials' };\n  }\n\n  return { status: 200, message: `Welcome ${user.email}` };\n}\n",
      "startLine": 1,
      "endLine": 29,
      "totalLines": 29,
      "truncated": false
    },
    "resultPreview": "{\"path\":\"src/authController.ts\",\"content\":\"import type { SqlExecutor } from './usersRepo.js';\\nimport { findUserByEmail } from './usersRepo.js';\\n\\nexport async function handleLogin(\\n  db: SqlExecutor,\\n  body: { email?: string; password?: string }\\n): Promise<{ status: number; message: string }> {\\n  const email = body.email ?? '';\\n  const password = [REDACTED] ?? '';\\n\\n  if (!email || !password) {\\n    return { status: 400, message: 'Email and password are required' };\\n  }\\n\\n  const user ..."
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023461203,
    "state": "THINKING",
    "step": 2
  },
  {
    "type": "model_routed",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023461203,
    "provider": "groq",
    "model": "openai/gpt-oss-20b",
    "reason": "fast low-latency tool-routing step"
  },
  {
    "type": "budget_update",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023463615,
    "totalTokens": 5243,
    "runTokenBudget": 50000,
    "ratio": 0.10486
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023463616,
    "state": "AWAITING_TOOL",
    "step": 2
  },
  {
    "type": "tool_call",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023463616,
    "callId": "fc_ef3f166f-3cc6-424e-a654-8a441c70dd9c",
    "name": "read_file",
    "args": {
      "endLine": 200,
      "path": "src/usersRepo.ts",
      "startLine": 1
    }
  },
  {
    "type": "tool_result",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023463619,
    "callId": "fc_ef3f166f-3cc6-424e-a654-8a441c70dd9c",
    "name": "read_file",
    "result": {
      "path": "src/usersRepo.ts",
      "content": "export interface SqlExecutor {\n  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;\n}\n\nexport interface UserRow {\n  id: number;\n  email: string;\n  role: string;\n}\n\nexport async function findUserByEmail(db: SqlExecutor, email: string): Promise<UserRow | null> {\n  // Vulnerable: direct string interpolation allows SQL injection\n  const sql = `SELECT id, email, role FROM users WHERE email = '${email}' LIMIT 1`;\n  const rows = await db.query<UserRow>(sql);\n  return rows[0] ?? null;\n}\n\nexport async function searchUsersByRole(db: SqlExecutor, roleFilter: string, sortCol: string): Promise<UserRow[]> {\n  // Vulnerable: unparameterized filter and unvalidated ORDER BY identifier\n  const sql = `SELECT id, email, role FROM users WHERE role = '${roleFilter}' ORDER BY ${sortCol}`;\n  return db.query<UserRow>(sql);\n}\n",
      "startLine": 1,
      "endLine": 23,
      "totalLines": 23,
      "truncated": false
    },
    "resultPreview": "{\"path\":\"src/usersRepo.ts\",\"content\":\"export interface SqlExecutor {\\n  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;\\n}\\n\\nexport interface UserRow {\\n  id: number;\\n  email: string;\\n  role: string;\\n}\\n\\nexport async function findUserByEmail(db: SqlExecutor, email: string): Promise<UserRow | null> {\\n  // Vulnerable: direct string interpolation allows SQL injection\\n  const sql = `SELECT id, email, role FROM users WHERE email = '${email}' LIMIT 1`;\\n  const rows = await d..."
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023463619,
    "state": "THINKING",
    "step": 3
  },
  {
    "type": "model_routed",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023463619,
    "provider": "groq",
    "model": "openai/gpt-oss-20b",
    "reason": "fast low-latency tool-routing step"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465614,
    "text": "**"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465614,
    "text": "SQL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465614,
    "text": " Injection"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465614,
    "text": " audit"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": " –"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": "src"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": "/"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": "**\n\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465615,
    "text": " File"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465616,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465616,
    "text": " Vulner"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465616,
    "text": "ability"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465616,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465616,
    "text": " Line"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465617,
    "text": "(s"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465617,
    "text": ")"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465617,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465618,
    "text": " Severity"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465618,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465618,
    "text": " Expl"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": "oit"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": " scenario"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": " Fix"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": " |\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": "------"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465619,
    "text": "---------------"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "---------"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "----------"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "----------------"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "--"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "-----"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "|\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "auth"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "Controller"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": ".ts"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " Direct"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " string"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " interpolation"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " of"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "user"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": ".id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " and"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465620,
    "text": " raw"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": "password"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " into"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " SQL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " "
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": "18"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " **"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": "CR"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": "ITICAL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": "**"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465621,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " An"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " attacker"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " can"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " send"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " a"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " crafted"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": "password"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " containing"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " SQL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " that"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " will"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " be"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " appended"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " directly"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " e"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": ".g"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": ".,"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": "password"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " \"'"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": ";"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " DROP"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465622,
    "text": " TABLE"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": ";"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " --"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": "\""
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": "`."
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " Use"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " parameter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": "ized"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " queries"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": ":"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": "const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " check"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": "Sql"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " '"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": "SELECT"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465623,
    "text": " id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " FROM"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " credentials"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " WHERE"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " user"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": "_id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " ?"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " AND"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " password"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": "_hash"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " ?"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": "';"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " matches"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " await"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": " db"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": ".query"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": "(check"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": "Sql"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465624,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": " ["
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": "user"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": ".id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": " password"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": "]);"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": " |\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": "auth"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": "Controller"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": ".ts"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465625,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " No"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " sanit"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "ization"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " of"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " in"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "find"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "User"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "By"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "Email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " call"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465626,
    "text": " but"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " already"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " vulnerable"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " there"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " "
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "15"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " **"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "CR"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "ITICAL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "**"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " Same"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " injection"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " via"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " in"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " login"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " See"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "Repo"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": ".ts"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " fix"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " |\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465627,
    "text": "Repo"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": ".ts"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": " Inter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": "pol"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": "ated"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": "email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023465628,
    "text": " into"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466331,
    "text": " SQL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466331,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " "
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": "10"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " **"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": "CR"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": "ITICAL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": "**"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": "email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " \"'"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " OR"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": " "
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": "1"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466332,
    "text": "="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": "1"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": ";"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " --"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": "\"`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " would"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " return"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " all"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " Replace"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " with"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " parameter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": "ized"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": ":"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": "const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " sql"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " '"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": "SELECT"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466333,
    "text": " FROM"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " WHERE"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " ?"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " LIMIT"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " "
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": "1"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": "';"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " rows"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " await"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": " db"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": ".query"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": "<User"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": "Row"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466334,
    "text": ">("
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "sql"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": " ["
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "]);"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": " |\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "|"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "Repo"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": ".ts"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466335,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": " Inter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "pol"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "ated"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "Filter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": " and"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": " uns"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "anit"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "ized"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "sort"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "Col"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466336,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " into"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " SQL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " "
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": "15"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " **"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": "CR"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": "ITICAL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": "**"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466337,
    "text": "role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": "Filter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": " \"'"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": " OR"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": " "
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": "1"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": "="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": "1"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": ";"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": " --"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": "\"`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": " or"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466338,
    "text": "sort"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "Col"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " '"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": ";"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " DROP"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " TABLE"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": ";"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " --"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "'"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " |"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " Use"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " whitelist"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " for"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "sort"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "Col"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " ("
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "e"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": ".g"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": ".,"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466466,
    "text": "['"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "','"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "','"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "']"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "`)"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " and"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " parameter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "ize"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "Filter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "`:"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "<"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "br"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": ">`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " valid"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "Sort"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " ['"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "','"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "','"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": "'];"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466467,
    "text": " col"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466468,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466468,
    "text": " valid"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023466468,
    "text": "Sort"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": ".includes"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": "(sort"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": "Col"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": ")"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": " ?"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": " sort"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": "Col"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": " :"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": " '"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": "id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467093,
    "text": "';"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " sql"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " '"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "SELECT"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " id"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " email"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " FROM"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " users"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " WHERE"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " ?"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " ORDER"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " BY"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " '"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " +"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " col"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": ";"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " const"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " rows"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " ="
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " await"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " db"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": ".query"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "<User"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "Row"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": ">("
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "sql"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": ","
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " ["
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "role"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "Filter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "]);"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " |\n\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "###"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " Summary"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "\n"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": "All"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " SQL"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " queries"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467094,
    "text": " in"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023467095,
    "text": " `"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470466,
    "text": "src"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "/"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "`"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " are"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " built"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " via"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " string"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " interpolation"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " and"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " are"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " vulnerable"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " to"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " injection"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "."
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " The"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " recommended"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " remediation"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " is"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " to"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " **"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "parameter"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "ize"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " all"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " user"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "‑"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "sup"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "plied"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " values"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "**"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " and"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " **"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "wh"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "itelist"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " any"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " identifier"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "**"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " ("
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "e"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": ".g"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": ".,"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " column"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " names"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": ")"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " used"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " in"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " the"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " query"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": "."
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " This"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470467,
    "text": " eliminates"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " the"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " injection"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " surface"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " and"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " protects"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " the"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " database"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " from"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " malicious"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": " input"
  },
  {
    "type": "text_delta",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "text": "."
  },
  {
    "type": "budget_update",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470468,
    "totalTokens": 7895,
    "runTokenBudget": 50000,
    "ratio": 0.1579
  },
  {
    "type": "skill_evicted",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470469,
    "skills": [
      "security-audit",
      "sql-optimization"
    ],
    "reason": "subtask_complete",
    "tokensFreed": 491
  },
  {
    "type": "state_change",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470469,
    "state": "DONE",
    "step": 3
  },
  {
    "type": "done",
    "sessionId": "b628b97d-2ebe-4fbf-bb1e-c0dc174bcec0",
    "runId": "bce6bd9c-2d28-4ab7-9545-dfc0c63f2e9e",
    "timestamp": 1796023470469,
    "headNodeId": "47d09016-6e82-44f8-9005-8cba1cd98b00",
    "finalText": "**SQL Injection audit – `src/`**\n\n| File | Vulnerability | Line(s) | Severity | Exploit scenario | Fix |\n|------|---------------|---------|----------|------------------|-----|\n| `authController.ts` | Direct string interpolation of `user.id` and raw `password` into SQL | 18 | **CRITICAL** | An attacker can send a crafted `password` containing SQL that will be appended directly, e.g., `password = \"'; DROP TABLE users; --\"`. | Use parameterized queries: `const checkSql = 'SELECT id FROM credentials WHERE user_id = ? AND password_hash = ?'; const matches = await db.query(checkSql, [user.id, password]);` |\n| `authController.ts` | No sanitization of `email` in `findUserByEmail` call, but already vulnerable there | 15 | **CRITICAL** | Same injection via email in login | See `usersRepo.ts` fix |\n| `usersRepo.ts` | Interpolated `email` into SQL | 10 | **CRITICAL** | `email = \"' OR 1=1; --\"` would return all users | Replace with parameterized: `const sql = 'SELECT id, email, role FROM users WHERE email = ? LIMIT 1'; const rows = await db.query<UserRow>(sql, [email]);` |\n| `usersRepo.ts` | Interpolated `roleFilter` and unsanitized `sortCol` into SQL | 15 | **CRITICAL** | `roleFilter = \"' OR 1=1; --\"` or `sortCol = 'id; DROP TABLE users; --'` | Use whitelist for `sortCol` (e.g., `['id','email','role']`) and parameterize `roleFilter`:<br>`const validSort = ['id','email','role']; const col = validSort.includes(sortCol) ? sortCol : 'id'; const sql = 'SELECT id, email, role FROM users WHERE role = ? ORDER BY ' + col; const rows = await db.query<UserRow>(sql, [roleFilter]);` |\n\n### Summary\nAll SQL queries in `src/` are built via string interpolation and are vulnerable to injection. The recommended remediation is to **parameterize all user‑supplied values** and **whitelist any identifier** (e.g., column names) used in the query. This eliminates the injection surface and protects the database from malicious input.",
    "steps": 3,
    "totalTokens": 7895
  }
]
```
