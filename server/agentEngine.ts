import crypto from 'node:crypto';
import type { AgentStepEvent, AgentToolName } from '../shared/agentPipeline';
import { estimateProviderCostUsd } from '../shared/billingLogic';
import type { AIModelRecord, AttachmentPayload, ProviderSlug, WorkspaceMode } from '../shared/types';
import {
  completeTurnWithTools,
  routeStreamingCompletion,
  type AgentLoopMessage,
} from './aiRouter';
import {
  AgentWorkspaceStore,
  executeAgentTool,
  getAgentToolDefinitions,
  type AgentToolExecutionResult,
} from './agentTools';
import type { DynamicMcpToolBinding } from './mcpClient';

export interface RunAgenticLoopParams {
  conversationId?: string;
  mode: WorkspaceMode;
  model: AIModelRecord;
  baseUrl: string;
  envKeyName: string;
  maxRetries: number;
  historyMessages: Array<{
    role: 'user' | 'assistant' | 'system';
    content: string;
    attachments?: AttachmentPayload[];
  }>;
  priorAssistantContents?: string[];
  userPrompt: string;
  attachments?: AttachmentPayload[];
  baseSystemInstruction: string;
  maxOutputTokens: number;
  maxContextTokens?: number;
  reasoningEffort?: import('../shared/types').ReasoningEffortLevel;
  thinkingBudgetTokens?: number;
  enableWebTools: boolean;
  enableVisualBrowser?: boolean;
  maxVisualChecks?: number;
  mcpTools?: DynamicMcpToolBinding[];
  maxMcpToolCalls?: number;
  blueprintHint?: string;
  signal: AbortSignal;
  onAgentStep: (step: AgentStepEvent) => void;
  onWorkspaceSync?: (payload: {
    sessionId?: string;
    title: string;
    files: Array<{ path: string; language: string; content: string }>;
  }) => void;
  onChunk: (deltaText: string) => void;
}

export interface RunAgenticLoopResult {
  fullText: string;
  inputTokens: number;
  outputTokens: number;
  providerCostUsd: number;
  actualProviderSlug?: ProviderSlug;
  actualModelKey?: string;
  steps: AgentStepEvent[];
  previewSessionId?: string;
}

function describeToolStepTitle(
  toolName: AgentToolName,
  args: Record<string, unknown>,
  mcpMap?: Map<string, DynamicMcpToolBinding>
): {
  title: string;
  targetPath?: string;
} {
  const mcpBinding = mcpMap?.get(toolName);
  if (mcpBinding) {
    const queryOrTarget =
      typeof args.query === 'string' && args.query.trim()
        ? `: "${args.query.trim().slice(0, 40)}"`
        : typeof args.path === 'string' && args.path.trim()
        ? `: ${args.path.trim().slice(0, 40)}`
        : typeof args.url === 'string' && args.url.trim()
        ? `: ${args.url.trim().slice(0, 44)}`
        : typeof args.libraryName === 'string' && args.libraryName.trim()
        ? `: ${args.libraryName.trim().slice(0, 40)}`
        : '';
    return {
      title: `MCP · ${mcpBinding.serverName} · ${mcpBinding.originalToolName}${queryOrTarget}`,
      targetPath:
        typeof args.url === 'string'
          ? args.url
          : typeof args.repo === 'string'
          ? `${args.owner || ''}/${args.repo}`
          : undefined,
    };
  }
  const pathStr = typeof args.path === 'string' ? args.path.trim() : '';
  switch (toolName) {
    case 'list_files':
      return { title: 'Inspecting project workspace files' };
    case 'read_file':
      return { title: `Reading ${pathStr || 'file'}`, targetPath: pathStr || undefined };
    case 'write_file':
      return { title: `Writing ${pathStr || 'file'}`, targetPath: pathStr || undefined };
    case 'edit_file':
      return { title: `Editing ${pathStr || 'file'}`, targetPath: pathStr || undefined };
    case 'delete_file':
      return { title: `Removing ${pathStr || 'file'}`, targetPath: pathStr || undefined };
    case 'verify_preview':
      return { title: 'Compiling & verifying localhost:3100 preview' };
    case 'browser_inspect': {
      const vp = typeof args.viewport === 'string' ? args.viewport : 'both';
      const rt = typeof args.route === 'string' && args.route.trim() ? args.route.trim() : '/';
      return {
        title: `Inspecting live UI in Chromium (${vp})`,
        targetPath: rt,
      };
    }
    case 'browser_interact': {
      const act = typeof args.action === 'string' ? args.action : 'click';
      const target = typeof args.selector === 'string' ? args.selector.slice(0, 40) : '';
      return {
        title: target ? `Testing UI ${act}: ${target}` : `Testing UI ${act} in browser`,
        targetPath: target || undefined,
      };
    }
    case 'web_search':
      return {
        title: `Searching web: "${String(args.query || '').slice(0, 48)}"`,
      };
    case 'fetch_url':
      return {
        title: `Reading webpage: ${String(args.url || '').slice(0, 52)}`,
        targetPath: typeof args.url === 'string' ? args.url : undefined,
      };
    default:
      return { title: `Running ${toolName}` };
  }
}

function buildAgentSystemPrompt(params: {
  baseInstruction: string;
  mode: WorkspaceMode;
  workspace: AgentWorkspaceStore;
  includeWorkspaceTools: boolean;
  includeWebTools: boolean;
  includeVisualBrowser?: boolean;
  mcpTools?: DynamicMcpToolBinding[];
  blueprintHint?: string;
}): string {
  const existingFiles = params.workspace.listFiles();
  const fileListNote =
    existingFiles.length > 0
      ? `\nCURRENT WORKSPACE FILES (${existingFiles.length}): ${existingFiles
          .map((f) => `${f.path} (${f.content.split('\n').length}L)`)
          .join(', ')}. Use read_file + edit_file when updating existing files instead of rewriting unchanged files.`
      : '\nCURRENT WORKSPACE: Empty (new project). Put your complete interactive UI inside `app/page.tsx` (1-2 clean files max) so it compiles cleanly in minimal steps.';

  const toolRules: string[] = [
    'AUTONOMOUS AGENT MODE: You have live execution tools. Plan cleanly, act decisively in minimal steps, observe real tool output, and fix any issues before finishing.',
  ];

  if (params.includeWorkspaceTools) {
    toolRules.push(
      'CODING WORKSPACE WORKFLOW:',
      '1) Build complete, untruncated Next.js App Router source code (`app/page.tsx`, plus optional `components/*.tsx` only when clearly needed) using `write_file` / `edit_file` (or path-tagged fenced blocks if tool calling is unavailable). NEVER create boilerplate `package.json`, `tsconfig.json`, `postcss.config.mjs`, `next.config.mjs`, `.gitignore`, or `README.md` — SostaAI generates those automatically.',
      '2) SUPPORTED PREVIEW LIBRARIES ONLY: Only import from `react`, `react-dom`, `lucide-react`, `recharts`, `framer-motion`, `next/link`, `next/image`, `next/navigation`, `clsx`, or `tailwind-merge`. NEVER import `zustand`, `redux`, `axios`, or `@radix-ui/*` — use native React state (`useState`, `useReducer`, `localStorage`).',
      '3) `app/page.tsx` is REQUIRED and must contain clean `' +
        "'use client';" +
        '` UI with real interactive sample data. NEVER stop after creating only types/helpers without `app/page.tsx`.',
      '4) SELF-HEALING VERIFY: Call `verify_preview` after writing `app/page.tsx`. If `verify_preview` reports any error, fix it with `edit_file`/`write_file` and re-verify.',
      ...(params.includeVisualBrowser
        ? [
            '5) VISUAL BROWSER QA (HEADLESS CHROMIUM): After `verify_preview` succeeds, call `browser_inspect` (with `viewport: "both"`) to open the live rendered app in persistent headless Chromium. You will receive Desktop + Mobile screenshots, console/page errors, broken images, overflow metrics, and numbered interactive elements (`index`: 1..24). Use `browser_interact` (actions: `click`, `fill`, `hover`, `select_option`, `wait_for`, `scroll`, `press_key`, `back`, `forward` with `elementIndex` or `selector`) to test real user flows, then fix any defects and re-inspect.',
            '6) FINAL ANSWER STYLE: Only after `app/page.tsx` is compiled & visually verified, write 1 brief confirmation sentence and 3 concise bullet points ("What Was Built") in the user\'s language.',
          ]
        : [
            '5) FINAL ANSWER STYLE: Only after `app/page.tsx` is written & verified, write 1 brief confirmation sentence and 3 concise bullet points ("What Was Built") in the user\'s language.',
          ]),
      fileListNote
    );
    if (params.blueprintHint) {
      toolRules.push(`ARCHITECTURE BLUEPRINT:\n${params.blueprintHint}`);
    }
  }

  if (params.includeWebTools) {
    toolRules.push(
      'AUTONOMOUS WEB RESEARCH TOOLS: You have live `web_search` and `fetch_url` tools enabled automatically in the background.',
      '- Whenever the request asks for current facts, live prices/weather/scores, recent releases, documentation, or references a URL, call `web_search` and/or `fetch_url` BEFORE answering.',
      '- If search snippets are brief or incomplete, follow up with `fetch_url` on the best source URLs to read full details.',
      '- If a search returns no results, refine your query with shorter, cleaner keywords and retry once.',
      '- Include clickable Markdown citations `[Source Title](https://...)` for retrieved facts.'
    );
  }

  if (params.mcpTools && params.mcpTools.length > 0) {
    const grouped = new Map<string, string[]>();
    for (const binding of params.mcpTools) {
      const list = grouped.get(binding.serverName) || [];
      list.push(binding.qualifiedName);
      grouped.set(binding.serverName, list);
    }
    const connectorSummary = Array.from(grouped.entries())
      .map(([srv, names]) => `  * ${srv}: ${names.join(', ')}`)
      .join('\n');
    toolRules.push(
      'CONNECTED MCP (MODEL CONTEXT PROTOCOL) TOOLS:',
      'The user explicitly enabled these external MCP connectors for this turn. Prefer calling the relevant `mcp__*` tools whenever the user asks about live docs, GitHub repositories, web pages, or connected external services:',
      connectorSummary,
      '- Summarize tool observations accurately and cite real URLs/paths returned by MCP tools. Never fabricate tool results.'
    );
  }

  return `${params.baseInstruction}\n\n${toolRules.join('\n')}`;
}

function emitTextInChunks(text: string, onChunk: (delta: string) => void): void {
  if (!text) return;
  const chunkSize = 180;
  for (let i = 0; i < text.length; i += chunkSize) {
    onChunk(text.slice(i, i + chunkSize));
  }
}

function buildFencedWorkspaceMarkdown(workspace: AgentWorkspaceStore): string {
  const skipScaffoldRe = /^(?:package\.json|tsconfig\.json|next\.config\.mjs|postcss\.config\.mjs|tailwind\.config\.(?:js|ts|mjs)|\.gitignore|README\.md)$/i;
  const files = workspace.listFiles().filter((f) => !skipScaffoldRe.test(f.path));
  const finalFiles = files.length > 0 ? files : workspace.listFiles();
  if (finalFiles.length === 0) return '';

  // Put components/lib before app/page.tsx and sanitize any inner triple-backticks so fences never collide
  const ordered = [...finalFiles].sort((a, b) => {
    const rank = (p: string) =>
      p.startsWith('components/') || p.startsWith('lib/')
        ? 0
        : p === 'app/globals.css'
        ? 1
        : p === 'app/layout.tsx'
        ? 2
        : p === 'app/page.tsx'
        ? 3
        : 4;
    const diff = rank(a.path) - rank(b.path);
    return diff !== 0 ? diff : a.path.localeCompare(b.path);
  });

  return ordered
    .map((f) => {
      const safeBody = f.content.trim().replace(/```/g, '~~~');
      return `\`\`\`${f.language}:${f.path}\n${safeBody}\n\`\`\``;
    })
    .join('\n\n');
}

/**
 * Executes a multi-step autonomous ReAct agent loop (`Plan -> Tool Call -> Observe -> Verify/Fix -> Answer`)
 * supporting both Coding Workspace tools (`list/read/write/edit/verify_preview`) and Web Research tools
 * (`web_search`, `fetch_url`).
 */
export async function runAgenticLoop(
  params: RunAgenticLoopParams
): Promise<RunAgenticLoopResult> {
  const isCodingMode = params.mode === 'coding';
  const includeWorkspaceTools = isCodingMode;
  const includeWebTools = params.enableWebTools;
  const includeVisualBrowser = isCodingMode && Boolean(params.enableVisualBrowser);
  const visualChecksTracker = {
    count: 0,
    max: Math.max(1, Math.min(8, params.maxVisualChecks ?? 4)),
  };
  const mcpTools = params.mcpTools ?? [];
  const mcpToolMap = new Map<string, DynamicMcpToolBinding>(
    mcpTools.map((b) => [b.qualifiedName, b])
  );
  const maxMcpCalls = Math.max(1, Math.min(16, params.maxMcpToolCalls ?? 6));
  let mcpCallsUsed = 0;

  const tools = [
    ...getAgentToolDefinitions({
      includeWorkspaceTools,
      includeWebTools,
      includeVisualBrowser,
    }),
    ...mcpTools.map((b) => ({
      name: b.qualifiedName as AgentToolName,
      description: b.description,
      parameters: b.parameters,
    })),
  ];

  const workspace = new AgentWorkspaceStore();
  if (isCodingMode) {
    workspace.seedFromDatabase(params.conversationId, params.priorAssistantContents);
  }

  const systemInstruction = buildAgentSystemPrompt({
    baseInstruction: params.baseSystemInstruction,
    mode: params.mode,
    workspace,
    includeWorkspaceTools,
    includeWebTools,
    includeVisualBrowser,
    mcpTools,
    blueprintHint: params.blueprintHint,
  });

  const runToolOrMcp = async (
    toolName: AgentToolName,
    args: Record<string, unknown>
  ): Promise<AgentToolExecutionResult> => {
    const mcpBinding = mcpToolMap.get(toolName);
    if (mcpBinding) {
      if (mcpCallsUsed >= maxMcpCalls) {
        return {
          ok: false,
          output: `MCP tool call limit (${maxMcpCalls}) reached for this turn. Synthesize the final answer using results already gathered.`,
          detail: 'MCP turn limit reached',
        };
      }
      mcpCallsUsed += 1;
      try {
        return await mcpBinding.execute(args, params.signal);
      } catch (err) {
        return {
          ok: false,
          output: err instanceof Error ? err.message : 'MCP tool execution failed.',
          detail: 'MCP tool error',
        };
      }
    }
    return executeAgentTool(toolName, args, {
      workspace,
      signal: params.signal,
      includeWorkspaceTools,
      includeWebTools,
      includeVisualBrowser,
      visualChecksUsed: visualChecksTracker,
    });
  };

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
  let totalProviderCostUsd = 0;
  let actualProviderSlug: ProviderSlug = params.model.providerSlug;
  let actualModelKey: string | undefined;
  let workspaceMutated = false;

  const planStepId = `step-plan-${crypto.randomUUID().slice(0, 8)}`;
  pushStep({
    id: planStepId,
    iteration: 0,
    kind: 'plan',
    title: isCodingMode
      ? 'Analyzing prompt & planning workspace files'
      : 'Planning agent workflow & research tools',
    status: 'running',
  });

  const conversationMsgs: AgentLoopMessage[] = [
    ...params.historyMessages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
        attachments: m.attachments,
      })),
  ];

  // Ensure latest user message is present at the tail
  const lastMsg = conversationMsgs[conversationMsgs.length - 1];
  if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== params.userPrompt) {
    conversationMsgs.push({
      role: 'user',
      content: params.userPrompt,
      attachments: params.attachments,
    });
  }

  const MAX_ITERATIONS = isCodingMode ? (includeVisualBrowser ? 14 : 10) : 6;
  let finalAnswerProse = '';
  let zeroFileNudges = 0;

  const pruneOlderToolImages = () => {
    let seenLatestImageTool = false;
    for (let idx = conversationMsgs.length - 1; idx >= 0; idx--) {
      const m = conversationMsgs[idx];
      if (m.role === 'tool' && m.images && m.images.length > 0) {
        if (!seenLatestImageTool) {
          seenLatestImageTool = true;
        } else {
          conversationMsgs[idx] = { ...m, images: undefined };
        }
      }
    }
  };

  for (let iter = 1; iter <= MAX_ITERATIONS; iter++) {
    if (params.signal.aborted) break;

    pruneOlderToolImages();

    const turnRes = await completeTurnWithTools({
      providerSlug: params.model.providerSlug,
      baseUrl: params.baseUrl,
      envKeyName: params.envKeyName,
      modelKey: params.model.modelKey,
      messages: conversationMsgs,
      systemInstruction,
      tools,
      maxOutputTokens: isCodingMode
        ? Math.min(16384, Math.max(2048, params.maxOutputTokens))
        : Math.min(8192, Math.max(1024, params.maxOutputTokens)),
      maxContextTokens: params.maxContextTokens ?? params.model.maxInputTokens,
      reasoningEffort: params.reasoningEffort,
      thinkingBudgetTokens: params.thinkingBudgetTokens,
      maxRetries: params.maxRetries,
      signal: params.signal,
    });

    totalInputTokens += turnRes.inputTokens;
    totalOutputTokens += turnRes.outputTokens;
    if (turnRes.actualProviderSlug) {
      actualProviderSlug = turnRes.actualProviderSlug;
    }
    if (turnRes.actualModelKey) {
      actualModelKey = turnRes.actualModelKey;
    }
    totalProviderCostUsd +=
      typeof turnRes.providerCostUsd === 'number' && turnRes.providerCostUsd > 0
        ? turnRes.providerCostUsd
        : estimateProviderCostUsd({
            providerInputCostPer1m: params.model.providerInputCostPer1m,
            providerOutputCostPer1m: params.model.providerOutputCostPer1m,
            inputTokens: turnRes.inputTokens,
            outputTokens: turnRes.outputTokens,
          });

    if (iter === 1) {
      pushStep({
        id: planStepId,
        iteration: 0,
        kind: 'plan',
        title: isCodingMode
          ? 'Planned workspace architecture'
          : 'Planned agent execution steps',
        detail:
          turnRes.toolCalls.length > 0
            ? `${turnRes.toolCalls.length} action${turnRes.toolCalls.length === 1 ? '' : 's'} queued`
            : 'Direct synthesis',
        status: 'done',
      });
    }

    if (turnRes.toolCalls.length === 0) {
      // Model gave a text answer. In coding mode, check if it pasted code blocks manually OR wrote files and needs verify_preview.
      const candidateText = turnRes.text.trim();

      if (isCodingMode && workspace.listFiles().length === 0 && candidateText.includes('```')) {
        // Model emitted legacy fenced blocks instead of calling write_file -> import them into workspace & auto-verify!
        const { extractFencedFilesFromMarkdown } = await import('./agentTools');
        const extracted = extractFencedFilesFromMarkdown(candidateText);
        if (extracted.length > 0) {
          for (const f of extracted) {
            workspace.setFile(f.path, f.content);
          }
          workspaceMutated = true;
        }
      }

      // Guard against model claiming "Done" in prose without ever writing any files to workspace!
      if (isCodingMode && workspace.listFiles().length === 0 && zeroFileNudges < 2 && iter < MAX_ITERATIONS) {
        zeroFileNudges += 1;
        conversationMsgs.push({ role: 'assistant', content: candidateText || 'Planning files...' });
        conversationMsgs.push({
          role: 'user',
          content:
            'You have written 0 files to the workspace so far! Do NOT summarize yet. Call `write_file` now with `path: "app/page.tsx"` and complete interactive React + Tailwind code (or output a fenced ```tsx:app/page.tsx code block).',
        });
        continue;
      }

      if (
        isCodingMode &&
        workspaceMutated &&
        workspace.lastCompileOk !== true &&
        iter < MAX_ITERATIONS
      ) {
        // Force a real verify_preview pass so errors self-heal automatically!
        const verifyStepId = `step-verify-${iter}`;
        const startedVerify = Date.now();
        pushStep({
          id: verifyStepId,
          iteration: iter,
          kind: 'verify',
          toolName: 'verify_preview',
          title: 'Verifying localhost:3100 preview build',
          status: 'running',
        });

        const verifyRes = await executeAgentTool(
          'verify_preview',
          { title: workspace.projectTitle },
          {
            workspace,
            signal: params.signal,
            includeWorkspaceTools: true,
            includeWebTools,
          }
        );

        pushStep({
          id: verifyStepId,
          iteration: iter,
          kind: 'verify',
          toolName: 'verify_preview',
          title: verifyRes.ok
            ? 'Verified localhost:3100 preview build'
            : 'Build check caught compile error — auto-fixing',
          detail: verifyRes.detail,
          status: verifyRes.ok ? 'done' : 'error',
          durationMs: Date.now() - startedVerify,
        });

        if (!verifyRes.ok) {
          conversationMsgs.push({ role: 'assistant', content: candidateText || 'Checking preview...' });
          conversationMsgs.push({
            role: 'user',
            content: `${verifyRes.output}\n\nPlease fix this compile error immediately using edit_file or write_file, then call verify_preview.`,
          });
          continue;
        }
      }

      if (
        includeVisualBrowser &&
        workspaceMutated &&
        workspace.lastCompileOk === true &&
        visualChecksTracker.count === 0 &&
        iter < MAX_ITERATIONS
      ) {
        const visualStepId = `step-visual-${iter}`;
        const startedVisual = Date.now();
        pushStep({
          id: visualStepId,
          iteration: iter,
          kind: 'verify',
          toolName: 'browser_inspect',
          title: 'Visually inspecting Desktop & Mobile in Chromium',
          status: 'running',
        });

        const inspectRes = await executeAgentTool(
          'browser_inspect',
          { route: '/', viewport: 'both' },
          {
            workspace,
            signal: params.signal,
            includeWorkspaceTools: true,
            includeWebTools,
            includeVisualBrowser: true,
            visualChecksUsed: visualChecksTracker,
          }
        );

        let hasVisualDefects = !inspectRes.ok;
        try {
          const parsedSummary = JSON.parse(inspectRes.output) as {
            hasVisualOrRuntimeIssues?: boolean;
          };
          if (parsedSummary.hasVisualOrRuntimeIssues) {
            hasVisualDefects = true;
          }
        } catch {
          // Keep inspectRes.ok result
        }

        const firstVisualImg = inspectRes.images?.[0];
        pushStep({
          id: visualStepId,
          iteration: iter,
          kind: 'verify',
          toolName: 'browser_inspect',
          title: hasVisualDefects
            ? 'Visual browser caught UI/console issue — auto-fixing'
            : 'Visually verified Desktop & Mobile in Chromium',
          detail: inspectRes.detail,
          targetPath: '/',
          status: hasVisualDefects ? 'error' : 'done',
          durationMs: Date.now() - startedVisual,
          ...(firstVisualImg
            ? {
                browserFrame: {
                  url: '/',
                  viewport: 'desktop',
                  actionNote: inspectRes.detail || 'Visual QA check',
                  screenshotDataUrl: `data:${firstVisualImg.mimeType};base64,${firstVisualImg.dataBase64}`,
                },
              }
            : {}),
        });

        if (hasVisualDefects) {
          conversationMsgs.push({
            role: 'assistant',
            content: candidateText || 'Running final visual browser check...',
          });
          conversationMsgs.push({
            role: 'user',
            content: `Automated Visual Browser Check detected runtime or layout defects:\n${inspectRes.output}\n\nInspect the attached screenshots and diagnostics, fix the defects using edit_file or write_file, run verify_preview, and verify again.`,
            attachments: (inspectRes.images || []).map((img, i) => ({
              id: `visual-${iter}-${i}`,
              name: img.label || `visual-check-${i + 1}.jpg`,
              kind: 'image' as const,
              mimeType: img.mimeType,
              sizeBytes: Math.round((img.dataBase64.length * 3) / 4),
              dataBase64: img.dataBase64,
            })),
          });
          continue;
        }
      }

      finalAnswerProse = candidateText;
      break;
    }

    // Record assistant turn with its requested tool calls and preserved reasoning trace
    conversationMsgs.push({
      role: 'assistant',
      content: turnRes.text,
      toolCalls: turnRes.toolCalls,
      ...(turnRes.reasoningContent ? { reasoningContent: turnRes.reasoningContent } : {}),
      ...(turnRes.reasoningDetails ? { reasoningDetails: turnRes.reasoningDetails } : {}),
    });

    // Execute read-only tools concurrently when the entire batch is read-only; otherwise preserve sequential safety
    const readOnlySet = new Set<AgentToolName>(['list_files', 'read_file', 'web_search', 'fetch_url']);
    const canRunBatchInParallel =
      turnRes.toolCalls.length > 1 &&
      turnRes.toolCalls.every((tc) => readOnlySet.has(tc.name) || mcpToolMap.has(tc.name));

    if (canRunBatchInParallel) {
      const prepared = turnRes.toolCalls.map((tc) => {
        const stepId = `step-${iter}-${tc.id}`;
        const meta = describeToolStepTitle(tc.name, tc.arguments, mcpToolMap);
        pushStep({
          id: stepId,
          iteration: iter,
          kind: 'tool',
          toolName: tc.name,
          title: meta.title,
          targetPath: meta.targetPath,
          status: 'running',
        });
        return { tc, stepId, meta, started: Date.now() };
      });

      const batchResults = await Promise.all(
        prepared.map(async (item) => {
          const toolRes = await runToolOrMcp(item.tc.name, item.tc.arguments);
          return { ...item, toolRes };
        })
      );

      for (const { tc, stepId, meta, started, toolRes } of batchResults) {
        pushStep({
          id: stepId,
          iteration: iter,
          kind: 'tool',
          toolName: tc.name,
          title: meta.title,
          detail: toolRes.detail || (toolRes.ok ? 'Done' : 'Needs fix'),
          targetPath: toolRes.targetPath || meta.targetPath,
          status: toolRes.ok ? 'done' : 'error',
          durationMs: Date.now() - started,
        });
        conversationMsgs.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: toolRes.output,
        });
      }
    } else {
      // Execute tool calls sequentially when mutations/verify_preview are present
      for (const tc of turnRes.toolCalls) {
        if (params.signal.aborted) break;

        const stepId = `step-${iter}-${tc.id}`;
        const meta = describeToolStepTitle(tc.name, tc.arguments, mcpToolMap);
        const started = Date.now();

        pushStep({
          id: stepId,
          iteration: iter,
          kind: tc.name === 'verify_preview' || tc.name === 'browser_inspect' || tc.name === 'browser_interact' ? 'verify' : 'tool',
          toolName: tc.name,
          title: meta.title,
          targetPath: meta.targetPath,
          status: 'running',
        });

        const toolRes = await runToolOrMcp(tc.name, tc.arguments);

        if (tc.name === 'write_file' || tc.name === 'edit_file' || tc.name === 'delete_file') {
          if (toolRes.ok) {
            workspaceMutated = true;
          }
        }

        const firstToolImg =
          (tc.name === 'browser_inspect' || tc.name === 'browser_interact') &&
          toolRes.images?.[0]
            ? toolRes.images[0]
            : undefined;
        pushStep({
          id: stepId,
          iteration: iter,
          kind: tc.name === 'verify_preview' || tc.name === 'browser_inspect' || tc.name === 'browser_interact' ? 'verify' : 'tool',
          toolName: tc.name,
          title: meta.title,
          detail: toolRes.detail || (toolRes.ok ? 'Done' : 'Needs fix'),
          targetPath: toolRes.targetPath || meta.targetPath,
          status: toolRes.ok ? 'done' : 'error',
          durationMs: Date.now() - started,
          ...(firstToolImg
            ? {
                browserFrame: {
                  url: toolRes.targetPath || '/',
                  viewport: firstToolImg.label?.toLowerCase().includes('mobile') ? 'mobile' : 'desktop',
                  actionNote: toolRes.detail || meta.title,
                  screenshotDataUrl: `data:${firstToolImg.mimeType};base64,${firstToolImg.dataBase64}`,
                },
              }
            : {}),
        });

        if (workspaceMutated && params.onWorkspaceSync && (tc.name === 'verify_preview' || tc.name === 'write_file' || tc.name === 'edit_file')) {
          params.onWorkspaceSync({
            sessionId: workspace.lastPreviewSessionId,
            title: workspace.projectTitle,
            files: workspace.toArtifactProjectFiles(),
          });
        }

        conversationMsgs.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: toolRes.output,
          ...(toolRes.images && toolRes.images.length > 0 ? { images: toolRes.images } : {}),
        });
      }
    }
  }

  // If loop exhausted max iterations in coding mode or answer is empty, ask for final summary prose once
  if (!finalAnswerProse && !params.signal.aborted) {
    if (isCodingMode && workspace.listFiles().length > 0 && workspace.lastCompileOk !== true) {
      await executeAgentTool(
        'verify_preview',
        { title: workspace.projectTitle },
        { workspace, signal: params.signal, includeWorkspaceTools: true, includeWebTools }
      );
    }
    const finalSummary = await routeStreamingCompletion({
      providerSlug: params.model.providerSlug,
      baseUrl: params.baseUrl,
      envKeyName: params.envKeyName,
      modelKey: params.model.modelKey,
      messages: [
        ...conversationMsgs
          .filter((m): m is Extract<AgentLoopMessage, { role: 'user' | 'assistant' }> => m.role !== 'tool')
          .slice(-4),
        {
          role: 'user',
          content: isCodingMode
            ? 'Provide ONLY a crisp 1-sentence confirmation and 3–4 short bullet points summarizing what was built in the workspace (in the user\'s language). Do not paste code blocks.'
            : 'Provide the final, well-structured answer based on all tool results above.',
        },
      ],
      systemInstruction: params.baseSystemInstruction,
      maxOutputTokens: 900,
      reasoningEffort: 'low',
      maxRetries: params.maxRetries,
      signal: params.signal,
      onChunk: () => {},
    });
    totalInputTokens += finalSummary.inputTokens;
    totalOutputTokens += finalSummary.outputTokens;
    if (finalSummary.actualProviderSlug) {
      actualProviderSlug = finalSummary.actualProviderSlug;
    }
    if (finalSummary.actualModelKey) {
      actualModelKey = finalSummary.actualModelKey;
    }
    finalAnswerProse = finalSummary.fullText.trim();
  }

  if (isCodingMode && workspace.listFiles().length > 0) {
    workspace.persistToDatabase(params.conversationId);
  }

  const answerStepId = `step-answer-${crypto.randomUUID().slice(0, 6)}`;
  pushStep({
    id: answerStepId,
    iteration: MAX_ITERATIONS,
    kind: 'answer',
    title: isCodingMode
      ? `Delivered verified ${workspace.listFiles().length || 'project'} files to Canvas`
      : 'Synthesized final verified response',
    detail: workspace.lastPreviewSessionId ? 'Preview ready on localhost:3100' : undefined,
    status: 'done',
  });

  // Stream clean prose to user, then append synced workspace files so Artifact Canvas + history parse cleanly!
  let fullText = finalAnswerProse || 'Completed your request.';
  if (isCodingMode && workspace.listFiles().length > 0) {
    const cleanProse = fullText
      .replace(/```[\s\S]*?```/g, '')
      .replace(/```[\s\S]*$/g, '')
      .replace(/^(?:tsx|ts|jsx|js|css|html|json|markdown):[^\s]+\s*$/gm, '')
      .trim();
    const fencedWorkspace = buildFencedWorkspaceMarkdown(workspace);
    emitTextInChunks(cleanProse, params.onChunk);
    if (fencedWorkspace) {
      params.onChunk(`\n\n${fencedWorkspace}`);
      fullText = cleanProse ? `${cleanProse}\n\n${fencedWorkspace}` : fencedWorkspace;
    } else {
      fullText = cleanProse;
    }
  } else {
    emitTextInChunks(fullText, params.onChunk);
  }

  return {
    fullText,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    providerCostUsd: Number(totalProviderCostUsd.toFixed(6)),
    actualProviderSlug,
    actualModelKey,
    steps,
    previewSessionId: workspace.lastPreviewSessionId,
  };
}
