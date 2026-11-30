# First Public Publish Checklist

Target repository: `shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime`  
Target remote URL: `https://github.com/shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime.git`

Complete the steps below in order from a clean working tree on `main`.

---

## 1. Replace `OWNER/REPO` Placeholders

Locations identified by `git grep -n "OWNER/REPO"` (excluding release notes in `CHANGELOG.md`):
- `.github/ISSUE_TEMPLATE/config.yml:4` — `url: https://github.com/OWNER/REPO/security/advisories/new`
- `README.md:3` — CI workflow badge & link (`https://github.com/OWNER/REPO/actions/workflows/ci.yml`)
- `README.md:90` — `git clone https://github.com/OWNER/REPO.git agent-harness`

Preview first, then apply and commit:

```bash
node scripts/replace-placeholders.mjs --owner shubhranshumohanty2005-art --repo Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime --dry-run
node scripts/replace-placeholders.mjs --owner shubhranshumohanty2005-art --repo Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime
git diff
git add README.md .github/ISSUE_TEMPLATE/config.yml
git commit -m "docs: configure GitHub repository links for public publish"
```

---

## 2. Configure Remote and Push `main` + All Release Tags

Verify the local identity and secret scan before pushing:

```bash
git config --local --get user.name
git config --local --get user.email
node scripts/secret-scan.mjs

git remote add origin https://github.com/shubhranshumohanty2005-art/Extensible-Plugin-Based-AI-Agent-Harness-Skill-Runtime.git
git remote -v

git push -u origin main
git push origin v1.0.0 v1.1.0 v1.1.1 v1.1.2 v1.1.3 v1.1.4
```

---

## 3. Enable GitHub Actions & Add Repository Secrets

1. Open **Settings → Actions → General** on GitHub and ensure **Allow all actions and reusable workflows** (or verified/pinned actions policy) is enabled. (`.github/workflows/ci.yml` already sets least-privilege `permissions: contents: read`.)
2. Open **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `GROQ_API_KEY`
   - `NVIDIA_API_KEY`
   - *(Optional variable under **Variables**)* `FIREBASE_PROJECT_ID` if you customize the Auth Emulator project for `workflow_dispatch` E2E.

---

## 4. Enable Security Scanning & Dependabot

Open **Settings → Code security** on GitHub and enable:
1. **Dependabot alerts** & **Dependabot security updates** (pairs with `.github/dependabot.yml`).
2. **Secret scanning** & **Push protection**.

---

## 5. Protect `main` Branch

Open **Settings → Branches → Add classic branch protection rule** (or **Rules → Rulesets** targeting `main`):
- Require a pull request before merging.
- Require status checks to pass before merging -> select **`build-test-and-docker`**.
- Require branches to be up to date before merging.
- Do not allow force pushes or branch deletions.

---

## 6. Trigger & Verify First CI Run

1. Pushing `main` triggers the **`build-test-and-docker`** job automatically (frozen-lockfile install, secret-scan, `pnpm audit --prod --audit-level=high`, build, typecheck, lint, `REQUIRE_DOCKER=1` tests, and `./run.sh docker probe`).
2. Open the **Actions** tab and confirm **`build-test-and-docker`** passes cleanly.
3. Optionally trigger **CI → Run workflow (`workflow_dispatch`)** to run **`live-smoke-and-e2e`** (Groq/NIM live smoke + Firebase Auth Emulator Playwright E2E) using the repository secrets added in Step 3.
4. Complete real-browser Firebase Google OAuth QA per [`docs/MANUAL-TEST.md`](./MANUAL-TEST.md).
