import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { chromium } from 'playwright';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';
import type { AttachmentPayload, ImageAspectRatio, ModelCapability, ProviderSlug, ReasoningEffortLevel } from '../shared/types';
import { isChatCapableModel } from '../shared/billingLogic';
import { classifyModelProviderFamily } from '../shared/providerFamilies';
import {
  getFileStudioFormatMeta,
  sanitizeFileStudioFileName,
  type FileStudioAdminConfig,
  type FileStudioAspectRatio,
  type FileStudioFormat,
  type FileStudioImageStyle,
  type FileStudioItemRecord,
  type StructuredDocumentData,
} from '../shared/fileStudio';
import {
  FREEMODEL_BASE_URL,
  getActiveFreeModelApiKeyChain,
  isProviderEnvConfigured,
  routeImageGeneration,
  routeStreamingCompletion,
} from './aiRouter';
import { db, getFileStudioConfig } from './db';

export interface ResolvedFileStudioModel {
  id: string;
  displayName: string;
  modelKey: string;
  providerSlug: ProviderSlug;
  baseUrl: string;
  envKeyName: string;
  maxOutputTokens?: number;
}

export interface PreferredStudioModelContext {
  id?: string;
  modelKey?: string;
  providerSlug?: ProviderSlug;
  displayName?: string;
  capabilities?: string[];
  maxOutputTokens?: number;
}

export interface ImageCandidateModel {
  id?: string;
  displayName: string;
  modelKey: string;
  providerSlug: ProviderSlug;
  baseUrl: string;
}

function parseCapabilitiesJson(raw: unknown): ModelCapability[] {
  if (Array.isArray(raw)) return raw.map((c) => String(c) as ModelCapability);
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((c) => String(c) as ModelCapability);
    } catch {
      // ignore invalid JSON
    }
  }
  return ['chat'];
}

function classifyImageCandidateFamily(candidate: {
  id?: string;
  modelKey: string;
  displayName: string;
  providerSlug: ProviderSlug;
}): string | null {
  return classifyModelProviderFamily({
    id: candidate.id || candidate.modelKey,
    modelKey: candidate.modelKey,
    displayName: candidate.displayName,
    providerSlug: candidate.providerSlug,
    capabilities: ['chat'],
  });
}

export function selectImageCandidateForPreferredModel(
  candidates: ImageCandidateModel[],
  preferredModel?: PreferredStudioModelContext
): ImageCandidateModel | null {
  if (candidates.length === 0) return null;
  if (!preferredModel) return candidates[0];

  if (preferredModel.id) {
    const exactIdMatch = candidates.find((c) => c.id && c.id === preferredModel.id);
    if (exactIdMatch) return exactIdMatch;
  }
  if (preferredModel.modelKey && preferredModel.providerSlug) {
    const exactKeyMatch = candidates.find(
      (c) =>
        c.providerSlug === preferredModel.providerSlug &&
        c.modelKey.toLowerCase() === preferredModel.modelKey!.toLowerCase()
    );
    if (exactKeyMatch) return exactKeyMatch;
  }

  const preferredFamily = classifyModelProviderFamily({
    id: preferredModel.id || preferredModel.modelKey || 'preferred',
    modelKey: preferredModel.modelKey || '',
    displayName: preferredModel.displayName || '',
    providerSlug: preferredModel.providerSlug,
    capabilities: ['chat'],
  });

  let bestCandidate: ImageCandidateModel = candidates[0];
  let bestScore = -1;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const candidateFamily = classifyImageCandidateFamily(candidate);
    let score = candidates.length - i;

    if (preferredFamily && candidateFamily === preferredFamily) {
      score += 1000;
    }
    if (preferredModel.providerSlug && candidate.providerSlug === preferredModel.providerSlug) {
      score += 250;
    }
    if (/gpt-image|gpt-5.*image|gemini-3\.1-flash-image|gemini-2\.5-flash-image|gemini-3-pro-image/i.test(candidate.modelKey)) {
      score += 25;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }

  return bestCandidate;
}

export async function resolveFileStudioModel(preferredModelId?: string): Promise<ResolvedFileStudioModel> {
  const cfg = await getFileStudioConfig();
  const explicitId = (preferredModelId || '').trim();
  const cfgId = (cfg.modelId || 'auto').trim();

  const rows = await db
    .prepare(
      `SELECT m.id, m.display_name, m.model_key, m.capabilities_json, m.max_output_tokens, m.is_active,
              p.slug as provider_slug, p.base_url, p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       ORDER BY m.is_active DESC, p.is_active DESC, m.min_plan_tier ASC, m.display_name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const mapped: Array<ResolvedFileStudioModel & { capabilities: ModelCapability[] }> = rows
    .filter((r) => Boolean(r.is_active) && Boolean(r.provider_active))
    .map((r) => ({
      id: String(r.id),
      displayName: String(r.display_name),
      modelKey: String(r.model_key),
      providerSlug: String(r.provider_slug) as ProviderSlug,
      baseUrl: String(r.base_url || ''),
      envKeyName: String(r.env_key_name || 'FREEMODEL_API_KEY'),
      maxOutputTokens: Number(r.max_output_tokens || 8192),
      capabilities: parseCapabilitiesJson(r.capabilities_json),
    }));

  const configuredChatModels = mapped.filter(
    (m) => isProviderEnvConfigured(m.envKeyName) && isChatCapableModel({ capabilities: m.capabilities })
  );

  for (const targetId of [explicitId, cfgId]) {
    if (!targetId || targetId === 'auto') continue;
    const exact = mapped.find((m) => m.id === targetId);
    if (exact && isProviderEnvConfigured(exact.envKeyName)) {
      if (isChatCapableModel({ capabilities: exact.capabilities })) {
        return exact;
      }
      // If user picked an image/video-only model and then asked for a text document (PDF/DOCX/etc.),
      // stay inside the same provider family first before falling back to other models.
      const targetFamily = classifyModelProviderFamily({
        id: exact.id,
        modelKey: exact.modelKey,
        displayName: exact.displayName,
        providerSlug: exact.providerSlug,
        capabilities: ['chat'],
      });
      const sameFamilyChat = configuredChatModels.find(
        (m) =>
          classifyModelProviderFamily({
            id: m.id,
            modelKey: m.modelKey,
            displayName: m.displayName,
            providerSlug: m.providerSlug,
            capabilities: ['chat'],
          }) === targetFamily
      );
      if (sameFamilyChat) {
        return sameFamilyChat;
      }
    }
  }

  const preferred =
    configuredChatModels.find((m) => /gpt-6-luna|gpt-4o|claude-haiku|gemini/i.test(m.modelKey)) ||
    configuredChatModels[0];

  if (preferred) {
    return preferred;
  }

  return {
    id: 'auto-openrouter',
    displayName: 'OpenRouter Auto',
    modelKey: 'openai/gpt-6-luna',
    providerSlug: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    envKeyName: 'OPENROUTER_API_KEY',
    maxOutputTokens: 8192,
  };
}

export async function getHybridImageProvidersReadiness(): Promise<{
  freeKeyless: boolean;
  builtInDesign: boolean;
  paidImageApi: boolean;
  paidModelName: string | null;
}> {
  const paidRow = await findConfiguredPaidImageModel();
  return {
    freeKeyless: false,
    builtInDesign: true,
    paidImageApi: Boolean(paidRow),
    paidModelName: paidRow ? paidRow.displayName : null,
  };
}

async function findConfiguredPaidImageModel(preferredModel?: PreferredStudioModelContext): Promise<ImageCandidateModel | null> {
  const pool: ImageCandidateModel[] = [];
  const pushUnique = (item: ImageCandidateModel) => {
    if (
      !pool.some(
        (existing) =>
          existing.providerSlug === item.providerSlug &&
          existing.modelKey.toLowerCase() === item.modelKey.toLowerCase()
      )
    ) {
      pool.push(item);
    }
  };



  const rows = await db
    .prepare(
      `SELECT m.id, m.display_name, m.model_key, m.capabilities_json,
              p.slug as provider_slug, p.base_url, p.env_key_name
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1
       ORDER BY m.min_plan_tier ASC, m.display_name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  for (const r of rows) {
    const caps = parseCapabilitiesJson(r.capabilities_json);
    const envKeyName = String(r.env_key_name || '');
    if (!caps.includes('image') || !isProviderEnvConfigured(envKeyName)) continue;
    pushUnique({
      id: String(r.id),
      displayName: String(r.display_name),
      modelKey: String(r.model_key),
      providerSlug: String(r.provider_slug) as ProviderSlug,
      baseUrl: String(r.base_url || ''),
    });
  }



  if (isProviderEnvConfigured('OPENROUTER_API_KEY')) {
    pushUnique({
      displayName: 'GPT Image 1 (OpenRouter)',
      modelKey: 'openai/gpt-image-1',
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
    });
  }

  return selectImageCandidateForPreferredModel(pool, preferredModel);
}

async function runFileStudioLlm(params: {
  systemInstruction: string;
  userPrompt: string;
  maxOutputTokens?: number;
  preferredModelId?: string;
  reasoningEffort?: ReasoningEffortLevel;
  attachments?: AttachmentPayload[];
  signal?: AbortSignal;
}): Promise<{ text: string; modelDisplayName: string }> {
  const model = await resolveFileStudioModel(params.preferredModelId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 75_000);
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  const resolvedMaxOutputTokens = Math.max(
    params.maxOutputTokens ?? 6144,
    Math.min(12288, model.maxOutputTokens || 8192)
  );

  try {
    const res = await routeStreamingCompletion({
      providerSlug: model.providerSlug,
      baseUrl: model.baseUrl,
      envKeyName: model.envKeyName,
      modelKey: model.modelKey,
      messages: [
        {
          role: 'user',
          content: params.userPrompt,
          ...(params.attachments && params.attachments.length > 0 ? { attachments: params.attachments } : {}),
        },
      ],
      systemInstruction: params.systemInstruction,
      maxOutputTokens: resolvedMaxOutputTokens,
      reasoningEffort: params.reasoningEffort,
      maxRetries: 1,
      signal: controller.signal,
      onChunk: () => {
        // Non-streaming aggregation
      },
    });
    return { text: res.fullText.trim(), modelDisplayName: model.displayName };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

function extractCodeFenceOrRaw(raw: string, expectedLang?: string): string {
  const trimmed = (raw || '').trim();
  const fenceRegex = expectedLang
    ? new RegExp(`\`\`\`(?:${expectedLang})?\\s*([\\s\\S]*?)\`\`\``, 'i')
    : /```[a-z0-9_-]*\s*([\s\S]*?)```/i;
  const match = trimmed.match(fenceRegex);
  return (match?.[1] || trimmed).trim();
}

function extractJsonSafe(raw: string): Record<string, unknown> | null {
  const cleaned = extractCodeFenceOrRaw(raw, 'json');
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(cleaned.slice(start, end + 1));
        if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function sanitizeGeneratedSvg(rawSvg: string, width = 1024, height = 1024): string {
  let svg = extractCodeFenceOrRaw(rawSvg, 'svg|xml');
  const start = svg.search(/<svg[\s>]/i);
  const end = svg.toLowerCase().lastIndexOf('</svg>');
  if (start >= 0 && end > start) {
    svg = svg.slice(start, end + 6);
  }
  if (!/^<svg[\s>]/i.test(svg)) {
    return buildFallbackSvgGraphic('Studio Design', width, height);
  }
  // Strip any executable or unsafe SVG constructs
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '');
  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox\s*=/i.test(svg)) {
    svg = svg.replace(/^<svg/i, `<svg viewBox="0 0 ${width} ${height}"`);
  }
  return svg;
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildFallbackSvgGraphic(title: string, width: number, height: number): string {
  const safeTitle = escapeXml((title || 'Creative Visual').slice(0, 64));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0F172A"/>
      <stop offset="55%" stop-color="#1E293B"/>
      <stop offset="100%" stop-color="#312E81"/>
    </linearGradient>
    <linearGradient id="acc" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#F59E0B"/>
      <stop offset="100%" stop-color="#4F6BFF"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  <circle cx="${Math.round(width * 0.82)}" cy="${Math.round(height * 0.22)}" r="${Math.round(Math.min(width, height) * 0.28)}" fill="#4F6BFF" opacity="0.16"/>
  <circle cx="${Math.round(width * 0.18)}" cy="${Math.round(height * 0.8)}" r="${Math.round(Math.min(width, height) * 0.24)}" fill="#F59E0B" opacity="0.14"/>
  <rect x="${Math.round(width * 0.08)}" y="${Math.round(height * 0.1)}" width="${Math.round(width * 0.84)}" height="${Math.round(height * 0.8)}" rx="28" fill="#0B1120" fill-opacity="0.55" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="2"/>
  <rect x="${Math.round(width * 0.14)}" y="${Math.round(height * 0.42)}" width="96" height="8" rx="4" fill="url(#acc)"/>
  <text x="${Math.round(width * 0.14)}" y="${Math.round(height * 0.52)}" fill="#FFFFFF" font-family="'Inter', 'Noto Serif Bengali', -apple-system, BlinkMacSystemFont, sans-serif" font-size="${Math.round(Math.min(width, height) * 0.055)}" font-weight="700">${safeTitle}</text>
  <text x="${Math.round(width * 0.14)}" y="${Math.round(height * 0.6)}" fill="#94A3B8" font-family="'Inter', 'Noto Serif Bengali', -apple-system, BlinkMacSystemFont, sans-serif" font-size="${Math.round(Math.min(width, height) * 0.028)}">Generated with SostaAI Design Engine</text>
</svg>`;
}

function getDimensionsForAspectRatio(aspectRatio: FileStudioAspectRatio): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '9:16':
      return { width: 720, height: 1280 };
    case '4:3':
      return { width: 1024, height: 768 };
    case '3:4':
      return { width: 768, height: 1024 };
    case '1:1':
    default:
      return { width: 1024, height: 1024 };
  }
}

export function shouldPreferBuiltInDesign(
  prompt: string,
  style: FileStudioImageStyle = 'auto'
): boolean {
  if (style === 'poster' || style === 'logo' || style === 'infographic') return true;
  if (style === 'photo' || style === 'illustration') return false;
  const text = (prompt || '').toLowerCase();
  const hasBanglaText = /[\u0980-\u09FF]/.test(prompt || '');
  const designKeywords =
    /\b(logo|poster|banner|flyer|infographic|diagram|flowchart|chart|certificate|thumbnail|card|invitation|badge|icon|svg|vector|wireframe|ui mockup|social post|offer|discount|ব্যানার|পোস্টার|লোগো|কার্ড|অফার|ডিজাইন|চার্ট)\b/i;
  if (designKeywords.test(text)) return true;
  if (hasBanglaText && /(লিখ|টেক্সট|শপ|দোকান|ডিসকাউন্ট|বিজ্ঞাপন|শুভেচ্ছা|ঈদ|অভিনন্দন)/.test(prompt)) {
    return true;
  }
  return false;
}

function extractDesignHtmlDocument(raw: string, width: number, height: number): string | null {
  let text = (raw || '').trim();
  const fenceMatch = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  } else {
    text = text.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/i, '').trim();
  }
  const docIdx = text.search(/<!doctype\s+html/i);
  const htmlIdx = text.search(/<html[\s>]/i);
  const startIdx = docIdx !== -1 ? docIdx : htmlIdx;
  if (startIdx !== -1) {
    let extracted = text.slice(startIdx);
    const endIdx = extracted.search(/<\/html\s*>/i);
    if (endIdx !== -1) {
      extracted = extracted.slice(0, endIdx + 7);
    } else if (extracted.length >= 200) {
      if (!/<\/body\s*>/i.test(extracted)) extracted += '\n</body>';
      extracted += '\n</html>';
    }
    if (extracted.length >= 200) {
      return extracted;
    }
  }
  // If the model returned a raw <svg> or fragment, wrap it in a crisp full-bleed HTML shell
  if (/<svg[\s>]/i.test(text) || /<div[\s>]/i.test(text)) {
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: #090d16; font-family: 'Inter', 'Noto Sans Bengali', 'Noto Serif Bengali', 'Nirmala UI', system-ui, sans-serif; }
</style>
</head>
<body>${text}</body>
</html>`;
  }
  return null;
}

async function renderHtmlToHdPngBuffer(
  html: string,
  width: number,
  height: number
): Promise<Buffer | null> {
  const executablePath = resolvePlaywrightChromiumExecutable();
  if (!executablePath) return null;

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      timeout: 15_000,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    // Self-contained lifetime guarantee: block external network calls so renders never hang or fail offline
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('data:') || url.startsWith('blob:') || url === 'about:blank') {
        return route.continue();
      }
      return route.abort();
    });
    await page.setContent(html, { waitUntil: 'load', timeout: 12_000 });
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    const pngUint8 = await page.screenshot({
      type: 'png',
      fullPage: false,
      clip: { x: 0, y: 0, width, height },
    });
    const buf = Buffer.from(pngUint8);
    return buf.length > 500 ? buf : null;
  } catch (err) {
    console.warn(
      '[FileStudio] Built-in HD PNG render failed, falling back to SVG:',
      err instanceof Error ? err.message : err
    );
    return null;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

async function generateBuiltInHdStudioPng(params: {
  prompt: string;
  aspectRatio: FileStudioAspectRatio;
  style: FileStudioImageStyle;
  preferredModelId?: string;
  reasoningEffort?: ReasoningEffortLevel;
  attachments?: AttachmentPayload[];
  signal?: AbortSignal;
}): Promise<{ png: Buffer | null; svgFallback: string; modelDisplayName: string }> {
  const { width, height } = getDimensionsForAspectRatio(params.aspectRatio);
  const systemInstruction = `You are an elite Creative Director & Visual Designer at a world-class design studio.
Create a 100% self-contained, agency-grade HTML5 + CSS3 + inline SVG visual artwork sized EXACTLY to ${width}px × ${height}px.
This will be rendered at 2x Retina resolution to a crisp HD PNG image — design it like a $5,000 commercial poster, social banner, YouTube thumbnail, product showcase, or editorial infographic!

STRICT DESIGN & TECHNICAL RULES:
1. Viewport: html, body MUST be \`width: ${width}px; height: ${height}px; margin: 0; overflow: hidden; position: relative;\`.
2. Zero External Assets: NEVER use external image URLs, external CSS/JS CDNs, or \`<script>\` network fetches. Build all illustrations, icons, charts, lighting, mesh gradients, grain textures, 3D-like depth cards, and badges purely with CSS3 + layered inline \`<svg>\`.
3. Rich Visual Depth: Use multi-stop radial/linear mesh gradients, soft ambient glow orbs, subtle SVG noise/grid/halftone texture, glassmorphic cards (\`backdrop-filter: blur(...)\`), crisp drop-shadows, and high-contrast focal hierarchy.
4. Typography (Bangla & English): Use \`font-family: 'Noto Sans Bengali', 'Noto Serif Bengali', 'Nirmala UI', 'Inter', system-ui, -apple-system, sans-serif;\` with bold display headlines, clean sub-copy, generous padding (no clipped text!), and zero overlapping words.
5. Style Preference: ${params.style}. Match the mood, color palette, and composition to this style and the user's prompt.
6. Output ONLY raw HTML starting with \`<!DOCTYPE html>\` and ending with \`</html>\`. No markdown explanations.`;

  try {
    const out = await runFileStudioLlm({
      systemInstruction,
      userPrompt: `Design a studio-grade ${width}x${height} (${params.aspectRatio}) visual artwork for:\n${params.prompt}`,
      maxOutputTokens: 6144,
      preferredModelId: params.preferredModelId,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    const html = extractDesignHtmlDocument(out.text, width, height);
    if (html) {
      const png = await renderHtmlToHdPngBuffer(html, width, height);
      if (png) {
        return {
          png,
          svgFallback: '',
          modelDisplayName: out.modelDisplayName,
        };
      }
    }
    // If HTML->PNG failed (e.g. Chromium unavailable), gracefully fall back to SVG
    const svgFallback = sanitizeGeneratedSvg(out.text, width, height);
    return {
      png: null,
      svgFallback,
      modelDisplayName: out.modelDisplayName,
    };
  } catch {
    return {
      png: null,
      svgFallback: buildFallbackSvgGraphic(params.prompt, width, height),
      modelDisplayName: 'Built-in Vector Fallback',
    };
  }
}

async function generateBuiltInDesignSvg(params: {
  prompt: string;
  aspectRatio: FileStudioAspectRatio;
  style: FileStudioImageStyle;
  preferredModelId?: string;
  reasoningEffort?: ReasoningEffortLevel;
  attachments?: AttachmentPayload[];
  signal?: AbortSignal;
}): Promise<{ svg: string; modelDisplayName: string }> {
  const { width, height } = getDimensionsForAspectRatio(params.aspectRatio);
  const systemInstruction = `You are a world-class Graphic Designer & Vector Illustrator.
Create a crisp, visually stunning, complete standalone SVG graphic matching the user's prompt.
RULES:
1. Output ONLY raw <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">...</svg> code. No explanations, no markdown outside SVG.
2. NEVER use <script>, <foreignObject>, external image hrefs, or inline event handlers.
3. Use rich layered gradients, subtle geometric depth, crisp typography, generous whitespace, balanced visual hierarchy, and tasteful accent highlights.
4. Use font-family="'Inter', 'Noto Serif Bengali', -apple-system, BlinkMacSystemFont, sans-serif" for all English and Bangla/Bengali text with generous line spacing and clear contrast.
5. Style preference: ${params.style}.`;

  try {
    const out = await runFileStudioLlm({
      systemInstruction,
      userPrompt: `Design this graphic (${width}x${height}): ${params.prompt}`,
      maxOutputTokens: 4096,
      preferredModelId: params.preferredModelId,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    return {
      svg: sanitizeGeneratedSvg(out.text, width, height),
      modelDisplayName: out.modelDisplayName,
    };
  } catch {
    return {
      svg: buildFallbackSvgGraphic(params.prompt, width, height),
      modelDisplayName: 'Built-in Vector Fallback',
    };
  }
}

export async function generateHybridImage(params: {
  prompt: string;
  aspectRatio: FileStudioAspectRatio;
  style: FileStudioImageStyle;
  config: FileStudioAdminConfig;
  preferredModel?: PreferredStudioModelContext;
  reasoningEffort?: ReasoningEffortLevel;
  attachments?: AttachmentPayload[];
  signal?: AbortSignal;
}): Promise<{
  title: string;
  format: 'image' | 'svg';
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  engineLabel: string;
  previewKind: 'image' | 'svg';
  previewText?: string;
  binaryBase64: string;
  aspectRatio: FileStudioAspectRatio;
}> {
  const cleanPrompt = params.prompt.trim();
  const title = cleanPrompt.slice(0, 56);
  const preferDesign = shouldPreferBuiltInDesign(cleanPrompt, params.style);

  const canPaid = params.config.enablePaidImageApi && params.config.imageMode !== 'free-only' && params.config.imageMode !== 'design-only';
  const canDesign = params.config.enableBuiltInDesignEngine || params.config.imageMode === 'design-only' || params.config.imageMode === 'free-only';

  type Tier = 'paid' | 'design';
  let order: Tier[];
  if (params.config.imageMode === 'design-only' || params.config.imageMode === 'free-only') {
    order = ['design'];
  } else {
    // Always prefer configured Paid Image API first (matched to user's selected model family), with Built-in Design Engine fallback
    order = ['paid', 'design'];
  }

  const refImageAtt = (params.attachments || []).find(
    (a) =>
      a.kind === 'image' &&
      a.dataBase64 &&
      (a.mimeType === 'image/png' || a.mimeType === 'image/jpeg' || a.mimeType === 'image/webp')
  );

  let lastErr: unknown = null;

  for (const tier of order) {
    if (tier === 'paid' && canPaid) {
      const paidModel = await findConfiguredPaidImageModel(params.preferredModel);
      if (paidModel) {
        try {
          const paidPrompt = preferDesign
            ? `${cleanPrompt}\n\nTypography style: Use clean modern Inter-style geometric sans-serif for English text and crisp Noto Serif Bengali typography for any Bangla text, with strong visual hierarchy and zero garbled characters.`
            : cleanPrompt;
          const out = await routeImageGeneration({
            providerSlug: paidModel.providerSlug,
            baseUrl: paidModel.baseUrl,
            modelKey: paidModel.modelKey,
            prompt: paidPrompt,
            aspectRatio: params.aspectRatio as ImageAspectRatio,
            referenceImage: refImageAtt?.dataBase64
              ? {
                  dataBase64: refImageAtt.dataBase64,
                  mimeType: refImageAtt.mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
                }
              : undefined,
          });
          const dataMatch = out.imageDataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
          if (dataMatch) {
            const mimeType = dataMatch[1].toLowerCase();
            const base64 = dataMatch[2];
            const ext = mimeType.includes('jpeg') ? '.jpg' : mimeType.includes('webp') ? '.webp' : '.png';
            const sizeBytes = Buffer.byteLength(base64, 'base64');
            return {
              title,
              format: 'image',
              mimeType,
              fileName: sanitizeFileStudioFileName(title, ext),
              sizeBytes,
              engineLabel: `Paid API · ${paidModel.displayName}`,
              previewKind: 'image',
              binaryBase64: base64,
              aspectRatio: params.aspectRatio,
            };
          }
        } catch (err) {
          lastErr = err;
        }
      }
      continue;
    }

    if (tier === 'design' && canDesign) {
      const hdRes = await generateBuiltInHdStudioPng({
        prompt: cleanPrompt,
        aspectRatio: params.aspectRatio,
        style: params.style,
        preferredModelId: params.preferredModel?.id,
        reasoningEffort: params.reasoningEffort,
        attachments: params.attachments,
        signal: params.signal,
      });
      if (hdRes.png) {
        return {
          title,
          format: 'image',
          mimeType: 'image/png',
          fileName: sanitizeFileStudioFileName(title, '.png'),
          sizeBytes: hdRes.png.length,
          engineLabel: `Built-in HD Studio Engine · ${hdRes.modelDisplayName}`,
          previewKind: 'image',
          binaryBase64: hdRes.png.toString('base64'),
          aspectRatio: params.aspectRatio,
        };
      }
      const buf = Buffer.from(hdRes.svgFallback, 'utf8');
      return {
        title,
        format: 'image',
        mimeType: 'image/svg+xml',
        fileName: sanitizeFileStudioFileName(title, '.svg'),
        sizeBytes: buf.length,
        engineLabel: `Built-in Design Engine · ${hdRes.modelDisplayName}`,
        previewKind: 'svg',
        previewText: hdRes.svgFallback,
        binaryBase64: buf.toString('base64'),
        aspectRatio: params.aspectRatio,
      };
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('No image engine is enabled in Admin Panel → File & Image Studio.');
}

// ============================================================================
// REAL BINARY DOCUMENT BUILDERS (PDF, DOCX, XLSX, PPTX, XML, CSV, JSON, HTML)
// ============================================================================

function normalizeStructuredDoc(
  raw: Record<string, unknown> | null,
  fallbackPrompt: string
): StructuredDocumentData {
  const title =
    typeof raw?.title === 'string' && raw.title.trim()
      ? raw.title.trim().slice(0, 140)
      : fallbackPrompt.trim().slice(0, 72) || 'Generated Document';
  const subtitle = typeof raw?.subtitle === 'string' ? raw.subtitle.trim() : undefined;
  const author = typeof raw?.author === 'string' ? raw.author.trim() : undefined;
  const date =
    typeof raw?.date === 'string' && raw.date.trim()
      ? raw.date.trim()
      : new Date().toISOString().slice(0, 10);

  const rawSections = Array.isArray(raw?.sections) ? raw.sections : [];
  const sections: StructuredDocumentData['sections'] = rawSections
    .map((s) => {
      if (!s || typeof s !== 'object') return null;
      const obj = s as Record<string, unknown>;
      const heading = typeof obj.heading === 'string' ? obj.heading.trim() : 'Section';
      const paragraphs = Array.isArray(obj.paragraphs)
        ? obj.paragraphs.map((p) => String(p ?? '').trim()).filter(Boolean)
        : [];
      const bullets = Array.isArray(obj.bullets)
        ? obj.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
        : [];
      let table: { headers: string[]; rows: string[][] } | undefined;
      if (obj.table && typeof obj.table === 'object') {
        const t = obj.table as Record<string, unknown>;
        const headers = Array.isArray(t.headers)
          ? t.headers.map((h) => String(h ?? '').trim())
          : [];
        const rows = Array.isArray(t.rows)
          ? t.rows
              .filter((r) => Array.isArray(r))
              .map((r) => (r as unknown[]).map((c) => String(c ?? '').trim()))
          : [];
        if (headers.length > 0 || rows.length > 0) {
          table = { headers, rows };
        }
      }
      return { heading, paragraphs, bullets, table };
    })
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  if (sections.length === 0) {
    sections.push({
      heading: 'Overview',
      paragraphs: [fallbackPrompt.trim() || 'Generated content.'],
      bullets: [],
    });
  }

  const rawSheets = Array.isArray(raw?.sheets) ? raw.sheets : undefined;
  const sheets = rawSheets
    ? rawSheets
        .map((sh, idx) => {
          if (!sh || typeof sh !== 'object') return null;
          const obj = sh as Record<string, unknown>;
          const name = (typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `Sheet ${idx + 1}`).slice(0, 31);
          const headers = Array.isArray(obj.headers)
            ? obj.headers.map((h) => String(h ?? '').trim())
            : [];
          const rows = Array.isArray(obj.rows)
            ? obj.rows
                .filter((r) => Array.isArray(r))
                .map((r) =>
                  (r as unknown[]).map((cell) =>
                    typeof cell === 'number' ? cell : String(cell ?? '').trim()
                  )
                )
            : [];
          return { name, headers, rows };
        })
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
    : undefined;

  const rawSlides = Array.isArray(raw?.slides) ? raw.slides : undefined;
  const slides = rawSlides
    ? rawSlides
        .map((sl, idx) => {
          if (!sl || typeof sl !== 'object') return null;
          const obj = sl as Record<string, unknown>;
          const slTitle =
            typeof obj.title === 'string' && obj.title.trim()
              ? obj.title.trim()
              : `Slide ${idx + 1}`;
          const slSub = typeof obj.subtitle === 'string' ? obj.subtitle.trim() : undefined;
          const bullets = Array.isArray(obj.bullets)
            ? obj.bullets.map((b) => String(b ?? '').trim()).filter(Boolean)
            : [];
          const accentColor =
            typeof obj.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(obj.accentColor.trim())
              ? obj.accentColor.trim()
              : '#4F6BFF';
          const notes = typeof obj.notes === 'string' ? obj.notes.trim() : undefined;
          return { title: slTitle, subtitle: slSub, bullets, accentColor, notes };
        })
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
    : undefined;

  return { title, subtitle, author, date, sections, sheets, slides };
}

export function parsePlainTextToStructuredDoc(
  rawText: string,
  fallbackPrompt: string
): StructuredDocumentData {
  const cleaned = (rawText || '').trim();
  if (!cleaned) {
    return normalizeStructuredDoc(null, fallbackPrompt);
  }
  const lines = cleaned.split(/\r?\n/);
  let title = fallbackPrompt.trim().slice(0, 72) || 'Generated Document';
  const sections: StructuredDocumentData['sections'] = [];
  let currentSec: { heading: string; paragraphs: string[]; bullets: string[] } | null = null;

  const flushSection = () => {
    if (currentSec && (currentSec.paragraphs.length > 0 || currentSec.bullets.length > 0)) {
      sections.push(currentSec);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#\s+/.test(line) && sections.length === 0 && !currentSec) {
      title = line.replace(/^#\s+/, '').trim().slice(0, 140) || title;
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) {
      flushSection();
      currentSec = {
        heading: line.replace(/^#{1,3}\s+/, '').trim().slice(0, 120) || 'Section',
        paragraphs: [],
        bullets: [],
      };
      continue;
    }
    if (!currentSec) {
      currentSec = { heading: 'Details', paragraphs: [], bullets: [] };
    }
    if (/^[-*•]\s+/.test(line)) {
      currentSec.bullets.push(line.replace(/^[-*•]\s+/, '').trim());
    } else {
      currentSec.paragraphs.push(line);
    }
  }
  flushSection();

  if (sections.length === 0) {
    return normalizeStructuredDoc(null, cleaned.slice(0, 4000));
  }
  return {
    title,
    date: new Date().toISOString().slice(0, 10),
    sections,
  };
}

export async function buildDocxBuffer(doc: StructuredDocumentData): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: doc.title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 140 },
    }),
  ];

  if (doc.subtitle || doc.date) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: [doc.subtitle, doc.author, doc.date].filter(Boolean).join('  •  '),
            color: '64748B',
            size: 20,
          }),
        ],
        spacing: { after: 280 },
      })
    );
  }

  for (const sec of doc.sections) {
    children.push(
      new Paragraph({
        text: sec.heading,
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 240, after: 100 },
      })
    );
    for (const p of sec.paragraphs || []) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: p, size: 22 })],
          spacing: { after: 120 },
        })
      );
    }
    for (const b of sec.bullets || []) {
      children.push(
        new Paragraph({
          text: b,
          bullet: { level: 0 },
          spacing: { after: 80 },
        })
      );
    }
    if (sec.table && (sec.table.headers.length > 0 || sec.table.rows.length > 0)) {
      const tableRows: TableRow[] = [];
      if (sec.table.headers.length > 0) {
        tableRows.push(
          new TableRow({
            tableHeader: true,
            children: sec.table.headers.map(
              (h) =>
                new TableCell({
                  shading: { type: ShadingType.CLEAR, fill: 'EEF2FF' },
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.LEFT,
                      children: [new TextRun({ text: h, bold: true, size: 20, color: '1E293B' })],
                    }),
                  ],
                })
            ),
          })
        );
      }
      for (const row of sec.table.rows) {
        tableRows.push(
          new TableRow({
            children: row.map(
              (cell) =>
                new TableCell({
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: cell, size: 20 })],
                    }),
                  ],
                })
            ),
          })
        );
      }
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
            insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: 'E2E8F0' },
            insideVertical: { style: BorderStyle.SINGLE, size: 2, color: 'E2E8F0' },
          },
          rows: tableRows,
        })
      );
      children.push(new Paragraph({ text: '', spacing: { after: 140 } }));
    }
  }

  const wordDoc = new Document({
    creator: 'SostaAI File Studio',
    title: doc.title,
    sections: [{ children }],
  });
  return Buffer.from(await Packer.toBuffer(wordDoc));
}

export function buildXlsxBuffer(doc: StructuredDocumentData): Buffer {
  const wb = XLSX.utils.book_new();
  const sheets =
    doc.sheets && doc.sheets.length > 0
      ? doc.sheets
      : [
          {
            name: 'Data',
            headers: doc.sections[0]?.table?.headers || ['Section', 'Details'],
            rows:
              doc.sections[0]?.table?.rows ||
              doc.sections.map((s) => [
                s.heading,
                [...(s.paragraphs || []), ...(s.bullets || [])].join(' | '),
              ]),
          },
        ];

  sheets.forEach((sh, idx) => {
    const safeName = (sh.name || `Sheet ${idx + 1}`).replace(/[\\/*?:[\]]/g, '').slice(0, 31) || `Sheet${idx + 1}`;
    const safeCell = (val: string | number): string | number => {
      if (typeof val !== 'string') return val;
      if (/^[=+\-@\t\r]/.test(val)) return `'${val}`;
      return val;
    };
    const aoa: Array<Array<string | number>> = [];
    if (sh.headers.length > 0) aoa.push(sh.headers.map(safeCell));
    sh.rows.forEach((r) => aoa.push(r.map(safeCell)));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const colCount = Math.max(1, sh.headers.length, ...sh.rows.map((r) => r.length));
    ws['!cols'] = Array.from({ length: colCount }, (_, colIdx) => {
      const maxLen = Math.max(
        10,
        ...aoa.map((row) => String(row[colIdx] ?? '').length + 4)
      );
      return { wch: Math.min(48, maxLen) };
    });
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  });

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export async function buildPptxBuffer(doc: StructuredDocumentData): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = doc.title;
  pptx.author = doc.author || 'SostaAI File Studio';

  // Cover slide
  const cover = pptx.addSlide();
  cover.background = { color: '0F172A' };
  cover.addShape(pptx.ShapeType.rect, {
    x: 0.7,
    y: 1.5,
    w: 1.1,
    h: 0.1,
    fill: { color: 'F59E0B' },
  });
  cover.addText(doc.title, {
    x: 0.7,
    y: 1.8,
    w: 11.8,
    h: 1.6,
    fontSize: 36,
    bold: true,
    color: 'FFFFFF',
    fontFace: 'Arial',
  });
  if (doc.subtitle || doc.date) {
    cover.addText([doc.subtitle, doc.date].filter(Boolean).join('  •  '), {
      x: 0.7,
      y: 3.6,
      w: 11.5,
      h: 0.9,
      fontSize: 16,
      color: '94A3B8',
      fontFace: 'Arial',
    });
  }

  const slides =
    doc.slides && doc.slides.length > 0
      ? doc.slides
      : doc.sections.map((s) => ({
          title: s.heading,
          subtitle: s.paragraphs?.[0],
          bullets: [...(s.bullets || []), ...(s.paragraphs?.slice(1) || [])],
          accentColor: '#4F6BFF',
          notes: undefined as string | undefined,
        }));

  slides.forEach((sl, index) => {
    const slide = pptx.addSlide();
    slide.background = { color: 'F8FAFC' };
    const accentHex = (sl.accentColor || '#4F6BFF').replace('#', '');
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 13.33,
      h: 0.12,
      fill: { color: accentHex },
    });
    slide.addText(`${String(index + 1).padStart(2, '0')}  |  ${doc.title}`, {
      x: 0.7,
      y: 0.35,
      w: 10,
      h: 0.35,
      fontSize: 10,
      color: '64748B',
      fontFace: 'Arial',
    });
    slide.addText(sl.title, {
      x: 0.7,
      y: 0.85,
      w: 11.8,
      h: 0.8,
      fontSize: 26,
      bold: true,
      color: '0F172A',
      fontFace: 'Arial',
    });
    if (sl.subtitle) {
      slide.addText(sl.subtitle, {
        x: 0.7,
        y: 1.65,
        w: 11.8,
        h: 0.65,
        fontSize: 14,
        color: '475569',
        fontFace: 'Arial',
      });
    }
    const bulletItems = (sl.bullets || []).slice(0, 7);
    if (bulletItems.length > 0) {
      slide.addText(
        bulletItems.map((b) => ({ text: b, options: { bullet: true, paraSpaceAfter: 10 } })),
        {
          x: 0.85,
          y: sl.subtitle ? 2.45 : 1.9,
          w: 11.5,
          h: 4.5,
          fontSize: 16,
          color: '1E293B',
          fontFace: 'Arial',
          valign: 'top',
        }
      );
    }
    if (sl.notes) {
      slide.addNotes(sl.notes);
    }
  });

  const out = await pptx.write({ outputType: 'nodebuffer' });
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

function toWinAnsiSafe(text: string): string {
  // Standard PDF Helvetica supports WinAnsi (Latin-1); replace unsupported glyphs gracefully for server fallback
  return (text || '')
    .replace(/[•▪◦]/g, '-')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [''];
}

let cachedPdfFontFaceCss: string | null = null;

function getEmbeddedPdfFontFaceCss(): string {
  if (cachedPdfFontFaceCss !== null) {
    return cachedPdfFontFaceCss;
  }
  const fontSpecs: Array<{ family: string; weight: number; paths: string[] }> = [
    {
      family: 'SostaNotoSans',
      weight: 400,
      paths: ['/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf'],
    },
    {
      family: 'SostaNotoSans',
      weight: 700,
      paths: ['/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf'],
    },
    {
      family: 'SostaNotoBengali',
      weight: 400,
      paths: [
        '/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf',
        '/usr/share/fonts/truetype/noto/NotoSerifBengali-Regular.ttf',
      ],
    },
    {
      family: 'SostaNotoBengali',
      weight: 700,
      paths: [
        '/usr/share/fonts/truetype/noto/NotoSansBengali-Bold.ttf',
        '/usr/share/fonts/truetype/noto/NotoSerifBengali-Bold.ttf',
      ],
    },
    {
      family: 'SostaNotoDevanagari',
      weight: 400,
      paths: ['/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf'],
    },
    {
      family: 'SostaNotoDevanagari',
      weight: 700,
      paths: ['/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf'],
    },
    {
      family: 'SostaNotoArabic',
      weight: 400,
      paths: ['/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf'],
    },
    {
      family: 'SostaNotoArabic',
      weight: 700,
      paths: ['/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf'],
    },
  ];

  const rules: string[] = [];
  for (const spec of fontSpecs) {
    const found = spec.paths.find((p) => {
      try {
        return fs.existsSync(p);
      } catch {
        return false;
      }
    });
    if (!found) continue;
    try {
      const b64 = fs.readFileSync(found).toString('base64');
      rules.push(
        `@font-face { font-family: '${spec.family}'; src: url(data:font/ttf;base64,${b64}) format('truetype'); font-weight: ${spec.weight}; font-style: normal; font-display: swap; }`
      );
    } catch {
      // Ignore unreadable font file
    }
  }
  cachedPdfFontFaceCss = rules.join('\n');
  return cachedPdfFontFaceCss;
}

function resolvePlaywrightChromiumExecutable(): string | null {
  const candidates: string[] = [];
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()) {
    candidates.push(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.trim());
  }
  try {
    const defaultExe = chromium.executablePath();
    if (defaultExe) candidates.push(defaultExe);
  } catch {
    // Ignore executablePath errors
  }

  try {
    const msDir = '/ms-playwright';
    if (fs.existsSync(msDir)) {
      const entries = fs
        .readdirSync(msDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort()
        .reverse();
      for (const dir of entries) {
        if (dir.startsWith('chromium_headless_shell-')) {
          candidates.push(path.join(msDir, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
        } else if (dir.startsWith('chromium-')) {
          candidates.push(path.join(msDir, dir, 'chrome-linux', 'chrome'));
          candidates.push(path.join(msDir, dir, 'chrome-linux64', 'chrome'));
        }
      }
    }
  } catch {
    // Ignore scan failure
  }

  candidates.push(
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  );
  if (process.env.LOCALAPPDATA) {
    candidates.push(
      path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
    );
  }

  for (const exe of candidates) {
    try {
      if (exe && fs.existsSync(exe)) {
        return exe;
      }
    } catch {
      // Continue
    }
  }
  return null;
}

function buildPrintablePdfHtml(doc: StructuredDocumentData): string {
  const fontCss = getEmbeddedPdfFontFaceCss();
  const meta = [doc.subtitle, doc.author, doc.date].filter(Boolean).join('  •  ');
  const hasArabic = /[\u0600-\u06FF]/.test(JSON.stringify(doc));
  const sectionsHtml = doc.sections
    .map((sec) => {
      const parasHtml = (sec.paragraphs || [])
        .map((p) => `<p>${escapeXml(p)}</p>`)
        .join('');
      const bulletsHtml =
        sec.bullets && sec.bullets.length > 0
          ? `<ul>${sec.bullets.map((b) => `<li>${escapeXml(b)}</li>`).join('')}</ul>`
          : '';
      const tableHtml =
        sec.table && (sec.table.headers.length > 0 || sec.table.rows.length > 0)
          ? `<table>
              ${
                sec.table.headers.length > 0
                  ? `<thead><tr>${sec.table.headers.map((h) => `<th>${escapeXml(h)}</th>`).join('')}</tr></thead>`
                  : ''
              }
              <tbody>
                ${sec.table.rows
                  .map(
                    (row) =>
                      `<tr>${row.map((cell) => `<td>${escapeXml(cell)}</td>`).join('')}</tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
          : '';
      return `<section class="doc-section">
        <h2>${escapeXml(sec.heading)}</h2>
        ${parasHtml}
        ${bulletsHtml}
        ${tableHtml}
      </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="bn" dir="${hasArabic ? 'auto' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeXml(doc.title)}</title>
<style>
${fontCss}
@page {
  size: A4;
  margin: 18mm 16mm 20mm 16mm;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  padding: 0;
  color: #1E293B;
  background: #FFFFFF;
  font-family: 'SostaNotoSans', 'SostaNotoBengali', 'Noto Sans Bengali', 'Noto Serif Bengali', 'SostaNotoDevanagari', 'SostaNotoArabic', system-ui, -apple-system, sans-serif;
  font-size: 10.75pt;
  line-height: 1.72;
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
}
.top-accent {
  height: 5px;
  width: 100%;
  background: linear-gradient(90deg, #4F6BFF 0%, #3B3B5E 100%);
  border-radius: 3px;
  margin-bottom: 18px;
}
.doc-title {
  margin: 0;
  font-size: 20pt;
  font-weight: 700;
  line-height: 1.35;
  color: #0F172A;
}
.doc-meta {
  margin: 6px 0 0;
  font-size: 9.5pt;
  color: #64748B;
  line-height: 1.5;
}
.doc-divider {
  border: 0;
  border-top: 1px solid #E2E8F0;
  margin: 14px 0 18px;
}
.doc-section {
  margin-bottom: 16px;
}
.doc-section h2 {
  margin: 0 0 8px;
  font-size: 13pt;
  font-weight: 700;
  line-height: 1.45;
  color: #1E293B;
  break-after: avoid;
  page-break-after: avoid;
}
.doc-section p {
  margin: 0 0 8px;
  color: #334155;
  orphans: 3;
  widows: 3;
  overflow-wrap: anywhere;
}
.doc-section ul {
  margin: 4px 0 10px;
  padding-left: 18px;
}
.doc-section li {
  margin-bottom: 5px;
  color: #334155;
  overflow-wrap: anywhere;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin: 10px 0 12px;
  font-size: 9.5pt;
  table-layout: auto;
}
thead {
  display: table-header-group;
}
tr {
  break-inside: avoid;
  page-break-inside: avoid;
}
th {
  background: #F1F5F9;
  color: #0F172A;
  font-weight: 700;
  text-align: left;
  padding: 7px 10px;
  border: 1px solid #CBD5E1;
  overflow-wrap: anywhere;
}
td {
  padding: 7px 10px;
  border: 1px solid #E2E8F0;
  color: #334155;
  vertical-align: top;
  overflow-wrap: anywhere;
}
tbody tr:nth-child(even) td {
  background: #F8FAFC;
}
</style>
</head>
<body>
  <div class="top-accent"></div>
  <h1 class="doc-title">${escapeXml(doc.title)}</h1>
  ${meta ? `<p class="doc-meta">${escapeXml(meta)}</p>` : ''}
  <hr class="doc-divider" />
  ${sectionsHtml}
</body>
</html>`;
}

async function buildChromiumPdfBuffer(doc: StructuredDocumentData): Promise<Buffer | null> {
  const executablePath = resolvePlaywrightChromiumExecutable();
  if (!executablePath) {
    return null;
  }

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      timeout: 12_000,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });
    const page = await browser.newPage();
    const html = buildPrintablePdfHtml(doc);
    await page.setContent(html, { waitUntil: 'load', timeout: 12_000 });
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
    });
    const pdfUint8 = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate:
        '<div style="width:100%;font-family:sans-serif;font-size:8px;color:#94A3B8;text-align:right;padding:0 16mm;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    });
    const buf = Buffer.from(pdfUint8);
    return buf.length > 100 ? buf : null;
  } catch (err) {
    console.warn('[FileStudio] Chromium PDF render failed, falling back:', err instanceof Error ? err.message : err);
    return null;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

async function buildPdfLibFallbackBuffer(doc: StructuredDocumentData): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(toWinAnsiSafe(doc.title));
  pdfDoc.setCreator('SostaAI File Studio');
  pdfDoc.setProducer('SostaAI WinAnsi Fallback');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 52;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  // Top accent stripe
  page.drawRectangle({
    x: 0,
    y: pageHeight - 8,
    width: pageWidth,
    height: 8,
    color: rgb(0.31, 0.42, 1),
  });

  // Title
  for (const line of wrapTextLines(toWinAnsiSafe(doc.title), 46)) {
    ensureSpace(28);
    page.drawText(line, {
      x: margin,
      y,
      size: 20,
      font: fontBold,
      color: rgb(0.06, 0.09, 0.16),
    });
    y -= 26;
  }

  const meta = [doc.subtitle, doc.author, doc.date].filter(Boolean).join('  |  ');
  if (meta) {
    ensureSpace(20);
    page.drawText(toWinAnsiSafe(meta).slice(0, 95), {
      x: margin,
      y,
      size: 10,
      font: fontRegular,
      color: rgb(0.39, 0.45, 0.55),
    });
    y -= 22;
  }

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 1,
    color: rgb(0.88, 0.91, 0.94),
  });
  y -= 22;

  for (const sec of doc.sections) {
    ensureSpace(28);
    page.drawText(toWinAnsiSafe(sec.heading).slice(0, 75), {
      x: margin,
      y,
      size: 14,
      font: fontBold,
      color: rgb(0.12, 0.16, 0.25),
    });
    y -= 20;

    for (const p of sec.paragraphs || []) {
      for (const line of wrapTextLines(toWinAnsiSafe(p), 82)) {
        ensureSpace(16);
        page.drawText(line, {
          x: margin,
          y,
          size: 10.5,
          font: fontRegular,
          color: rgb(0.2, 0.25, 0.33),
        });
        y -= 15;
      }
      y -= 6;
    }

    for (const b of sec.bullets || []) {
      const lines = wrapTextLines(toWinAnsiSafe(b), 76);
      lines.forEach((line, idx) => {
        ensureSpace(16);
        page.drawText(idx === 0 ? `- ${line}` : `  ${line}`, {
          x: margin + 8,
          y,
          size: 10.5,
          font: fontRegular,
          color: rgb(0.2, 0.25, 0.33),
        });
        y -= 15;
      });
    }

    if (sec.table && sec.table.headers.length > 0) {
      y -= 6;
      const cols = sec.table.headers.length;
      const colW = (pageWidth - margin * 2) / Math.max(1, cols);
      ensureSpace(24);
      page.drawRectangle({
        x: margin,
        y: y - 4,
        width: pageWidth - margin * 2,
        height: 20,
        color: rgb(0.94, 0.95, 1),
      });
      sec.table.headers.forEach((h, i) => {
        page.drawText(toWinAnsiSafe(h).slice(0, Math.max(8, Math.floor(colW / 6.2))), {
          x: margin + i * colW + 4,
          y: y + 1,
          size: 9.5,
          font: fontBold,
          color: rgb(0.12, 0.16, 0.25),
        });
      });
      y -= 20;

      for (const row of sec.table.rows) {
        ensureSpace(18);
        row.slice(0, cols).forEach((cell, i) => {
          page.drawText(toWinAnsiSafe(cell).slice(0, Math.max(8, Math.floor(colW / 5.8))), {
            x: margin + i * colW + 4,
            y: y + 1,
            size: 9,
            font: fontRegular,
            color: rgb(0.2, 0.25, 0.33),
          });
        });
        y -= 16;
      }
    }
    y -= 10;
  }

  return Buffer.from(await pdfDoc.save());
}

export async function buildServerPdfBuffer(doc: StructuredDocumentData): Promise<Buffer> {
  const chromiumPdf = await buildChromiumPdfBuffer(doc);
  if (chromiumPdf) {
    return chromiumPdf;
  }
  return buildPdfLibFallbackBuffer(doc);
}

export function buildXmlFromStructured(doc: StructuredDocumentData): string {
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', '<document>'];
  lines.push(`  <title>${escapeXml(doc.title)}</title>`);
  if (doc.subtitle) lines.push(`  <subtitle>${escapeXml(doc.subtitle)}</subtitle>`);
  if (doc.date) lines.push(`  <date>${escapeXml(doc.date)}</date>`);
  lines.push('  <sections>');
  for (const s of doc.sections) {
    lines.push('    <section>');
    lines.push(`      <heading>${escapeXml(s.heading)}</heading>`);
    for (const p of s.paragraphs || []) {
      lines.push(`      <paragraph>${escapeXml(p)}</paragraph>`);
    }
    if ((s.bullets || []).length > 0) {
      lines.push('      <items>');
      for (const b of s.bullets || []) {
        lines.push(`        <item>${escapeXml(b)}</item>`);
      }
      lines.push('      </items>');
    }
    if (s.table && s.table.headers.length > 0) {
      lines.push('      <table>');
      for (const row of s.table.rows) {
        lines.push('        <row>');
        s.table.headers.forEach((h, idx) => {
          const tag = h.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^[^a-zA-Z_]/, '_') || `col_${idx + 1}`;
          lines.push(`          <${tag}>${escapeXml(row[idx] ?? '')}</${tag}>`);
        });
        lines.push('        </row>');
      }
      lines.push('      </table>');
    }
    lines.push('    </section>');
  }
  lines.push('  </sections>');
  lines.push('</document>');
  return lines.join('\n');
}

export function buildCsvFromStructured(doc: StructuredDocumentData): string {
  const escapeCsv = (val: string | number) => {
    const s = String(val ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const sheet = doc.sheets?.[0];
  if (sheet) {
    const rows = [sheet.headers, ...sheet.rows];
    return '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\r\n');
  }
  const table = doc.sections.find((s) => s.table)?.table;
  if (table) {
    const rows = [table.headers, ...table.rows];
    return '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\r\n');
  }
  const rows: string[][] = [['Section', 'Content']];
  for (const s of doc.sections) {
    rows.push([s.heading, [...(s.paragraphs || []), ...(s.bullets || [])].join(' ; ')]);
  }
  return '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\r\n');
}

export function buildMarkdownFromStructured(doc: StructuredDocumentData): string {
  const lines: string[] = [`# ${doc.title}`];
  if (doc.subtitle) lines.push('', `_${doc.subtitle}_`);
  if (doc.date) lines.push('', `Date: ${doc.date}`);
  for (const s of doc.sections) {
    lines.push('', `## ${s.heading}`);
    for (const p of s.paragraphs || []) lines.push('', p);
    if ((s.bullets || []).length > 0) {
      lines.push('');
      for (const b of s.bullets || []) lines.push(`- ${b}`);
    }
    if (s.table && s.table.headers.length > 0) {
      lines.push('', `| ${s.table.headers.join(' | ')} |`);
      lines.push(`| ${s.table.headers.map(() => '---').join(' | ')} |`);
      for (const row of s.table.rows) {
        lines.push(`| ${row.join(' | ')} |`);
      }
    }
  }
  return lines.join('\n');
}

// ============================================================================
// MAIN FILE STUDIO GENERATION ORCHESTRATOR
// ============================================================================

export async function generateFileStudioAsset(params: {
  userId: string;
  prompt: string;
  format: FileStudioFormat;
  aspectRatio?: FileStudioAspectRatio;
  imageStyle?: FileStudioImageStyle;
  config: FileStudioAdminConfig;
  preferredModelId?: string;
  preferredModel?: PreferredStudioModelContext;
  reasoningEffort?: ReasoningEffortLevel;
  attachments?: AttachmentPayload[];
  signal?: AbortSignal;
}): Promise<FileStudioItemRecord> {
  const cleanPrompt = params.prompt.trim();
  const formatMeta = getFileStudioFormatMeta(params.format);
  const id = `fst-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const targetModelId = params.preferredModelId || params.preferredModel?.id;

  if (params.format === 'image') {
    const imgRes = await generateHybridImage({
      prompt: cleanPrompt,
      aspectRatio: params.aspectRatio || '1:1',
      style: params.imageStyle || 'auto',
      config: params.config,
      preferredModel: params.preferredModel,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    const record: FileStudioItemRecord = {
      id,
      userId: params.userId,
      title: imgRes.title,
      prompt: cleanPrompt,
      format: 'image',
      mimeType: imgRes.mimeType,
      fileName: imgRes.fileName,
      sizeBytes: imgRes.sizeBytes,
      engineLabel: imgRes.engineLabel,
      previewKind: imgRes.previewKind,
      previewText: imgRes.previewText,
      structuredData: null,
      binaryBase64: imgRes.binaryBase64,
      aspectRatio: imgRes.aspectRatio,
      createdAt,
    };
    persistFileStudioItem(record);
    return record;
  }

  if (params.format === 'svg') {
    const ar = params.aspectRatio || '1:1';
    const { svg, modelDisplayName } = await generateBuiltInDesignSvg({
      prompt: cleanPrompt,
      aspectRatio: ar,
      style: params.imageStyle || 'logo',
      preferredModelId: targetModelId,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    const buf = Buffer.from(svg, 'utf8');
    const title = cleanPrompt.slice(0, 60);
    const record: FileStudioItemRecord = {
      id,
      userId: params.userId,
      title,
      prompt: cleanPrompt,
      format: 'svg',
      mimeType: formatMeta.mimeType,
      fileName: sanitizeFileStudioFileName(title, '.svg'),
      sizeBytes: buf.length,
      engineLabel: `Vector Engine · ${modelDisplayName}`,
      previewKind: 'svg',
      previewText: svg,
      structuredData: null,
      binaryBase64: buf.toString('base64'),
      aspectRatio: ar,
      createdAt,
    };
    persistFileStudioItem(record);
    return record;
  }

  if (params.format === 'xml') {
    const out = await runFileStudioLlm({
      systemInstruction: `You are an expert XML Architect.
Return ONLY a complete, valid, cleanly indented XML document starting with <?xml version="1.0" encoding="UTF-8"?>.
Match the user's language (Bangla, Banglish, or English) inside text values while keeping XML tag names clean ASCII. No prose outside the XML.`,
      userPrompt: cleanPrompt,
      maxOutputTokens: 6144,
      preferredModelId: targetModelId,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    let xml = extractCodeFenceOrRaw(out.text, 'xml');
    if (!xml.startsWith('<?xml')) {
      xml = `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`;
    }
    const buf = Buffer.from(xml, 'utf8');
    const title = cleanPrompt.slice(0, 60);
    const record: FileStudioItemRecord = {
      id,
      userId: params.userId,
      title,
      prompt: cleanPrompt,
      format: 'xml',
      mimeType: formatMeta.mimeType,
      fileName: sanitizeFileStudioFileName(title, '.xml'),
      sizeBytes: buf.length,
      engineLabel: `XML Generator · ${out.modelDisplayName}`,
      previewKind: 'code',
      previewText: xml,
      structuredData: null,
      binaryBase64: buf.toString('base64'),
      createdAt,
    };
    persistFileStudioItem(record);
    return record;
  }

  if (params.format === 'json') {
    const out = await runFileStudioLlm({
      systemInstruction: `You are an expert Data Engineer.
Return ONLY valid, rich, cleanly structured JSON matching the user's request. No markdown explanation outside the JSON.`,
      userPrompt: cleanPrompt,
      maxOutputTokens: 6144,
      preferredModelId: targetModelId,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    const rawJson = extractCodeFenceOrRaw(out.text, 'json');
    let formattedJson = rawJson;
    try {
      formattedJson = JSON.stringify(JSON.parse(rawJson), null, 2);
    } catch {
      const obj = extractJsonSafe(rawJson);
      formattedJson = JSON.stringify(obj ?? { content: cleanPrompt, data: rawJson }, null, 2);
    }
    const buf = Buffer.from(formattedJson, 'utf8');
    const title = cleanPrompt.slice(0, 60);
    const record: FileStudioItemRecord = {
      id,
      userId: params.userId,
      title,
      prompt: cleanPrompt,
      format: 'json',
      mimeType: formatMeta.mimeType,
      fileName: sanitizeFileStudioFileName(title, '.json'),
      sizeBytes: buf.length,
      engineLabel: `JSON Generator · ${out.modelDisplayName}`,
      previewKind: 'code',
      previewText: formattedJson,
      structuredData: null,
      binaryBase64: buf.toString('base64'),
      createdAt,
    };
    persistFileStudioItem(record);
    return record;
  }

  if (params.format === 'html') {
    const out = await runFileStudioLlm({
      systemInstruction: `You are a Senior UI Designer & Frontend Developer.
Return ONLY a complete, self-contained HTML5 document (<!DOCTYPE html>...) with embedded clean <style> CSS, modern typography, responsive layout, and matching the user's exact language (Bangla or English). Do NOT include external script tags.`,
      userPrompt: cleanPrompt,
      maxOutputTokens: 6144,
      preferredModelId: targetModelId,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    const html = extractCodeFenceOrRaw(out.text, 'html').replace(/<script[\s\S]*?<\/script>/gi, '');
    const buf = Buffer.from(html, 'utf8');
    const title = cleanPrompt.slice(0, 60);
    const record: FileStudioItemRecord = {
      id,
      userId: params.userId,
      title,
      prompt: cleanPrompt,
      format: 'html',
      mimeType: formatMeta.mimeType,
      fileName: sanitizeFileStudioFileName(title, '.html'),
      sizeBytes: buf.length,
      engineLabel: `HTML Builder · ${out.modelDisplayName}`,
      previewKind: 'html',
      previewText: html,
      structuredData: null,
      binaryBase64: buf.toString('base64'),
      createdAt,
    };
    persistFileStudioItem(record);
    return record;
  }

  if (params.format === 'md' || params.format === 'txt') {
    const isMd = params.format === 'md';
    const out = await runFileStudioLlm({
      systemInstruction: isMd
        ? 'Generate a well-structured, thorough Markdown document matching the user language (Bangla, Banglish, or English). Output ONLY the Markdown content.'
        : 'Generate a clean, well-formatted plain text document matching the user language (Bangla, Banglish, or English) with no Markdown syntax. Output ONLY the plain text.',
      userPrompt: cleanPrompt,
      maxOutputTokens: 6144,
      preferredModelId: targetModelId,
      reasoningEffort: params.reasoningEffort,
      attachments: params.attachments,
      signal: params.signal,
    });
    const content = extractCodeFenceOrRaw(out.text, isMd ? 'markdown|md' : 'text|txt');
    const buf = Buffer.from(content, 'utf8');
    const title = cleanPrompt.slice(0, 60);
    const record: FileStudioItemRecord = {
      id,
      userId: params.userId,
      title,
      prompt: cleanPrompt,
      format: params.format,
      mimeType: formatMeta.mimeType,
      fileName: sanitizeFileStudioFileName(title, formatMeta.extension),
      sizeBytes: buf.length,
      engineLabel: `${isMd ? 'Markdown' : 'Text'} Writer · ${out.modelDisplayName}`,
      previewKind: 'code',
      previewText: content,
      structuredData: null,
      binaryBase64: buf.toString('base64'),
      createdAt,
    };
    persistFileStudioItem(record);
    return record;
  }

  // Structured rich document formats: pdf, docx, xlsx, pptx, csv
  const extraSchemaHint =
    params.format === 'xlsx' || params.format === 'csv'
      ? `Include "sheets": [{ "name": "SheetName", "headers": ["Col1", "Col2", ...], "rows": [["val", 123, ...]] }] with realistic rich rows (at least 6-12 rows).`
      : params.format === 'pptx'
      ? `Include "slides": [{ "title": "Slide Title", "subtitle": "Short lead", "bullets": ["Point 1", "Point 2", "Point 3"], "accentColor": "#4F6BFF", "notes": "Speaker note" }] with 6-8 well-paced slides.`
      : `Include 3-6 rich "sections", with concrete paragraphs, bullets, and at least one structured "table": { "headers": [...], "rows": [[...]] } when data/pricing/schedule fits naturally.`;

  const out = await runFileStudioLlm({
    systemInstruction: `You are an expert Document & Data Designer.
Return ONLY valid JSON matching this schema (match the user's exact language — Bangla, Banglish, or English):
{
  "title": "Document Title",
  "subtitle": "Concise subtitle or context",
  "author": "Optional author or organization",
  "date": "${new Date().toISOString().slice(0, 10)}",
  "sections": [
    {
      "heading": "Section Heading",
      "paragraphs": ["Clear paragraph text"],
      "bullets": ["Actionable bullet item"],
      "table": { "headers": ["Column A", "Column B"], "rows": [["Value 1", "Value 2"]] }
    }
  ]
}
${extraSchemaHint}
Output ONLY JSON with no surrounding explanation.`,
    userPrompt: cleanPrompt,
    maxOutputTokens: 6144,
    preferredModelId: targetModelId,
    reasoningEffort: params.reasoningEffort,
    attachments: params.attachments,
    signal: params.signal,
  });

  const extractedJson = extractJsonSafe(out.text);
  const structured = extractedJson
    ? normalizeStructuredDoc(extractedJson, cleanPrompt)
    : parsePlainTextToStructuredDoc(out.text, cleanPrompt);
  let binaryBuf: Buffer;
  let previewKind: FileStudioItemRecord['previewKind'] = 'document';
  let previewText = buildMarkdownFromStructured(structured);

  if (params.format === 'docx') {
    binaryBuf = await buildDocxBuffer(structured);
    previewKind = 'document';
  } else if (params.format === 'xlsx') {
    binaryBuf = buildXlsxBuffer(structured);
    previewKind = 'spreadsheet';
  } else if (params.format === 'csv') {
    const csvStr = buildCsvFromStructured(structured);
    binaryBuf = Buffer.from(csvStr, 'utf8');
    previewKind = 'spreadsheet';
    previewText = csvStr.replace(/^\uFEFF/, '');
  } else if (params.format === 'pptx') {
    binaryBuf = await buildPptxBuffer(structured);
    previewKind = 'presentation';
  } else {
    // pdf
    binaryBuf = await buildServerPdfBuffer(structured);
    previewKind = 'document';
  }

  const record: FileStudioItemRecord = {
    id,
    userId: params.userId,
    title: structured.title,
    prompt: cleanPrompt,
    format: params.format,
    mimeType: formatMeta.mimeType,
    fileName: sanitizeFileStudioFileName(structured.title, formatMeta.extension),
    sizeBytes: binaryBuf.length,
    engineLabel: `${formatMeta.shortLabel} Builder · ${out.modelDisplayName}`,
    previewKind,
    previewText,
    structuredData: structured,
    binaryBase64: binaryBuf.toString('base64'),
    createdAt,
  };
  persistFileStudioItem(record);
  return record;
}

export async function exportStructuredAsFormat(
  structured: StructuredDocumentData,
  targetFormat: Exclude<FileStudioFormat, 'image' | 'svg'>
): Promise<{ fileName: string; mimeType: string; binaryBase64: string; sizeBytes: number }> {
  const meta = getFileStudioFormatMeta(targetFormat);
  let buf: Buffer;
  if (targetFormat === 'docx') {
    buf = await buildDocxBuffer(structured);
  } else if (targetFormat === 'xlsx') {
    buf = buildXlsxBuffer(structured);
  } else if (targetFormat === 'pptx') {
    buf = await buildPptxBuffer(structured);
  } else if (targetFormat === 'pdf') {
    buf = await buildServerPdfBuffer(structured);
  } else if (targetFormat === 'xml') {
    buf = Buffer.from(buildXmlFromStructured(structured), 'utf8');
  } else if (targetFormat === 'csv') {
    buf = Buffer.from(buildCsvFromStructured(structured), 'utf8');
  } else if (targetFormat === 'json') {
    buf = Buffer.from(JSON.stringify(structured, null, 2), 'utf8');
  } else if (targetFormat === 'md') {
    buf = Buffer.from(buildMarkdownFromStructured(structured), 'utf8');
  } else if (targetFormat === 'html') {
    const html = `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"/><title>${escapeXml(structured.title)}</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;600;700&display=swap"/><style>body{font-family:'Noto Sans Bengali',system-ui,sans-serif;max-width:820px;margin:40px auto;padding:0 24px;color:#0f172a;line-height:1.7}h1{border-bottom:2px solid #4f6bff;padding-bottom:10px}table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #cbd5e1;padding:8px 12px;text-align:left}th{background:#f1f5f9}</style></head><body><h1>${escapeXml(structured.title)}</h1>${structured.subtitle ? `<p>${escapeXml(structured.subtitle)}</p>` : ''}${structured.sections
      .map(
        (s) =>
          `<section><h2>${escapeXml(s.heading)}</h2>${(s.paragraphs || [])
            .map((p) => `<p>${escapeXml(p)}</p>`)
            .join('')}${(s.bullets || []).length ? `<ul>${(s.bullets || []).map((b) => `<li>${escapeXml(b)}</li>`).join('')}</ul>` : ''}${
            s.table
              ? `<table><thead><tr>${s.table.headers.map((h) => `<th>${escapeXml(h)}</th>`).join('')}</tr></thead><tbody>${s.table.rows
                  .map((r) => `<tr>${r.map((c) => `<td>${escapeXml(c)}</td>`).join('')}</tr>`)
                  .join('')}</tbody></table>`
              : ''
          }</section>`
      )
      .join('')}</body></html>`;
    buf = Buffer.from(html, 'utf8');
  } else {
    buf = Buffer.from(
      buildMarkdownFromStructured(structured).replace(/^[#\-_>|]+\s*/gm, ''),
      'utf8'
    );
  }
  return {
    fileName: sanitizeFileStudioFileName(structured.title, meta.extension),
    mimeType: meta.mimeType,
    binaryBase64: buf.toString('base64'),
    sizeBytes: buf.length,
  };
}

async function persistFileStudioItem(item: FileStudioItemRecord): Promise<void> {
  await db.prepare(
    `INSERT INTO file_studio_items
      (id, user_id, title, prompt, format, mime_type, file_name, size_bytes, engine_label, preview_kind, preview_text, structured_json, binary_base64, aspect_ratio, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    item.userId,
    item.title,
    item.prompt,
    item.format,
    item.mimeType,
    item.fileName,
    item.sizeBytes,
    item.engineLabel,
    item.previewKind,
    item.previewText ?? null,
    item.structuredData ? JSON.stringify(item.structuredData) : null,
    item.binaryBase64 ?? null,
    item.aspectRatio ?? null,
    item.createdAt
  );
}

export async function listUserFileStudioItems(userId: string, limit = 40): Promise<FileStudioItemRecord[]> {
  const rows = await db
    .prepare(
      `SELECT id, user_id, title, prompt, format, mime_type, file_name, size_bytes,
              engine_label, preview_kind, preview_text, structured_json, binary_base64,
              aspect_ratio, created_at
       FROM file_studio_items
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, Math.min(100, Math.max(1, limit))) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let structuredData: StructuredDocumentData | null = null;
    if (typeof r.structured_json === 'string' && r.structured_json) {
      try {
        structuredData = JSON.parse(r.structured_json) as StructuredDocumentData;
      } catch {
        structuredData = null;
      }
    }
    return {
      id: String(r.id),
      userId: String(r.user_id),
      title: String(r.title),
      prompt: String(r.prompt),
      format: String(r.format) as FileStudioFormat,
      mimeType: String(r.mime_type),
      fileName: String(r.file_name),
      sizeBytes: Number(r.size_bytes || 0),
      engineLabel: String(r.engine_label || 'Hybrid Studio'),
      previewKind: String(r.preview_kind || 'document') as FileStudioItemRecord['previewKind'],
      previewText: typeof r.preview_text === 'string' ? r.preview_text : undefined,
      structuredData,
      binaryBase64: typeof r.binary_base64 === 'string' ? r.binary_base64 : undefined,
      aspectRatio: typeof r.aspect_ratio === 'string' ? (r.aspect_ratio as FileStudioAspectRatio) : undefined,
      createdAt: String(r.created_at),
    };
  });
}

export async function getUserFileStudioItem(userId: string, itemId: string): Promise<FileStudioItemRecord | null> {
  const row = await db
    .prepare(
      `SELECT id, user_id, title, prompt, format, mime_type, file_name, size_bytes,
              engine_label, preview_kind, preview_text, structured_json, binary_base64,
              aspect_ratio, created_at
       FROM file_studio_items
       WHERE id = ? AND user_id = ?`
    )
    .get(itemId, userId) as Record<string, unknown> | undefined;
  if (!row) return null;
  let structuredData: StructuredDocumentData | null = null;
  if (typeof row.structured_json === 'string' && row.structured_json) {
    try {
      structuredData = JSON.parse(row.structured_json) as StructuredDocumentData;
    } catch {
      structuredData = null;
    }
  }
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    prompt: String(row.prompt),
    format: String(row.format) as FileStudioFormat,
    mimeType: String(row.mime_type),
    fileName: String(row.file_name),
    sizeBytes: Number(row.size_bytes || 0),
    engineLabel: String(row.engine_label || 'Hybrid Studio'),
    previewKind: String(row.preview_kind || 'document') as FileStudioItemRecord['previewKind'],
    previewText: typeof row.preview_text === 'string' ? row.preview_text : undefined,
    structuredData,
    binaryBase64: typeof row.binary_base64 === 'string' ? row.binary_base64 : undefined,
    aspectRatio: typeof row.aspect_ratio === 'string' ? (row.aspect_ratio as FileStudioAspectRatio) : undefined,
    createdAt: String(row.created_at),
  };
}

export async function deleteUserFileStudioItem(userId: string, itemId: string): Promise<boolean> {
  const res = await db
    .prepare('DELETE FROM file_studio_items WHERE id = ? AND user_id = ?')
    .run(itemId, userId);
  return res.changes > 0;
}

export async function countUserFileStudioItemsToday(userId: string): Promise<number> {
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const row = await db
    .prepare('SELECT COUNT(*) as c FROM file_studio_items WHERE user_id = ? AND created_at LIKE ?')
    .get(userId, `${todayPrefix}%`) as { c: number } | undefined;
  return Number(row?.c || 0);
}
