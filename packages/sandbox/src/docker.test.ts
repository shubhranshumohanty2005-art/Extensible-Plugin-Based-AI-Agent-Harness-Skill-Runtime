import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DockerExecutor, createSandboxExecutor } from './executor.js';
import { PolicyInterceptor } from './policy.js';

let dockerAvailable = false;

describe('Phase 3: DockerExecutor Hardened Container Sandbox', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  beforeAll(async () => {
    const probe = new DockerExecutor();
    dockerAvailable = await probe.isAvailable(4000, 2);
    if (!dockerAvailable) {
      if (process.env.REQUIRE_DOCKER === '1' || process.env.REQUIRE_DOCKER === 'true') {
        throw new Error('Docker daemon is required (REQUIRE_DOCKER=1) but did not respond to ping.');
      }
      console.warn('[docker.test] Docker daemon unavailable — skipping live Docker container tests.');
    }
  }, 20000);

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('auto-detects unavailable Docker, falls back to LocalExecutor with warning, and flags high-risk shell tools for approval', async () => {
    const res = await createSandboxExecutor({
      preference: 'auto',
      dockerConfig: {
        dockerOptions: { socketPath: '//./pipe/nonexistent_harness_docker_pipe' },
      },
    });
    expect(res.mode).toBe('local_fallback');
    expect(res.executor.kind).toBe('local');
    expect(res.fallbackWarning).toContain('Docker Engine is unavailable');

    const policy = new PolicyInterceptor(process.cwd(), { dockerFallback: true });
    const decision = policy.evaluate({
      toolName: 'run_container_tests',
      pluginName: 'test-runner-plugin',
      riskLevel: 'high',
      actor: { uid: 'u1', role: 'user' },
      permissions: { filesystem: ['read:./**'], network: ['deny:*'], shell: ['allow:node --test'] },
      args: { command: 'node --test math.test.mjs' },
    });
    expect(decision.allowed).toBe(true);
    expect(decision.requiresApproval).toBe(true);
    if (decision.requiresApproval) {
      expect(decision.reason).toContain('Docker unavailable');
    }
  });

  it('executes commands in an ephemeral container and destroys the container afterwards', async () => {
    if (!dockerAvailable) return;

    const dir = mkdtempSync(path.join(tmpdir(), 'harness-dk-run-'));
    chmodSync(dir, 0o755);
    const sampleFile = path.join(dir, 'sample.txt');
    writeFileSync(sampleFile, 'hello-from-workspace', 'utf8');
    chmodSync(sampleFile, 0o644);
    const executor = new DockerExecutor({ image: 'node:22-alpine', workspaceMode: 'ro' });
    cleanups.push(async () => {
      await executor.cleanupAll();
      rmSync(dir, { recursive: true, force: true });
    });

    const result = await executor.executeShell(
      'node',
      ['-e', 'const fs=require("fs"); console.log(fs.readFileSync("/workspace/sample.txt","utf8"));'],
      { cwd: dir, timeoutMs: 15_000 }
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe('hello-from-workspace');
    expect(result.containerId).toBeTruthy();

    // Confirm container no longer exists in Docker Engine
    const containers = await executor.getDockerClient().listContainers({ all: true });
    expect(containers.some((c) => c.Id === result.containerId)).toBe(false);
  }, 30_000);

  it('blocks outbound network access inside the container (--network=none)', async () => {
    if (!dockerAvailable) return;

    const dir = mkdtempSync(path.join(tmpdir(), 'harness-dk-net-'));
    const executor = new DockerExecutor({ image: 'node:22-alpine' });
    cleanups.push(async () => {
      await executor.cleanupAll();
      rmSync(dir, { recursive: true, force: true });
    });

    const result = await executor.executeShell(
      'node',
      [
        '-e',
        'fetch("https://example.com").then(() => process.exit(0)).catch((err) => { console.error(err.message); process.exit(2); });',
      ],
      { cwd: dir, timeoutMs: 15_000 }
    );

    expect(result.exitCode).not.toBe(0);
  }, 30_000);

  it('enforces hard timeout, kills container, and enforces output truncation', async () => {
    if (!dockerAvailable) return;

    const dir = mkdtempSync(path.join(tmpdir(), 'harness-dk-to-'));
    const executor = new DockerExecutor({ image: 'node:22-alpine' });
    cleanups.push(async () => {
      await executor.cleanupAll();
      rmSync(dir, { recursive: true, force: true });
    });

    const timed = await executor.executeShell('node', ['-e', 'setTimeout(() => {}, 30000);'], {
      cwd: dir,
      timeoutMs: 800,
    });
    expect(timed.timedOut).toBe(true);
    expect(timed.exitCode).toBe(124);

    const containersAfterTimeout = await executor.getDockerClient().listContainers({ all: true });
    expect(containersAfterTimeout.some((c) => c.Id === timed.containerId)).toBe(false);

    const truncated = await executor.executeShell(
      'node',
      ['-e', 'process.stdout.write("X".repeat(20000));'],
      { cwd: dir, timeoutMs: 15_000, maxBufferBytes: 512 }
    );
    expect(truncated.exitCode).toBe(0);
    expect(truncated.truncated).toBe(true);
    expect(truncated.stdout).toContain('[output truncated at 512 bytes]');
  }, 45_000);

  it('runs a node --test suite in CoW mode and cleans up active containers on cleanupAll()', async () => {
    if (!dockerAvailable) return;

    const dir = mkdtempSync(path.join(tmpdir(), 'harness-dk-test-'));
    mkdirSync(path.join(dir, 'tests'), { recursive: true });
    writeFileSync(
      path.join(dir, 'tests', 'math.test.mjs'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('adds numbers', () => { assert.equal(2 + 2, 4); });\n`,
      'utf8'
    );

    const executor = new DockerExecutor({ image: 'node:22-alpine', workspaceMode: 'cow' });
    cleanups.push(async () => {
      await executor.cleanupAll();
      rmSync(dir, { recursive: true, force: true });
    });

    const testRun = await executor.executeShell('node', ['--test', 'tests/math.test.mjs'], {
      cwd: dir,
      timeoutMs: 15_000,
    });
    expect(testRun.exitCode).toBe(0);
    expect(testRun.stdout).toContain('adds numbers');

    // Start a long-running container and ensure cleanupAll kills + removes it
    const longPromise = executor.executeShell('node', ['-e', 'setTimeout(() => {}, 30000);'], {
      cwd: dir,
      timeoutMs: 30_000,
    });
    await new Promise((r) => setTimeout(r, 900));
    await executor.cleanupAll();
    await longPromise;
    const remaining = await executor.getDockerClient().listContainers({
      all: true,
      filters: { label: ['agent-harness.ephemeral=true'] },
    });
    expect(remaining).toHaveLength(0);
  }, 45_000);
});
