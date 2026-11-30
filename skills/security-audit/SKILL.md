---
name: security-audit
description: Inspect source code for SQL injection, auth bypasses, path traversal, and secret leaks.
triggers:
  - audit
  - sql injection
  - security
  - vulnerability
  - xss
  - secret leak
tools:
  - list_dir
  - read_file
  - git_diff
permissions:
  filesystem:
    - "read:./**"
  network:
    - "deny:*"
  shell:
    - "allow:git diff"
idleEvictSteps: 3
---

# Security Audit Playbook

Follow this structured review procedure whenever auditing a codebase:

1. **Enumerate target files**: Call `list_dir` on the requested directory (e.g. `src`) to locate entrypoints, database queries, and auth middleware.
2. **Inspect source files**: Call `read_file` on candidate files. Never assume behavior without reading actual code.
3. **Check vulnerability classes**:
   - **SQL Injection**: Flag template-literal or string-concatenated SQL queries (`SELECT ... ${var}`, `+ userInput`); require parameterized bindings (`?`, `$1`).
   - **Authentication & Authorization**: Check token verification, role checks, ownership isolation, and missing rate limits.
   - **Filesystem / Command Injection**: Check path normalization, symlink handling, and shell argument escaping.
   - **Secrets Exposure**: Verify API keys, tokens, and private keys are never hardcoded or logged.
4. **Check recent diffs (if git repo)**: Optionally call `git_diff` to inspect recent uncommitted changes.
5. **Report findings**: Summarize each issue with file path, line/symbol reference, severity (`CRITICAL|HIGH|MEDIUM|LOW`), concrete exploit scenario, and minimal remediation code.
