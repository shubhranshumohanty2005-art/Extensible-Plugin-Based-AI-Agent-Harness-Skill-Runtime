import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { PermissionManifestSchema } from '@agent-harness/sandbox';

export const SkillFrontmatterSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  triggers: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  permissions: PermissionManifestSchema.default({ filesystem: [], network: [], shell: [] }),
  idleEvictSteps: z.number().int().positive().default(3),
});

export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;

export interface ParsedSkillDocument {
  frontmatter: SkillFrontmatter;
  body: string;
  metaTokens: number;
  bodyTokens: number;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / 4);
}

export function parseSkillMarkdown(rawMarkdown: string, filePath = 'SKILL.md'): ParsedSkillDocument {
  const match = rawMarkdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    throw new Error(`Invalid SKILL.md format in ${filePath}: missing YAML frontmatter delimited by ---`);
  }

  const yamlText = match[1] ?? '';
  const body = (match[2] ?? '').trim();

  let rawFrontmatter: unknown;
  try {
    rawFrontmatter = parseYaml(yamlText);
  } catch (err) {
    throw new Error(
      `Failed to parse YAML frontmatter in ${filePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const frontmatter = SkillFrontmatterSchema.parse(rawFrontmatter);
  const indexSummaryLine = `- ${frontmatter.name}: ${frontmatter.description}`;

  return {
    frontmatter,
    body,
    metaTokens: estimateTokens(indexSummaryLine),
    bodyTokens: estimateTokens(body),
  };
}
