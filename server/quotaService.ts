import {
  classifyChatModelQuotaTier,
  computeQuotaWindows,
  evaluateQuotaAction,
  getPlanTotalDailyChat,
  getPlanTotalWeeklyChat,
  parsePlanQuotaLimits,
  stripInternalQuotaFields,
  type ChatQuotaTier,
  type PlanQuotaLimits,
  type QuotaCheckResult,
  type QuotaUsageSnapshot,
  type QuotaWindowBounds,
  type UserQuotaStatus,
} from '../shared/quotaPolicy';
import { db } from './db';
import { getUserCreditQuotaSnapshot } from './creditService';

interface QuotaContext {
  planId: string;
  planName: string;
  limits: PlanQuotaLimits;
  usage: QuotaUsageSnapshot;
  windows: QuotaWindowBounds;
}

export async function loadUserQuotaContext(userId: string, now: Date = new Date()): Promise<QuotaContext | null> {
  const userPlanRow = await db
    .prepare(
      `SELECT u.plan_id, u.cycle_renews_at,
              p.name as plan_name, p.slug as plan_slug, p.tier_level, p.quota_limits_json
       FROM users u
       JOIN subscription_plans p ON p.id = u.plan_id
       WHERE u.id = ?`
    )
    .get(userId) as
    | {
        plan_id: string;
        cycle_renews_at: string;
        plan_name: string;
        plan_slug: string;
        tier_level: number;
        quota_limits_json: string | null;
      }
    | undefined;

  if (!userPlanRow) return null;

  const limits = parsePlanQuotaLimits(
    userPlanRow.quota_limits_json,
    userPlanRow.plan_id || userPlanRow.plan_slug,
    userPlanRow.tier_level
  );
  const windows = computeQuotaWindows(userPlanRow.cycle_renews_at, now);

  // Query all successful usage rows since the earliest window boundary (monthlyStartIso or weeklyStartIso)
  const earliestStart =
    windows.monthlyStartIso < windows.weeklyStartIso
      ? windows.monthlyStartIso
      : windows.weeklyStartIso;
  const queryStart = earliestStart < windows.dailyStartIso ? earliestStart : windows.dailyStartIso;

  const rows = await db
    .prepare(
      `SELECT ul.mode, ul.estimated_cost_usd, ul.quota_weight, ul.is_trio, ul.created_at,
              COALESCE(m.min_plan_tier, 0) as model_tier
       FROM usage_logs ul
       LEFT JOIN ai_models m ON m.id = ul.model_id
       WHERE ul.user_id = ?
         AND ul.status = 'success'
         AND ul.created_at >= ?`
    )
    .all(userId, queryStart) as Array<{
    mode: string;
    estimated_cost_usd: number;
    quota_weight: number;
    is_trio: number;
    created_at: string;
    model_tier: number;
  }>;

  const usage: QuotaUsageSnapshot = {
    dailyFastChatUsed: 0,
    dailySmartChatUsed: 0,
    dailyFlagshipChatUsed: 0,
    weeklyFastChatUsed: 0,
    weeklySmartChatUsed: 0,
    weeklyFlagshipChatUsed: 0,
    dailyImagesUsed: 0,
    weeklyImagesUsed: 0,
    monthlyImagesUsed: 0,
    weeklyVideosUsed: 0,
    monthlyVideosUsed: 0,
    weeklyTrioUsed: 0,
    monthlyTrioUsed: 0,
    monthlyApiCostUsd: 0,
  };

  for (const r of rows) {
    const ts = r.created_at;
    const inDaily = ts >= windows.dailyStartIso;
    const inWeekly = ts >= windows.weeklyStartIso;
    const inMonthly = ts >= windows.monthlyStartIso;
    const weight = Math.max(1, Number(r.quota_weight) || 1);
    const mode = (r.mode || 'chat').toLowerCase();

    if (inMonthly) {
      usage.monthlyApiCostUsd = Number(
        ((usage.monthlyApiCostUsd ?? 0) + Math.max(0, Number(r.estimated_cost_usd) || 0)).toFixed(6)
      );
    }

    if (mode === 'image') {
      if (inDaily) usage.dailyImagesUsed += weight;
      if (inWeekly) usage.weeklyImagesUsed += weight;
      if (inMonthly) usage.monthlyImagesUsed += weight;
      continue;
    }

    if (mode === 'video') {
      if (inWeekly) usage.weeklyVideosUsed += weight;
      if (inMonthly) usage.monthlyVideosUsed += weight;
      continue;
    }

    // Chat / Writing / Coding / File requests
    if (Number(r.is_trio) === 1 || mode === 'trio') {
      if (inWeekly) usage.weeklyTrioUsed += 1;
      if (inMonthly) usage.monthlyTrioUsed += 1;
    }

    const tier = classifyChatModelQuotaTier(Number(r.model_tier) || 0);
    if (inDaily) {
      if (tier === 'fast') usage.dailyFastChatUsed += 1;
      else if (tier === 'smart') usage.dailySmartChatUsed += 1;
      else usage.dailyFlagshipChatUsed += 1;
    }
    if (inWeekly) {
      if (tier === 'fast') usage.weeklyFastChatUsed += 1;
      else if (tier === 'smart') usage.weeklySmartChatUsed += 1;
      else usage.weeklyFlagshipChatUsed += 1;
    }
  }

  return {
    planId: userPlanRow.plan_id,
    planName: userPlanRow.plan_name,
    limits,
    usage,
    windows,
  };
}

export async function getUserQuotaStatus(userId: string, now: Date = new Date()): Promise<UserQuotaStatus | undefined> {
  const ctx = await loadUserQuotaContext(userId, now);
  if (!ctx) return undefined;

  const { monthlyApiCostUsd, ...publicUsage } = ctx.usage;
  const fairUseCap = ctx.limits.fairUseMaxMonthlyApiCostUsd ?? 0;
  const fairUseProPaused = fairUseCap > 0 && (monthlyApiCostUsd ?? 0) >= fairUseCap;

  const dailyChatTotalUsed =
    publicUsage.dailyFastChatUsed +
    publicUsage.dailySmartChatUsed +
    publicUsage.dailyFlagshipChatUsed;
  const dailyChatTotalLimit = getPlanTotalDailyChat(ctx.limits);
  const weeklyChatTotalUsed =
    publicUsage.weeklyFastChatUsed +
    publicUsage.weeklySmartChatUsed +
    publicUsage.weeklyFlagshipChatUsed;
  const weeklyChatTotalLimit = getPlanTotalWeeklyChat(ctx.limits);

  return {
    limits: stripInternalQuotaFields(ctx.limits),
    usage: publicUsage,
    windows: ctx.windows,
    dailyChatTotalUsed,
    dailyChatTotalLimit,
    dailyChatRemaining: Math.max(0, dailyChatTotalLimit - dailyChatTotalUsed),
    dailyChatLimit: dailyChatTotalLimit,
    weeklyChatTotalUsed,
    weeklyChatTotalLimit,
    weeklyChatRemaining: Math.max(0, weeklyChatTotalLimit - weeklyChatTotalUsed),
    weeklyChatLimit: weeklyChatTotalLimit,
    dailyImagesRemaining: Math.max(0, ctx.limits.dailyImages - publicUsage.dailyImagesUsed),
    dailyImagesLimit: ctx.limits.dailyImages,
    weeklyImagesRemaining: Math.max(0, ctx.limits.weeklyImages - publicUsage.weeklyImagesUsed),
    weeklyImagesLimit: ctx.limits.weeklyImages,
    monthlyImagesRemaining: Math.max(0, ctx.limits.monthlyImages - publicUsage.monthlyImagesUsed),
    monthlyImagesLimit: ctx.limits.monthlyImages,
    weeklyVideosRemaining: Math.max(0, ctx.limits.weeklyVideos - publicUsage.weeklyVideosUsed),
    weeklyVideosLimit: ctx.limits.weeklyVideos,
    monthlyVideosRemaining: Math.max(0, ctx.limits.monthlyVideos - publicUsage.monthlyVideosUsed),
    monthlyVideosLimit: ctx.limits.monthlyVideos,
    monthlyTrioRemaining: Math.max(0, ctx.limits.monthlyTrio - publicUsage.monthlyTrioUsed),
    monthlyTrioLimit: ctx.limits.monthlyTrio,
    fairUseProPaused,
  };
}

export async function checkUserQuotaBeforeAction(params: {
  userId: string;
  action: 'chat' | 'image' | 'video' | 'trio';
  chatTier?: ChatQuotaTier;
  imageWeight?: number;
}): Promise<QuotaCheckResult> {
  const ctx = await loadUserQuotaContext(params.userId);
  if (!ctx) {
    return { allowed: false, error: 'Account or subscription plan not found.' };
  }

  const creditSnap = await getUserCreditQuotaSnapshot(params.userId);
  if (creditSnap && creditSnap.role === 'admin') {
    return { allowed: true };
  }

  // Purchased Top-Up Credits bypass daily/weekly limits across Chat, Image, Video & Coding
  if (creditSnap && creditSnap.topupCredits > 0) {
    return { allowed: true };
  }

  if (creditSnap) {
    if (creditSnap.dailyCreditLimit > 0 && creditSnap.dailyCreditsUsed >= creditSnap.dailyCreditLimit) {
      return {
        allowed: false,
        code: params.action === 'video' ? 'MONTHLY_VIDEO_LIMIT' : 'DAILY_CHAT_LIMIT',
        error: `Daily credit limit (${creditSnap.dailyCreditLimit.toLocaleString()} credits) reached for your ${ctx.planName} plan. Buy a Credit Pack to continue immediately with no daily limit!`,
      };
    }
    if (creditSnap.weeklyCreditLimit > 0 && creditSnap.weeklyCreditsUsed >= creditSnap.weeklyCreditLimit) {
      return {
        allowed: false,
        code: params.action === 'video' ? 'WEEKLY_VIDEO_LIMIT' : 'WEEKLY_CHAT_LIMIT',
        error: `Weekly credit limit (${creditSnap.weeklyCreditLimit.toLocaleString()} credits) reached for your ${ctx.planName} plan. Buy a Credit Pack to continue immediately with no daily limit!`,
      };
    }
    if (creditSnap.creditsBalance <= 0) {
      return {
        allowed: false,
        code: params.action === 'video' ? 'MONTHLY_VIDEO_LIMIT' : 'DAILY_CHAT_LIMIT',
        error: `Your monthly ${ctx.planName} credits are exhausted. Buy a Credit Pack to continue immediately!`,
      };
    }
    if (
      ctx.planId === 'plan-free' ||
      ctx.planId === 'plan-starter' ||
      ctx.planId === 'plan-pro'
    ) {
      return { allowed: true };
    }
  }

  return evaluateQuotaAction({
    action: params.action,
    planName: ctx.planName,
    limits: ctx.limits,
    usage: ctx.usage,
    windows: ctx.windows,
    chatTier: params.chatTier,
    imageWeight: params.imageWeight,
  });
}
