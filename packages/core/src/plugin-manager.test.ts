import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PolicyInterceptor, SecretRedactor } from '@agent-harness/sandbox';
import { EventBus } from './event-bus.js';
import { ToolRegistry } from './tool-registry.js';
import { PluginManager } from './plugin-manager.js';

describe('PluginManager', () => {
  let rootDir: string;
  let pluginsDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'harness-pm-'));
    pluginsDir = path.join(rootDir, 'plugins');
    mkdirSync(path.join(rootDir, 'src'), { recursive: true });
    writeFileSync(path.join(rootDir, 'src', 'hello.ts'), 'export const msg = "ok";');
    writeFileSync(path.join(rootDir, '.env'), 'GROQ_API_KEY=gsk_secretvalue9999999999');
    mkdirSync(path.join(pluginsDir, 'sample-plugin'), { recursive: true });
    writeFileSync(
      path.join(pluginsDir, 'sample-plugin', 'plugin.json'),
      JSON.stringify({
        plugin: 'sample-plugin',
        version: '0.1.0',
        permissions: {
          filesystem: ['read:./src/**'],
          network: ['deny:*'],
          shell: [],
        },
      })
    );
    writeFileSync(
      path.join(pluginsDir, 'sample-plugin', 'index.js'),
      `export function activate(ctx) {
        ctx.registerTool({
          name: 'sample_read',
          description: 'Read via restricted plugin ctx',
          inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
          execute: async (args, execCtx) => ctx.fs.readFile(String(args.path), execCtx.actor.role),
        });
      }`
    );
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('loads plugins, enforces sandboxed ctx.fs, and unloads cleanly', async () => {
    const registry = new ToolRegistry();
    const eventBus = new EventBus();
    const policy = new PolicyInterceptor(rootDir);
    const manager = new PluginManager({
      pluginsDir,
      workspaceRoot: rootDir,
      registry,
      eventBus,
      policy,
      redactor: new SecretRedactor([], false),
    });

    const loaded = await manager.loadAll();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.name).toBe('sample-plugin');
    expect(registry.get('sample_read')).toBeDefined();

    const tool = registry.get('sample_read')!;
    const out = await tool.execute(
      { path: 'src/hello.ts' },
      {
        sessionId: 's1',
        runId: 'r1',
        actor: { uid: 'u1', email: null, role: 'user', via: 'firebase' },
        workspaceRoot: rootDir,
        signal: new AbortController().signal,
      }
    );
    expect(out).toBe('export const msg = "ok";');

    // Restricted ctx.fs blocks .env access
    await expect(
      tool.execute(
        { path: '.env' },
        {
          sessionId: 's1',
          runId: 'r1',
          actor: { uid: 'u1', email: null, role: 'user', via: 'firebase' },
          workspaceRoot: rootDir,
          signal: new AbortController().signal,
        }
      )
    ).rejects.toThrow();

    await manager.unloadPlugin('sample-plugin');
    expect(registry.get('sample_read')).toBeUndefined();
  });
});
