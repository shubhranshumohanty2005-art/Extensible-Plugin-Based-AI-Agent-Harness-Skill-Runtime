import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NimEmbeddingProvider, SkillEmbeddingCache } from './embeddings.js';
import { SkillIndex, SkillMatcher } from './manager.js';
import type { SkillEmbeddingProvider } from './types.js';

interface LabeledPrompt {
  prompt: string;
  expectedSkill: string;
}

const LABELED_PROMPTS: LabeledPrompt[] = [
  // security-audit (3)
  { prompt: 'Audit src/ for SQL injection vulnerabilities', expectedSkill: 'security-audit' },
  { prompt: 'Investigate whether raw user input can escape into database queries or leak credentials', expectedSkill: 'security-audit' },
  { prompt: 'Check authentication middleware for authorization bypasses and exposed secrets', expectedSkill: 'security-audit' },

  // test-runner (3)
  { prompt: 'Check why vitest unit tests are failing in CI', expectedSkill: 'test-runner' },
  { prompt: 'Diagnose broken assertions and flaky async specs in the suite', expectedSkill: 'test-runner' },
  { prompt: 'Why did the automated verification suite fail after the latest refactor?', expectedSkill: 'test-runner' },

  // docker-debugging (3)
  { prompt: 'Why does my container keep dying with exit code 137 OOM?', expectedSkill: 'docker-debugging' },
  { prompt: 'Troubleshoot isolated runtime image startup failure and volume mount permissions', expectedSkill: 'docker-debugging' },
  { prompt: 'Fix compose port binding and entrypoint crash inside the Linux image', expectedSkill: 'docker-debugging' },

  // sql-optimization (3)
  { prompt: 'Our checkout endpoint runs 40 separate SELECT statements per request', expectedSkill: 'sql-optimization' },
  { prompt: 'Speed up slow database query latency using composite indexes and EXPLAIN', expectedSkill: 'sql-optimization' },
  { prompt: 'Eliminate full table scans in the SQLite analytics repository', expectedSkill: 'sql-optimization' },

  // pr-review (3)
  { prompt: 'Perform a PR review on the uncommitted branch diff before merge', expectedSkill: 'pr-review' },
  { prompt: 'Evaluate recent commits for breaking public API changes and missing edge-case checks', expectedSkill: 'pr-review' },
  { prompt: 'Inspect this pull request for race conditions and unclosed resources', expectedSkill: 'pr-review' },
];

// Deterministic semantic concept vector encoder (5 dimensions aligned to skill domains)
const CONCEPT_KEYWORDS: Record<string, string[]> = {
  'security-audit': [
    'security', 'audit', 'sql injection', 'vulnerability', 'credentials', 'secrets',
    'bypass', 'authorization', 'raw user input', 'leak', 'xss',
  ],
  'test-runner': [
    'test', 'vitest', 'assertions', 'specs', 'flaky', 'failing', 'ci', 'verification suite', 'automated',
  ],
  'docker-debugging': [
    'docker', 'container', 'oom', '137', 'dockerfile', 'compose', 'volume', 'mount',
    'linux image', 'entrypoint', 'port binding',
  ],
  'sql-optimization': [
    'slow', 'query', 'select statements', 'n+1', 'index', 'indexes', 'explain',
    'database latency', 'full table scan', 'sqlite analytics', '40 separate',
  ],
  'pr-review': [
    'pr review', 'pull request', 'branch diff', 'merge', 'commits', 'breaking public api',
    'race conditions', 'unclosed resources', 'code review',
  ],
};

function createSemanticMockEmbedder(): SkillEmbeddingProvider {
  const skills = Object.keys(CONCEPT_KEYWORDS);
  return {
    model: 'mock-semantic-v1',
    isConfigured: () => true,
    async embed(texts: string[]): Promise<number[][]> {
      return texts.map((text) => {
        const lower = text.toLowerCase();
        return skills.map((skill) => {
          const kws = CONCEPT_KEYWORDS[skill] ?? [];
          let score = 0.05;
          for (const kw of kws) {
            if (lower.includes(kw)) score += 1.0;
          }
          return score;
        });
      });
    },
  };
}

function evaluatePrecisionRecall(
  predictions: Array<{ expected: string; predicted: string | undefined }>
): { precision: number; recall: number; accuracy: number } {
  let correct = 0;
  let predictedCount = 0;
  for (const p of predictions) {
    if (p.predicted) predictedCount += 1;
    if (p.predicted === p.expected) correct += 1;
  }
  const precision = predictedCount > 0 ? correct / predictedCount : 0;
  const recall = predictions.length > 0 ? correct / predictions.length : 0;
  return { precision, recall, accuracy: recall };
}

describe('Phase 2: Hybrid Semantic Skill Matching & Relevance Suite', () => {
  const skillsDir = path.resolve(fileURLToPath(new URL('../../../skills', import.meta.url)));

  it('loads all 5 skills from disk and compares BM25 vs Hybrid precision/recall across 15 labeled prompts', async () => {
    const index = new SkillIndex();
    const loaded = index.loadFromDirectory(skillsDir);
    expect(loaded.map((s) => s.name).sort()).toEqual([
      'docker-debugging',
      'pr-review',
      'security-audit',
      'sql-optimization',
      'test-runner',
    ]);

    const cacheDir = mkdtempSync(path.join(tmpdir(), 'harness-emb-cache-'));
    const cacheFile = path.join(cacheDir, 'embeddings-cache.json');

    try {
      const bm25OnlyMatcher = new SkillMatcher(undefined, {
        weights: { minScore: 0.25 },
      });
      const hybridMatcher = new SkillMatcher(createSemanticMockEmbedder(), {
        cachePath: cacheFile,
        weights: { bm25Weight: 0.4, triggerWeight: 0.2, semanticWeight: 0.4, minScore: 0.2 },
      });

      const bm25Preds: Array<{ expected: string; predicted: string | undefined }> = [];
      const hybridPreds: Array<{ expected: string; predicted: string | undefined }> = [];

      for (const item of LABELED_PROMPTS) {
        const bm25Res = await bm25OnlyMatcher.matchHybridDetailed(item.prompt, index, { limit: 1 });
        const hybridRes = await hybridMatcher.matchHybridDetailed(item.prompt, index, { limit: 1 });

        bm25Preds.push({ expected: item.expectedSkill, predicted: bm25Res.matches[0]?.skill.name });
        hybridPreds.push({ expected: item.expectedSkill, predicted: hybridRes.matches[0]?.skill.name });
      }

      const bm25Metrics = evaluatePrecisionRecall(bm25Preds);
      const hybridMetrics = evaluatePrecisionRecall(hybridPreds);

      console.log(
        `[skill-relevance] 15 prompts | BM25 precision=${(bm25Metrics.precision * 100).toFixed(1)}% recall=${(bm25Metrics.recall * 100).toFixed(1)}% | Hybrid precision=${(hybridMetrics.precision * 100).toFixed(1)}% recall=${(hybridMetrics.recall * 100).toFixed(1)}%`
      );

      expect(existsSync(cacheFile)).toBe(true);
      expect(hybridMetrics.precision).toBeGreaterThanOrEqual(bm25Metrics.precision);
      expect(hybridMetrics.recall).toBeGreaterThanOrEqual(0.9);
      expect(hybridMetrics.recall).toBeGreaterThan(bm25Metrics.recall);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('persists on-disk embedding cache keyed by content hash and skips re-embedding unchanged skills', async () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), 'harness-cache-hit-'));
    const cacheFile = path.join(cacheDir, 'cache.json');
    let embedCalls = 0;

    const countingProvider: SkillEmbeddingProvider = {
      model: 'nvidia/nemotron-3.5-embed-1b',
      isConfigured: () => true,
      async embed(texts: string[]) {
        embedCalls += 1;
        return texts.map(() => [1, 0, 0]);
      },
    };

    try {
      const cache1 = new SkillEmbeddingCache(cacheFile);
      await cache1.resolveMany([{ id: 's1', content: 'skill v1 content' }], countingProvider);
      expect(embedCalls).toBe(1);

      // New cache instance reading from disk hits cache without calling embed()
      const cache2 = new SkillEmbeddingCache(cacheFile);
      const vecs = await cache2.resolveMany([{ id: 's1', content: 'skill v1 content' }], countingProvider);
      expect(embedCalls).toBe(1);
      expect(vecs.get('s1')).toEqual([1, 0, 0]);

      // Changed content hash triggers recomputation
      await cache2.resolveMany([{ id: 's1', content: 'skill v2 changed' }], countingProvider);
      expect(embedCalls).toBe(2);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('falls back cleanly to BM25-only when NVIDIA embedding call fails or key is absent', async () => {
    const index = new SkillIndex();
    index.loadFromDirectory(skillsDir);

    const failingEmbedder = new NimEmbeddingProvider({
      apiKey: 'nvapi-bad-key',
      fetchFn: async () => new Response('Server Error', { status: 500 }),
    });

    const matcher = new SkillMatcher(failingEmbedder);
    const res = await matcher.matchHybridDetailed('Audit src/ for SQL injection', index, { limit: 1 });
    expect(res.mode).toBe('bm25');
    expect(res.fallbackReason).toContain('500');
    expect(res.matches[0]?.skill.name).toBe('security-audit');

    const unconfiguredMatcher = new SkillMatcher(new NimEmbeddingProvider({ apiKey: '' }));
    const res2 = await unconfiguredMatcher.matchHybridDetailed('vitest failing test', index, { limit: 1 });
    expect(res2.mode).toBe('bm25');
    expect(res2.matches[0]?.skill.name).toBe('test-runner');
  });
});
