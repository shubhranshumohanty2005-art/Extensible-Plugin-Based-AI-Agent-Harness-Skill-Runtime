import type { PluginContext } from '../../packages/core/src/index.js';

export function activate(ctx: PluginContext): void {
  ctx.registerTool({
    name: 'read_file',
    description: 'Read a UTF-8 file inside the sandboxed workspace',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to read' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const relPath = String(args.path ?? '');
      const content = ctx.fs.readFile(relPath, execCtx.actor.role, execCtx.workspaceRoot);
      return { path: relPath, content };
    },
  });

  ctx.registerTool({
    name: 'list_dir',
    description: 'List files and subdirectories in a workspace directory',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative directory path (defaults to ".")' },
      },
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const relPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.';
      const entries = ctx.fs.listDir(relPath, execCtx.actor.role, execCtx.workspaceRoot);
      return { path: relPath, entries };
    },
  });

  ctx.registerTool({
    name: 'write_file',
    description: 'Write UTF-8 content to a file inside the workspace (requires approval)',
    riskLevel: 'high',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to write' },
        content: { type: 'string', description: 'UTF-8 file content' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const relPath = String(args.path ?? '');
      const content = String(args.content ?? '');
      ctx.fs.writeFile(relPath, content, execCtx.actor.role, execCtx.workspaceRoot);
      return { path: relPath, bytesWritten: Buffer.byteLength(content, 'utf8') };
    },
  });

  ctx.logger.info('Activated fs-tools (read_file, list_dir, write_file [high-risk])');
}
