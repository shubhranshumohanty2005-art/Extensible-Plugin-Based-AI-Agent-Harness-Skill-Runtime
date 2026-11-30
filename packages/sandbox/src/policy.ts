import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import picomatch from 'picomatch';
import type { UserRole } from '@agent-harness/store';
import type { PermissionManifest, PolicyCheckRequest, PolicyDecision } from './types.js';

const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /(?:^|\/)\.env$/i,
  /(?:^|\/)\.env\.(?!example$|sample$|template$).+/i,
  /\.pem$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /(?:^|\/)id_(?:rsa|ed25519|ecdsa)$/i,
  /service[-_]?account.*\.json$/i,
  /firebase.*adminsdk.*\.json$/i,
];

const DESTRUCTIVE_SHELL_PATTERNS: RegExp[] = [
  /\brm\s+.*-[a-z]*r[a-z]*f|\brm\s+.*-[a-z]*f[a-z]*r/i,
  /\brm\s+-rf\b/i,
  /\brmdir\s+\/s/i,
  /\bdel\s+\/[sfq]/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bformat\s+[a-z]:/i,
  /:\(\)\s*\{/,
  /\b(?:cat|type|head|tail|less|more|grep|rg|awk|sed|base64)\b.*\.(?:env(?!\.example|\.sample|\.template)|pem)\b/i,
  /\b(?:printenv|env|export\s+-p)\b/i,
  /\bcurl\b.*\|\s*(?:sh|bash|zsh|pwsh|powershell)/i,
];

const DANGEROUS_GIT_FLAGS = new Set([
  '-c',
  '--exec-path',
  '--git-dir',
  '--work-tree',
  '--upload-pack',
  '--receive-pack',
  '--output',
]);

function toPosix(p: string): string {
  return p.split(path.sep).join('/').replace(/^\.\//, '');
}

function normalizeGlob(pattern: string, absRoot?: string): string {
  let normalized = pattern.trim().replace(/\\/g, '/');
  if (normalized === '${workspace}') {
    normalized = '**';
  } else if (normalized.startsWith('${workspace}/')) {
    normalized = normalized.slice('${workspace}/'.length);
  }
  if (absRoot) {
    const absPosix = absRoot.split(path.sep).join('/').replace(/\/+$/, '');
    if (normalized === absPosix) {
      normalized = '**';
    } else if (normalized.startsWith(`${absPosix}/`)) {
      normalized = normalized.slice(absPosix.length + 1);
    }
  }
  normalized = normalized.replace(/^\.\//, '');
  return normalized || '**';
}

export function expandManifestPermissions(fsPermissions: string[], workspaceRoot: string): string[] {
  const absRoot = path.resolve(workspaceRoot);
  return fsPermissions.map((rule) => {
    const colon = rule.indexOf(':');
    if (colon === -1) return normalizeGlob(rule, absRoot);
    const prefix = rule.slice(0, colon + 1);
    const rest = normalizeGlob(rule.slice(colon + 1), absRoot);
    return `${prefix}${rest}`;
  });
}

function findDeepestExisting(targetPath: string): string {
  let current = targetPath;
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

function isInsideRoot(rootPath: string, candidatePath: string): boolean {
  const rel = path.relative(rootPath, candidatePath);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

export function validateFilesystemAccess(
  rawPath: string,
  operation: 'read' | 'write' | 'list',
  workspaceRoot: string,
  fsPermissions: string[],
  role: UserRole
): { allowed: true; resolvedPath: string; relativePosix: string } | { allowed: false; reason: string } {
  if (!rawPath || rawPath.includes('\0')) {
    return { allowed: false, reason: 'Invalid or empty filesystem path' };
  }

  if (operation === 'write' && role === 'viewer') {
    return { allowed: false, reason: "Role 'viewer' is read-only and cannot write files" };
  }

  const absRoot = path.resolve(workspaceRoot);
  const absTarget = path.resolve(absRoot, rawPath);

  if (!isInsideRoot(absRoot, absTarget)) {
    return { allowed: false, reason: `Path traversal outside workspace root blocked: ${rawPath}` };
  }

  // Symlink escape detection
  const realRoot = existsSync(absRoot) ? realpathSync(absRoot) : absRoot;
  if (existsSync(absTarget)) {
    const stat = lstatSync(absTarget);
    const realTarget = realpathSync(absTarget);
    if (!isInsideRoot(realRoot, realTarget)) {
      return {
        allowed: false,
        reason: `Symlink escape outside workspace blocked (${stat.isSymbolicLink() ? 'symlink' : 'ancestor'}): ${rawPath}`,
      };
    }
  } else {
    const existingAncestor = findDeepestExisting(absTarget);
    if (existsSync(existingAncestor)) {
      const realAncestor = realpathSync(existingAncestor);
      if (!isInsideRoot(realRoot, realAncestor)) {
        return {
          allowed: false,
          reason: `Symlink ancestor escape outside workspace blocked: ${rawPath}`,
        };
      }
    }
  }

  const relPosix = toPosix(path.relative(absRoot, absTarget)) || '.';

  for (const sensitive of SENSITIVE_FILE_PATTERNS) {
    if (sensitive.test(relPosix)) {
      return { allowed: false, reason: `Access to sensitive credential file blocked: ${relPosix}` };
    }
  }

  const requiredPrefix = operation === 'write' ? 'write:' : 'read:';
  const globs = fsPermissions
    .filter((rule) => rule.startsWith(requiredPrefix))
    .map((rule) => normalizeGlob(rule.slice(requiredPrefix.length), absRoot));

  if (globs.length === 0) {
    return {
      allowed: false,
      reason: `Plugin manifest does not grant ${operation} filesystem permission`,
    };
  }

  const matched = globs.some((glob) => {
    if (glob === '**' || glob === '*' || glob === '.' || glob === './**') {
      return true;
    }
    const isMatch = picomatch(glob, { dot: false });
    if (relPosix === '.') {
      return operation === 'list' && (glob === '**' || glob === '*' || glob === '.');
    }
    if (isMatch(relPosix)) return true;
    if (operation === 'list') {
      return isMatch(`${relPosix}/__dir_probe__`) || glob.startsWith(`${relPosix}/`);
    }
    return false;
  });

  if (!matched) {
    return {
      allowed: false,
      reason: `Filesystem ${operation} denied for '${relPosix}' (not matched by manifest rules)`,
    };
  }

  return { allowed: true, resolvedPath: absTarget, relativePosix: relPosix };
}

export function tokenizeCommand(commandLine: string): { ok: true; tokens: string[] } | { ok: false; reason: string } {
  if (!commandLine || commandLine.trim() === '') {
    return { ok: false, reason: 'Empty shell command' };
  }
  if (/[\0\r\n]/.test(commandLine)) {
    return { ok: false, reason: 'Newlines or null bytes are forbidden in shell commands' };
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i]!;
    const next = commandLine[i + 1];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"' && commandLine[i - 1] !== '\\') {
        quote = null;
      } else if (ch === '`' || (ch === '$' && next === '(')) {
        return { ok: false, reason: 'Command substitution inside quotes is forbidden' };
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }

    if (ch === ';' || ch === '|' || ch === '&' || ch === '`' || ch === '>' || ch === '<' || (ch === '$' && next === '(')) {
      return { ok: false, reason: `Shell metacharacter '${ch}' is forbidden` };
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += ch;
  }

  if (quote !== null) {
    return { ok: false, reason: 'Unterminated quote in shell command' };
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  if (tokens.length === 0) {
    return { ok: false, reason: 'Empty shell command' };
  }

  return { ok: true, tokens };
}

export function validateShellCommand(
  commandLine: string,
  shellPermissions: string[],
  role: UserRole
): { allowed: true; program: string; args: string[] } | { allowed: false; reason: string } {
  if (role === 'viewer') {
    return { allowed: false, reason: "Role 'viewer' cannot execute shell commands" };
  }

  for (const pattern of DESTRUCTIVE_SHELL_PATTERNS) {
    if (pattern.test(commandLine)) {
      return { allowed: false, reason: 'Destructive or secret-exfiltrating shell pattern blocked' };
    }
  }

  const parsed = tokenizeCommand(commandLine);
  if (!parsed.ok) {
    return { allowed: false, reason: parsed.reason };
  }

  const tokens = parsed.tokens;
  const program = tokens[0]!;

  // Check for env var references in arguments ($GROQ_API_KEY etc.)
  for (const tok of tokens) {
    if (/\$[A-Za-z_][A-Za-z0-9_]*|%[A-Za-z_][A-Za-z0-9_]*%/.test(tok)) {
      return { allowed: false, reason: 'Environment variable expansion in shell arguments is blocked' };
    }
    if (/(?:^|\/)\.env(?:\.(?!example$|sample$|template$).+)?$/i.test(tok)) {
      return { allowed: false, reason: 'Accessing .env files via shell is blocked' };
    }
  }

  const allowedEntries = shellPermissions
    .filter((rule) => rule.startsWith('allow:'))
    .flatMap((rule) =>
      rule
        .slice('allow:'.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );

  if (allowedEntries.length === 0) {
    return { allowed: false, reason: 'Plugin manifest has no shell allowlist entries' };
  }

  const matched = allowedEntries.some((entry) => {
    const allowedTokens = entry.split(/\s+/).filter(Boolean);
    if (allowedTokens.length === 0 || tokens.length < allowedTokens.length) {
      return false;
    }
    for (let i = 0; i < allowedTokens.length; i += 1) {
      if (tokens[i] !== allowedTokens[i]) {
        return false;
      }
    }
    if (program === 'git') {
      for (const arg of tokens.slice(1)) {
        const flagName = arg.split('=')[0] ?? arg;
        if (DANGEROUS_GIT_FLAGS.has(flagName)) {
          return false;
        }
      }
    }
    return true;
  });

  if (!matched) {
    return {
      allowed: false,
      reason: `Shell command '${tokens.join(' ')}' is not permitted by manifest allowlist`,
    };
  }

  return {
    allowed: true,
    program,
    args: tokens.slice(1),
  };
}

export function validateNetworkAccess(
  rawUrl: string,
  networkPermissions: string[],
  role: UserRole
): { allowed: true; url: URL } | { allowed: false; reason: string } {
  if (role === 'viewer') {
    return { allowed: false, reason: "Role 'viewer' cannot initiate outbound network requests" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: `Invalid URL: ${rawUrl}` };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    return { allowed: false, reason: 'Cloud metadata SSRF target blocked' };
  }

  const denies = networkPermissions
    .filter((r) => r.startsWith('deny:'))
    .map((r) => r.slice('deny:'.length).trim().toLowerCase());
  const allows = networkPermissions
    .filter((r) => r.startsWith('allow:'))
    .map((r) => r.slice('allow:'.length).trim().toLowerCase());

  if (allows.includes(host) || allows.includes('*')) {
    return { allowed: true, url: parsed };
  }

  if (denies.includes('*') || denies.includes(host) || allows.length === 0) {
    return { allowed: false, reason: `Network access to '${host}' denied by plugin manifest` };
  }

  return { allowed: false, reason: `Network access to '${host}' is not in manifest allowlist` };
}

export class PolicyInterceptor {
  private readonly workspaceRoot: string;
  readonly dockerFallback: boolean;

  constructor(workspaceRoot: string, options?: { dockerFallback?: boolean }) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.dockerFallback = options?.dockerFallback ?? false;
  }

  evaluate(request: PolicyCheckRequest): PolicyDecision {
    const { actor, riskLevel, permissions, args, toolName, hints } = request;

    if (actor.role === 'viewer' && riskLevel === 'high') {
      return {
        allowed: false,
        requiresApproval: false,
        reason: `Role 'viewer' cannot execute high-risk tool '${toolName}'`,
      };
    }

    const readPaths = [...(hints?.readPaths ?? [])];
    const writePaths = [...(hints?.writePaths ?? [])];
    const listPaths = [...(hints?.listPaths ?? [])];
    const shellCommands = [...(hints?.shellCommands ?? [])];
    const networkUrls = [...(hints?.networkUrls ?? [])];

    // Also infer from common argument names when explicit hints aren't supplied
    if (!hints) {
      const pathArg = typeof args.path === 'string' ? args.path : typeof args.filePath === 'string' ? args.filePath : undefined;
      if (pathArg) {
        if (toolName.includes('write') || toolName.includes('edit') || toolName.includes('delete')) {
          writePaths.push(pathArg);
        } else if (toolName.includes('list') || toolName.includes('dir')) {
          listPaths.push(pathArg);
        } else {
          readPaths.push(pathArg);
        }
      }
      if (typeof args.directory === 'string' && args.directory.trim()) {
        listPaths.push(args.directory.trim());
      }
      if (typeof args.command === 'string') {
        shellCommands.push(args.command);
      }
      if (typeof args.url === 'string') {
        networkUrls.push(args.url);
      }
    }

    const effectiveRoot = request.workspaceRoot ? path.resolve(request.workspaceRoot) : this.workspaceRoot;

    for (const p of readPaths) {
      const res = validateFilesystemAccess(p, 'read', effectiveRoot, permissions.filesystem, actor.role);
      if (!res.allowed) return { allowed: false, requiresApproval: false, reason: res.reason };
    }

    for (const p of listPaths) {
      const res = validateFilesystemAccess(p, 'list', effectiveRoot, permissions.filesystem, actor.role);
      if (!res.allowed) return { allowed: false, requiresApproval: false, reason: res.reason };
    }

    for (const p of writePaths) {
      const res = validateFilesystemAccess(p, 'write', effectiveRoot, permissions.filesystem, actor.role);
      if (!res.allowed) return { allowed: false, requiresApproval: false, reason: res.reason };
    }

    for (const cmd of shellCommands) {
      const res = validateShellCommand(cmd, permissions.shell, actor.role);
      if (!res.allowed) return { allowed: false, requiresApproval: false, reason: res.reason };
    }

    for (const url of networkUrls) {
      const res = validateNetworkAccess(url, permissions.network, actor.role);
      if (!res.allowed) return { allowed: false, requiresApproval: false, reason: res.reason };
    }

    if (riskLevel === 'high') {
      const hasShellPerm = permissions.shell.length > 0 || shellCommands.length > 0;
      const reason =
        this.dockerFallback && hasShellPerm
          ? `Docker unavailable (LocalExecutor fallback): high-risk shell tool '${toolName}' refused unless explicitly approved`
          : `Tool '${toolName}' is marked high-risk and requires explicit user/admin approval`;
      return {
        allowed: true,
        requiresApproval: true,
        reason,
      };
    }

    if (this.dockerFallback && (shellCommands.length > 0 || permissions.shell.length > 0 && toolName.includes('test'))) {
      return {
        allowed: true,
        requiresApproval: true,
        reason: `Docker unavailable (LocalExecutor fallback): shell execution for '${toolName}' requires explicit approval`,
      };
    }

    return { allowed: true, requiresApproval: false };
  }

  getWorkspaceRoot(): string {
    return this.workspaceRoot;
  }

  checkPath(
    rawPath: string,
    operation: 'read' | 'write' | 'list',
    permissions: PermissionManifest,
    role: UserRole,
    workspaceRootOverride?: string
  ) {
    const effectiveRoot = workspaceRootOverride ? path.resolve(workspaceRootOverride) : this.workspaceRoot;
    return validateFilesystemAccess(rawPath, operation, effectiveRoot, permissions.filesystem, role);
  }

  checkShell(commandLine: string, permissions: PermissionManifest, role: UserRole) {
    return validateShellCommand(commandLine, permissions.shell, role);
  }
}
