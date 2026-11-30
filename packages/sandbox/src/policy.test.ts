import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PolicyInterceptor } from './policy.js';
import { SecretRedactor } from './redactor.js';
import { DockerExecutor } from './executor.js';

describe('PolicyInterceptor & Sandbox', () => {
  let rootDir: string;
  let outsideDir: string;
  let interceptor: PolicyInterceptor;

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'harness-sb-'));
    outsideDir = mkdtempSync(path.join(tmpdir(), 'harness-out-'));
    mkdirSync(path.join(rootDir, 'src'), { recursive: true });
    writeFileSync(path.join(rootDir, 'src', 'app.ts'), 'export const ok = true;');
    writeFileSync(path.join(rootDir, '.env'), 'GROQ_API_KEY=gsk_supersecret1234567890');
    writeFileSync(path.join(outsideDir, 'secret.txt'), 'outside');
    interceptor = new PolicyInterceptor(rootDir);
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it('blocks path traversal and .env exfiltration even when manifest grants read:./**', () => {
    const manifest = { filesystem: ['read:./**'], network: ['deny:*'], shell: [] };

    const trav = interceptor.evaluate({
      toolName: 'read_file',
      pluginName: 'fs-tools',
      riskLevel: 'low',
      actor: { uid: 'u1', role: 'user' },
      permissions: manifest,
      args: { path: '../outside/secret.txt' },
    });
    expect(trav.allowed).toBe(false);

    const envRes = interceptor.evaluate({
      toolName: 'read_file',
      pluginName: 'fs-tools',
      riskLevel: 'low',
      actor: { uid: 'u1', role: 'user' },
      permissions: manifest,
      args: { path: '.env' },
    });
    expect(envRes.allowed).toBe(false);

    const okRes = interceptor.evaluate({
      toolName: 'read_file',
      pluginName: 'fs-tools',
      riskLevel: 'low',
      actor: { uid: 'u1', role: 'user' },
      permissions: manifest,
      args: { path: 'src/app.ts' },
    });
    expect(okRes).toEqual({ allowed: true, requiresApproval: false });
  });

  it('blocks symlink escape outside workspace root', () => {
    const linkPath = path.join(rootDir, 'src', 'escape-link.txt');
    let created = false;
    try {
      symlinkSync(path.join(outsideDir, 'secret.txt'), linkPath, 'file');
      created = true;
    } catch {
      // On Windows without Developer Mode / admin, file symlinks may fail with EPERM; try junction
      try {
        symlinkSync(outsideDir, path.join(rootDir, 'src', 'escape-dir'), 'junction');
      } catch {
        return;
      }
    }

    const target = created ? 'src/escape-link.txt' : 'src/escape-dir/secret.txt';
    const res = interceptor.evaluate({
      toolName: 'read_file',
      pluginName: 'fs-tools',
      riskLevel: 'low',
      actor: { uid: 'u1', role: 'admin' },
      permissions: { filesystem: ['read:./src/**'], network: [], shell: [] },
      args: { path: target },
    });
    expect(res.allowed).toBe(false);
    if (!res.allowed) {
      expect(res.reason.toLowerCase()).toContain('symlink');
    }
  });

  it('enforces argument-aware shell allowlist and blocks chaining/destructive patterns', () => {
    const manifest = { filesystem: [], network: ['deny:*'], shell: ['allow:git diff,git log'] };

    expect(
      interceptor.evaluate({
        toolName: 'git_diff',
        pluginName: 'git-auditor',
        riskLevel: 'low',
        actor: { uid: 'u1', role: 'user' },
        permissions: manifest,
        args: { command: 'git diff --stat' },
      })
    ).toEqual({ allowed: true, requiresApproval: false });

    const chained = interceptor.evaluate({
      toolName: 'git_diff',
      pluginName: 'git-auditor',
      riskLevel: 'low',
      actor: { uid: 'u1', role: 'user' },
      permissions: manifest,
      args: { command: 'git diff && rm -rf /' },
    });
    expect(chained.allowed).toBe(false);

    const gitPush = interceptor.evaluate({
      toolName: 'git_diff',
      pluginName: 'git-auditor',
      riskLevel: 'low',
      actor: { uid: 'u1', role: 'user' },
      permissions: manifest,
      args: { command: 'git push origin main' },
    });
    expect(gitPush.allowed).toBe(false);
  });

  it('intersects plugin manifest with caller role limits (viewer blocked from write and shell)', () => {
    const manifest = { filesystem: ['read:./**', 'write:./**'], network: [], shell: ['allow:git status'] };

    const viewerWrite = interceptor.evaluate({
      toolName: 'write_file',
      pluginName: 'fs-tools',
      riskLevel: 'high',
      actor: { uid: 'v1', role: 'viewer' },
      permissions: manifest,
      args: { path: 'src/app.ts' },
    });
    expect(viewerWrite.allowed).toBe(false);

    const viewerShell = interceptor.evaluate({
      toolName: 'git_status',
      pluginName: 'git-auditor',
      riskLevel: 'low',
      actor: { uid: 'v1', role: 'viewer' },
      permissions: manifest,
      args: { command: 'git status' },
    });
    expect(viewerShell.allowed).toBe(false);

    const userWrite = interceptor.evaluate({
      toolName: 'write_file',
      pluginName: 'fs-tools',
      riskLevel: 'high',
      actor: { uid: 'u1', role: 'user' },
      permissions: manifest,
      args: { path: 'src/app.ts' },
    });
    expect(userWrite.allowed).toBe(true);
    expect(userWrite.requiresApproval).toBe(true);
  });

  it('redacts secrets and API keys from tool output objects', () => {
    const redactor = new SecretRedactor(['my-super-secret-value-123']);
    const cleaned = redactor.redact({
      out: 'Found gsk_abcdefghijklmnop123456 and hk_abcd1234_secretkeyvalue999 and my-super-secret-value-123',
      nested: ['nvapi-1234567890abcdef123456'],
    });
    expect(cleaned.out).not.toContain('gsk_');
    expect(cleaned.out).not.toContain('hk_abcd1234');
    expect(cleaned.out).not.toContain('my-super-secret-value-123');
    expect(cleaned.nested[0]).toBe('[REDACTED]');
  });

  it('provides Phase 3 DockerExecutor stub with strict isolation flags', () => {
    const docker = new DockerExecutor({ cpus: 0.5, memoryMb: 256 });
    const args = docker.getPlannedDockerArgs('git', ['status'], rootDir);
    expect(args).toContain('--rm');
    expect(args).toContain('--network=none');
    expect(args).toContain('--cpus=0.5');
    expect(args).toContain('--memory=256m');
  });

  it('expands ${workspace} manifest globs per request workspaceRoot override and checks search_files directory', () => {
    const otherRoot = mkdtempSync(path.join(tmpdir(), 'harness-sb-other-'));
    try {
      mkdirSync(path.join(otherRoot, 'src'), { recursive: true });
      writeFileSync(path.join(otherRoot, 'src', 'vuln.ts'), 'SELECT * FROM items');
      const manifest = {
        filesystem: ['read:${workspace}/src/**', 'write:${workspace}/notes/**'],
        network: ['deny:*'],
        shell: [],
      };

      const readAllowed = interceptor.evaluate({
        toolName: 'read_file',
        pluginName: 'fs-tools',
        riskLevel: 'low',
        actor: { uid: 'u1', role: 'user' },
        permissions: manifest,
        workspaceRoot: otherRoot,
        args: { path: 'src/vuln.ts' },
      });
      expect(readAllowed).toEqual({ allowed: true, requiresApproval: false });

      const readOutsideGlob = interceptor.evaluate({
        toolName: 'read_file',
        pluginName: 'fs-tools',
        riskLevel: 'low',
        actor: { uid: 'u1', role: 'user' },
        permissions: manifest,
        workspaceRoot: otherRoot,
        args: { path: 'package.json' },
      });
      expect(readOutsideGlob.allowed).toBe(false);

      const searchTraversal = interceptor.evaluate({
        toolName: 'search_files',
        pluginName: 'fs-tools',
        riskLevel: 'low',
        actor: { uid: 'u1', role: 'user' },
        permissions: { filesystem: ['read:${workspace}/**'], network: [], shell: [] },
        workspaceRoot: otherRoot,
        args: { pattern: 'SELECT', directory: '../outside' },
      });
      expect(searchTraversal.allowed).toBe(false);
    } finally {
      rmSync(otherRoot, { recursive: true, force: true });
    }
  });
});
