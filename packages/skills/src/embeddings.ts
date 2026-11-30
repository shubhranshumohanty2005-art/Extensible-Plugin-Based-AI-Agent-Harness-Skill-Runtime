import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { SkillEmbeddingProvider } from './types.js';

interface EmbeddingCacheFile {
  version: 1;
  entries: Record<string, number[]>;
}

export function sha256Content(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

export class SkillEmbeddingCache {
  private readonly cachePath?: string;
  private entries: Record<string, number[]> = {};
  private loaded = false;

  constructor(cachePath?: string) {
    this.cachePath = cachePath ? path.resolve(cachePath) : undefined;
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.cachePath || !existsSync(this.cachePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.cachePath, 'utf8')) as Partial<EmbeddingCacheFile>;
      if (parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
        this.entries = parsed.entries;
      }
    } catch {
      this.entries = {};
    }
  }

  private persist(): void {
    if (!this.cachePath) return;
    mkdirSync(path.dirname(this.cachePath), { recursive: true });
    const payload: EmbeddingCacheFile = { version: 1, entries: this.entries };
    writeFileSync(this.cachePath, JSON.stringify(payload), 'utf8');
  }

  get(model: string, contentText: string): number[] | undefined {
    this.ensureLoaded();
    const key = `${model}:${sha256Content(contentText)}`;
    return this.entries[key];
  }

  set(model: string, contentText: string, vector: number[]): void {
    this.ensureLoaded();
    const key = `${model}:${sha256Content(contentText)}`;
    this.entries[key] = vector;
  }

  async resolveMany(
    items: Array<{ id: string; content: string }>,
    provider: SkillEmbeddingProvider
  ): Promise<Map<string, number[]>> {
    this.ensureLoaded();
    const results = new Map<string, number[]>();
    const missing: Array<{ id: string; content: string }> = [];

    for (const item of items) {
      const cached = this.get(provider.model, item.content);
      if (cached) {
        results.set(item.id, cached);
      } else {
        missing.push(item);
      }
    }

    if (missing.length > 0) {
      const vectors = await provider.embed(
        missing.map((m) => m.content),
        'passage'
      );
      for (let i = 0; i < missing.length; i += 1) {
        const item = missing[i];
        const vec = vectors[i];
        if (item && vec) {
          this.set(provider.model, item.content, vec);
          results.set(item.id, vec);
        }
      }
      this.persist();
    }

    return results;
  }
}

export interface NimEmbeddingOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class NimEmbeddingProvider implements SkillEmbeddingProvider {
  readonly model: string;
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options?: NimEmbeddingOptions) {
    this.apiKey = options?.apiKey?.trim() || undefined;
    this.baseUrl = (options?.baseUrl || 'https://integrate.api.nvidia.com/v1').replace(/\/+$/, '');
    this.model = options?.model || 'nvidia/nemotron-3.5-embed-1b';
    this.timeoutMs = options?.timeoutMs ?? 12_000;
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.length > 0);
  }

  async embed(texts: string[], inputType: 'query' | 'passage' = 'passage'): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (!this.apiKey) {
      throw new Error('NVIDIA_API_KEY is not configured for NimEmbeddingProvider');
    }

    const res = await this.fetchFn(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: texts,
        input_type: inputType,
        encoding_format: 'float',
        truncate: 'END',
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`NIM embeddings HTTP ${res.status}: ${body.slice(0, 240)}`);
    }

    const json = (await res.json()) as {
      data?: Array<{ index?: number; embedding?: number[] }>;
    };
    const rows = Array.isArray(json.data) ? [...json.data] : [];
    rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    if (rows.length !== texts.length) {
      throw new Error(`NIM embeddings count mismatch: expected ${texts.length}, got ${rows.length}`);
    }

    return rows.map((row) => {
      if (!Array.isArray(row.embedding)) {
        throw new Error('NIM embeddings response missing embedding vector');
      }
      return row.embedding;
    });
  }
}
