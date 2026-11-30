# Manual Real-Browser Verification Checklist (`v1.0.0`)

Automated Playwright E2E verifies the Studio against the **Firebase Auth Emulator** and **`MockProvider`**. Complete the steps below manually in a real desktop browser before promoting a live production release.

---

## Prerequisites

1. Populate your untracked local `.env`:
   - `GROQ_API_KEY`, `NVIDIA_API_KEY`
   - Firebase Admin credentials (`GOOGLE_APPLICATION_CREDENTIALS` or `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY`)
   - Firebase Web client credentials (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MEASUREMENT_ID`)
   - Clear `FIREBASE_AUTH_EMULATOR_HOST` and set `AUTH_DISABLED=false`, `MOCK_PROVIDER=false`.
2. Build and start the server + Studio:
   ```powershell
   D:\npm-global\pnpm.cmd -r build
   $env:HOST="127.0.0.1"; D:\npm-global\pnpm.cmd --filter @agent-harness/server start
   ```
3. Open `http://127.0.0.1:3100/` in Chrome/Edge.

---

## Verification Checklist

- [ ] **1. Live Firebase Google Popup Sign-In (non-emulator)**
  - Click **Sign in with Google** (ensure no emulator banner or manual token drawer is used).
  - Complete the real Google OAuth popup against Firebase project `extensible-plugin-based-ai`.
  - Confirm your email address, verified role badge (`user` or `admin`), and token budget appear in the left sidebar.
  - Confirm `GET /auth/me` returned HTTP `200` with `via: "firebase"` (and `Admin` tab renders only if your account holds custom claim `role: "admin"`).

- [ ] **2. Live Groq & NVIDIA NIM Streamed Studio Run**
  - Create a new session (`Manual Live Audit`).
  - Select **Auto Router** (or explicitly test **Groq** and **NVIDIA NIM**), enter `"Audit src/ for SQL injection and list issues"`, and press **Run** (`Ctrl+Enter`).
  - Confirm live SSE events stream into the bottom dock (`skill_loaded`, `model_routed`, `text_delta`, `tool_call`, `tool_result`, `done`) without any `?token=` query params in DevTools Network tab.
  - Confirm DAG nodes render on the canvas with real provider (`groq` / `nim`), latency (`ms`), and token counts.

- [ ] **3. Live High-Risk `write_file` Approval Flow**
  - Prompt the agent to write a markdown summary report (`"Write the audit summary to src/manual-report.md"`).
  - Confirm the run pauses in state `AWAITING_APPROVAL` and displays the **High-Risk Tool Approval Required** (`RISK: HIGH`) modal with tool `write_file` and exact JSON arguments.
  - Click **Approve Execution**, confirm the `tool_result` node appears on the DAG, `src/manual-report.md` exists in `WORKSPACE_ROOT`, and the approval decision appears in Admin Audit Log.

- [ ] **4. Cross-Provider Fork (`Groq` -> `NVIDIA NIM`)**
  - Right-click an earlier model or tool node on `main` -> **Fork from here**.
  - Set Branch Label `nim-manual-fork`, Override Provider `NVIDIA NIM`, and click **Create Fork Branch**.
  - Send a follow-up prompt on `nim-manual-fork` and verify a second colored branch diverges cleanly on the DAG canvas.

- [ ] **5. Side-by-Side Branch Diff & Cost Comparison**
  - Open the **Diff & Cost** tab.
  - Select `main` as **Branch A** and `nim-manual-fork` as **Branch B**.
  - Confirm unique branch nodes render side by side and the **Groq vs NIM Latency & Token Chart** displays real measured latencies (`> 0 ms`), token counts, and estimated USD per provider/branch.

---

## Optional: Bundled Playwright Chromium Setup

On Windows, E2E defaults to Microsoft Edge (`PW_CHANNEL=msedge`). To use Playwright's bundled Chromium instead:

```powershell
D:\npm-global\pnpm.cmd --filter @agent-harness/web exec playwright install chromium
$env:PW_CHANNEL="chromium"; D:\npm-global\firebase.cmd emulators:exec --only auth --project extensible-plugin-based-ai "D:\npm-global\pnpm.cmd --filter @agent-harness/web test:e2e"
```
