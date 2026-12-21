import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CodeExecutionResult,
  DeepResearchRun,
  DeepResearchSource,
  ProjectKnowledgeDoc,
  ProviderSlug,
  UserCustomInstructions,
  UserMemoryRecord,
} from '../shared/types';
import { estimateTokenCount } from '../shared/billingLogic';
import {
  generateStructuredJson,
  resolveProviderApiKey,
  routeStreamingCompletion,
} from './aiRouter';
import { runLiveWebSearch, runSafeFetchUrl } from './agentTools';
import { db } from './db';

const execFileAsync = promisify(execFile);

// ============================================================================
// 1. Cross-Chat Long-Term Memory & Custom Instructions
// ============================================================================

export function getUserCustomInstructions(userId: string): UserCustomInstructions {
  const row = db
    .prepare(
      `SELECT user_id, about_user, response_style, auto_memory_enabled, auto_compaction_enabled, prompt_caching_enabled, updated_at
       FROM user_custom_instructions WHERE user_id = ?`
    )
    .get(userId) as
    | {
        user_id: string;
        about_user: string;
        response_style: string;
        auto_memory_enabled: number;
        auto_compaction_enabled: number;
        prompt_caching_enabled: number;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    return {
      userId,
      aboutUser: '',
      responseStyle: '',
      autoMemoryEnabled: true,
      autoCompactionEnabled: true,
      promptCachingEnabled: true,
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    userId: row.user_id,
    aboutUser: row.about_user,
    responseStyle: row.response_style,
    autoMemoryEnabled: row.auto_memory_enabled === 1,
    autoCompactionEnabled: row.auto_compaction_enabled === 1,
    promptCachingEnabled: row.prompt_caching_enabled === 1,
    updatedAt: row.updated_at,
  };
}

export function saveUserCustomInstructions(
  userId: string,
  input: Partial<Omit<UserCustomInstructions, 'userId' | 'updatedAt'>>
): UserCustomInstructions {
  const current = getUserCustomInstructions(userId);
  const now = new Date().toISOString();
  const next: UserCustomInstructions = {
    userId,
    aboutUser:
      typeof input.aboutUser === 'string' ? input.aboutUser.trim().slice(0, 4000) : current.aboutUser,
    responseStyle:
      typeof input.responseStyle === 'string'
        ? input.responseStyle.trim().slice(0, 4000)
        : current.responseStyle,
    autoMemoryEnabled:
      typeof input.autoMemoryEnabled === 'boolean'
        ? input.autoMemoryEnabled
        : current.autoMemoryEnabled,
    autoCompactionEnabled:
      typeof input.autoCompactionEnabled === 'boolean'
        ? input.autoCompactionEnabled
        : current.autoCompactionEnabled,
    promptCachingEnabled:
      typeof input.promptCachingEnabled === 'boolean'
        ? input.promptCachingEnabled
        : current.promptCachingEnabled,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO user_custom_instructions (
      user_id, about_user, response_style, auto_memory_enabled, auto_compaction_enabled, prompt_caching_enabled, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      about_user = excluded.about_user,
      response_style = excluded.response_style,
      auto_memory_enabled = excluded.auto_memory_enabled,
      auto_compaction_enabled = excluded.auto_compaction_enabled,
      prompt_caching_enabled = excluded.prompt_caching_enabled,
      updated_at = excluded.updated_at`
  ).run(
    next.userId,
    next.aboutUser,
    next.responseStyle,
    next.autoMemoryEnabled ? 1 : 0,
    next.autoCompactionEnabled ? 1 : 0,
    next.promptCachingEnabled ? 1 : 0,
    next.updatedAt
  );

  return next;
}

export function listUserMemories(userId: string, limit = 60): UserMemoryRecord[] {
  const rows = db
    .prepare(
      `SELECT id, user_id, content, category, source_conversation_id, is_pinned, created_at, updated_at
       FROM user_memories
       WHERE user_id = ?
       ORDER BY is_pinned DESC, updated_at DESC
       LIMIT ?`
    )
    .all(userId, Math.max(1, Math.min(200, limit))) as Array<{
    id: string;
    user_id: string;
    content: string;
    category: string;
    source_conversation_id: string | null;
    is_pinned: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    content: r.content,
    category: r.category,
    sourceConversationId: r.source_conversation_id,
    isPinned: r.is_pinned === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function addUserMemory(params: {
  userId: string;
  content: string;
  category?: string;
  sourceConversationId?: string | null;
  isPinned?: boolean;
}): UserMemoryRecord {
  const clean = params.content.trim().slice(0, 600);
  if (!clean) {
    throw new Error('Memory content cannot be empty.');
  }
  const now = new Date().toISOString();
  const normalized = clean.toLowerCase();
  const existing = db
    .prepare(`SELECT id FROM user_memories WHERE user_id = ? AND lower(content) = ? LIMIT 1`)
    .get(params.userId, normalized) as { id: string } | undefined;

  if (existing) {
    db.prepare(`UPDATE user_memories SET updated_at = ? WHERE id = ?`).run(now, existing.id);
    const updated = listUserMemories(params.userId, 200).find((m) => m.id === existing.id);
    if (updated) return updated;
  }

  const id = `mem-${crypto.randomUUID()}`;
  const category = (params.category || 'general').trim().slice(0, 40) || 'general';
  db.prepare(
    `INSERT INTO user_memories (id, user_id, content, category, source_conversation_id, is_pinned, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    clean,
    category,
    params.sourceConversationId ?? null,
    params.isPinned ? 1 : 0,
    now,
    now
  );

  return {
    id,
    userId: params.userId,
    content: clean,
    category,
    sourceConversationId: params.sourceConversationId ?? null,
    isPinned: Boolean(params.isPinned),
    createdAt: now,
    updatedAt: now,
  };
}

export function togglePinUserMemory(userId: string, memoryId: string, isPinned: boolean): boolean {
  const res = db
    .prepare(`UPDATE user_memories SET is_pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
    .run(isPinned ? 1 : 0, new Date().toISOString(), memoryId, userId);
  return res.changes > 0;
}

export function deleteUserMemory(userId: string, memoryId: string): boolean {
  const res = db.prepare(`DELETE FROM user_memories WHERE id = ? AND user_id = ?`).run(memoryId, userId);
  return res.changes > 0;
}

export function buildMemoryAndInstructionsPrompt(userId: string): string {
  const prefs = getUserCustomInstructions(userId);
  const memories = listUserMemories(userId, 25);
  const blocks: string[] = [];

  if (prefs.aboutUser) {
    blocks.push(`User Profile / Context:\n${prefs.aboutUser}`);
  }
  if (prefs.responseStyle) {
    blocks.push(`User Preferred Response Style:\n${prefs.responseStyle}`);
  }
  if (memories.length > 0) {
    const lines = memories.map((m) => `- [${m.category}] ${m.content}`).join('\n');
    blocks.push(`Persistent User Memories (use naturally when relevant):\n${lines}`);
  }
  return blocks.join('\n\n');
}

/**
 * Lightweight heuristic extractor that captures explicit user preferences/facts
 * ("remember that...", "my name is...", "I prefer...", "amar nam...") without an extra LLM call.
 */
export function extractAndSaveMemoriesFromTurn(
  userId: string,
  userMessage: string,
  conversationId?: string | null
): UserMemoryRecord[] {
  const prefs = getUserCustomInstructions(userId);
  if (!prefs.autoMemoryEnabled) return [];

  const text = (userMessage || '').trim();
  if (text.length < 10 || text.length > 2000) return [];

  const patterns: Array<{ regex: RegExp; category: string }> = [
    { regex: /(?:remember(?:\s+that)?|note\s+that|mone\s+rakhbe|mone\s+rakho|মনে\s+রেখো)\s+(.{6,240})/i, category: 'preference' },
    { regex: /(?:my name is|i am called|amar nam|amr nam|আমার\s+নাম)\s+([a-zA-Z\u0980-\u09FF0-9\s._-]{2,60})/i, category: 'identity' },
    { regex: /(?:i prefer|always reply in|always use|i work with|my stack is|ami kaj kori|amr business|amar business|banglai bolo|short kore|বিস্তারিত বলো|বাংলায় বলো)\s+(.{4,200})/i, category: 'preference' },
  ];

  const saved: UserMemoryRecord[] = [];
  for (const { regex, category } of patterns) {
    const match = text.match(regex);
    if (match?.[0]) {
      const snippet = match[0].split(/[\n.!?]/)[0]?.trim();
      if (snippet && snippet.length >= 10) {
        saved.push(
          addUserMemory({
            userId,
            content: snippet,
            category,
            sourceConversationId: conversationId ?? null,
          })
        );
      }
    }
  }
  return saved;
}

// ============================================================================
// 2. Project Knowledge Base & Hybrid BM25/Keyword RAG
// ============================================================================

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'you', 'your', 'can', 'will', 'into',
  'about', 'what', 'when', 'where', 'which', 'how', 'who', 'why', 'all', 'any',
]);

function extractKeywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_\u0980-\u09FF]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  return Array.from(new Set(words)).slice(0, 64);
}

function splitIntoOverlappingChunks(text: string, chunkSize = 950, overlap = 160): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= chunkSize) return [normalized];

  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + chunkSize);
    if (end < normalized.length) {
      const lastBreak = Math.max(
        normalized.lastIndexOf('\n\n', end),
        normalized.lastIndexOf('\n', end),
        normalized.lastIndexOf('. ', end)
      );
      if (lastBreak > start + Math.floor(chunkSize * 0.5)) {
        end = lastBreak + 1;
      }
    }
    const slice = normalized.slice(start, end).trim();
    if (slice) chunks.push(slice);
    if (end >= normalized.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export function listProjectKnowledgeDocs(userId: string, projectId: string): ProjectKnowledgeDoc[] {
  const rows = db
    .prepare(
      `SELECT id, project_id, user_id, file_name, mime_type, size_bytes, chunk_count, summary, created_at, updated_at
       FROM project_knowledge_docs
       WHERE project_id = ? AND user_id = ?
       ORDER BY created_at DESC`
    )
    .all(projectId, userId) as Array<{
    id: string;
    project_id: string;
    user_id: string;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    chunk_count: number;
    summary: string;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    userId: r.user_id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    chunkCount: r.chunk_count,
    summary: r.summary,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function ingestProjectKnowledgeDoc(params: {
  userId: string;
  projectId: string;
  fileName: string;
  mimeType?: string;
  content: string;
}): ProjectKnowledgeDoc {
  const project = db
    .prepare(`SELECT id FROM projects WHERE id = ? AND user_id = ?`)
    .get(params.projectId, params.userId);
  if (!project) {
    throw new Error('Project not found or access denied.');
  }

  const cleanText = (params.content || '').trim();
  if (!cleanText) {
    throw new Error('Document content is empty.');
  }

  const chunks = splitIntoOverlappingChunks(cleanText);
  const docId = `kdoc-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const summary = cleanText.replace(/\s+/g, ' ').slice(0, 280);
  const sizeBytes = Buffer.byteLength(cleanText, 'utf8');
  const mimeType = params.mimeType || 'text/plain';

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO project_knowledge_docs (
        id, project_id, user_id, file_name, mime_type, size_bytes, chunk_count, summary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(docId, params.projectId, params.userId, params.fileName.slice(0, 180), mimeType, sizeBytes, chunks.length, summary, now, now);

    const insertChunk = db.prepare(
      `INSERT INTO project_knowledge_chunks (
        id, doc_id, project_id, user_id, chunk_index, content, token_estimate, keywords_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    chunks.forEach((chunk, index) => {
      insertChunk.run(
        `kchk-${crypto.randomUUID()}`,
        docId,
        params.projectId,
        params.userId,
        index,
        chunk,
        estimateTokenCount(chunk),
        JSON.stringify(extractKeywords(chunk)),
        now
      );
    });
  });
  tx();

  return {
    id: docId,
    projectId: params.projectId,
    userId: params.userId,
    fileName: params.fileName.slice(0, 180),
    mimeType,
    sizeBytes,
    chunkCount: chunks.length,
    summary,
    createdAt: now,
    updatedAt: now,
  };
}

export function deleteProjectKnowledgeDoc(userId: string, projectId: string, docId: string): boolean {
  const res = db
    .prepare(`DELETE FROM project_knowledge_docs WHERE id = ? AND project_id = ? AND user_id = ?`)
    .run(docId, projectId, userId);
  return res.changes > 0;
}

export function searchProjectKnowledgeChunks(params: {
  userId: string;
  projectId: string;
  query: string;
  topK?: number;
}): Array<{ docId: string; fileName: string; chunkIndex: number; content: string; score: number }> {
  const rows = db
    .prepare(
      `SELECT c.doc_id, d.file_name, c.chunk_index, c.content, c.keywords_json
       FROM project_knowledge_chunks c
       JOIN project_knowledge_docs d ON d.id = c.doc_id
       WHERE c.project_id = ? AND c.user_id = ?
       LIMIT 1200`
    )
    .all(params.projectId, params.userId) as Array<{
    doc_id: string;
    file_name: string;
    chunk_index: number;
    content: string;
    keywords_json: string;
  }>;

  if (rows.length === 0) return [];

  const queryTerms = extractKeywords(params.query);
  const queryLower = params.query.toLowerCase().trim();
  const topK = Math.max(1, Math.min(12, params.topK ?? 6));

  const scored = rows.map((row) => {
    const lowerContent = row.content.toLowerCase();
    let keywords: string[] = [];
    try {
      keywords = JSON.parse(row.keywords_json) as string[];
    } catch {
      keywords = [];
    }
    const kwSet = new Set(keywords);
    let score = 0;

    if (queryLower.length >= 6 && lowerContent.includes(queryLower)) {
      score += 8;
    }
    for (const term of queryTerms) {
      if (kwSet.has(term)) score += 2.5;
      if (lowerContent.includes(term)) {
        const occurrences = Math.min(4, lowerContent.split(term).length - 1);
        score += occurrences * 1.2;
      }
    }
    if (queryTerms.length === 0) {
      score = 1 / (row.chunk_index + 1);
    }

    return {
      docId: row.doc_id,
      fileName: row.file_name,
      chunkIndex: row.chunk_index,
      content: row.content,
      score,
    };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex)
    .slice(0, topK)
    .filter((item) => item.score > 0 || queryTerms.length === 0);
}

export async function generateTextEmbedding(text: string): Promise<number[] | null> {
  const input = (text || '').trim().slice(0, 4000);
  if (!input) return null;

  const geminiKey = resolveProviderApiKey('GEMINI_API_KEY');
  if (geminiKey) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: { parts: [{ text: input }] } }),
          signal: controller.signal,
        }
      );
      clearTimeout(t);
      if (resp.ok) {
        const data = (await resp.json()) as { embedding?: { values?: number[] } };
        if (Array.isArray(data.embedding?.values) && data.embedding.values.length > 0) {
          return data.embedding.values;
        }
      }
    } catch {
      // Fall through to OpenAI or keyword fallback
    }
  }

  const openAiKey = resolveProviderApiKey('OPENAI_API_KEY');
  if (openAiKey) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 4500);
      const resp = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: 'text-embedding-3-small', input }),
        signal: controller.signal,
      });
      clearTimeout(t);
      if (resp.ok) {
        const data = (await resp.json()) as { data?: Array<{ embedding?: number[] }> };
        const vec = data.data?.[0]?.embedding;
        if (Array.isArray(vec) && vec.length > 0) return vec;
      }
    } catch {
      // Non-fatal
    }
  }
  return null;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export async function embedProjectKnowledgeDocAsync(docId: string): Promise<void> {
  const chunks = db
    .prepare(`SELECT id, content FROM project_knowledge_chunks WHERE doc_id = ? LIMIT 40`)
    .all(docId) as Array<{ id: string; content: string }>;
  for (const ch of chunks) {
    const vec = await generateTextEmbedding(ch.content);
    if (vec) {
      db.prepare(`UPDATE project_knowledge_chunks SET embedding_json = ? WHERE id = ?`).run(
        JSON.stringify(vec),
        ch.id
      );
    }
  }
}

export async function searchProjectKnowledgeChunksHybrid(params: {
  userId: string;
  projectId: string;
  query: string;
  topK?: number;
}): Promise<Array<{ docId: string; fileName: string; chunkIndex: number; content: string; score: number }>> {
  const rows = db
    .prepare(
      `SELECT c.doc_id, d.file_name, c.chunk_index, c.content, c.keywords_json, c.embedding_json
       FROM project_knowledge_chunks c
       JOIN project_knowledge_docs d ON d.id = c.doc_id
       WHERE c.project_id = ? AND c.user_id = ?
       LIMIT 1200`
    )
    .all(params.projectId, params.userId) as Array<{
    doc_id: string;
    file_name: string;
    chunk_index: number;
    content: string;
    keywords_json: string;
    embedding_json: string;
  }>;

  if (rows.length === 0) return [];
  const queryVec = await generateTextEmbedding(params.query);
  const queryTerms = extractKeywords(params.query);
  const queryLower = params.query.toLowerCase().trim();
  const topK = Math.max(1, Math.min(12, params.topK ?? 6));

  const scored = rows.map((row) => {
    const lowerContent = row.content.toLowerCase();
    let score = 0;
    if (queryLower.length >= 6 && lowerContent.includes(queryLower)) score += 6;
    let keywords: string[] = [];
    try {
      keywords = JSON.parse(row.keywords_json) as string[];
    } catch {
      keywords = [];
    }
    const kwSet = new Set(keywords);
    for (const term of queryTerms) {
      if (kwSet.has(term)) score += 2.0;
      if (lowerContent.includes(term)) score += Math.min(4, lowerContent.split(term).length - 1) * 1.0;
    }
    if (queryVec && row.embedding_json && row.embedding_json !== '[]') {
      try {
        const chunkVec = JSON.parse(row.embedding_json) as number[];
        const sim = cosineSimilarity(queryVec, chunkVec);
        if (sim > 0) score += sim * 15;
      } catch {
        // Ignore invalid vector JSON
      }
    }
    return {
      docId: row.doc_id,
      fileName: row.file_name,
      chunkIndex: row.chunk_index,
      content: row.content,
      score,
    };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.chunkIndex - b.chunkIndex)
    .slice(0, topK)
    .filter((item) => item.score > 0 || queryTerms.length === 0);
}

// ============================================================================
// 2b. Public Shareable Conversation Links
// ============================================================================

export function createSharedConversation(params: {
  userId: string;
  conversationId: string;
}): { token: string; title: string; createdAt: string } {
  const conv = db
    .prepare(`SELECT id, title FROM conversations WHERE id = ? AND user_id = ?`)
    .get(params.conversationId, params.userId) as { id: string; title: string } | undefined;
  if (!conv) {
    throw new Error('Conversation not found.');
  }
  const msgs = db
    .prepare(
      `SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC`
    )
    .all(params.conversationId) as Array<{
    id: string;
    role: string;
    content: string;
    created_at: string;
  }>;

  const token = crypto.randomBytes(12).toString('base64url');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO shared_conversations (token, conversation_id, user_id, title, messages_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(token, conv.id, params.userId, conv.title || 'Shared Chat', JSON.stringify(msgs), now);

  return { token, title: conv.title || 'Shared Chat', createdAt: now };
}

export function getSharedConversationByToken(token: string): {
  token: string;
  title: string;
  messages: Array<{ id: string; role: string; content: string; created_at: string }>;
  createdAt: string;
} | null {
  const row = db
    .prepare(`SELECT token, title, messages_json, created_at FROM shared_conversations WHERE token = ?`)
    .get(token) as
    | { token: string; title: string; messages_json: string; created_at: string }
    | undefined;
  if (!row) return null;
  let messages: Array<{ id: string; role: string; content: string; created_at: string }> = [];
  try {
    messages = JSON.parse(row.messages_json) as typeof messages;
  } catch {
    messages = [];
  }
  return { token: row.token, title: row.title, messages, createdAt: row.created_at };
}

// ============================================================================
// 3. Sandboxed Code Interpreter (Python & Node.js/TS)
// ============================================================================

const ARTIFACT_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.txt': 'text/plain',
};

export async function executeSandboxedCode(params: {
  userId: string;
  conversationId?: string | null;
  language: 'python' | 'javascript' | 'typescript';
  code: string;
  timeoutMs?: number;
}): Promise<CodeExecutionResult> {
  const start = Date.now();
  const id = `exec-${crypto.randomUUID()}`;
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sosta-sandbox-'));
  const timeoutMs = Math.max(2000, Math.min(20000, params.timeoutMs ?? 12000));

  let stdout = '';
  let stderr = '';
  let exitCode = 0;

  try {
    const ext = params.language === 'python' ? 'py' : 'mjs';
    const scriptName = `main.${ext}`;
    const scriptPath = path.join(workDir, scriptName);

    const wrappedCode =
      params.language === 'python'
        ? `import os\nos.chdir(${JSON.stringify(workDir)})\n` + params.code
        : params.code;

    await fs.writeFile(scriptPath, wrappedCode, 'utf8');

    const command = params.language === 'python' ? (process.platform === 'win32' ? 'python' : 'python3') : process.execPath;
    const args = params.language === 'python' ? ['-I', scriptPath] : [scriptPath];

    try {
      const res = await execFileAsync(command, args, {
        cwd: workDir,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        env: {
          PATH: process.env.PATH || '',
          MPLBACKEND: 'Agg',
          PYTHONIOENCODING: 'utf-8',
        },
      });
      stdout = (res.stdout || '').slice(0, 24000);
      stderr = (res.stderr || '').slice(0, 12000);
    } catch (err: unknown) {
      const execErr = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
      exitCode = typeof execErr.code === 'number' ? execErr.code : 1;
      stdout = (execErr.stdout || '').slice(0, 24000);
      stderr = (execErr.stderr || execErr.message || 'Execution failed').slice(0, 12000);
    }

    const files = await fs.readdir(workDir);
    const artifacts: Array<{ name: string; mimeType: string; dataBase64: string }> = [];
    for (const file of files) {
      if (file === scriptName) continue;
      const extLower = path.extname(file).toLowerCase();
      const mimeType = ARTIFACT_MIME_MAP[extLower];
      if (!mimeType) continue;
      const fullPath = path.join(workDir, file);
      const stat = await fs.stat(fullPath);
      if (stat.isFile() && stat.size > 0 && stat.size <= 2 * 1024 * 1024) {
        const data = await fs.readFile(fullPath);
        artifacts.push({
          name: file,
          mimeType,
          dataBase64: data.toString('base64'),
        });
      }
    }

    const durationMs = Date.now() - start;
    if (params.userId && params.userId !== 'sandbox-agent') {
      db.prepare(
        `INSERT INTO code_execution_logs (
          id, user_id, conversation_id, language, code, stdout, stderr, exit_code, duration_ms, artifacts_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        params.userId,
        params.conversationId ?? null,
        params.language,
        params.code.slice(0, 40000),
        stdout,
        stderr,
        exitCode,
        durationMs,
        JSON.stringify(artifacts.map((a) => ({ name: a.name, mimeType: a.mimeType }))),
        new Date().toISOString()
      );
    }

    return {
      id,
      language: params.language,
      code: params.code,
      stdout,
      stderr,
      exitCode,
      durationMs,
      artifacts,
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ============================================================================
// 4. Dedicated Deep Research Agent
// ============================================================================

export async function runDeepResearch(params: {
  userId: string;
  conversationId?: string | null;
  query: string;
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  modelKey: string;
  modelId: string;
  signal: AbortSignal;
  onProgress?: (event: { stage: string; detail: string; queries?: string[]; sourcesCount?: number }) => void;
  onChunk?: (delta: string) => void;
}): Promise<DeepResearchRun> {
  const id = `res-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  params.onProgress?.({ stage: 'planning', detail: 'Planning multi-angle search queries…' });

  let subQueries: string[] = [params.query];
  try {
    const planResult = await generateStructuredJson<{ queries: string[] }>({
      providerSlug: params.providerSlug,
      baseUrl: params.baseUrl,
      envKeyName: params.envKeyName,
      modelKey: params.modelKey,
      systemInstruction:
        'You are a Deep Research query planner. Break the user topic into 4 to 6 diverse, focused web search queries to gather authoritative facts, benchmarks, and recent updates.',
      prompt: `Topic: ${params.query}`,
      structuredOutput: {
        name: 'deep_research_plan',
        schema: {
          type: 'object',
          properties: {
            queries: { type: 'array', items: { type: 'string' } },
          },
          required: ['queries'],
        },
      },
      signal: params.signal,
    });
    if (Array.isArray(planResult.data?.queries) && planResult.data.queries.length > 0) {
      subQueries = planResult.data.queries.slice(0, 6);
    }
  } catch {
    subQueries = [params.query, `${params.query} latest updates`, `${params.query} analysis benchmarks`];
  }

  params.onProgress?.({
    stage: 'searching',
    detail: `Searching ${subQueries.length} angles in parallel…`,
    queries: subQueries,
  });

  const searchBatches = await Promise.all(
    subQueries.map((q) => runLiveWebSearch(q, 4, params.signal).catch(() => ({ source: 'error', results: [] })))
  );

  const uniqueSourcesMap = new Map<string, DeepResearchSource>();
  for (const batch of searchBatches) {
    for (const r of batch.results) {
      if (r.url && !uniqueSourcesMap.has(r.url)) {
        uniqueSourcesMap.set(r.url, { title: r.title || r.url, url: r.url, snippet: r.snippet });
      }
    }
  }
  const sources = Array.from(uniqueSourcesMap.values()).slice(0, 14);

  params.onProgress?.({
    stage: 'reading',
    detail: `Reading top ${Math.min(6, sources.length)} primary sources…`,
    queries: subQueries,
    sourcesCount: sources.length,
  });

  const fetchedPages = await Promise.all(
    sources.slice(0, 6).map(async (src) => {
      const fetched = await runSafeFetchUrl(src.url, params.signal).catch(() => ({
        ok: false,
        url: src.url,
        text: '',
      }));
      return {
        url: src.url,
        title: src.title,
        text: fetched.ok && fetched.text ? fetched.text.slice(0, 3500) : src.snippet || '',
      };
    })
  );

  params.onProgress?.({
    stage: 'synthesizing',
    detail: 'Synthesizing cited research report…',
    queries: subQueries,
    sourcesCount: sources.length,
  });

  const evidenceContext = fetchedPages
    .map((p, idx) => `### Source [${idx + 1}]: ${p.title}\nURL: ${p.url}\n${p.text}`)
    .join('\n\n---\n\n');

  const completion = await routeStreamingCompletion({
    providerSlug: params.providerSlug,
    baseUrl: params.baseUrl,
    envKeyName: params.envKeyName,
    modelKey: params.modelKey,
    systemInstruction:
      'You are an expert Deep Research Analyst. Produce a thorough, well-structured Markdown report using inline citations like [1], [2] matching the provided sources, followed by a References section. Be objective, accurate, and clearly note any gaps.',
    messages: [
      {
        role: 'user',
        content: `Research Question: ${params.query}\n\nSub-queries investigated:\n${subQueries.map((q) => `- ${q}`).join('\n')}\n\nCollected Evidence:\n${evidenceContext}`,
      },
    ],
    maxOutputTokens: 6000,
    reasoningEffort: 'high',
    maxRetries: 1,
    signal: params.signal,
    onChunk: (delta) => params.onChunk?.(delta),
  });

  const finishedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO deep_research_runs (
      id, user_id, conversation_id, query, status, plan_json, sources_json, report_markdown, model_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.conversationId ?? null,
    params.query,
    JSON.stringify(subQueries),
    JSON.stringify(sources),
    completion.fullText,
    params.modelId,
    now,
    finishedAt
  );

  return {
    id,
    userId: params.userId,
    conversationId: params.conversationId ?? null,
    query: params.query,
    status: 'completed',
    plan: subQueries,
    sources,
    reportMarkdown: completion.fullText,
    modelId: params.modelId,
    createdAt: now,
    updatedAt: finishedAt,
  };
}
