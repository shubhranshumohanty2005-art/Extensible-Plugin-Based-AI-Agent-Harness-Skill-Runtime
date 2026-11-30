import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { SecretRedactor, validateFilesystemAccess } from '@agent-harness/sandbox';
import type { ServerRuntimeConfig } from './config.js';

export class WorkspaceAccessError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'WorkspaceAccessError';
    this.statusCode = statusCode;
  }
}

export interface WorkspaceFileEntry {
  path: string;
  type: 'file' | 'dir';
  size: number;
}

export interface WorkspacePreviewResult {
  path: string;
  content: string;
  truncated: boolean;
  totalLines: number;
}

function isInsideParent(parentReal: string, candidateReal: string): boolean {
  const rel = path.relative(parentReal, candidateReal);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

function findDeepestExisting(targetPath: string): string {
  let current = path.resolve(targetPath);
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

function safeRealPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (existsSync(resolved)) {
    return realpathSync(resolved);
  }
  const deepest = findDeepestExisting(resolved);
  const realDeepest = existsSync(deepest) ? realpathSync(deepest) : deepest;
  const suffix = path.relative(deepest, resolved);
  return suffix ? path.resolve(realDeepest, suffix) : realDeepest;
}

export interface ResolveWorkspaceInput {
  sessionId: string;
  config: ServerRuntimeConfig;
  baseDir: string;
  workspaceRoot?: string;
  workspaceMode?: 'empty' | 'sample' | 'path';
}

export function resolveAllowedWorkspaceParents(
  config: ServerRuntimeConfig,
  baseDir: string
): string[] {
  const parents = config.workspace.allowedParents.map((p) =>
    path.isAbsolute(p) ? path.resolve(p) : path.resolve(baseDir, p)
  );
  parents.push(
    path.isAbsolute(config.workspace.workspacesDir)
      ? path.resolve(config.workspace.workspacesDir)
      : path.resolve(baseDir, config.workspace.workspacesDir)
  );
  if (config.paths.workspaceRoot.trim()) {
    parents.push(path.resolve(config.paths.workspaceRoot));
  }
  const unique = new Set<string>();
  for (const p of parents) {
    unique.add(safeRealPath(p));
  }
  return Array.from(unique);
}

export function resolveSessionWorkspace(input: ResolveWorkspaceInput): string {
  const { sessionId, config, baseDir } = input;
  const workspacesBase = path.isAbsolute(config.workspace.workspacesDir)
    ? path.resolve(config.workspace.workspacesDir)
    : path.resolve(baseDir, config.workspace.workspacesDir);
  mkdirSync(workspacesBase, { recursive: true });

  const mode =
    input.workspaceMode ??
    (input.workspaceRoot ? 'path' : config.paths.workspaceRoot.trim() ? 'configured' : 'empty');

  if (mode === 'sample') {
    const configuredSample = path.isAbsolute(config.workspace.defaultSampleDir)
      ? path.resolve(config.workspace.defaultSampleDir)
      : path.resolve(baseDir, config.workspace.defaultSampleDir);
    const repoSampleFallback = path.resolve(process.cwd(), config.workspace.defaultSampleDir);
    const sampleSource = existsSync(configuredSample) ? configuredSample : repoSampleFallback;
    if (!existsSync(sampleSource)) {
      throw new WorkspaceAccessError(
        400,
        `Configured sample project directory does not exist: ${config.workspace.defaultSampleDir}`
      );
    }
    const destDir = path.join(workspacesBase, sessionId);
    mkdirSync(destDir, { recursive: true });
    cpSync(sampleSource, destDir, { recursive: true });
    return safeRealPath(destDir);
  }

  if (mode === 'configured') {
    return safeRealPath(path.resolve(config.paths.workspaceRoot));
  }

  if (mode === 'path' || input.workspaceRoot) {
    const raw = (input.workspaceRoot ?? '').trim();
    if (!raw || raw.includes('\0')) {
      throw new WorkspaceAccessError(400, 'Invalid or empty workspaceRoot');
    }
    const candidateAbs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(baseDir, raw);
    const candidateReal = safeRealPath(candidateAbs);
    const repoReal = safeRealPath(process.cwd());

    // Never allow opening the harness repository itself via session workspaceRoot unless explicitly configured via WORKSPACE_ROOT
    if (
      candidateReal.toLowerCase() === repoReal.toLowerCase() &&
      (!config.paths.workspaceRoot.trim() ||
        safeRealPath(config.paths.workspaceRoot).toLowerCase() !== repoReal.toLowerCase())
    ) {
      throw new WorkspaceAccessError(
        403,
        'Harness repository root cannot be used directly as a session workspaceRoot; choose a project subfolder or empty/sample workspace'
      );
    }

    const allowedParents = resolveAllowedWorkspaceParents(config, baseDir);
    const withinAllowed = allowedParents.some((parentReal) => {
      if (process.platform === 'win32') {
        return isInsideParent(parentReal.toLowerCase(), candidateReal.toLowerCase());
      }
      return isInsideParent(parentReal, candidateReal);
    });

    if (!withinAllowed) {
      throw new WorkspaceAccessError(
        403,
        'workspaceRoot is outside configured workspace.allowedParents'
      );
    }

    const workspacesReal = safeRealPath(workspacesBase);
    const insideWorkspaces =
      process.platform === 'win32'
        ? isInsideParent(workspacesReal.toLowerCase(), candidateReal.toLowerCase())
        : isInsideParent(workspacesReal, candidateReal);

    if (!existsSync(candidateAbs)) {
      if (insideWorkspaces) {
        mkdirSync(candidateAbs, { recursive: true });
      } else {
        throw new WorkspaceAccessError(400, `Workspace directory does not exist: ${raw}`);
      }
    } else if (!statSync(candidateAbs).isDirectory()) {
      throw new WorkspaceAccessError(400, `workspaceRoot is not a directory: ${raw}`);
    }

    return safeRealPath(candidateAbs);
  }

  // Default ('empty'): create isolated directory ./workspaces/<sessionId>
  const sessionDir = path.join(workspacesBase, sessionId);
  mkdirSync(sessionDir, { recursive: true });
  return safeRealPath(sessionDir);
}

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.next', 'workspaces']);
const SENSITIVE_NAME_RE = /(^\.env(\.|$)|\.pem$|\.key$|service-account|firebase.*adminsdk|credentials\.json)/i;

export function listWorkspaceFiles(
  workspaceRoot: string,
  maxEntries = 300,
  maxDepth = 6
): WorkspaceFileEntry[] {
  const absRoot = path.resolve(workspaceRoot);
  if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
    return [];
  }

  const realRoot = safeRealPath(absRoot);
  const results: WorkspaceFileEntry[] = [];

  const walk = (dirAbs: string, relPrefix: string, depth: number) => {
    if (results.length >= maxEntries || depth > maxDepth) return;
    const entries = readdirSync(dirAbs, { withFileTypes: true }).sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      if (results.length >= maxEntries) break;
      if (entry.isSymbolicLink()) continue;
      if (SENSITIVE_NAME_RE.test(entry.name)) continue;

      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const fullPath = path.join(dirAbs, entry.name);
      const realEntry = safeRealPath(fullPath);
      const inside =
        process.platform === 'win32'
          ? isInsideParent(realRoot.toLowerCase(), realEntry.toLowerCase())
          : isInsideParent(realRoot, realEntry);
      if (!inside) continue;

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        results.push({ path: relPath, type: 'dir', size: 0 });
        walk(fullPath, relPath, depth + 1);
      } else if (entry.isFile()) {
        const size = statSync(fullPath).size;
        results.push({ path: relPath, type: 'file', size });
      }
    }
  };

  walk(absRoot, '', 0);
  return results;
}

export function readWorkspaceFilePreview(
  workspaceRoot: string,
  relPath: string,
  redactor: SecretRedactor,
  maxChars = 48_000
): WorkspacePreviewResult {
  const check = validateFilesystemAccess(
    relPath,
    'read',
    workspaceRoot,
    ['read:${workspace}/**'],
    'admin'
  );
  if (!check.allowed) {
    const status = check.reason.includes('traversal') || check.reason.includes('Symlink') || check.reason.includes('sensitive') ? 403 : 400;
    throw new WorkspaceAccessError(status, check.reason);
  }
  if (!existsSync(check.resolvedPath) || !statSync(check.resolvedPath).isFile()) {
    throw new WorkspaceAccessError(404, `File not found: ${relPath}`);
  }
  const raw = readFileSync(check.resolvedPath, 'utf8');
  const redacted = redactor.redactString(raw);
  const totalLines = redacted.split(/\r?\n/).length;
  const truncated = redacted.length > maxChars;
  return {
    path: check.relativePosix,
    content: truncated ? `${redacted.slice(0, maxChars)}\n... [truncated]` : redacted,
    truncated,
    totalLines,
  };
}
