import type { PluginContext } from '../../packages/core/src/index.js';

const DEFAULT_MAX_READ_CHARS = 12_000;
const DEFAULT_MAX_DIR_ENTRIES = 100;
const DEFAULT_MAX_SEARCH_MATCHES = 50;
const IGNORED_SEARCH_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage']);

export function activate(ctx: PluginContext): void {
  ctx.registerTool({
    name: 'read_file',
    description:
      'Read a UTF-8 file inside the sandboxed workspace (supports optional 1-based startLine and endLine range)',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative path to read' },
        startLine: { type: 'integer', description: 'Optional 1-based start line' },
        endLine: { type: 'integer', description: 'Optional 1-based inclusive end line' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const relPath = String(args.path ?? '');
      const fullContent = ctx.fs.readFile(relPath, execCtx.actor.role, execCtx.workspaceRoot);
      const lines = fullContent.split(/\r?\n/);
      const totalLines = lines.length;

      const rawStart =
        typeof args.startLine === 'number' && Number.isFinite(args.startLine)
          ? Math.max(1, Math.floor(args.startLine))
          : 1;
      const rawEnd =
        typeof args.endLine === 'number' && Number.isFinite(args.endLine)
          ? Math.min(totalLines, Math.max(rawStart, Math.floor(args.endLine)))
          : totalLines;

      let sliceText = lines.slice(rawStart - 1, rawEnd).join('\n');
      let truncated = false;
      if (sliceText.length > DEFAULT_MAX_READ_CHARS) {
        sliceText = `${sliceText.slice(0, DEFAULT_MAX_READ_CHARS)}\n... [truncated; pass startLine/endLine to inspect more]`;
        truncated = true;
      }

      return {
        path: relPath,
        content: sliceText,
        startLine: rawStart,
        endLine: rawEnd,
        totalLines,
        truncated,
      };
    },
  });

  ctx.registerTool({
    name: 'list_dir',
    description: 'List files and subdirectories in a workspace directory (capped to avoid token overflow)',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative directory path (defaults to ".")' },
        maxEntries: { type: 'integer', description: 'Maximum entries to return (default 100)' },
      },
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const relPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.';
      const cap =
        typeof args.maxEntries === 'number' && Number.isFinite(args.maxEntries)
          ? Math.min(Math.max(1, Math.floor(args.maxEntries)), 250)
          : DEFAULT_MAX_DIR_ENTRIES;
      const allEntries = ctx.fs
        .listDir(relPath, execCtx.actor.role, execCtx.workspaceRoot)
        .sort((a, b) => {
          if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
      const entries = allEntries.slice(0, cap);
      return {
        path: relPath,
        entries,
        totalEntries: allEntries.length,
        truncated: allEntries.length > cap,
      };
    },
  });

  ctx.registerTool({
    name: 'search_files',
    description: 'Search text across files under a workspace directory (returns matching file paths and line numbers)',
    riskLevel: 'low',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Substring or pattern to search for' },
        directory: { type: 'string', description: 'Workspace-relative directory to search (defaults to ".")' },
        caseSensitive: { type: 'boolean', description: 'Case-sensitive match (default false)' },
        maxMatches: { type: 'integer', description: 'Max matching lines returned (default 50, max 100)' },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
    execute: async (args, execCtx) => {
      const pattern = String(args.pattern ?? '').trim();
      if (!pattern) {
        throw new Error('search_files requires a non-empty pattern');
      }
      const directory =
        typeof args.directory === 'string' && args.directory.trim() ? args.directory.trim() : '.';
      const caseSensitive = args.caseSensitive === true;
      const cap =
        typeof args.maxMatches === 'number' && Number.isFinite(args.maxMatches)
          ? Math.min(Math.max(1, Math.floor(args.maxMatches)), 100)
          : DEFAULT_MAX_SEARCH_MATCHES;

      const needle = caseSensitive ? pattern : pattern.toLowerCase();
      const matches: Array<{ path: string; line: number; text: string }> = [];
      let truncated = false;
      let filesScanned = 0;

      const walk = (dirRel: string, depth: number): void => {
        if (matches.length >= cap || depth > 6) return;
        const entries = ctx.fs.listDir(dirRel, execCtx.actor.role, execCtx.workspaceRoot);
        for (const entry of entries) {
          if (matches.length >= cap) {
            truncated = true;
            break;
          }
          if (IGNORED_SEARCH_DIRS.has(entry.name)) continue;
          const childRel = dirRel === '.' ? entry.name : `${dirRel.replace(/\/+$/, '')}/${entry.name}`;
          if (entry.type === 'dir') {
            walk(childRel, depth + 1);
            continue;
          }
          let content: string;
          try {
            content = ctx.fs.readFile(childRel, execCtx.actor.role, execCtx.workspaceRoot);
          } catch {
            // Skip unreadable or policy-filtered sensitive files without aborting the search
            continue;
          }
          filesScanned += 1;
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length; i += 1) {
            const lineText = lines[i] ?? '';
            const hay = caseSensitive ? lineText : lineText.toLowerCase();
            if (hay.includes(needle)) {
              matches.push({
                path: childRel,
                line: i + 1,
                text: lineText.trim().slice(0, 240),
              });
              if (matches.length >= cap) {
                truncated = true;
                break;
              }
            }
          }
        }
      };

      walk(directory, 0);
      return { directory, pattern, filesScanned, matches, truncated };
    },
  });

  ctx.registerTool({
    name: 'write_file',
    description:
      'Write UTF-8 content to a file inside the workspace, creating parent folders automatically (requires approval)',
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

  ctx.logger.info('Activated fs-tools (read_file, list_dir, search_files, write_file [high-risk])');
}
