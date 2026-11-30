import { z } from 'zod';
import type { UserRole } from '@agent-harness/store';

export const PermissionManifestSchema = z.object({
  filesystem: z.array(z.string()).default([]),
  network: z.array(z.string()).default([]),
  shell: z.array(z.string()).default([]),
});

export type PermissionManifest = z.infer<typeof PermissionManifestSchema>;

export type ToolRiskLevel = 'low' | 'high';

export type PolicyActionType = 'filesystem_read' | 'filesystem_write' | 'filesystem_list' | 'shell' | 'network';

export interface PolicyCheckRequest {
  toolName: string;
  pluginName: string;
  riskLevel: ToolRiskLevel;
  actor: { uid: string; role: UserRole };
  permissions: PermissionManifest;
  args: Record<string, unknown>;
  /** Per-session workspace root overriding the interceptor's default root */
  workspaceRoot?: string;
  /** Optional explicit hints if a tool uses non-standard arg names */
  hints?: {
    readPaths?: string[];
    writePaths?: string[];
    listPaths?: string[];
    shellCommands?: string[];
    networkUrls?: string[];
  };
}

export type PolicyDecision =
  | { allowed: true; requiresApproval: false }
  | { allowed: true; requiresApproval: true; reason: string }
  | { allowed: false; requiresApproval: false; reason: string };

export interface ShellExecOptions {
  cwd: string;
  timeoutMs?: number;
  maxBufferBytes?: number;
  signal?: AbortSignal;
}

export interface ShellExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  truncated?: boolean;
  timedOut?: boolean;
  containerId?: string;
}

export interface Executor {
  readonly kind: 'local' | 'docker';
  executeShell(command: string, args: string[], options: ShellExecOptions): Promise<ShellExecResult>;
  cleanupAll?(): Promise<void>;
}
