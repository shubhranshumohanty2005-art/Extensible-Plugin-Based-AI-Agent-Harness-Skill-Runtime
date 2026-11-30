import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { cosineSimilarity, SkillEmbeddingCache } from './embeddings.js';
import { parseSkillMarkdown } from './parser.js';
import type {
  EvictionEvent,
  HydratedSkill,
  HydrationReport,
  SkillEmbeddingProvider,
  SkillMatch,
  SkillMatchingWeights,
  SkillMetadata,
} from './types.js';

const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_/-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export const DEFAULT_MATCHING_WEIGHTS: SkillMatchingWeights = {
  bm25Weight: 0.45,
  triggerWeight: 0.25,
  semanticWeight: 0.30,
  minScore: 0.20,
};

export class SkillIndex {
  private readonly skills = new Map<string, SkillMetadata>();

  loadFromDirectory(skillsDir: string): SkillMetadata[] {
    this.skills.clear();
    if (!existsSync(skillsDir)) {
      return [];
    }

    const entries = readdirSync(skillsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.join(skillsDir, entry.name);
      const skillMdPath = path.join(dirPath, 'SKILL.md');
      if (!existsSync(skillMdPath)) continue;

      const raw = readFileSync(skillMdPath, 'utf8');
      const parsed = parseSkillMarkdown(raw, skillMdPath);
      const schemaCandidate = path.join(dirPath, 'schema.json');
      const scriptsCandidate = path.join(dirPath, 'scripts');

      // Startup indexes ONLY lightweight metadata (~30 tokens per skill) — full body is NOT retained in RAM
      const meta: SkillMetadata = {
        name: parsed.frontmatter.name,
        description: parsed.frontmatter.description,
        triggers: parsed.frontmatter.triggers,
        tools: parsed.frontmatter.tools,
        permissions: parsed.frontmatter.permissions,
        idleEvictSteps: parsed.frontmatter.idleEvictSteps,
        dirPath,
        skillMdPath,
        schemaPath: existsSync(schemaCandidate) ? schemaCandidate : undefined,
        scriptsDir:
          existsSync(scriptsCandidate) && statSync(scriptsCandidate).isDirectory()
            ? scriptsCandidate
            : undefined,
        metaTokens: parsed.metaTokens,
        bodyTokens: parsed.bodyTokens,
      };
      this.skills.set(meta.name, meta);
    }

    return this.listMetadata();
  }

  registerMetadata(meta: SkillMetadata): void {
    this.skills.set(meta.name, meta);
  }

  listMetadata(): SkillMetadata[] {
    return Array.from(this.skills.values());
  }

  getMetadata(name: string): SkillMetadata | undefined {
    return this.skills.get(name);
  }

  renderCompactIndex(): string {
    const all = this.listMetadata();
    if (all.length === 0) return '';
    return all.map((s) => `- ${s.name}: ${s.description}`).join('\n');
  }

  getIndexTokens(): number {
    let sum = 0;
    for (const s of this.skills.values()) sum += s.metaTokens;
    return sum;
  }

  getTotalCatalogBodyTokens(): number {
    let sum = 0;
    for (const s of this.skills.values()) sum += s.bodyTokens;
    return sum;
  }
}

interface LexicalEvaluation {
  skill: SkillMetadata;
  bm25Raw: number;
  bm25Norm: number;
  triggerNorm: number;
  matchedTriggers: string[];
  rawScore: number;
}

export class SkillMatcher {
  private readonly embeddingProvider?: SkillEmbeddingProvider;
  private readonly cache: SkillEmbeddingCache;
  private readonly weights: SkillMatchingWeights;
  private warnedFallback = false;

  constructor(
    embeddingProvider?: SkillEmbeddingProvider,
    options?: { cachePath?: string; weights?: Partial<SkillMatchingWeights> }
  ) {
    this.embeddingProvider = embeddingProvider;
    this.cache = new SkillEmbeddingCache(options?.cachePath);
    this.weights = { ...DEFAULT_MATCHING_WEIGHTS, ...options?.weights };
  }

  hasEmbeddingsEnabled(): boolean {
    if (!this.embeddingProvider) return false;
    return this.embeddingProvider.isConfigured ? this.embeddingProvider.isConfigured() : true;
  }

  private evaluateLexical(query: string, skills: SkillMetadata[]): LexicalEvaluation[] {
    const queryLower = query.toLowerCase();
    const queryTokens = tokenize(query);

    const docs = skills.map((skill) => {
      const text = `${skill.name} ${skill.description} ${skill.triggers.join(' ')}`;
      const tokens = tokenize(text);
      const tf = new Map<string, number>();
      for (const t of tokens) {
        tf.set(t, (tf.get(t) ?? 0) + 1);
      }
      return { skill, tokens, tf };
    });

    const N = docs.length;
    const avgDl = docs.reduce((acc, d) => acc + d.tokens.length, 0) / Math.max(N, 1);
    const df = new Map<string, number>();
    for (const doc of docs) {
      const seen = new Set(doc.tokens);
      for (const t of seen) {
        df.set(t, (df.get(t) ?? 0) + 1);
      }
    }

    const k1 = 1.5;
    const b = 0.75;

    return docs.map((doc) => {
      let bm25Raw = 0;
      const dl = Math.max(doc.tokens.length, 1);

      for (const term of queryTokens) {
        const freq = doc.tf.get(term) ?? 0;
        if (freq === 0) continue;
        const docFreq = df.get(term) ?? 0;
        const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
        const num = freq * (k1 + 1);
        const den = freq + k1 * (1 - b + (b * dl) / Math.max(avgDl, 1));
        bm25Raw += idf * (num / den);
      }

      const matchedTriggers: string[] = [];
      for (const trig of doc.skill.triggers) {
        const trigLower = trig.toLowerCase().trim();
        if (trigLower && queryLower.includes(trigLower)) {
          matchedTriggers.push(trig);
        }
      }

      const nameHit = queryLower.includes(doc.skill.name.toLowerCase());
      const rawScore = bm25Raw + matchedTriggers.length * 3.0 + (nameHit ? 2.5 : 0);
      const bm25Norm = bm25Raw > 0 ? bm25Raw / (bm25Raw + 2.0) : 0;
      const triggerNorm = Math.min(1, matchedTriggers.length * 0.6 + (nameHit ? 0.5 : 0));

      return {
        skill: doc.skill,
        bm25Raw,
        bm25Norm,
        triggerNorm,
        matchedTriggers,
        rawScore,
      };
    });
  }

  match(
    query: string,
    index: SkillIndex,
    options?: { limit?: number; minScore?: number }
  ): SkillMatch[] {
    const skills = index.listMetadata();
    if (skills.length === 0 || !query.trim()) return [];
    if (tokenize(query).length === 0) return [];

    const minScore = options?.minScore ?? 0.5;
    const limit = options?.limit ?? 2;

    const evaluated = this.evaluateLexical(query, skills);
    const results: SkillMatch[] = [];

    for (const item of evaluated) {
      if (item.rawScore >= minScore) {
        results.push({
          skill: item.skill,
          score: item.rawScore,
          matchedTriggers: item.matchedTriggers,
          bm25Score: item.bm25Norm,
          mode: 'bm25',
        });
      }
    }

    results.sort((a, bMatch) => bMatch.score - a.score);
    return results.slice(0, limit);
  }

  async matchHybridDetailed(
    query: string,
    index: SkillIndex,
    options?: { limit?: number; minScore?: number; weights?: Partial<SkillMatchingWeights> }
  ): Promise<{ matches: SkillMatch[]; mode: 'hybrid' | 'bm25'; fallbackReason?: string }> {
    const skills = index.listMetadata();
    if (skills.length === 0 || !query.trim()) {
      return { matches: [], mode: 'bm25' };
    }

    const w: SkillMatchingWeights = { ...this.weights, ...options?.weights };
    const limit = options?.limit ?? 2;
    const minScore = options?.minScore ?? w.minScore;
    const lexical = this.evaluateLexical(query, skills);

    let semanticVectors: Map<string, number[]> | null = null;
    let queryVector: number[] | null = null;
    let fallbackReason: string | undefined;

    if (this.hasEmbeddingsEnabled() && this.embeddingProvider) {
      try {
        const skillItems = skills.map((s) => ({
          id: s.name,
          content: `${s.name}: ${s.description}. Triggers: ${s.triggers.join(', ')}`,
        }));
        const [skillVecs, qVecs] = await Promise.all([
          this.cache.resolveMany(skillItems, this.embeddingProvider),
          this.embeddingProvider.embed([query], 'query'),
        ]);
        if (qVecs[0]) {
          semanticVectors = skillVecs;
          queryVector = qVecs[0];
        }
      } catch (err) {
        fallbackReason = err instanceof Error ? err.message : String(err);
        if (!this.warnedFallback) {
          this.warnedFallback = true;
          console.warn(`[skills] Embedding lookup failed, falling back to BM25-only: ${fallbackReason}`);
        }
      }
    } else {
      fallbackReason = 'No embedding provider configured';
    }

    const useHybrid = Boolean(semanticVectors && queryVector);
    const lexicalWeightSum = Math.max(w.bm25Weight + w.triggerWeight, 0.01);

    const results: SkillMatch[] = [];
    for (const item of lexical) {
      let finalScore: number;
      let semanticScore: number | undefined;

      if (useHybrid && semanticVectors && queryVector) {
        const sVec = semanticVectors.get(item.skill.name);
        semanticScore = sVec ? Math.max(0, cosineSimilarity(queryVector, sVec)) : 0;
        finalScore =
          w.bm25Weight * item.bm25Norm +
          w.triggerWeight * item.triggerNorm +
          w.semanticWeight * semanticScore;
      } else {
        finalScore = (w.bm25Weight * item.bm25Norm + w.triggerWeight * item.triggerNorm) / lexicalWeightSum;
      }

      if (finalScore >= minScore) {
        results.push({
          skill: item.skill,
          score: finalScore,
          matchedTriggers: item.matchedTriggers,
          bm25Score: item.bm25Norm,
          semanticScore,
          mode: useHybrid ? 'hybrid' : 'bm25',
        });
      }
    }

    results.sort((a, bMatch) => bMatch.score - a.score);
    return {
      matches: results.slice(0, limit),
      mode: useHybrid ? 'hybrid' : 'bm25',
      ...(useHybrid ? {} : { fallbackReason }),
    };
  }

  async matchAsync(
    query: string,
    index: SkillIndex,
    options?: { limit?: number; minScore?: number; weights?: Partial<SkillMatchingWeights> }
  ): Promise<SkillMatch[]> {
    const res = await this.matchHybridDetailed(query, index, options);
    return res.matches;
  }
}

export class SkillManager {
  readonly index: SkillIndex;
  readonly matcher: SkillMatcher;
  private readonly hydrated = new Map<string, HydratedSkill>();
  private readonly overrideBodies = new Map<string, string>();

  constructor(index?: SkillIndex, matcher?: SkillMatcher) {
    this.index = index ?? new SkillIndex();
    this.matcher = matcher ?? new SkillMatcher();
  }

  registerInlineSkill(rawMarkdown: string, dirPath = '<inline>'): SkillMetadata {
    const parsed = parseSkillMarkdown(rawMarkdown, dirPath);
    const meta: SkillMetadata = {
      name: parsed.frontmatter.name,
      description: parsed.frontmatter.description,
      triggers: parsed.frontmatter.triggers,
      tools: parsed.frontmatter.tools,
      permissions: parsed.frontmatter.permissions,
      idleEvictSteps: parsed.frontmatter.idleEvictSteps,
      dirPath,
      skillMdPath: `${dirPath}/SKILL.md`,
      metaTokens: parsed.metaTokens,
      bodyTokens: parsed.bodyTokens,
    };
    this.index.registerMetadata(meta);
    this.overrideBodies.set(meta.name, parsed.body);
    return meta;
  }

  hydrate(names: string[], currentStep: number): HydrationReport {
    const newlyHydrated: HydratedSkill[] = [];
    const alreadyHydrated: string[] = [];

    for (const name of names) {
      const existing = this.hydrated.get(name);
      if (existing) {
        existing.lastUsedStep = currentStep;
        alreadyHydrated.push(name);
        continue;
      }

      const meta = this.index.getMetadata(name);
      if (!meta) continue;

      let body = this.overrideBodies.get(name);
      if (body === undefined) {
        const raw = readFileSync(meta.skillMdPath, 'utf8');
        body = parseSkillMarkdown(raw, meta.skillMdPath).body;
      }

      const entry: HydratedSkill = {
        metadata: meta,
        body,
        hydratedAtStep: currentStep,
        lastUsedStep: currentStep,
      };
      this.hydrated.set(name, entry);
      newlyHydrated.push(entry);
    }

    return {
      newlyHydrated,
      alreadyHydrated,
      activeSkills: this.getActiveSkillNames(),
      ...this.computeTokenStats(),
    };
  }

  matchAndHydrate(
    prompt: string,
    currentStep: number,
    options?: { limit?: number; minScore?: number }
  ): { matches: SkillMatch[]; report: HydrationReport } {
    const matches = this.matcher.match(prompt, this.index, options);
    const report = this.hydrate(
      matches.map((m) => m.skill.name),
      currentStep
    );
    return { matches, report };
  }

  async matchAndHydrateAsync(
    prompt: string,
    currentStep: number,
    options?: { limit?: number; minScore?: number; weights?: Partial<SkillMatchingWeights> }
  ): Promise<{ matches: SkillMatch[]; report: HydrationReport; mode: 'hybrid' | 'bm25' }> {
    const { matches, mode } = await this.matcher.matchHybridDetailed(prompt, this.index, options);
    const report = this.hydrate(
      matches.map((m) => m.skill.name),
      currentStep
    );
    return { matches, report, mode };
  }

  markToolUsed(toolName: string, currentStep: number): void {
    for (const entry of this.hydrated.values()) {
      if (entry.metadata.tools.includes(toolName)) {
        entry.lastUsedStep = currentStep;
      }
    }
  }

  evictIdle(currentStep: number): EvictionEvent[] {
    const events: EvictionEvent[] = [];
    for (const [name, entry] of this.hydrated.entries()) {
      if (currentStep - entry.lastUsedStep >= entry.metadata.idleEvictSteps) {
        this.hydrated.delete(name);
        events.push({
          name,
          reason: 'idle',
          tokensFreed: entry.metadata.bodyTokens,
        });
      }
    }
    return events;
  }

  evictAll(reason: 'subtask_complete' | 'manual' = 'subtask_complete'): EvictionEvent[] {
    const events: EvictionEvent[] = [];
    for (const [name, entry] of this.hydrated.entries()) {
      events.push({
        name,
        reason,
        tokensFreed: entry.metadata.bodyTokens,
      });
    }
    this.hydrated.clear();
    return events;
  }

  getActiveSkillNames(): string[] {
    return Array.from(this.hydrated.keys());
  }

  getHydratedSkills(): HydratedSkill[] {
    return Array.from(this.hydrated.values());
  }

  getActiveTools(): string[] {
    const tools = new Set<string>();
    for (const entry of this.hydrated.values()) {
      for (const t of entry.metadata.tools) {
        tools.add(t);
      }
    }
    return Array.from(tools);
  }

  computeTokenStats(): {
    indexTokens: number;
    activeBodyTokens: number;
    totalCatalogBodyTokens: number;
    tokensSaved: number;
  } {
    const indexTokens = this.index.getIndexTokens();
    const totalCatalogBodyTokens = this.index.getTotalCatalogBodyTokens();
    let activeBodyTokens = 0;
    for (const entry of this.hydrated.values()) {
      activeBodyTokens += entry.metadata.bodyTokens;
    }
    const tokensSaved = Math.max(0, totalCatalogBodyTokens - activeBodyTokens);
    return { indexTokens, activeBodyTokens, totalCatalogBodyTokens, tokensSaved };
  }

  renderSystemSkillContext(): string {
    const indexBlock = this.index.renderCompactIndex();
    const parts: string[] = [];

    if (indexBlock) {
      parts.push(`## Skill Index (lightweight metadata)\n${indexBlock}`);
    }

    if (this.hydrated.size > 0) {
      const activeBlocks = Array.from(this.hydrated.values())
        .map((s) => `### Active Skill: ${s.metadata.name}\n${s.body}`)
        .join('\n\n');
      parts.push(`## Hydrated Skill Instructions\n${activeBlocks}`);
    }

    return parts.join('\n\n');
  }
}
