import type { PluginContext } from '../../packages/core/src/index.js';

export function activate(ctx: PluginContext): void {
  ctx.registerTool({
    name: 'run_container_tests',
    description: 'Run tests inside the isolated container sandbox (node --test <path>)',
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Workspace-relative test file or directory for node --test (optional)',
        },
      },
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const target = typeof args.target === 'string' && args.target.trim() ? args.target.trim() : '';
      if (target) {
        if (!/^[a-zA-Z0-9._/-]+$/.test(target)) {
          throw new Error(`Invalid test target path: ${target}`);
        }
        // Ensure target path stays within workspace and is read-permitted
        ctx.fs.readFile(target, execCtx.actor.role, execCtx.workspaceRoot);
      }
      const cmd = target ? `node --test ${target}` : 'node --test';
      return ctx.shell.run(cmd, execCtx.actor.role, execCtx.workspaceRoot);
    },
  });

  ctx.logger.info('Activated test-runner-plugin (run_container_tests [sandboxed])');
}
