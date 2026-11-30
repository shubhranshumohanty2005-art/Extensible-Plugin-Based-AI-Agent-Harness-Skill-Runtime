#!/usr/bin/env sh
set -eu

run_pnpm() {
  if [ "${HARNESS_PNPM_NPX:-0}" = "1" ]; then
    npx --yes pnpm "$@"
  elif [ -n "${HARNESS_PNPM:-}" ]; then
    "$HARNESS_PNPM" "$@"
  else
    pnpm "$@"
  fi
}

run_pnpm smoke:emulator
run_pnpm --filter @agent-harness/web test:e2e
