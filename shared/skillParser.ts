import type { UserSkillSourceType } from './types';

export const SKILL_NAME_MAX_LEN = 80;
export const SKILL_DESCRIPTION_MAX_LEN = 300;
export const SKILL_INSTRUCTIONS_MAX_LEN = 24000;
export const MAX_SKILLS_PER_USER = 50;
export const MAX_ACTIVE_SKILLS_PER_CHAT = 6;
export const MAX_COMBINED_SKILL_CHARS = 24000;
export const MAX_IMPORT_FILE_BYTES = 1024 * 1024;
export const MAX_EXTRACTED_SKILL_BYTES = 256 * 1024;

export const VALID_SKILL_SOURCE_TYPES: readonly UserSkillSourceType[] = [
  'custom',
  'skill_md',
  'claude_skill',
  'gpt_instruction',
  'gemini_gem',
];

const VALID_SKILL_SOURCE_SET = new Set<string>(VALID_SKILL_SOURCE_TYPES);

export interface ParsedSkillPayload {
  name: string;
  description: string;
  instructions: string;
  sourceType: UserSkillSourceType;
}

export function normalizeSkillSourceType(
  raw: unknown,
  fallback: UserSkillSourceType = 'custom'
): UserSkillSourceType {
  if (typeof raw === 'string' && VALID_SKILL_SOURCE_SET.has(raw)) {
    return raw as UserSkillSourceType;
  }
  return fallback;
}

export function sanitizeSkillText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

export function deriveSkillNameFromFilename(fileName?: string | null): string {
  if (!fileName) return '';
  const base = fileName
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.(skill|md|markdown|txt|zip)$/i, '')
    .trim();
  if (!base || /^skill$/i.test(base)) {
    const segments = fileName.split(/[\\/]/).filter(Boolean);
    const parent = segments.length >= 2 ? segments[segments.length - 2] : '';
    if (parent) {
      return humanizeSkillSlug(parent);
    }
    return '';
  }
  return humanizeSkillSlug(base);
}

function humanizeSkillSlug(slug: string): string {
  const cleaned = sanitizeSkillText(slug)
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.slice(0, SKILL_NAME_MAX_LEN);
}

function unquoteYamlValue(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed
      .slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'");
  }
  return trimmed;
}

function parseSimpleYamlFrontmatter(block: string): {
  name?: string;
  description?: string;
  hasFrontmatterFields: boolean;
} {
  const lines = block.split('\n');
  let name = '';
  let description = '';
  let hasFrontmatterFields = false;
  let activeMultilineKey: 'name' | 'description' | null = null;
  let multilineParts: string[] = [];

  const flushMultiline = () => {
    if (!activeMultilineKey) return;
    const joined = multilineParts.join(' ').replace(/\s+/g, ' ').trim();
    if (activeMultilineKey === 'name' && joined && !name) name = joined;
    if (activeMultilineKey === 'description' && joined && !description) description = joined;
    activeMultilineKey = null;
    multilineParts = [];
  };

  for (const line of lines) {
    if (activeMultilineKey) {
      if (/^[ \t]+/.test(line) || line.trim() === '') {
        if (line.trim()) multilineParts.push(line.trim());
        continue;
      }
      flushMultiline();
    }

    const match = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) continue;
    hasFrontmatterFields = true;
    const key = match[1].toLowerCase();
    const rawVal = match[2] ?? '';

    if (key === 'name' || key === 'title' || key === 'description') {
      if (rawVal === '|' || rawVal === '>' || rawVal === '|-' || rawVal === '>-') {
        activeMultilineKey = key === 'description' ? 'description' : 'name';
        multilineParts = [];
      } else {
        const cleaned = unquoteYamlValue(rawVal);
        if ((key === 'name' || key === 'title') && cleaned && !name) {
          name = cleaned;
        } else if (key === 'description' && cleaned && !description) {
          description = cleaned;
        }
      }
    }
  }
  flushMultiline();

  return {
    name: name || undefined,
    description: description || undefined,
    hasFrontmatterFields,
  };
}

export function parseSkillMarkdown(
  rawText: string,
  options?: {
    fallbackName?: string;
    fileName?: string;
    sourceType?: UserSkillSourceType;
  }
): ParsedSkillPayload {
  const normalized = sanitizeSkillText(rawText);
  if (!normalized) {
    throw new Error('Skill content cannot be empty.');
  }

  let body = normalized;
  let metaName = '';
  let metaDescription = '';
  let hasFrontmatter = false;

  if (normalized.startsWith('---')) {
    const fmMatch = normalized.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n([\s\S]*))?$/);
    if (fmMatch) {
      const parsedFm = parseSimpleYamlFrontmatter(fmMatch[1]);
      if (parsedFm.hasFrontmatterFields) {
        hasFrontmatter = true;
        metaName = parsedFm.name || '';
        metaDescription = parsedFm.description || '';
        body = sanitizeSkillText(fmMatch[2] || '');
      }
    }
  }

  if (!body) {
    throw new Error('Skill instructions body is empty.');
  }

  // Extract first Markdown H1 heading as fallback name if frontmatter didn't supply one
  if (!metaName) {
    const headingMatch = body.match(/^#\s+([^\n]{1,120})/);
    if (headingMatch?.[1]) {
      metaName = sanitizeSkillText(headingMatch[1]).replace(/[*_`]+/g, '').trim();
    }
  }

  const fromFallback =
    sanitizeSkillText(options?.fallbackName || '') ||
    deriveSkillNameFromFilename(options?.fileName);
  const finalName = (metaName || fromFallback || 'Imported Skill')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SKILL_NAME_MAX_LEN);

  // If no explicit description, synthesize a clean 1-line summary from the first non-heading line
  if (!metaDescription) {
    const firstContentLine = body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('```'));
    if (firstContentLine) {
      metaDescription = firstContentLine.replace(/[*_`>#-]+/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  const finalDescription = metaDescription.slice(0, SKILL_DESCRIPTION_MAX_LEN);
  const finalInstructions = body.slice(0, SKILL_INSTRUCTIONS_MAX_LEN);

  const inferredSourceType: UserSkillSourceType = options?.sourceType
    ? normalizeSkillSourceType(options.sourceType)
    : hasFrontmatter
      ? 'skill_md'
      : 'custom';

  return {
    name: finalName,
    description: finalDescription,
    instructions: finalInstructions,
    sourceType: inferredSourceType,
  };
}
