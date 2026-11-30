import type { PluginContext } from '../../packages/core/src/index.js';

function sanitizeGitRef(ref: string): string {
  if (!/^[a-zA-Z0-9._/~^-]+$/.test(ref)) {
    throw new Error(`Invalid git ref format: ${ref}`);
  }
  return ref;
}

export function activate(ctx: PluginContext): void {
  ctx.registerTool({
    name: 'git_status',
    description: 'Show working tree status (read-only)',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        short: { type: 'boolean', description: 'Return short-format output' },
      },
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const cmd = args.short === true ? 'git status --short' : 'git status';
      return ctx.shell.run(cmd, execCtx.actor.role, execCtx.workspaceRoot);
    },
  });

  ctx.registerTool({
    name: 'git_log',
    description: 'Show recent commit history (read-only)',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Max number of commits (default 10)' },
      },
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const rawLimit = typeof args.limit === 'number' ? args.limit : 10;
      const limit = Math.min(Math.max(Math.floor(rawLimit), 1), 50);
      return ctx.shell.run(`git log -n ${limit} --oneline`, execCtx.actor.role, execCtx.workspaceRoot);
    },
  });

  ctx.registerTool({
    name: 'git_diff',
    description: 'Show unstaged or ref-based git diff (read-only)',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Optional branch, commit ref, or pathspec' },
        stat: { type: 'boolean', description: 'Only show diffstat summary' },
      },
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const parts = ['git', 'diff'];
      if (args.stat === true) parts.push('--stat');
      if (typeof args.target === 'string' && args.target.trim().length > 0) {
        parts.push(sanitizeGitRef(args.target.trim()));
      }
      return ctx.shell.run(parts.join(' '), execCtx.actor.role, execCtx.workspaceRoot);
    },
  });

  ctx.logger.info('Activated git-auditor tools (git_status, git_log, git_diff)');
}
