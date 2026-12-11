export type ChatQuotaTier = 'fast' | 'smart' | 'flagship';

export interface PlanQuotaLimits {
  dailyFastChat: number;
  dailySmartChat: number;
  dailyFlagshipChat: number;
  weeklyFastChat: number;
  weeklySmartChat: number;
  weeklyFlagshipChat: number;
  dailyImages: number;
  weeklyImages: number;
  monthlyImages: number;
  weeklyVideos: number;
  monthlyVideos: number;
  weeklyTrio: number;
  monthlyTrio: number;
  /** Admin-only silent monthly API spend guard in USD; stripped from user-facing responses */
  fairUseMaxMonthlyApiCostUsd?: number;
}

export interface QuotaUsageSnapshot {
  dailyFastChatUsed: number;
  dailySmartChatUsed: number;
  dailyFlagshipChatUsed: number;
  weeklyFastChatUsed: number;
  weeklySmartChatUsed: number;
  weeklyFlagshipChatUsed: number;
  dailyImagesUsed: number;
  weeklyImagesUsed: number;
  monthlyImagesUsed: number;
  weeklyVideosUsed: number;
  monthlyVideosUsed: number;
  weeklyTrioUsed: number;
  monthlyTrioUsed: number;
  monthlyApiCostUsd?: number;
}

export interface QuotaWindowBounds {
  dailyStartIso: string;
  dailyResetsAtIso: string;
  weeklyStartIso: string;
  weeklyResetsAtIso: string;
  monthlyStartIso: string;
  monthlyResetsAtIso: string;
}

export interface UserQuotaStatus {
  limits: Omit<PlanQuotaLimits, 'fairUseMaxMonthlyApiCostUsd'>;
  usage: Omit<QuotaUsageSnapshot, 'monthlyApiCostUsd'>;
  windows: QuotaWindowBounds;
  dailyChatTotalUsed: number;
  dailyChatTotalLimit: number;
  dailyChatRemaining: number;
  dailyChatLimit: number;
  weeklyChatTotalUsed: number;
  weeklyChatTotalLimit: number;
  weeklyChatRemaining: number;
  weeklyChatLimit: number;
  dailyImagesRemaining: number;
  dailyImagesLimit: number;
  weeklyImagesRemaining: number;
  weeklyImagesLimit: number;
  monthlyImagesRemaining: number;
  monthlyImagesLimit: number;
  weeklyVideosRemaining: number;
  weeklyVideosLimit: number;
  monthlyVideosRemaining: number;
  monthlyVideosLimit: number;
  monthlyTrioRemaining: number;
  monthlyTrioLimit: number;
  fairUseProPaused: boolean;
}

export const DEFAULT_PLAN_QUOTAS: Record<string, PlanQuotaLimits> = {
  'plan-free': {
    dailyFastChat: 15,
    dailySmartChat: 0,
    dailyFlagshipChat: 0,
    weeklyFastChat: 60,
    weeklySmartChat: 0,
    weeklyFlagshipChat: 0,
    dailyImages: 2,
    weeklyImages: 3,
    monthlyImages: 5,
    weeklyVideos: 0,
    monthlyVideos: 0,
    weeklyTrio: 0,
    monthlyTrio: 0,
    fairUseMaxMonthlyApiCostUsd: 0.15,
  },
  'plan-starter': {
    dailyFastChat: 80,
    dailySmartChat: 30,
    dailyFlagshipChat: 0,
    weeklyFastChat: 300,
    weeklySmartChat: 90,
    weeklyFlagshipChat: 0,
    dailyImages: 10,
    weeklyImages: 12,
    monthlyImages: 25,
    weeklyVideos: 0,
    monthlyVideos: 0,
    weeklyTrio: 0,
    monthlyTrio: 0,
    fairUseMaxMonthlyApiCostUsd: 1.6,
  },
  'plan-pro': {
    dailyFastChat: 150,
    dailySmartChat: 30,
    dailyFlagshipChat: 0,
    weeklyFastChat: 700,
    weeklySmartChat: 100,
    weeklyFlagshipChat: 0,
    dailyImages: 15,
    weeklyImages: 25,
    monthlyImages: 60,
    weeklyVideos: 2,
    monthlyVideos: 5,
    weeklyTrio: 5,
    monthlyTrio: 15,
    fairUseMaxMonthlyApiCostUsd: 3.2,
  },
  'plan-business': {
    dailyFastChat: 400,
    dailySmartChat: 80,
    dailyFlagshipChat: 30,
    weeklyFastChat: 2000,
    weeklySmartChat: 350,
    weeklyFlagshipChat: 100,
    dailyImages: 30,
    weeklyImages: 50,
    monthlyImages: 150,
    weeklyVideos: 4,
    monthlyVideos: 12,
    weeklyTrio: 15,
    monthlyTrio: 50,
    fairUseMaxMonthlyApiCostUsd: 11.67,
  },
  'plan-business-ultra': {
    dailyFastChat: 1000,
    dailySmartChat: 400,
    dailyFlagshipChat: 80,
    weeklyFastChat: 6000,
    weeklySmartChat: 2000,
    weeklyFlagshipChat: 300,
    dailyImages: 60,
    weeklyImages: 125,
    monthlyImages: 400,
    weeklyVideos: 10,
    monthlyVideos: 30,
    weeklyTrio: 40,
    monthlyTrio: 140,
    fairUseMaxMonthlyApiCostUsd: 35.0,
  },
};

function clampInt(val: unknown, fallback: number, max = 100_000): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(num)));
}

function clampUsd(val: unknown, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(5000, Math.round(num * 100) / 100));
}

export function getDefaultQuotaForPlan(planIdOrSlug?: string | null, tierLevel?: number): PlanQuotaLimits {
  const key = (planIdOrSlug || '').trim().toLowerCase();
  if (key && DEFAULT_PLAN_QUOTAS[key]) {
    return { ...DEFAULT_PLAN_QUOTAS[key] };
  }
  if (key === 'free') return { ...DEFAULT_PLAN_QUOTAS['plan-free'] };
  if (key === 'student-lite' || key === 'starter') return { ...DEFAULT_PLAN_QUOTAS['plan-starter'] };
  if (key === 'student-pro' || key === 'pro') return { ...DEFAULT_PLAN_QUOTAS['plan-pro'] };
  if (key === 'developer-pro' || key === 'business') return { ...DEFAULT_PLAN_QUOTAS['plan-business'] };
  if (key === 'business-ultra' || key === 'ultra' || key === 'agency') {
    return { ...DEFAULT_PLAN_QUOTAS['plan-business-ultra'] };
  }
  if (typeof tierLevel === 'number') {
    if (tierLevel >= 4) return { ...DEFAULT_PLAN_QUOTAS['plan-business-ultra'] };
    if (tierLevel === 3) return { ...DEFAULT_PLAN_QUOTAS['plan-business'] };
    if (tierLevel === 2) return { ...DEFAULT_PLAN_QUOTAS['plan-pro'] };
    if (tierLevel === 1) return { ...DEFAULT_PLAN_QUOTAS['plan-starter'] };
  }
  return { ...DEFAULT_PLAN_QUOTAS['plan-free'] };
}

export function parsePlanQuotaLimits(
  raw: unknown,
  planIdOrSlug?: string | null,
  tierLevel?: number
): PlanQuotaLimits {
  const fallback = getDefaultQuotaForPlan(planIdOrSlug, tierLevel);
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = null;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  if (!obj || Object.keys(obj).length === 0) {
    return fallback;
  }

  return {
    dailyFastChat: clampInt(obj.dailyFastChat, fallback.dailyFastChat),
    dailySmartChat: clampInt(obj.dailySmartChat, fallback.dailySmartChat),
    dailyFlagshipChat: clampInt(obj.dailyFlagshipChat, fallback.dailyFlagshipChat),
    weeklyFastChat: clampInt(obj.weeklyFastChat, fallback.weeklyFastChat),
    weeklySmartChat: clampInt(obj.weeklySmartChat, fallback.weeklySmartChat),
    weeklyFlagshipChat: clampInt(obj.weeklyFlagshipChat, fallback.weeklyFlagshipChat),
    dailyImages: clampInt(obj.dailyImages, fallback.dailyImages),
    weeklyImages: clampInt(obj.weeklyImages, fallback.weeklyImages),
    monthlyImages: clampInt(obj.monthlyImages, fallback.monthlyImages),
    weeklyVideos: clampInt(obj.weeklyVideos, fallback.weeklyVideos),
    monthlyVideos: clampInt(obj.monthlyVideos, fallback.monthlyVideos),
    weeklyTrio: clampInt(obj.weeklyTrio, fallback.weeklyTrio),
    monthlyTrio: clampInt(obj.monthlyTrio, fallback.monthlyTrio),
    fairUseMaxMonthlyApiCostUsd: clampUsd(
      obj.fairUseMaxMonthlyApiCostUsd,
      fallback.fairUseMaxMonthlyApiCostUsd ?? 0
    ),
  };
}

export function stripInternalQuotaFields(
  limits: PlanQuotaLimits
): Omit<PlanQuotaLimits, 'fairUseMaxMonthlyApiCostUsd'> {
  const { fairUseMaxMonthlyApiCostUsd: _hidden, ...publicLimits } = limits;
  return publicLimits;
}

export function classifyChatModelQuotaTier(minPlanTier: number): ChatQuotaTier {
  if (minPlanTier <= 0) return 'fast';
  if (minPlanTier <= 2) return 'smart';
  return 'flagship';
}

export function getImageQuotaWeight(params: {
  modelId?: string | null;
  modelKey?: string | null;
  imageSize?: string | null;
}): number {
  const id = (params.modelId || '').trim().toLowerCase();
  const key = (params.modelKey || '').trim().toLowerCase();
  const size = (params.imageSize || '').trim().toUpperCase();
  if (
    size === '4K' ||
    id === 'mdl-or-nano-banana-pro' ||
    id === 'mdl-gemini-pro-image' ||
    key.includes('gemini-3-pro-image') ||
    key.includes('nano-banana-pro')
  ) {
    return 2;
  }
  return 1;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;

/**
 * Computes deterministic Daily (UTC day), Weekly (7-day auto-reset cycle), and Monthly (30-day cycle)
 * windows anchored to the user's subscription renewal date so quotas refresh cleanly without drift.
 */
export function computeQuotaWindows(
  cycleRenewsAtIso?: string | null,
  now: Date = new Date()
): QuotaWindowBounds {
  const nowMs = now.getTime();

  // Daily window: current UTC calendar day
  const dailyStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dailyReset = new Date(dailyStart.getTime() + DAY_MS);

  // Monthly & Weekly windows anchored to cycleRenewsAtIso (30-day rolling slice for yearly or monthly)
  const parsedRenew = cycleRenewsAtIso ? Date.parse(cycleRenewsAtIso) : Number.NaN;
  let monthlyResetMs: number;
  let monthlyStartMs: number;

  if (!Number.isNaN(parsedRenew) && parsedRenew > nowMs) {
    // Walk backward in 30-day steps until we enclose `nowMs`
    monthlyResetMs = parsedRenew;
    while (monthlyResetMs - MONTH_MS > nowMs) {
      monthlyResetMs -= MONTH_MS;
    }
    monthlyStartMs = monthlyResetMs - MONTH_MS;
  } else {
    // Fallback: calendar month
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    monthlyStartMs = monthStart.getTime();
    monthlyResetMs = monthEnd.getTime();
  }

  // Weekly window: 7-day buckets starting from monthlyStartMs
  const elapsedInMonth = Math.max(0, nowMs - monthlyStartMs);
  const weekIndex = Math.floor(elapsedInMonth / WEEK_MS);
  const weeklyStartMs = monthlyStartMs + weekIndex * WEEK_MS;
  const weeklyResetMs = Math.min(monthlyResetMs, weeklyStartMs + WEEK_MS);

  return {
    dailyStartIso: dailyStart.toISOString(),
    dailyResetsAtIso: dailyReset.toISOString(),
    weeklyStartIso: new Date(weeklyStartMs).toISOString(),
    weeklyResetsAtIso: new Date(weeklyResetMs).toISOString(),
    monthlyStartIso: new Date(monthlyStartMs).toISOString(),
    monthlyResetsAtIso: new Date(monthlyResetMs).toISOString(),
  };
}

export function formatResetCountdown(resetIso: string, now: Date = new Date()): string {
  const diffMs = Math.max(0, Date.parse(resetIso) - now.getTime());
  if (Number.isNaN(diffMs) || diffMs <= 0) return 'shortly';
  const totalHours = Math.ceil(diffMs / (60 * 60 * 1000));
  if (totalHours < 24) {
    return `${totalHours}h`;
  }
  const days = Math.ceil(totalHours / 24);
  return `${days}d`;
}

export interface QuotaCheckResult {
  allowed: boolean;
  code?:
    | 'DAILY_CHAT_LIMIT'
    | 'WEEKLY_CHAT_LIMIT'
    | 'DAILY_IMAGE_LIMIT'
    | 'WEEKLY_IMAGE_LIMIT'
    | 'MONTHLY_IMAGE_LIMIT'
    | 'WEEKLY_VIDEO_LIMIT'
    | 'MONTHLY_VIDEO_LIMIT'
    | 'WEEKLY_TRIO_LIMIT'
    | 'MONTHLY_TRIO_LIMIT'
    | 'FAIR_USE_COOLDOWN';
  error?: string;
  resetsAt?: string;
  suggestFastFallback?: boolean;
}

export function evaluateQuotaAction(params: {
  action: 'chat' | 'image' | 'video' | 'trio';
  planName: string;
  limits: PlanQuotaLimits;
  usage: QuotaUsageSnapshot;
  windows: QuotaWindowBounds;
  chatTier?: ChatQuotaTier;
  imageWeight?: number;
  now?: Date;
}): QuotaCheckResult {
  const now = params.now ?? new Date();
  const { limits, usage, windows, planName } = params;
  const dailyCountdown = formatResetCountdown(windows.dailyResetsAtIso, now);
  const weeklyCountdown = formatResetCountdown(windows.weeklyResetsAtIso, now);
  const monthlyCountdown = formatResetCountdown(windows.monthlyResetsAtIso, now);

  // Silent backend fair-use API spend guard for heavy paid tiers (never blocks Fast chat models!)
  const fairUseCap = limits.fairUseMaxMonthlyApiCostUsd ?? 0;
  const monthlySpend = usage.monthlyApiCostUsd ?? 0;
  const isHeavyAction =
    params.action === 'trio' ||
    params.action === 'video' ||
    params.action === 'image' ||
    (params.action === 'chat' && params.chatTier !== 'fast');

  if (fairUseCap > 0 && monthlySpend >= fairUseCap && isHeavyAction) {
    return {
      allowed: false,
      code: 'FAIR_USE_COOLDOWN',
      resetsAt: windows.weeklyResetsAtIso,
      suggestFastFallback: true,
      error: `High-compute fair-use limit reached for your ${planName} plan. It resets in ${weeklyCountdown} — Fast models remain available right now, or upgrade for higher capacity.`,
    };
  }

  if (params.action === 'trio') {
    if (limits.monthlyTrio <= 0 || limits.weeklyTrio <= 0) {
      return {
        allowed: false,
        code: 'MONTHLY_TRIO_LIMIT',
        error: `3-AI Trio Agent is available on Student Pro, Developer Pro, and Business Ultra plans. Upgrade to unlock full multi-agent project builds.`,
      };
    }
    if (usage.weeklyTrioUsed >= limits.weeklyTrio) {
      return {
        allowed: false,
        code: 'WEEKLY_TRIO_LIMIT',
        resetsAt: windows.weeklyResetsAtIso,
        error: `Weekly Trio Agent limit (${limits.weeklyTrio}/week) reached on ${planName}. Resets in ${weeklyCountdown}, or use the fast built-in single agent.`,
      };
    }
    if (usage.monthlyTrioUsed >= limits.monthlyTrio) {
      return {
        allowed: false,
        code: 'MONTHLY_TRIO_LIMIT',
        resetsAt: windows.monthlyResetsAtIso,
        error: `Monthly Trio Agent limit (${limits.monthlyTrio}/month) reached on ${planName}. Resets in ${monthlyCountdown}, or upgrade for higher capacity.`,
      };
    }
    return { allowed: true };
  }

  if (params.action === 'image') {
    const weight = Math.max(1, Math.floor(params.imageWeight ?? 1));
    if (limits.monthlyImages <= 0 || limits.dailyImages <= 0) {
      return {
        allowed: false,
        code: 'MONTHLY_IMAGE_LIMIT',
        error: `Image generation is not included on your ${planName} plan. Upgrade to unlock Image Studio.`,
      };
    }
    if (usage.monthlyImagesUsed + weight > limits.monthlyImages) {
      return {
        allowed: false,
        code: 'MONTHLY_IMAGE_LIMIT',
        resetsAt: windows.monthlyResetsAtIso,
        error: `Monthly image limit (${usage.monthlyImagesUsed}/${limits.monthlyImages}) reached on ${planName}. Resets in ${monthlyCountdown}, or upgrade for more images.`,
      };
    }
    if (usage.weeklyImagesUsed + weight > limits.weeklyImages) {
      return {
        allowed: false,
        code: 'WEEKLY_IMAGE_LIMIT',
        resetsAt: windows.weeklyResetsAtIso,
        error: `Weekly image limit (${usage.weeklyImagesUsed}/${limits.weeklyImages}) reached on ${planName}. Your weekly quota resets automatically in ${weeklyCountdown}.`,
      };
    }
    if (usage.dailyImagesUsed + weight > limits.dailyImages) {
      return {
        allowed: false,
        code: 'DAILY_IMAGE_LIMIT',
        resetsAt: windows.dailyResetsAtIso,
        error: `Daily image burst limit (${usage.dailyImagesUsed}/${limits.dailyImages}) reached on ${planName}. Resets in ${dailyCountdown}.`,
      };
    }
    return { allowed: true };
  }

  if (params.action === 'video') {
    if (limits.monthlyVideos <= 0 || limits.weeklyVideos <= 0) {
      return {
        allowed: false,
        code: 'MONTHLY_VIDEO_LIMIT',
        error: `Video Studio is available on Student Pro, Developer Pro, and Business Ultra plans. Upgrade to generate AI videos.`,
      };
    }
    if (usage.monthlyVideosUsed >= limits.monthlyVideos) {
      return {
        allowed: false,
        code: 'MONTHLY_VIDEO_LIMIT',
        resetsAt: windows.monthlyResetsAtIso,
        error: `Monthly video limit (${limits.monthlyVideos}/month) reached on ${planName}. Resets in ${monthlyCountdown}.`,
      };
    }
    if (usage.weeklyVideosUsed >= limits.weeklyVideos) {
      return {
        allowed: false,
        code: 'WEEKLY_VIDEO_LIMIT',
        resetsAt: windows.weeklyResetsAtIso,
        error: `Weekly video limit (${limits.weeklyVideos}/week) reached on ${planName}. Resets in ${weeklyCountdown}.`,
      };
    }
    return { allowed: true };
  }

  // Chat action
  const tier = params.chatTier ?? 'fast';
  if (tier === 'flagship') {
    if (limits.dailyFlagshipChat <= 0 || limits.weeklyFlagshipChat <= 0) {
      return {
        allowed: false,
        code: 'DAILY_CHAT_LIMIT',
        error: `Flagship models are unlocked on Developer Pro and Business Ultra plans. Upgrade or switch to a Fast/Pro model.`,
      };
    }
    if (usage.weeklyFlagshipChatUsed >= limits.weeklyFlagshipChat) {
      return {
        allowed: false,
        code: 'WEEKLY_CHAT_LIMIT',
        resetsAt: windows.weeklyResetsAtIso,
        suggestFastFallback: true,
        error: `Weekly Flagship chat limit (${limits.weeklyFlagshipChat}/week) reached. Resets in ${weeklyCountdown} — Fast & Pro models are still available.`,
      };
    }
    if (usage.dailyFlagshipChatUsed >= limits.dailyFlagshipChat) {
      return {
        allowed: false,
        code: 'DAILY_CHAT_LIMIT',
        resetsAt: windows.dailyResetsAtIso,
        suggestFastFallback: true,
        error: `Daily Flagship chat limit (${limits.dailyFlagshipChat}/day) reached. Resets in ${dailyCountdown} — Fast & Pro models are still available.`,
      };
    }
    return { allowed: true };
  }

  if (tier === 'smart') {
    if (limits.dailySmartChat <= 0 || limits.weeklySmartChat <= 0) {
      return {
        allowed: false,
        code: 'DAILY_CHAT_LIMIT',
        error: `Smart & Pro models require Student Lite or higher. Upgrade or switch to a Fast model.`,
      };
    }
    if (usage.weeklySmartChatUsed >= limits.weeklySmartChat) {
      return {
        allowed: false,
        code: 'WEEKLY_CHAT_LIMIT',
        resetsAt: windows.weeklyResetsAtIso,
        suggestFastFallback: true,
        error: `Weekly Smart/Pro chat limit (${limits.weeklySmartChat}/week) reached. Resets in ${weeklyCountdown} — Fast models remain available.`,
      };
    }
    if (usage.dailySmartChatUsed >= limits.dailySmartChat) {
      return {
        allowed: false,
        code: 'DAILY_CHAT_LIMIT',
        resetsAt: windows.dailyResetsAtIso,
        suggestFastFallback: true,
        error: `Daily Smart/Pro chat limit (${limits.dailySmartChat}/day) reached. Resets in ${dailyCountdown} — Fast models remain available.`,
      };
    }
    return { allowed: true };
  }

  // Fast chat tier
  if (usage.weeklyFastChatUsed >= limits.weeklyFastChat) {
    return {
      allowed: false,
      code: 'WEEKLY_CHAT_LIMIT',
      resetsAt: windows.weeklyResetsAtIso,
      error: `Weekly chat limit (${limits.weeklyFastChat}/week) reached on ${planName}. Your quota resets automatically in ${weeklyCountdown}.`,
    };
  }
  if (usage.dailyFastChatUsed >= limits.dailyFastChat) {
    return {
      allowed: false,
      code: 'DAILY_CHAT_LIMIT',
      resetsAt: windows.dailyResetsAtIso,
      error: `Daily chat limit (${limits.dailyFastChat}/day) reached on ${planName}. Resets in ${dailyCountdown}, or upgrade for higher daily limits.`,
    };
  }

  return { allowed: true };
}

export function getPlanTotalDailyChat(limits: PlanQuotaLimits): number {
  return limits.dailyFastChat + limits.dailySmartChat + limits.dailyFlagshipChat;
}

export function getPlanTotalWeeklyChat(limits: PlanQuotaLimits): number {
  return limits.weeklyFastChat + limits.weeklySmartChat + limits.weeklyFlagshipChat;
}
