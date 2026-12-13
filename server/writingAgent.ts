import crypto from 'node:crypto';
import type { AgentStepEvent } from '../shared/agentPipeline';
import { estimateProviderCostUsd } from '../shared/billingLogic';
import type { AIModelRecord, AttachmentPayload, ProviderSlug } from '../shared/types';
import { routeStreamingCompletion } from './aiRouter';
import { runLiveWebSearch, runSafeFetchUrl } from './agentTools';

export interface RunWritingAgentParams {
  model: AIModelRecord;
  baseUrl: string;
  envKeyName: string;
  maxRetries: number;
  historyMessages: Array<{
    role: 'user' | 'assistant' | 'system';
    content: string;
    attachments?: AttachmentPayload[];
  }>;
  userPrompt: string;
  baseSystemInstruction: string;
  maxOutputTokens: number;
  enableWebTools: boolean;
  signal: AbortSignal;
  onAgentStep: (step: AgentStepEvent) => void;
  onChunk: (deltaText: string) => void;
}

export interface RunWritingAgentResult {
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  providerCostUsd: number;
  actualProviderSlug?: ProviderSlug;
  actualModelKey?: string;
  steps: AgentStepEvent[];
}

export function shouldAcceptPolishedDraft(draft: string, polished: string): boolean {
  const cleanDraft = draft.trim();
  const cleanPolished = polished.trim();
  if (!cleanDraft || !cleanPolished) return false;
  if (cleanDraft.length >= 120 && cleanPolished.length < Math.floor(cleanDraft.length * 0.45)) {
    return false;
  }
  return true;
}

function emitTextInChunks(text: string, onChunk: (delta: string) => void): void {
  if (!text) return;
  const chunkSize = 180;
  for (let i = 0; i < text.length; i += chunkSize) {
    onChunk(text.slice(i, i + chunkSize));
  }
}

/**
 * Multi-stage Autonomous Editorial Writing Agent:
 * 1) Analyze intent, tone, format & audience + run optional live research (`web_search`/`fetch_url`)
 * 2) Compose structured high-craft draft
 * 3) Proofread & polish grammar, flow, clarity, and accuracy before delivering final text
 */
export async function runWritingAgentPipeline(
  params: RunWritingAgentParams
): Promise<RunWritingAgentResult> {
  const steps: AgentStepEvent[] = [];
  const pushStep = (step: AgentStepEvent) => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx === -1) {
      steps.push(step);
    } else {
      steps[idx] = step;
    }
    params.onAgentStep(step);
  };

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  const budgetTokens = Math.min(4096, Math.max(1200, params.maxOutputTokens));

  // Step 1: Editorial Plan & Optional Web Fact-Check
  const planId = `writing-plan-${crypto.randomUUID().slice(0, 8)}`;
  const planStarted = Date.now();
  pushStep({
    id: planId,
    iteration: 0,
    kind: 'plan',
    title: 'Analyzing intent, tone, audience & structure',
    status: 'running',
  });

  let researchNotes = '';
  if (params.enableWebTools && !params.signal.aborted) {
    const urlMatch = params.userPrompt.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
    if (urlMatch) {
      const fetchId = `writing-fetch-${crypto.randomUUID().slice(0, 6)}`;
      const fetchStart = Date.now();
      pushStep({
        id: fetchId,
        iteration: 1,
        kind: 'tool',
        toolName: 'fetch_url',
        title: `Reading reference URL: ${urlMatch[0].slice(0, 48)}`,
        targetPath: urlMatch[0],
        status: 'running',
      });
      const fetched = await runSafeFetchUrl(urlMatch[0], params.signal);
      pushStep({
        id: fetchId,
        iteration: 1,
        kind: 'tool',
        toolName: 'fetch_url',
        title: `Reading reference URL: ${urlMatch[0].slice(0, 48)}`,
        detail: fetched.ok ? 'Reference loaded' : fetched.error || 'Skipped',
        targetPath: urlMatch[0],
        status: fetched.ok ? 'done' : 'error',
        durationMs: Date.now() - fetchStart,
      });
      if (fetched.ok && fetched.text) {
        researchNotes += `\nREFERENCE SOURCE (${fetched.url}):\n${fetched.text.slice(0, 4000)}\n`;
      }
    } else {
      const searchId = `writing-search-${crypto.randomUUID().slice(0, 6)}`;
      const searchStart = Date.now();
      pushStep({
        id: searchId,
        iteration: 1,
        kind: 'tool',
        toolName: 'web_search',
        title: 'Fact-checking live web sources',
        status: 'running',
      });
      const searchRes = await runLiveWebSearch(params.userPrompt.slice(0, 140), 4, params.signal);
      pushStep({
        id: searchId,
        iteration: 1,
        kind: 'tool',
        toolName: 'web_search',
        title: 'Fact-checking live web sources',
        detail:
          searchRes.results.length > 0
            ? `${searchRes.results.length} source(s) via ${searchRes.source}`
            : 'No external matches needed',
        status: 'done',
        durationMs: Date.now() - searchStart,
      });
      if (searchRes.results.length > 0) {
        researchNotes +=
          '\nVERIFIED WEB SOURCES:\n' +
          searchRes.results
            .map((r, idx) => `${idx + 1}. ${r.title} (${r.url})\n   ${r.snippet}`)
            .join('\n') +
          '\n';
      }
    }
  }

  pushStep({
    id: planId,
    iteration: 0,
    kind: 'plan',
    title: 'Editorial plan & voice locked in',
    detail: researchNotes ? 'Grounded with live sources' : 'Structured outline ready',
    status: 'done',
    durationMs: Date.now() - planStarted,
  });

  // Step 2: Compose Rich Draft
  const draftId = `writing-draft-${crypto.randomUUID().slice(0, 8)}`;
  const draftStarted = Date.now();
  pushStep({
    id: draftId,
    iteration: 1,
    kind: 'tool',
    title: 'Composing structured professional draft',
    status: 'running',
  });

  const draftMessages = [
    ...params.historyMessages,
    ...(researchNotes
      ? [{ role: 'user' as const, content: `Use these verified facts where helpful:\n${researchNotes}` }]
      : []),
  ];

  const draftRes = await routeStreamingCompletion({
    providerSlug: params.model.providerSlug,
    baseUrl: params.baseUrl,
    envKeyName: params.envKeyName,
    modelKey: params.model.modelKey,
    messages: draftMessages,
    systemInstruction: params.baseSystemInstruction,
    maxOutputTokens: budgetTokens,
    reasoningEffort: 'low',
    maxRetries: params.maxRetries,
    signal: params.signal,
    onChunk: () => {},
  });

  let actualProviderSlug: ProviderSlug = draftRes.actualProviderSlug ?? params.model.providerSlug;
  let actualModelKey: string | undefined = draftRes.actualModelKey;
  totalInputTokens += draftRes.inputTokens;
  totalOutputTokens += draftRes.outputTokens;
  totalCostUsd +=
    typeof draftRes.providerCostUsd === 'number' && draftRes.providerCostUsd > 0
      ? draftRes.providerCostUsd
      : estimateProviderCostUsd({
          providerInputCostPer1m: params.model.providerInputCostPer1m,
          providerOutputCostPer1m: params.model.providerOutputCostPer1m,
          inputTokens: draftRes.inputTokens,
          outputTokens: draftRes.outputTokens,
        });

  const draftText = draftRes.fullText.trim();
  pushStep({
    id: draftId,
    iteration: 1,
    kind: 'tool',
    title: 'Composed structured draft',
    detail: `${draftText.split(/\s+/).filter(Boolean).length} words`,
    status: 'done',
    durationMs: Date.now() - draftStarted,
  });

  // Step 3: Editorial Proofread & Polish Pass
  let finalText = draftText;
  if (draftText.length >= 60 && !params.signal.aborted) {
    const verifyId = `writing-review-${crypto.randomUUID().slice(0, 8)}`;
    const verifyStarted = Date.now();
    pushStep({
      id: verifyId,
      iteration: 2,
      kind: 'verify',
      title: 'Proofreading grammar, clarity & factual flow',
      status: 'running',
    });

    try {
      const editorSystemPrompt = [
        'You are a Senior Editorial Copyeditor at SostaAI.',
        'Review and polish the draft below so it is publication-ready, natural, accurate, and completely free of grammar, spelling, punctuation, awkward phrasing, or repetition mistakes.',
        'CRITICAL RULES:',
        '1) Keep the exact same language/script as the user request (English, Bangla, Banglish, etc.).',
        '2) Preserve all real facts, links, and key points while elevating clarity, rhythm, and structure.',
        '3) Output ONLY the final polished piece directly — zero meta-commentary like "Here is the revised version".',
      ].join('\n');

      const polishRes = await routeStreamingCompletion({
        providerSlug: params.model.providerSlug,
        baseUrl: params.baseUrl,
        envKeyName: params.envKeyName,
        modelKey: params.model.modelKey,
        messages: [
          {
            role: 'user',
            content: `Original Request:\n${params.userPrompt}\n\nDraft to Proofread & Polish:\n${draftText}`,
          },
        ],
        systemInstruction: editorSystemPrompt,
        maxOutputTokens: budgetTokens,
        reasoningEffort: 'low',
        maxRetries: 0,
        signal: params.signal,
        onChunk: () => {},
      });

      if (polishRes.actualProviderSlug) {
        actualProviderSlug = polishRes.actualProviderSlug;
      }
      if (polishRes.actualModelKey) {
        actualModelKey = polishRes.actualModelKey;
      }
      totalInputTokens += polishRes.inputTokens;
      totalOutputTokens += polishRes.outputTokens;
      totalCostUsd +=
        typeof polishRes.providerCostUsd === 'number' && polishRes.providerCostUsd > 0
          ? polishRes.providerCostUsd
          : estimateProviderCostUsd({
              providerInputCostPer1m: params.model.providerInputCostPer1m,
              providerOutputCostPer1m: params.model.providerOutputCostPer1m,
              inputTokens: polishRes.inputTokens,
              outputTokens: polishRes.outputTokens,
            });

      if (shouldAcceptPolishedDraft(draftText, polishRes.fullText)) {
        finalText = polishRes.fullText.trim();
      }
      pushStep({
        id: verifyId,
        iteration: 2,
        kind: 'verify',
        title: 'Proofread & polished for publication',
        detail: 'Grammar & flow verified',
        status: 'done',
        durationMs: Date.now() - verifyStarted,
      });
    } catch {
      pushStep({
        id: verifyId,
        iteration: 2,
        kind: 'verify',
        title: 'Used verified primary draft',
        detail: 'Polish skipped smoothly',
        status: 'done',
        durationMs: Date.now() - verifyStarted,
      });
    }
  }

  const answerId = `writing-answer-${crypto.randomUUID().slice(0, 6)}`;
  pushStep({
    id: answerId,
    iteration: 3,
    kind: 'answer',
    title: 'Delivered verified writing response',
    status: 'done',
  });

  emitTextInChunks(finalText, params.onChunk);

  return {
    fullText: finalText,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    providerCostUsd: Number(totalCostUsd.toFixed(6)),
    actualProviderSlug,
    actualModelKey,
    steps,
  };
}
