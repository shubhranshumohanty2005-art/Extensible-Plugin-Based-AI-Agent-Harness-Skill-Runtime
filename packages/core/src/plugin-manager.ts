import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { watch, type FSWatcher } from 'chokidar';
import { z } from 'zod';
import {
  LocalExecutor,
  PermissionManifestSchema,
  PolicyInterceptor,
  SecretRedactor,
  type Executor,
  type PermissionManifest,
  type ToolRiskLevel,
} from '@agent-harness/sandbox';
import type { UserRole } from '@agent-harness/store';
import { EventBus } from './event-bus.js';
import { ToolRegistry } from './tool-registry.js';
import type { HookHandler, HookName, JsonSchemaObject, ToolExecutionContext } from './types.js';

export const PluginManifestSchema = z.object({
  plugin: z.string().min(1),
  version: z.string().default('0.1.0'),
  main: z.string().optional(),
  description: z.string().default(''),
  tools: z.array(z.string()).default([]),
  hooks: z.array(z.string()).default([]),
  permissions: PermissionManifestSchema.default({ filesystem: [], network: [], shell: [] }),
});

export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export interface LoadedPluginInfo {
  name: string;
  version: string;
  description: string;
  dirPath: string;
  entryPath: string;
  permissions: PermissionManifest;
  tools: string[];
  loadedAt: number;
}

export interface PluginToolRegistration {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
  zodSchema?: z.ZodType<Record<string, unknown>>;
  riskLevel?: ToolRiskLevel;
  execute: (args: Record<string, unknown>, ctx: ToolExecutionContext) => Promise<unknown>;
}

export interface PluginLogger {
  info: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
}

export interface PluginContext {
  readonly pluginName: string;
  readonly permissions: PermissionManifest;
  readonly workspaceRoot: string;
  readonly logger: PluginLogger;
  registerTool(tool: PluginToolRegistration): void;
  subscribeHook<K extends HookName>(hook: K, handler: HookHandler<K>, priority?: number): () => void;
  fs: {
    readFile(relPath: string, actorRole?: UserRole, workspaceRootOverride?: string): string;
    writeFile(relPath: string, content: string, actorRole?: UserRole, workspaceRootOverride?: string): void;
    listDir(relPath: string, actorRole?: UserRole, workspaceRootOverride?: string): Array<{ name: string; type: 'file' | 'dir' }>;
  };
  shell: {
    run(
      commandLine: string,
      actorRole?: UserRole,
      workspaceRootOverride?: string
    ): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  };
}

export interface PluginModuleExports {
  activate: (ctx: PluginContext) => Promise<void> | void;
  deactivate?: () => Promise<void> | void;
}

export class PluginManager {
  private readonly pluginsDir: string;
  private readonly workspaceRoot: string;
  private readonly registry: ToolRegistry;
  private readonly eventBus: EventBus;
  private readonly policy: PolicyInterceptor;
  private readonly executor: Executor;
  private readonly redactor: SecretRedactor;
  private readonly loaded = new Map<string, { info: LoadedPluginInfo; deactivate?: () => Promise<void> | void }>();
  private watcher: FSWatcher | null = null;
  private reloadTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: {
    pluginsDir: string;
    workspaceRoot: string;
    registry: ToolRegistry;
    eventBus: EventBus;
    policy: PolicyInterceptor;
    executor?: Executor;
    redactor?: SecretRedactor;
  }) {
    this.pluginsDir = path.resolve(options.pluginsDir);
    this.workspaceRoot = path.resolve(options.workspaceRoot);
    this.registry = options.registry;
    this.eventBus = options.eventBus;
    this.policy = options.policy;
    this.executor = options.executor ?? new LocalExecutor();
    this.redactor = options.redactor ?? new SecretRedactor();
  }

  async loadAll(): Promise<LoadedPluginInfo[]> {
    if (!existsSync(this.pluginsDir)) return [];
    const entries = readdirSync(this.pluginsDir, { withFileTypes: true });
    const results: LoadedPluginInfo[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.join(this.pluginsDir, entry.name);
      if (!existsSync(path.join(dirPath, 'plugin.json'))) continue;
      const loaded = await this.loadPluginFromDir(dirPath);
      if (loaded) results.push(loaded);
    }
    return results;
  }

  async loadPluginFromDir(dirPath: string): Promise<LoadedPluginInfo | null> {
    const manifestPath = path.join(dirPath, 'plugin.json');
    if (!existsSync(manifestPath)) return null;

    const rawManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
    const manifest = PluginManifestSchema.parse(rawManifest);

    // Resolve entry point: manifest.main -> index.js -> index.ts
    let entryPath: string | null = null;
    if (manifest.main) {
      entryPath = path.resolve(dirPath, manifest.main);
    } else if (existsSync(path.join(dirPath, 'index.js'))) {
      entryPath = path.join(dirPath, 'index.js');
    } else if (existsSync(path.join(dirPath, 'index.ts'))) {
      entryPath = path.join(dirPath, 'index.ts');
    }

    if (!entryPath || !existsSync(entryPath)) {
      throw new Error(`Plugin '${manifest.plugin}' has no entry module in ${dirPath}`);
    }

    // Unload previous version cleanly on hot-reload
    await this.unloadPlugin(manifest.plugin);

    const registeredTools: string[] = [];
    const ctx = this.createRestrictedContext(manifest, registeredTools);

    const importUrl = `${pathToFileURL(entryPath).href}?t=${Date.now()}`;
    const mod = (await import(importUrl)) as Partial<PluginModuleExports>;
    if (typeof mod.activate !== 'function') {
      throw new Error(`Plugin '${manifest.plugin}' entry does not export activate(ctx)`);
    }

    await mod.activate(ctx);

    const info: LoadedPluginInfo = {
      name: manifest.plugin,
      version: manifest.version,
      description: manifest.description,
      dirPath,
      entryPath,
      permissions: manifest.permissions,
      tools: registeredTools,
      loadedAt: Date.now(),
    };

    this.loaded.set(manifest.plugin, { info, deactivate: mod.deactivate });
    return info;
  }

  async unloadPlugin(pluginName: string): Promise<boolean> {
    const existing = this.loaded.get(pluginName);
    if (existing?.deactivate) {
      await existing.deactivate();
    }
    this.registry.unregisterByPlugin(pluginName);
    this.eventBus.unsubscribePlugin(pluginName);
    return this.loaded.delete(pluginName);
  }

  listPlugins(): LoadedPluginInfo[] {
    return Array.from(this.loaded.values()).map((e) => e.info);
  }

  getPlugin(name: string): LoadedPluginInfo | undefined {
    return this.loaded.get(name)?.info;
  }

  startHotReloadWatcher(onEvent?: (msg: string) => void): void {
    if (this.watcher || !existsSync(this.pluginsDir)) return;

    this.watcher = watch(this.pluginsDir, {
      ignoreInitial: true,
      depth: 3,
      ignored: /(^|[/\\])(node_modules|dist)\b/,
    });

    const scheduleReload = (filePath: string) => {
      const rel = path.relative(this.pluginsDir, filePath);
      const topDir = rel.split(path.sep)[0];
      if (!topDir || topDir.startsWith('.')) return;

      const pluginDir = path.join(this.pluginsDir, topDir);
      const existingTimer = this.reloadTimers.get(topDir);
      if (existingTimer) clearTimeout(existingTimer);

      const timer = setTimeout(async () => {
        this.reloadTimers.delete(topDir);
        try {
          if (!existsSync(path.join(pluginDir, 'plugin.json'))) {
            // Find plugin previously loaded from this dir
            for (const [name, entry] of this.loaded.entries()) {
              if (path.resolve(entry.info.dirPath) === path.resolve(pluginDir)) {
                await this.unloadPlugin(name);
                onEvent?.(`Unloaded plugin '${name}'`);
              }
            }
            return;
          }
          const loaded = await this.loadPluginFromDir(pluginDir);
          if (loaded) {
            onEvent?.(`Hot-reloaded plugin '${loaded.name}' (${loaded.tools.length} tools)`);
          }
        } catch (err) {
          onEvent?.(
            `Plugin reload error in '${topDir}': ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }, 150);

      this.reloadTimers.set(topDir, timer);
    };

    this.watcher.on('add', scheduleReload);
    this.watcher.on('change', scheduleReload);
    this.watcher.on('unlink', scheduleReload);
    this.watcher.on('unlinkDir', scheduleReload);
  }

  async stopWatcher(): Promise<void> {
    for (const timer of this.reloadTimers.values()) {
      clearTimeout(timer);
    }
    this.reloadTimers.clear();
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  private createRestrictedContext(manifest: PluginManifest, registeredTools: string[]): PluginContext {
    const pluginName = manifest.plugin;
    const permissions = manifest.permissions;

    return {
      pluginName,
      permissions,
      workspaceRoot: this.workspaceRoot,
      logger: {
        info: (msg: string) => console.log(`[plugin:${pluginName}] ${msg}`),
        warn: (msg: string) => console.warn(`[plugin:${pluginName}] ${msg}`),
        error: (msg: string) => console.error(`[plugin:${pluginName}] ${msg}`),
      },
      registerTool: (tool: PluginToolRegistration) => {
        this.registry.register({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          zodSchema: tool.zodSchema,
          riskLevel: tool.riskLevel ?? 'low',
          pluginName,
          permissions,
          execute: tool.execute,
        });
        registeredTools.push(tool.name);
      },
      subscribeHook: (hook, handler, priority = 100) => {
        return this.eventBus.subscribeHook(hook, handler, { priority, pluginName });
      },
      fs: {
        readFile: (relPath: string, actorRole: UserRole = 'user', workspaceRootOverride?: string) => {
          const check = this.policy.checkPath(relPath, 'read', permissions, actorRole, workspaceRootOverride);
          if (!check.allowed) throw new Error(check.reason);
          const content = readFileSync(check.resolvedPath, 'utf8');
          return this.redactor.redactString(content);
        },
        writeFile: (relPath: string, content: string, actorRole: UserRole = 'user', workspaceRootOverride?: string) => {
          const check = this.policy.checkPath(relPath, 'write', permissions, actorRole, workspaceRootOverride);
          if (!check.allowed) throw new Error(check.reason);
          mkdirSync(path.dirname(check.resolvedPath), { recursive: true });
          writeFileSync(check.resolvedPath, content, 'utf8');
        },
        listDir: (relPath: string, actorRole: UserRole = 'user', workspaceRootOverride?: string) => {
          const check = this.policy.checkPath(relPath, 'list', permissions, actorRole, workspaceRootOverride);
          if (!check.allowed) throw new Error(check.reason);
          if (!existsSync(check.resolvedPath) || !statSync(check.resolvedPath).isDirectory()) {
            throw new Error(`Directory not found: ${relPath}`);
          }
          return readdirSync(check.resolvedPath, { withFileTypes: true }).map((d) => ({
            name: d.name,
            type: d.isDirectory() ? ('dir' as const) : ('file' as const),
          }));
        },
      },
      shell: {
        run: async (commandLine: string, actorRole: UserRole = 'user', workspaceRootOverride?: string) => {
          const check = this.policy.checkShell(commandLine, permissions, actorRole);
          if (!check.allowed) throw new Error(check.reason);
          const effectiveRoot = workspaceRootOverride ? path.resolve(workspaceRootOverride) : this.workspaceRoot;
          const res = await this.executor.executeShell(check.program, check.args, {
            cwd: effectiveRoot,
          });
          return {
            stdout: this.redactor.redactString(res.stdout),
            stderr: this.redactor.redactString(res.stderr),
            exitCode: res.exitCode,
          };
        },
      },
    };
  }
}
