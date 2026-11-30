---
name: pr-review
description: Review branch diffs for regressions, breaking API changes, edge-case bugs, and missing tests.
triggers:
  - pr review
  - pull request
  - code review
  - review diff
  - merge check
  - branch diff
tools:
  - git_status
  - git_log
  - git_diff
  - read_file
permissions:
  filesystem:
    - "read:./**"
  network:
    - "deny:*"
  shell:
    - "allow:git status,git log,git diff"
idleEvictSteps: 3
---

# Pull Request Review Playbook

Apply this review checklist before approving or merging changes:

1. **Gather diff context**: Run `git_status`, `git_log`, and `git_diff` to inspect modified files and commit history.
2. **Read surrounding modules**: Call `read_file` on changed files to check invariants that may not appear in diff hunks alone.
3. **Evaluate key risk areas**:
   - **Correctness & Edge Cases**: Null/undefined handling, async error propagation, race conditions, and boundary inputs.
   - **Public API Compatibility**: Breaking signature/schema changes without callers updated.
   - **Security & Resource Cleanup**: Auth/role guards, input validation, open handles/timers.
   - **Test Coverage**: Verify new behavior has corresponding unit/integration assertions.
4. **Deliver concise review**: Group findings into Blockers, Suggestions, and Nits with exact file/line references.
