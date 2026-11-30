---
name: docker-debugging
description: Diagnose failing containers, OOM kills, port bindings, mount paths, and Dockerfile build errors.
triggers:
  - docker
  - container
  - dockerfile
  - compose
  - exit code 137
  - oom
  - port binding
tools:
  - read_file
  - list_dir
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

# Docker Debugging Playbook

Use this workflow when troubleshooting container startup, runtime crashes, or build failures:

1. **Inspect container configuration**: Read `Dockerfile`, `docker-compose.yml`, and `.dockerignore` with `read_file`.
2. **Diagnose exit codes & resource caps**:
   - Exit code `137`: container exceeded memory limit (OOMKilled) or received `SIGKILL`.
   - Exit code `139`: segmentation fault / native ABI mismatch (e.g. musl vs glibc).
   - Exit code `127`: entrypoint binary missing from `$PATH` inside image.
3. **Verify filesystem & network boundaries**:
   - Check `VOLUME` / bind-mount permissions, read-only rootfs tmpfs needs (`/tmp`), and non-root UID/GID file ownership.
   - Verify container port bindings (`EXPOSE` vs `HOST=0.0.0.0`) and isolated bridge DNS names.
4. **Propose minimal fix**: Give the exact Dockerfile or compose diff and verification command.
