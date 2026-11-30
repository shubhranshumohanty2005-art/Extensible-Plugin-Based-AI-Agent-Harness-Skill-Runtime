---
name: test-runner
description: Triage failing tests, execute isolated container test runs, and verify fixes cleanly.
triggers:
  - test
  - vitest
  - failing test
  - unit test
  - coverage
  - run tests
tools:
  - list_dir
  - read_file
  - git_status
  - run_container_tests
permissions:
  filesystem:
    - "read:./**"
  network:
    - "deny:*"
  shell:
    - "allow:git status,node --test"
idleEvictSteps: 3
---

# Test Runner & Triage Playbook

Follow these steps when diagnosing or running unit and integration tests:

1. **Locate test specs**: Use `list_dir` to find `*.test.ts` / `*.test.mjs` / `*.spec.ts` files and corresponding source modules.
2. **Execute in sandbox**: Use `run_container_tests` to run test suites inside the ephemeral `--network=none` container sandbox (never bypass approvals when running on LocalExecutor fallback).
3. **Read assertions and implementation**: Use `read_file` to compare expected test contracts with actual code behavior.
4. **Check git workspace state**: Use `git_status` to identify modified or untracked test fixtures.
5. **Recommend minimal patch**: Explain the exact change required without relaxing assertions or bypassing checks.
