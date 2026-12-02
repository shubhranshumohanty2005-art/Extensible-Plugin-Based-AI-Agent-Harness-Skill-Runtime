#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

DOCKER_AVAILABLE=0
PNPM_BIN=""
PNPM_IS_NPX=0
PNPM_DISPLAY=""
STUDIO_PORT="3100"
VITE_DEV_PORT="5173"
ENV_FIREBASE_PROJECT_ID=""
LOCAL_AUTH_MODE="real"
IS_TTY=0

if [ -t 0 ]; then
  IS_TTY=1
fi

read_dotenv_var() {
  local key="$1"
  [ -f ".env" ] || return 0
  node -e '
    const fs = require("node:fs");
    const key = process.argv[1];
    for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && m[1] === key) {
        process.stdout.write(m[2].trim().replace(/^["'\'']|["'\'']$/g, ""));
        break;
      }
    }
  ' "$key"
}

load_env_defaults() {
  STUDIO_PORT="${PORT:-$(read_dotenv_var PORT)}"
  STUDIO_PORT="${STUDIO_PORT:-3100}"
  VITE_DEV_PORT="${VITE_PORT:-$(read_dotenv_var VITE_PORT)}"
  VITE_DEV_PORT="${VITE_DEV_PORT:-5173}"
  ENV_FIREBASE_PROJECT_ID="${FIREBASE_PROJECT_ID:-$(read_dotenv_var FIREBASE_PROJECT_ID)}"
}

resolve_pnpm() {
  PNPM_BIN=""
  PNPM_IS_NPX=0

  if [ -n "${HARNESS_PNPM:-}" ] && command -v "$HARNESS_PNPM" >/dev/null 2>&1; then
    if "$HARNESS_PNPM" --version >/dev/null 2>&1; then
      PNPM_BIN="$HARNESS_PNPM"
      PNPM_DISPLAY="$HARNESS_PNPM"
      echo "[pnpm] Using $PNPM_DISPLAY"
      return 0
    fi
  fi

  local candidate
  while IFS= read -r candidate; do
    [ -z "$candidate" ] && continue
    case "$candidate" in
      *"/Program Files/nodejs/"*)
        if ! "$candidate" --version >/dev/null 2>&1; then
          echo "[WARN] Skipping broken corepack shim at \"$candidate\"."
          continue
        fi
        ;;
    esac
    if "$candidate" --version >/dev/null 2>&1; then
      PNPM_BIN="$candidate"
      PNPM_DISPLAY="$candidate"
      echo "[pnpm] Using $PNPM_DISPLAY"
      return 0
    fi
  done < <(which -a pnpm 2>/dev/null || true)

  local npm_prefix
  npm_prefix="$(npm prefix -g 2>/dev/null || true)"
  if [ -n "$npm_prefix" ]; then
    for candidate in "$npm_prefix/bin/pnpm" "$npm_prefix/pnpm"; do
      if [ -x "$candidate" ] && "$candidate" --version >/dev/null 2>&1; then
        PNPM_BIN="$candidate"
        PNPM_DISPLAY="$candidate"
        echo "[pnpm] Using $PNPM_DISPLAY"
        return 0
      fi
    done
  fi

  if command -v npx >/dev/null 2>&1; then
    PNPM_IS_NPX=1
    PNPM_DISPLAY="npx pnpm"
    echo "[pnpm] Using fallback: npx pnpm"
    return 0
  fi

  echo "[ERROR] Could not locate pnpm or npx on PATH. Install pnpm (npm install -g pnpm) or set HARNESS_PNPM." >&2
  return 1
}

run_pnpm() {
  if [ "$PNPM_IS_NPX" = "1" ]; then
    npx --yes pnpm "$@"
  else
    "$PNPM_BIN" "$@"
  fi
}

check_prerequisites() {
  if ! command -v node >/dev/null 2>&1; then
    echo "[ERROR] Node.js 20+ was not found on PATH. Install Node.js 20 or newer and retry." >&2
    return 1
  fi
  local node_major
  node_major="$(node -p "parseInt(process.versions.node.split('.')[0], 10)")"
  if [ "$node_major" -lt 20 ]; then
    echo "[ERROR] Node.js 20+ is required (found major version $node_major)." >&2
    return 1
  fi
  echo "[prereq] Node.js major version: $node_major (OK)"

  resolve_pnpm

  if [ ! -f ".env" ]; then
    if [ -f ".env.example" ]; then
      cp ".env.example" ".env"
      echo "[WARN] \".env\" was missing and has been created from \".env.example\"."
      echo "[WARN] Please fill in your GROQ_API_KEY, NVIDIA_API_KEY, and Firebase credentials in \".env\"."
    else
      echo "[ERROR] Neither \".env\" nor \".env.example\" exists in repository root." >&2
      return 1
    fi
  fi

  load_env_defaults

  if docker info >/dev/null 2>&1; then
    DOCKER_AVAILABLE=1
    echo "[prereq] Docker Engine available (OK)"
  else
    DOCKER_AVAILABLE=0
    echo "[WARN] Docker Engine is unavailable or not running. Agent runs will fall back to LocalExecutor."
  fi
}

ensure_deps() {
  if node -e '
    const fs = require("node:fs");
    if (!fs.existsSync("node_modules")) process.exit(1);
    const lock = fs.existsSync("pnpm-lock.yaml") ? fs.statSync("pnpm-lock.yaml").mtimeMs : 0;
    const marker = "node_modules/.modules.yaml";
    if (!fs.existsSync(marker)) process.exit(1);
    process.exit(lock > fs.statSync(marker).mtimeMs ? 1 : 0);
  ' >/dev/null 2>&1; then
    echo "[deps] node_modules is up to date; skipping install."
    return 0
  fi
  echo "[deps] Installing dependencies..."
  run_pnpm install
}

ensure_build() {
  if node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const pkgs = ["store","auth","sandbox","skills","core","server","web"];
    function newest(p) {
      if (!fs.existsSync(p)) return 0;
      const st = fs.statSync(p);
      if (!st.isDirectory()) return st.mtimeMs;
      let mx = 0;
      for (const e of fs.readdirSync(p)) {
        if (e === "node_modules" || e === "dist" || e === "e2e" || e === "test-results") continue;
        mx = Math.max(mx, newest(path.join(p, e)));
      }
      return mx;
    }
    const baseM = fs.existsSync("tsconfig.base.json") ? fs.statSync("tsconfig.base.json").mtimeMs : 0;
    for (const pkg of pkgs) {
      const dist = path.join("packages", pkg, "dist");
      const entry = pkg === "web" ? path.join(dist, "index.html") : path.join(dist, "index.js");
      if (!fs.existsSync(entry)) process.exit(1);
      const outM = fs.statSync(entry).mtimeMs;
      const srcM = Math.max(
        baseM,
        newest(path.join("packages", pkg, "src")),
        pkg === "web" && fs.existsSync("packages/web/index.html") ? fs.statSync("packages/web/index.html").mtimeMs : 0
      );
      if (srcM > outM) process.exit(1);
    }
  ' >/dev/null 2>&1; then
    echo "[build] All dist outputs are up to date; skipping build."
    return 0
  fi
  echo "[build] Building workspace packages..."
  run_pnpm -r build
}

configure_loopback_env() {
  load_env_defaults
  export HOST="127.0.0.1"
  export PORT="${PORT:-$STUDIO_PORT}"
  LOCAL_AUTH_MODE="real"

  local fb_rc=0
  node -e '
    const fs = require("node:fs");
    const env = {};
    if (fs.existsSync(".env")) {
      for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m) env[m[1]] = m[2].trim();
      }
    }
    const merged = { ...env, ...process.env };
    if (merged.AUTH_DISABLED === "true" || merged.HARNESS_DEV_BYPASS === "1") process.exit(2);
    const hasAdmin = Boolean(
      merged.GOOGLE_APPLICATION_CREDENTIALS ||
      (merged.FIREBASE_PROJECT_ID && merged.FIREBASE_CLIENT_EMAIL && merged.FIREBASE_PRIVATE_KEY) ||
      merged.FIREBASE_AUTH_EMULATOR_HOST
    );
    process.exit(hasAdmin ? 0 : 1);
  ' || fb_rc=$?

  if [ "$fb_rc" = "0" ]; then
    export AUTH_DISABLED="false"
    LOCAL_AUTH_MODE="real"
  elif [ "$fb_rc" = "2" ]; then
    echo "[WARN] Local dev bypass active (AUTH_DISABLED=true on 127.0.0.1). Never use in production."
    export AUTH_DISABLED="true"
    LOCAL_AUTH_MODE="dev_bypass"
  else
    echo "[WARN] Firebase Admin credentials are not configured in \".env\"."
    if [ "$IS_TTY" = "1" ]; then
      local reply=""
      read -r -p "Enable local dev bypass? [y/N]: " reply || true
      local reply_lc=""
      reply_lc="$(printf '%s' "$reply" | tr '[:upper:]' '[:lower:]')"
      case "$reply_lc" in
        y|yes)
          echo "[WARN] Enabling local dev bypass (AUTH_DISABLED=true on 127.0.0.1)."
          export AUTH_DISABLED="true"
          LOCAL_AUTH_MODE="dev_bypass"
          ;;
        *)
          echo "Configure Firebase credentials in .env or set HARNESS_DEV_BYPASS=1 for local dev bypass." >&2
          return 2
          ;;
      esac
    else
      echo "[ERROR] Non-interactive run without Firebase Admin credentials (set HARNESS_DEV_BYPASS=1 to allow local bypass)." >&2
      return 2
    fi
  fi

  if ! node -e '
    const fs = require("node:fs");
    const env = {};
    if (fs.existsSync(".env")) {
      for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m) env[m[1]] = m[2].trim();
      }
    }
    const merged = { ...env, ...process.env };
    process.exit(Boolean(merged.GROQ_API_KEY || merged.NVIDIA_API_KEY || merged.MOCK_PROVIDER === "true") ? 0 : 1);
  '; then
    echo "[WARN] No GROQ_API_KEY or NVIDIA_API_KEY set in .env; enabling MOCK_PROVIDER=true for local run."
    export MOCK_PROVIDER="true"
  fi
}

find_firebase_cli() {
  if [ -n "${HARNESS_FIREBASE:-}" ] && command -v "$HARNESS_FIREBASE" >/dev/null 2>&1; then
    echo "$HARNESS_FIREBASE"
    return 0
  fi
  if command -v firebase >/dev/null 2>&1; then
    command -v firebase
    return 0
  fi
  local npm_prefix
  npm_prefix="$(npm prefix -g 2>/dev/null || true)"
  if [ -n "$npm_prefix" ]; then
    for candidate in "$npm_prefix/bin/firebase" "$npm_prefix/firebase"; do
      if [ -x "$candidate" ]; then
        echo "$candidate"
        return 0
      fi
    done
  fi
  return 1
}

mode_start() {
  ensure_deps
  ensure_build
  configure_loopback_env
  if [ "$LOCAL_AUTH_MODE" != "dev_bypass" ]; then
    echo "[auth] Checking Firebase configuration (scripts/check-auth-setup.mjs)..."
    node scripts/check-auth-setup.mjs
  fi
  local studio_host="127.0.0.1"
  [ "$LOCAL_AUTH_MODE" = "real" ] && studio_host="localhost"
  echo "[start] Starting Agent Harness Studio on http://$studio_host:$PORT/ (HOST=$HOST)..."
  exec node packages/server/dist/bin.js
}

mode_dev() {
  ensure_deps
  ensure_build
  configure_loopback_env
  echo "[dev] Launching API server (127.0.0.1:$PORT) and Vite dev server (http://localhost:$VITE_DEV_PORT)..."
  run_pnpm dev:server &
  local api_pid=$!
  run_pnpm --filter @agent-harness/web dev &
  local web_pid=$!
  trap 'kill "$api_pid" "$web_pid" 2>/dev/null || true' INT TERM EXIT
  wait "$api_pid" "$web_pid"
}

mode_demo() {
  ensure_deps
  ensure_build
  run_pnpm demo
}

mode_check() {
  echo "[check] Verifying lockfile and manifest sync..."
  if ! run_pnpm install --frozen-lockfile; then
    echo "[ERROR] Lockfile out of sync or frozen-lockfile install failed. Run 'pnpm install' and commit updated pnpm-lock.yaml." >&2
    return 1
  fi
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    if ! git diff --exit-code -- pnpm-lock.yaml package.json packages/*/package.json; then
      echo "[ERROR] Uncommitted changes detected in pnpm-lock.yaml or package.json. Stage or revert them before running check." >&2
      return 1
    fi
  fi
  echo "[check] Running build..."
  run_pnpm -r build
  echo "[check] Running typecheck..."
  run_pnpm -r typecheck
  echo "[check] Running lint..."
  run_pnpm run lint
  echo "[check] Running tests..."
  if [ "$DOCKER_AVAILABLE" = "1" ] && [ -z "${REQUIRE_DOCKER+x}" ]; then
    export REQUIRE_DOCKER=1
  fi
  run_pnpm -r test
  echo "[check] Running secret-scan..."
  run_pnpm run secret-scan
  echo "[check] Running production dependency audit..."
  run_pnpm audit --prod --audit-level=high
}

mode_smoke() {
  ensure_deps
  ensure_build
  run_pnpm smoke:live
}

mode_e2e() {
  ensure_deps
  ensure_build
  local fb_bin
  if ! fb_bin="$(find_firebase_cli)"; then
    echo "[ERROR] Firebase CLI (firebase) not found. Install via 'npm install -g firebase-tools' or set HARNESS_FIREBASE." >&2
    return 1
  fi
  load_env_defaults
  local e2e_project="${ENV_FIREBASE_PROJECT_ID:-demo-agent-harness}"
  export HARNESS_PNPM="$PNPM_BIN"
  export HARNESS_PNPM_NPX="$PNPM_IS_NPX"
  "$fb_bin" emulators:exec --only auth --project "$e2e_project" "sh scripts/e2e-exec.sh"
}

mode_docker() {
  if [ "$DOCKER_AVAILABLE" != "1" ]; then
    echo "[ERROR] Docker Engine is required. Start Docker and retry." >&2
    return 1
  fi
  local sub="${1:-up}"
  docker build -t agent-harness:local .
  if [ "$sub" = "probe" ]; then
    DOCKER_PROBE_NAME="harness-probe-$$"
    local probe_port="${HARNESS_PROBE_PORT:-13199}"
    cleanup_probe() {
      if [ -n "${DOCKER_PROBE_NAME:-}" ]; then
        docker rm -f "$DOCKER_PROBE_NAME" >/dev/null 2>&1 || true
      fi
    }
    trap cleanup_probe EXIT
    cleanup_probe
    docker run -d --rm --name "$DOCKER_PROBE_NAME" -p "${probe_port}:3100" \
      -e FIREBASE_PROJECT_ID=demo-probe \
      -e FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
      -e MOCK_PROVIDER=true \
      agent-harness:local >/dev/null
    local ready=0
    for _ in $(seq 1 30); do
      if node -e '
        Promise.all([
          fetch("http://127.0.0.1:" + process.argv[1] + "/"),
          fetch("http://127.0.0.1:" + process.argv[1] + "/auth/config"),
        ]).then(async ([r1, r2]) => {
          if (r1.status !== 200 || r2.status !== 200) process.exit(1);
          console.log("GET / -> " + r1.status);
          console.log("GET /auth/config -> " + r2.status + " " + await r2.text());
        }).catch(() => process.exit(1));
      ' "$probe_port"; then
        ready=1
        break
      fi
      sleep 0.5
    done
    if [ "$ready" != "1" ]; then
      docker logs "$DOCKER_PROBE_NAME" >&2 || true
      echo "[ERROR] Docker container boot probe failed." >&2
      return 1
    fi
    return 0
  fi
  docker compose up
}

mode_setup() {
  node scripts/setup-wizard.mjs
}

check_prerequisites

if [ "$#" -ge 1 ]; then
  cmd_lc="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  case "$cmd_lc" in
    start) mode_start ;;
    dev) mode_dev ;;
    demo) mode_demo ;;
    check) mode_check ;;
    smoke) mode_smoke ;;
    e2e) mode_e2e ;;
    docker) mode_docker "${2:-up}" ;;
    setup) mode_setup ;;
    *)
      echo "[ERROR] Unknown command \"$1\". Supported: start, dev, demo, check, smoke, e2e, docker [probe], setup" >&2
      exit 2
      ;;
  esac
  exit 0
fi

if [ "$IS_TTY" != "1" ]; then
  exit 0
fi

while true; do
  echo "============================================================================"
  echo "  Extensible Plugin-Based AI Agent Harness & Skill Runtime (POSIX Launcher)"
  echo "============================================================================"
  echo "  Root: \"$PWD\""
  echo "  pnpm: $PNPM_DISPLAY"
  echo
  echo "  [1] Start the Studio (http://127.0.0.1:$STUDIO_PORT/)"
  echo "  [2] Dev mode (API server + Vite dev server)"
  echo "  [3] CLI demo"
  echo "  [4] Run all checks (build, typecheck, lint, test, secret-scan, audit)"
  echo "  [5] Live provider smoke test"
  echo "  [6] Firebase Auth Emulator smoke + Playwright E2E"
  echo "  [7] Docker build and compose up"
  echo "  [8] Exit"
  echo "  [S] Setup wizard"
  echo
  read -r -p "Select an option [1-8, S]: " choice || break
  choice_uc="$(printf '%s' "$choice" | tr '[:lower:]' '[:upper:]')"
  case "$choice_uc" in
    1) mode_start ;;
    2) mode_dev ;;
    3) mode_demo ;;
    4) mode_check ;;
    5) mode_smoke ;;
    6) mode_e2e ;;
    7) mode_docker ;;
    8) exit 0 ;;
    S) mode_setup ;;
    *) echo "Invalid option: \"$choice\"" ;;
  esac
done
