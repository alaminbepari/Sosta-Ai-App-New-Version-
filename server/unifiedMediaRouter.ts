import crypto from 'node:crypto';
import type { AgentStepEvent } from '../shared/agentPipeline';
import {
  MEDIA_RETAIL_MULTIPLIER,
  calculateOpenRouterCredits,
  canAccessModel,
  estimateTokenCount,
  validateStudioModelAvailability,
} from '../shared/billingLogic';
import type {
  AIModelRecord,
  AttachmentPayload,
  GeneratedMediaItem,
  ImageAspectRatio,
  SubscriptionPlanRecord,
} from '../shared/types';
import { classifyModelProviderFamily } from '../shared/providerFamilies';
import { routeImageGeneration, routeVideoGeneration } from './aiRouter';
import { db } from './db';
import { checkUserQuotaBeforeAction } from './quotaService';
import { getImageQuotaWeight } from '../shared/quotaPolicy';
import {
  buildMediaObjectKey,
  deleteObjectFromStorage,
  isObjectStorageRef,
  uploadDataUrlToObjectStorage,
} from './objectStorage';

export async function selectStudioModelForChat(params: {
  kind: 'image' | 'video';
  plan: SubscriptionPlanRecord;
  preferredModel?: Pick<AIModelRecord, 'id' | 'modelKey' | 'providerSlug' | 'displayName' | 'capabilities'>;
  mapModel: (row: Record<string, unknown>, plan?: SubscriptionPlanRecord) => AIModelRecord;
}): Promise<{ row: Record<string, unknown>; model: AIModelRecord } | null> {
  const rows = await db
    .prepare(
      `SELECT m.*, p.slug as provider_slug, p.name as provider_name, p.base_url, p.env_key_name, p.is_active as provider_active
       FROM ai_models m
       JOIN ai_providers p ON p.id = m.provider_id
       WHERE m.is_active = 1 AND p.is_active = 1
       ORDER BY m.min_plan_tier ASC, m.provider_output_cost_per_1m ASC, m.display_name ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const candidates = rows
    .map((r) => ({ row: r, model: params.mapModel(r, params.plan) }))
    .filter(({ model }) => {
      if (!model.capabilities.includes(params.kind)) return false;
      const avail = validateStudioModelAvailability(model, params.kind);
      if (!avail.valid) return false;
      return canAccessModel(params.plan, model).allowed;
    });

  if (candidates.length === 0) return null;
  if (!params.preferredModel) return candidates[0];

  const exactId = candidates.find(({ model }) => model.id === params.preferredModel!.id);
  if (exactId) return exactId;

  const preferredFamily = classifyModelProviderFamily({
    id: params.preferredModel.id,
    modelKey: params.preferredModel.modelKey,
    displayName: params.preferredModel.displayName,
    providerSlug: params.preferredModel.providerSlug,
    capabilities: ['chat'],
  });

  let best = candidates[0];
  let bestScore = -1;
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const itemFamily = classifyModelProviderFamily({
      id: item.model.id,
      modelKey: item.model.modelKey,
      displayName: item.model.displayName,
      providerSlug: item.model.providerSlug,
      capabilities: ['chat'],
    });
    let score = candidates.length - i;
    if (preferredFamily && itemFamily === preferredFamily) score += 1000;
    if (item.model.providerSlug === params.preferredModel.providerSlug) score += 250;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

export async function executeUnifiedChatMediaGeneration(params: {
  kind: 'image' | 'video';
  userId: string;
  plan: SubscriptionPlanRecord;
  preferredModel?: Pick<AIModelRecord, 'id' | 'modelKey' | 'providerSlug' | 'displayName' | 'capabilities'>;
  prompt: string;
  attachments?: AttachmentPayload[];
  imageAspectRatio: ImageAspectRatio;
  videoAspectRatio: '16:9' | '9:16';
  videoDuration: '5s' | '8s' | '10s' | '15s';
  alreadyReservedCredits: number;
  reservationKey: string;
  idempotencyKey: string;
  signal: AbortSignal;
  mapModel: (row: Record<string, unknown>, plan?: SubscriptionPlanRecord) => AIModelRecord;
  onAgentStep: (step: AgentStepEvent) => void;
}): Promise<{
  mediaItem: GeneratedMediaItem;
  proseSummary: string;
  creditsUsed: number;
  creditsBalance: number;
  providerCostUsd: number;
  model: AIModelRecord;
  steps: AgentStepEvent[];
}> {
  const steps: AgentStepEvent[] = [];
  const pushStep = (step: AgentStepEvent) => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx === -1) steps.push(step);
    else steps[idx] = step;
    params.onAgentStep(step);
  };

  const selected = await selectStudioModelForChat({
    kind: params.kind,
    plan: params.plan,
    preferredModel: params.preferredModel,
    mapModel: params.mapModel,
  });

  if (!selected) {
    throw new Error(
      `No active ${params.kind} generation model is currently available on your ${params.plan.name} plan (or check provider API key configuration).`
    );
  }

  const { row: modelRow, model } = selected;
  const imageWeight =
    params.kind === 'image'
      ? getImageQuotaWeight({ modelId: model.id, modelKey: model.modelKey })
      : 1;

  const mediaQuotaCheck = await checkUserQuotaBeforeAction({
    userId: params.userId,
    action: params.kind,
    imageWeight,
  });
  if (!mediaQuotaCheck.allowed) {
    throw new Error(mediaQuotaCheck.error || `Your ${params.plan.name} plan ${params.kind} limit has been reached.`);
  }

  const planStepId = `step-media-plan-${crypto.randomUUID().slice(0, 6)}`;
  pushStep({
    id: planStepId,
    iteration: 0,
    kind: 'plan',
    title:
      params.kind === 'image'
        ? `Routing to Image Studio (${model.displayName})`
        : `Routing to Video Studio (${model.displayName})`,
    detail: params.kind === 'image' ? params.imageAspectRatio : `${params.videoAspectRatio} · ${params.videoDuration}`,
    status: 'done',
  });

  const fallbackUnitUsd =
    params.kind === 'image'
      ? Number((model.providerOutputCostPer1m > 0 ? model.providerOutputCostPer1m : 0.04).toFixed(4))
      : model.providerOutputCostPer1m > 0
      ? model.providerOutputCostPer1m
      : 0.25;

  const estBilling = calculateOpenRouterCredits({
    providerInputCostPer1m: 0,
    providerOutputCostPer1m: 0,
    inputTokens: 0,
    outputTokens: 0,
    fallbackUnitCostUsd: fallbackUnitUsd,
    retailMultiplierOverride: MEDIA_RETAIL_MULTIPLIER,
  });

  let currentReserved = estBilling.creditsUsed;
  const currentBalance: number | null = null;

  const refImageAtt = (params.attachments || []).find(
    (a) => a.kind === 'image' && a.dataBase64 && (a.mimeType === 'image/png' || a.mimeType === 'image/jpeg' || a.mimeType === 'image/webp')
  );

  const genStepId = `step-media-gen-${crypto.randomUUID().slice(0, 6)}`;
  const startedAt = Date.now();
  pushStep({
    id: genStepId,
    iteration: 1,
    kind: 'tool',
    title:
      params.kind === 'image'
        ? `Generating ${params.imageAspectRatio} image`
        : `Rendering ${params.videoDuration} ${params.videoAspectRatio} video`,
    status: 'running',
  });

  try {
    if (params.kind === 'image') {
      const generated = await routeImageGeneration({
        providerSlug: model.providerSlug,
        baseUrl: String(modelRow.base_url || ''),
        modelKey: model.modelKey,
        prompt: params.prompt,
        aspectRatio: params.imageAspectRatio,
        referenceImage: refImageAtt?.dataBase64
          ? {
              dataBase64: refImageAtt.dataBase64,
              mimeType: refImageAtt.mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
            }
          : undefined,
      });

      const finalBilling = calculateOpenRouterCredits({
        actualCostUsd: generated.providerCostUsd,
        providerInputCostPer1m: 0,
        providerOutputCostPer1m: 0,
        inputTokens: 0,
        outputTokens: 0,
        fallbackUnitCostUsd: fallbackUnitUsd,
        retailMultiplierOverride: MEDIA_RETAIL_MULTIPLIER,
      });

      currentReserved = finalBilling.creditsUsed;

      const galleryId = 'img-' + crypto.randomUUID();
      const mimeMatch = /^data:([^;]+);base64,/i.exec(generated.imageDataUrl);
      const mimeType = mimeMatch?.[1] || 'image/png';
      const storedMediaValue =
        (await uploadDataUrlToObjectStorage({
          objectKey: buildMediaObjectKey({
            userId: params.userId,
            kind: 'image',
            itemId: galleryId,
            mimeType,
          }),
          dataUrl: generated.imageDataUrl,
        })) || generated.imageDataUrl;

      const nowIso = new Date().toISOString();
      await db.prepare(`
        INSERT INTO media_gallery (
          id, user_id, kind, prompt, revised_prompt, model_id, model_name,
          aspect_ratio, resolution, duration, interaction_id, mime_type,
          media_data_url, credits_used, created_at
        ) VALUES (?, ?, 'image', ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)
      `).run(
        galleryId,
        params.userId,
        params.prompt,
        null,
        model.id,
        model.displayName,
        params.imageAspectRatio,
        mimeType,
        storedMediaValue,
        currentReserved,
        nowIso
      );

      const evicted = await db
        .prepare(
          `SELECT media_data_url FROM media_gallery
           WHERE user_id = ? AND kind = 'image' AND id NOT IN (
             SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'image' ORDER BY created_at DESC LIMIT 40
           )`
        )
        .all(params.userId, params.userId) as Array<{ media_data_url: string }>;
      await db.prepare(`
        DELETE FROM media_gallery
        WHERE user_id = ? AND kind = 'image' AND id NOT IN (
          SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'image' ORDER BY created_at DESC LIMIT 40
        )
      `).run(params.userId, params.userId);
      for (const e of evicted) {
        if (isObjectStorageRef(e.media_data_url)) void deleteObjectFromStorage(e.media_data_url);
      }

      const latencyMs = Date.now() - startedAt;
      pushStep({
        id: genStepId,
        iteration: 1,
        kind: 'tool',
        title: `Generated ${params.imageAspectRatio} image & saved to Library`,
        detail: model.displayName,
        status: 'done',
        durationMs: latencyMs,
      });

      const userRowAfter = await db
        .prepare('SELECT credits_balance FROM users WHERE id = ?')
        .get(params.userId) as { credits_balance: number } | undefined;

      const mediaItem: GeneratedMediaItem = {
        id: galleryId,
        kind: 'image',
        url: isObjectStorageRef(storedMediaValue)
          ? `/api/media/gallery/${encodeURIComponent(galleryId)}/file`
          : generated.imageDataUrl,
        prompt: params.prompt,
        revisedPrompt: generated.revisedPrompt ?? null,
        aspectRatio: params.imageAspectRatio,
        modelId: model.id,
        modelName: model.displayName,
      };

      return {
        mediaItem,
        proseSummary: `Generated your image using **${model.displayName}** (${params.imageAspectRatio}). You can preview, download, or inspect it in your **Library**.`,
        creditsUsed: currentReserved,
        creditsBalance: currentBalance ?? userRowAfter?.credits_balance ?? 0,
        providerCostUsd: finalBilling.providerCostUsd,
        model,
        steps,
      };
    } else {
      const generated = await routeVideoGeneration({
        providerSlug: model.providerSlug,
        baseUrl: String(modelRow.base_url || ''),
        modelKey: model.modelKey,
        prompt: params.prompt,
        aspectRatio: params.videoAspectRatio,
        duration: params.videoDuration,
        resolution: '720p',
        referenceImage: refImageAtt?.dataBase64
          ? {
              dataBase64: refImageAtt.dataBase64,
              mimeType: refImageAtt.mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
            }
          : undefined,
        signal: params.signal,
      });

      const finalBilling = calculateOpenRouterCredits({
        actualCostUsd: generated.providerCostUsd,
        providerInputCostPer1m: 0,
        providerOutputCostPer1m: 0,
        inputTokens: 0,
        outputTokens: 0,
        fallbackUnitCostUsd: fallbackUnitUsd,
        retailMultiplierOverride: MEDIA_RETAIL_MULTIPLIER,
      });

      currentReserved = finalBilling.creditsUsed;

      const galleryId = 'vid-' + crypto.randomUUID();
      const storedVideoValue =
        (await uploadDataUrlToObjectStorage({
          objectKey: buildMediaObjectKey({
            userId: params.userId,
            kind: 'video',
            itemId: galleryId,
            mimeType: generated.mimeType,
          }),
          dataUrl: generated.videoDataUrl,
        })) || generated.videoDataUrl;

      const nowIso = new Date().toISOString();
      await db.prepare(`
        INSERT INTO media_gallery (
          id, user_id, kind, prompt, revised_prompt, model_id, model_name,
          aspect_ratio, resolution, duration, interaction_id, mime_type,
          media_data_url, credits_used, created_at
        ) VALUES (?, ?, 'video', ?, ?, ?, ?, ?, '720p', ?, ?, ?, ?, ?, ?)
      `).run(
        galleryId,
        params.userId,
        params.prompt,
        null,
        model.id,
        model.displayName,
        params.videoAspectRatio,
        params.videoDuration,
        generated.interactionId ?? null,
        generated.mimeType,
        storedVideoValue,
        currentReserved,
        nowIso
      );

      const evicted = await db
        .prepare(
          `SELECT media_data_url FROM media_gallery
           WHERE user_id = ? AND kind = 'video' AND id NOT IN (
             SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'video' ORDER BY created_at DESC LIMIT 20
           )`
        )
        .all(params.userId, params.userId) as Array<{ media_data_url: string }>;
      await db.prepare(`
        DELETE FROM media_gallery
        WHERE user_id = ? AND kind = 'video' AND id NOT IN (
          SELECT id FROM media_gallery WHERE user_id = ? AND kind = 'video' ORDER BY created_at DESC LIMIT 20
        )
      `).run(params.userId, params.userId);
      for (const e of evicted) {
        if (isObjectStorageRef(e.media_data_url)) void deleteObjectFromStorage(e.media_data_url);
      }

      const latencyMs = Date.now() - startedAt;
      pushStep({
        id: genStepId,
        iteration: 1,
        kind: 'tool',
        title: `Rendered ${params.videoDuration} video & saved to Library`,
        detail: model.displayName,
        status: 'done',
        durationMs: latencyMs,
      });

      const userRowAfter = await db
        .prepare('SELECT credits_balance FROM users WHERE id = ?')
        .get(params.userId) as { credits_balance: number } | undefined;

      const mediaItem: GeneratedMediaItem = {
        id: galleryId,
        kind: 'video',
        url: `/api/media/gallery/${encodeURIComponent(galleryId)}/file`,
        prompt: params.prompt,
        revisedPrompt: null,
        aspectRatio: params.videoAspectRatio,
        duration: params.videoDuration,
        modelId: model.id,
        modelName: model.displayName,
      };

      return {
        mediaItem,
        proseSummary: `Rendered your **${params.videoDuration}** video using **${model.displayName}** (${params.videoAspectRatio}). It's ready to play inline and saved in your **Library**.`,
        creditsUsed: currentReserved,
        creditsBalance: currentBalance ?? userRowAfter?.credits_balance ?? 0,
        providerCostUsd: finalBilling.providerCostUsd,
        model,
        steps,
      };
    }
  } catch (err) {
    pushStep({
      id: genStepId,
      iteration: 1,
      kind: 'tool',
      title: `${params.kind === 'image' ? 'Image' : 'Video'} generation failed`,
      detail: err instanceof Error ? err.message.slice(0, 80) : 'Error',
      status: 'error',
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }
}

export function estimateChatPromptTokens(prompt: string): number {
  return estimateTokenCount(prompt);
}
