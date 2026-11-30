import { execFile } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { promisify } from 'node:util';
import Docker from 'dockerode';
import type { Executor, ShellExecOptions, ShellExecResult } from './types.js';

const execFileAsync = promisify(execFile);

const STRIPPED_ENV_KEYS = [
  'GROQ_API_KEY',
  'NVIDIA_API_KEY',
  'FIREBASE_PRIVATE_KEY',
  'FIREBASE_CLIENT_EMAIL',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'HARNESS_API_KEY',
];

function buildSafeChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of STRIPPED_ENV_KEYS) {
    delete env[key];
  }
  return env;
}

function toDockerHostBindPath(hostPath: string): string {
  const resolved = path.resolve(hostPath);
  return process.platform === 'win32' ? resolved.replace(/\\/g, '/') : resolved;
}

function shouldSkipCowEntry(srcPath: string): boolean {
  const base = path.basename(srcPath).toLowerCase();
  if (base === '.git' || base === 'node_modules') return true;
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.sample')) {
    return true;
  }
  if (base.endsWith('.pem') || base.endsWith('.key')) return true;
  return false;
}

/**
 * Ensures the unprivileged sandbox UID (65534:65534) can traverse and read CoW copies on POSIX hosts,
 * since `mkdtempSync` creates 0700 directories owned by the host server UID.
 */
function makeTreeReadableByContainer(rootDir: string): void {
  if (process.platform === 'win32') return;
  try {
    chmodSync(rootDir, 0o755);
    for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
      const fullPath = path.join(rootDir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        makeTreeReadableByContainer(fullPath);
      } else if (entry.isFile()) {
        const mode = statSync(fullPath).mode & 0o777;
        chmodSync(fullPath, mode | 0o444);
      }
    }
  } catch {
    // Best effort: preserve container launch if host filesystem disallows chmod
  }
}

export class LocalExecutor implements Executor {
  readonly kind = 'local' as const;

  async executeShell(command: string, args: string[], options: ShellExecOptions): Promise<ShellExecResult> {
    const maxBuffer = options.maxBufferBytes ?? 65_536;
    try {
      const { stdout, stderr } = await execFileAsync(command, args, {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? 15_000,
        maxBuffer,
        shell: false,
        windowsHide: true,
        signal: options.signal,
        env: buildSafeChildEnv(),
      });
      return { stdout, stderr, exitCode: 0 };
    } catch (err) {
      const e = err as {
        stdout?: string;
        stderr?: string;
        code?: number | string;
        killed?: boolean;
        signal?: string;
        message?: string;
      };
      const timedOut = Boolean(e.killed || e.signal === 'SIGTERM');
      return {
        stdout: (e.stdout ?? '').slice(0, maxBuffer),
        stderr: (e.stderr ?? e.message ?? 'Execution failed').slice(0, maxBuffer),
        exitCode: typeof e.code === 'number' ? e.code : timedOut ? 124 : 1,
        timedOut,
      };
    }
  }

  async cleanupAll(): Promise<void> {
    // Local child processes are scoped via timeout and AbortSignal
  }
}

export interface DockerExecutorConfig {
  image: string;
  cpus: number;
  memoryMb: number;
  pidsLimit: number;
  user: string;
  workspaceMode: 'ro' | 'cow';
  readonlyRootfs: boolean;
  defaultMaxBufferBytes: number;
  networkMode: 'none';
  ephemeral: true;
  dockerOptions?: Docker.DockerOptions;
}

class BoundedStreamCollector {
  private readonly stdoutChunks: Buffer[] = [];
  private readonly stderrChunks: Buffer[] = [];
  private totalBytes = 0;
  private readonly maxBytes: number;
  truncated = false;

  readonly stdoutStream: Writable;
  readonly stderrStream: Writable;

  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;

    this.stdoutStream = new Writable({
      write: (chunk: Buffer, _enc, cb) => {
        this.push(this.stdoutChunks, chunk);
        cb();
      },
    });
    this.stderrStream = new Writable({
      write: (chunk: Buffer, _enc, cb) => {
        this.push(this.stderrChunks, chunk);
        cb();
      },
    });
  }

  private push(target: Buffer[], chunk: Buffer): void {
    const remaining = this.maxBytes - this.totalBytes;
    if (remaining <= 0) {
      this.truncated = true;
      return;
    }
    if (chunk.length <= remaining) {
      target.push(chunk);
      this.totalBytes += chunk.length;
    } else {
      target.push(chunk.subarray(0, remaining));
      this.totalBytes += remaining;
      this.truncated = true;
    }
  }

  readOutputs(): { stdout: string; stderr: string; truncated: boolean } {
    let stdout = Buffer.concat(this.stdoutChunks).toString('utf8');
    const stderr = Buffer.concat(this.stderrChunks).toString('utf8');
    if (this.truncated) {
      stdout += `\n[output truncated at ${this.maxBytes} bytes]`;
    }
    return { stdout, stderr, truncated: this.truncated };
  }
}

/**
 * Hardened ephemeral Docker Engine executor (Phase 3):
 * - --network=none, --read-only rootfs (+ bounded /tmp tmpfs)
 * - workspace mounted read-only OR copy-on-write temp volume
 * - CPU, RAM (no swap), PIDs limits, --cap-drop=ALL, non-root user
 * - hard timeout + AbortSignal kill, byte-capped output, guaranteed cleanup
 */
export class DockerExecutor implements Executor {
  readonly kind = 'docker' as const;
  readonly config: DockerExecutorConfig;
  private readonly docker: Docker;
  private readonly activeContainers = new Set<Docker.Container>();
  private pulledImages = new Set<string>();

  constructor(config?: Partial<DockerExecutorConfig>) {
    this.config = {
      image: config?.image ?? 'node:22-alpine',
      cpus: config?.cpus ?? 1,
      memoryMb: config?.memoryMb ?? 512,
      pidsLimit: config?.pidsLimit ?? 64,
      user: config?.user ?? '65534:65534',
      workspaceMode: config?.workspaceMode ?? 'ro',
      readonlyRootfs: config?.readonlyRootfs ?? true,
      defaultMaxBufferBytes: config?.defaultMaxBufferBytes ?? 65_536,
      networkMode: 'none',
      ephemeral: true,
      dockerOptions: config?.dockerOptions,
    };
    this.docker = new Docker(config?.dockerOptions);
  }

  getDockerClient(): Docker {
    return this.docker;
  }

  async isAvailable(timeoutMs = 4000, retries = 2): Promise<boolean> {
    const attempts = Math.max(1, 1 + retries);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          this.docker.ping(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Docker ping timeout')), timeoutMs);
          }),
        ]);
        return true;
      } catch {
        if (attempt + 1 < attempts) {
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        }
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
    }
    return false;
  }

  async ensureImage(): Promise<void> {
    if (this.pulledImages.has(this.config.image)) return;
    try {
      await this.docker.getImage(this.config.image).inspect();
      this.pulledImages.add(this.config.image);
      return;
    } catch {
      // Pull image if absent locally
    }

    const stream = await this.docker.pull(this.config.image);
    await new Promise<void>((resolve, reject) => {
      this.docker.modem.followProgress(stream, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    this.pulledImages.add(this.config.image);
  }

  getPlannedDockerArgs(command: string, args: string[], workspaceRoot: string): string[] {
    const mountMode = this.config.workspaceMode === 'cow' ? 'rw(cow-temp)' : 'ro';
    return [
      'run',
      '--rm',
      '--network=none',
      ...(this.config.readonlyRootfs ? ['--read-only'] : []),
      `--cpus=${this.config.cpus}`,
      `--memory=${this.config.memoryMb}m`,
      `--memory-swap=${this.config.memoryMb}m`,
      `--pids-limit=${this.config.pidsLimit}`,
      `--user=${this.config.user}`,
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '-v',
      `${workspaceRoot}:/workspace:${mountMode}`,
      '-w',
      '/workspace',
      this.config.image,
      command,
      ...args,
    ];
  }

  private prepareWorkspaceBind(cwd: string): { bindSpec: string; cleanup: () => void } {
    const absCwd = path.resolve(cwd);
    if (this.config.workspaceMode === 'cow') {
      const tempWorkspace = mkdtempSync(path.join(tmpdir(), 'harness-docker-cow-'));
      if (existsSync(absCwd)) {
        cpSync(absCwd, tempWorkspace, {
          recursive: true,
          filter: (src) => !shouldSkipCowEntry(src),
        });
      }
      makeTreeReadableByContainer(tempWorkspace);
      return {
        bindSpec: `${toDockerHostBindPath(tempWorkspace)}:/workspace:rw`,
        cleanup: () => {
          rmSync(tempWorkspace, { recursive: true, force: true });
        },
      };
    }

    return {
      bindSpec: `${toDockerHostBindPath(absCwd)}:/workspace:ro`,
      cleanup: () => {},
    };
  }

  async executeShell(command: string, args: string[], options: ShellExecOptions): Promise<ShellExecResult> {
    await this.ensureImage();

    const timeoutMs = options.timeoutMs ?? 15_000;
    const maxBuffer = options.maxBufferBytes ?? this.config.defaultMaxBufferBytes;
    const { bindSpec, cleanup: cleanupMount } = this.prepareWorkspaceBind(options.cwd);

    const memoryBytes = this.config.memoryMb * 1024 * 1024;
    const container = await this.docker.createContainer({
      Image: this.config.image,
      Cmd: [command, ...args],
      User: this.config.user,
      WorkingDir: '/workspace',
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      NetworkDisabled: true,
      Env: [
        'HOME=/tmp',
        'NODE_NO_WARNINGS=1',
        'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      ],
      Labels: {
        'agent-harness.ephemeral': 'true',
      },
      HostConfig: {
        NetworkMode: 'none',
        ReadonlyRootfs: this.config.readonlyRootfs,
        Tmpfs: { '/tmp': 'rw,nosuid,nodev,size=64m' },
        NanoCpus: Math.round(this.config.cpus * 1e9),
        Memory: memoryBytes,
        MemorySwap: memoryBytes,
        PidsLimit: this.config.pidsLimit,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        Binds: [bindSpec],
      },
    });

    this.activeContainers.add(container);
    const collector = new BoundedStreamCollector(maxBuffer);
    let attachStream: NodeJS.ReadWriteStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;

    const killContainer = async () => {
      try {
        await container.kill({ signal: 'SIGKILL' });
      } catch {
        // Container may have already exited
      }
    };

    try {
      attachStream = await container.attach({
        stream: true,
        stdout: true,
        stderr: true,
      });
      this.docker.modem.demuxStream(attachStream, collector.stdoutStream, collector.stderrStream);

      const streamDone = new Promise<void>((resolve) => {
        attachStream?.once('end', resolve);
        attachStream?.once('close', resolve);
        attachStream?.once('error', resolve);
      });

      if (options.signal?.aborted) {
        timedOut = true;
        await killContainer();
        return {
          stdout: '',
          stderr: 'Execution aborted before start',
          exitCode: 124,
          timedOut: true,
          containerId: container.id,
        };
      }

      const onAbort = () => {
        timedOut = true;
        void killContainer();
      };
      options.signal?.addEventListener('abort', onAbort, { once: true });

      await container.start();

      const waitPromise = container.wait() as Promise<{ StatusCode?: number }>;
      const timeoutPromise = new Promise<{ StatusCode: number }>((resolve) => {
        timer = setTimeout(async () => {
          timedOut = true;
          await killContainer();
          resolve({ StatusCode: 124 });
        }, timeoutMs);
      });

      const waitResult = await Promise.race([waitPromise, timeoutPromise]);
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      options.signal?.removeEventListener('abort', onAbort);

      // Give demux stream a brief tick to flush trailing bytes
      await Promise.race([
        streamDone,
        new Promise<void>((resolve) => setTimeout(resolve, 150)),
      ]);

      const { stdout, stderr, truncated } = collector.readOutputs();
      return {
        stdout,
        stderr: timedOut && !stderr ? `Container timed out after ${timeoutMs}ms` : stderr,
        exitCode: timedOut ? 124 : (waitResult.StatusCode ?? 0),
        truncated,
        timedOut,
        containerId: container.id,
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (attachStream && 'destroy' in attachStream && typeof attachStream.destroy === 'function') {
        attachStream.destroy();
      }
      await container.remove({ force: true }).catch(() => {});
      this.activeContainers.delete(container);
      cleanupMount();
    }
  }

  async cleanupAll(): Promise<void> {
    const containers = Array.from(this.activeContainers);
    await Promise.all(
      containers.map(async (container) => {
        await container.kill({ signal: 'SIGKILL' }).catch(() => {});
        await container.remove({ force: true }).catch(() => {});
        this.activeContainers.delete(container);
      })
    );
  }
}

export interface AdaptiveExecutorResult {
  executor: Executor;
  mode: 'docker' | 'local_fallback' | 'local';
  fallbackWarning?: string;
}

export async function createSandboxExecutor(options?: {
  preference?: 'auto' | 'docker' | 'local';
  dockerConfig?: Partial<DockerExecutorConfig>;
}): Promise<AdaptiveExecutorResult> {
  const preference = options?.preference ?? 'auto';
  if (preference === 'local') {
    return { executor: new LocalExecutor(), mode: 'local' };
  }

  const docker = new DockerExecutor(options?.dockerConfig);
  const available = await docker.isAvailable();
  if (available) {
    return { executor: docker, mode: 'docker' };
  }

  const fallbackWarning =
    '[SANDBOX WARNING] Docker Engine is unavailable. Falling back to LocalExecutor; high-risk shell tools are refused unless explicitly approved.';
  console.warn(fallbackWarning);
  return {
    executor: new LocalExecutor(),
    mode: 'local_fallback',
    fallbackWarning,
  };
}
