import { describe, it, expect, beforeEach } from 'vitest';
import { SkillManager } from './manager.js';

const SECURITY_SKILL = `---
name: security-audit
description: Inspect source files for SQL injection, auth bypass, and secret leaks.
triggers:
  - audit
  - sql injection
  - security
tools:
  - read_file
  - list_dir
idleEvictSteps: 2
---
# Security Audit Playbook
1. List files in src/.
2. Check every SQL query for string interpolation instead of parameterized queries.
3. Verify secrets are never logged or returned.
`.repeat(3).replace(/---\n[\s\S]*?---\n/, (m) => m);

const SECURITY_VALID = `---
name: security-audit
description: Inspect source files for SQL injection, auth bypass, and secret leaks.
triggers:
  - audit
  - sql injection
  - security
tools:
  - read_file
  - list_dir
idleEvictSteps: 2
---
# Security Audit Playbook
1. List files in src/ and check every query for parameterized SQL bindings.
2. Inspect input validation, path handling, and auth checks across endpoints.
3. Summarize vulnerabilities with file path, line numbers, severity, and remediation.
`;

const TEST_SKILL = `---
name: test-runner
description: Analyze failing unit tests and propose targeted fixes.
triggers:
  - vitest
  - failing test
  - unit test
tools:
  - read_file
idleEvictSteps: 2
---
# Test Runner Playbook
1. Read failing test specs and source files.
2. Identify assertion mismatches, setup issues, or logic bugs.
3. Propose minimal fixes and re-run tests.
`;

describe('SkillManager progressive loader', () => {
  let manager: SkillManager;

  beforeEach(() => {
    manager = new SkillManager();
    manager.registerInlineSkill(SECURITY_VALID, 'skills/security-audit');
    manager.registerInlineSkill(TEST_SKILL, 'skills/test-runner');
  });

  it('indexes only lightweight metadata at startup and matches via BM25 + triggers', () => {
    expect(manager.getActiveSkillNames()).toEqual([]);
    const indexStr = manager.index.renderCompactIndex();
    expect(indexStr).toContain('security-audit');
    expect(indexStr).toContain('test-runner');
    expect(indexStr).not.toContain('Security Audit Playbook');

    const matches = manager.matcher.match('Audit src/ for SQL injection', manager.index);
    expect(matches.length).toBeGreaterThanOrEqual(1);
    expect(matches[0]?.skill.name).toBe('security-audit');
    expect(matches[0]?.matchedTriggers).toContain('sql injection');
  });

  it('hydrates matched skill on demand, tracks token savings, and evicts after idle steps', () => {
    const { matches, report } = manager.matchAndHydrate('Audit src/ for SQL injection', 0, { limit: 1 });
    expect(matches[0]?.skill.name).toBe('security-audit');
    expect(report.activeSkills).toEqual(['security-audit']);
    expect(report.tokensSaved).toBeGreaterThan(0);

    const ctx = manager.renderSystemSkillContext();
    expect(ctx).toContain('Security Audit Playbook');
    expect(ctx).not.toContain('Test Runner Playbook');

    // Step 1: still within idle window (idleEvictSteps = 2)
    expect(manager.evictIdle(1)).toEqual([]);

    // Step 2: idleEvictSteps reached -> evicted
    const evicted = manager.evictIdle(2);
    expect(evicted).toHaveLength(1);
    expect(evicted[0]?.name).toBe('security-audit');
    expect(manager.getActiveSkillNames()).toEqual([]);
  });
});
