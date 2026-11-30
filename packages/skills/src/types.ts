import type { PermissionManifest } from '@agent-harness/sandbox';

export interface SkillMetadata {
  name: string;
  description: string;
  triggers: string[];
  tools: string[];
  permissions: PermissionManifest;
  idleEvictSteps: number;
  dirPath: string;
  skillMdPath: string;
  schemaPath?: string;
  scriptsDir?: string;
  metaTokens: number;
  bodyTokens: number;
}

export interface SkillMatch {
  skill: SkillMetadata;
  score: number;
  matchedTriggers: string[];
  bm25Score?: number;
  semanticScore?: number;
  mode?: 'bm25' | 'hybrid';
}

export interface HydratedSkill {
  metadata: SkillMetadata;
  body: string;
  hydratedAtStep: number;
  lastUsedStep: number;
}

export interface HydrationReport {
  newlyHydrated: HydratedSkill[];
  alreadyHydrated: string[];
  activeSkills: string[];
  indexTokens: number;
  activeBodyTokens: number;
  totalCatalogBodyTokens: number;
  tokensSaved: number;
}

export interface EvictionEvent {
  name: string;
  reason: 'idle' | 'subtask_complete' | 'manual';
  tokensFreed: number;
}

export interface SkillMatchingWeights {
  bm25Weight: number;
  triggerWeight: number;
  semanticWeight: number;
  minScore: number;
}

export interface SkillEmbeddingProvider {
  readonly model: string;
  isConfigured?(): boolean;
  embed(texts: string[], inputType?: 'query' | 'passage'): Promise<number[][]>;
}
