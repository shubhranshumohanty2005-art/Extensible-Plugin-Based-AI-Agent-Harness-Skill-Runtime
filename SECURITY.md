# Security Policy & Key Rotation Guide

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

---

## Reporting a Vulnerability

Please **do not** open public GitHub issues for suspected security vulnerabilities, privilege escalations, container escape paths, or leaked credentials.

Report vulnerabilities privately to the repository maintainers with:
1. Component affected (`@agent-harness/auth`, `@agent-harness/sandbox`, `@agent-harness/server`, `@agent-harness/web`, or plugins).
2. Clear reproduction steps or a minimal proof-of-concept request/payload.
3. Expected security invariant vs. observed behavior and potential impact.

---

## Key Rotation Runbook

If a developer workstation's `.env`, terminal transcript, or any credential file was ever shared or exposed, **rotate all keys immediately**:

### 1. Groq API Key (`GROQ_API_KEY`)
1. Open the Groq Console API Keys dashboard (`console.groq.com/keys`).
2. Create a new API key and update `GROQ_API_KEY` in your untracked local `.env` and production secret store (Render / Fly / VPS).
3. Delete/revoke the old `gsk_...` key immediately.

### 2. NVIDIA NIM API Key (`NVIDIA_API_KEY`)
1. Sign in to the NVIDIA NGC / NIM Developer Portal (`build.nvidia.com` / API key settings).
2. Generate a new `nvapi-...` key and replace `NVIDIA_API_KEY` in local `.env` and deployment secrets.
3. Revoke the old key.

### 3. Firebase Admin Service Account (`FIREBASE_PRIVATE_KEY` / JSON)
1. Open **Google Cloud Console → IAM & Admin → Service Accounts** for project `extensible-plugin-based-ai`.
2. Select the Firebase Admin SDK service account (`firebase-adminsdk-...`).
3. Under **Keys**, create a new JSON private key, deploy the new credentials (`GOOGLE_APPLICATION_CREDENTIALS` or `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`), and **delete the old key ID**.

### 4. Firebase Web Client API Key (`VITE_FIREBASE_API_KEY`)
Although Firebase web `apiKey` values identify a client app publicly, rotate and restrict them if exposed alongside unintended privileges:
1. Open **Google Cloud Console → APIs & Services → Credentials**.
2. Regenerate or create a new Browser API key restricted by **HTTP referrers** (your production Firebase Hosting / Cloudflare Pages domain + `localhost`) and restricted solely to Firebase Authentication APIs.
3. Update `VITE_FIREBASE_API_KEY` in `.env` and rebuild `@agent-harness/web`.

### 5. Harness API Keys (`hk_...`)
1. List active keys via `GET /auth/api-keys` and revoke compromised keys via `DELETE /auth/api-keys/:id` (requires a verified Firebase ID token with `checkRevoked: true`).
2. Or mark `revoked_at` on the corresponding row in SQLite `api_keys`.

---

## Pre-Commit Secret Scanning

Enable the repository hook locally right after cloning:

```powershell
git config core.hooksPath .githooks
```

Run a full working-tree scan at any time (`file:line` output only; never prints secret values):

```powershell
D:\npm-global\pnpm.cmd run secret-scan
```
