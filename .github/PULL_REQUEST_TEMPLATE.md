## Summary
<!-- Briefly describe what this PR changes and why. -->

## Type of Change
- [ ] Bug fix
- [ ] New feature / plugin / skill
- [ ] Security or dependency hardening
- [ ] Documentation / CI

## Verification Checklist
- [ ] `./run.sh check` or `.\run.bat check` passes (`build`, `typecheck`, `lint`, `test`, `secret-scan`, `pnpm audit --prod --audit-level=high`)
- [ ] New inputs, manifests, or API routes validate with Zod and enforce RBAC/ownership + audit logging
- [ ] No `.env`, service-account JSONs, private keys, or live credentials included
