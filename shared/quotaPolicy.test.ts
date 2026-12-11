import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_PLAN_QUOTAS,
  classifyChatModelQuotaTier,
  computeQuotaWindows,
  evaluateQuotaAction,
  getImageQuotaWeight,
  parsePlanQuotaLimits,
  stripInternalQuotaFields,
} from './quotaPolicy';

describe('3-Layer Quota Policy (Daily + Weekly + Monthly)', () => {
  it('classifies model tiers into fast, smart, and flagship buckets', () => {
    assert.equal(classifyChatModelQuotaTier(0), 'fast');
    assert.equal(classifyChatModelQuotaTier(1), 'smart');
    assert.equal(classifyChatModelQuotaTier(2), 'smart');
    assert.equal(classifyChatModelQuotaTier(3), 'flagship');
    assert.equal(classifyChatModelQuotaTier(4), 'flagship');
  });

  it('weights 4K and Nano Banana Pro images as 2x quota units', () => {
    assert.equal(getImageQuotaWeight({ modelId: 'mdl-or-nano-banana-21', imageSize: '1K' }), 1);
    assert.equal(getImageQuotaWeight({ modelId: 'mdl-or-nano-banana-pro', imageSize: '1K' }), 2);
    assert.equal(getImageQuotaWeight({ modelId: 'mdl-or-nano-banana-21', imageSize: '4K' }), 2);
  });

  it('computes deterministic daily, 7-day weekly, and 30-day monthly reset windows', () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    const renewsAt = new Date('2026-12-25T10:00:00.000Z').toISOString();
    const windows = computeQuotaWindows(renewsAt, now);

    assert.equal(windows.dailyStartIso, '2026-12-10T00:00:00.000Z');
    assert.equal(windows.dailyResetsAtIso, '2026-12-11T00:00:00.000Z');
    assert.equal(windows.monthlyResetsAtIso, renewsAt);
    assert.ok(Date.parse(windows.weeklyStartIso) <= now.getTime());
    assert.ok(Date.parse(windows.weeklyResetsAtIso) > now.getTime());
    assert.ok(
      Date.parse(windows.weeklyResetsAtIso) - Date.parse(windows.weeklyStartIso) <=
        7 * 24 * 60 * 60 * 1000
    );
  });

  it('enforces daily burst, weekly cap, and monthly image cap on Student Lite', () => {
    const limits = DEFAULT_PLAN_QUOTAS['plan-starter'];
    const now = new Date('2026-12-10T10:00:00.000Z');
    const windows = computeQuotaWindows('2026-12-25T10:00:00.000Z', now);
    const emptyUsage = {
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
      monthlyApiCostUsd: 0.2,
    };

    assert.equal(
      evaluateQuotaAction({
        action: 'image',
        planName: 'Student Lite',
        limits,
        usage: { ...emptyUsage, dailyImagesUsed: 9, weeklyImagesUsed: 9, monthlyImagesUsed: 9 },
        windows,
        now,
      }).allowed,
      true
    );

    // Daily burst reached (10/10)
    const dailyHit = evaluateQuotaAction({
      action: 'image',
      planName: 'Student Lite',
      limits,
      usage: { ...emptyUsage, dailyImagesUsed: 10, weeklyImagesUsed: 10, monthlyImagesUsed: 10 },
      windows,
      now,
    });
    assert.equal(dailyHit.allowed, false);
    assert.equal(dailyHit.code, 'DAILY_IMAGE_LIMIT');

    // Weekly cap reached (12/12) even if daily is 2
    const weeklyHit = evaluateQuotaAction({
      action: 'image',
      planName: 'Student Lite',
      limits,
      usage: { ...emptyUsage, dailyImagesUsed: 2, weeklyImagesUsed: 12, monthlyImagesUsed: 12 },
      windows,
      now,
    });
    assert.equal(weeklyHit.allowed, false);
    assert.equal(weeklyHit.code, 'WEEKLY_IMAGE_LIMIT');

    // Monthly cap reached (25/25)
    const monthlyHit = evaluateQuotaAction({
      action: 'image',
      planName: 'Student Lite',
      limits,
      usage: { ...emptyUsage, dailyImagesUsed: 1, weeklyImagesUsed: 1, monthlyImagesUsed: 25 },
      windows,
      now,
    });
    assert.equal(monthlyHit.allowed, false);
    assert.equal(monthlyHit.code, 'MONTHLY_IMAGE_LIMIT');
  });

  it('triggers silent fair-use guard on heavy actions while keeping Fast chat open', () => {
    const limits = DEFAULT_PLAN_QUOTAS['plan-pro'];
    const now = new Date('2026-12-10T10:00:00.000Z');
    const windows = computeQuotaWindows('2026-12-25T10:00:00.000Z', now);
    const highSpendUsage = {
      dailyFastChatUsed: 5,
      dailySmartChatUsed: 2,
      dailyFlagshipChatUsed: 0,
      weeklyFastChatUsed: 10,
      weeklySmartChatUsed: 5,
      weeklyFlagshipChatUsed: 0,
      dailyImagesUsed: 1,
      weeklyImagesUsed: 1,
      monthlyImagesUsed: 1,
      weeklyVideosUsed: 0,
      monthlyVideosUsed: 0,
      weeklyTrioUsed: 0,
      monthlyTrioUsed: 0,
      monthlyApiCostUsd: 3.5, // above $3.20 cap
    };

    const smartBlocked = evaluateQuotaAction({
      action: 'chat',
      chatTier: 'smart',
      planName: 'Student Pro',
      limits,
      usage: highSpendUsage,
      windows,
      now,
    });
    assert.equal(smartBlocked.allowed, false);
    assert.equal(smartBlocked.code, 'FAIR_USE_COOLDOWN');
    assert.equal(smartBlocked.suggestFastFallback, true);
    assert.ok(!smartBlocked.error?.includes('$3.2'));

    // Fast chat remains available!
    const fastAllowed = evaluateQuotaAction({
      action: 'chat',
      chatTier: 'fast',
      planName: 'Student Pro',
      limits,
      usage: highSpendUsage,
      windows,
      now,
    });
    assert.equal(fastAllowed.allowed, true);
  });

  it('strips internal fair-use USD limit before sending to users', () => {
    const parsed = parsePlanQuotaLimits(null, 'plan-business');
    assert.equal(parsed.fairUseMaxMonthlyApiCostUsd, 11.67);
    const stripped = stripInternalQuotaFields(parsed) as Record<string, unknown>;
    assert.equal(stripped.fairUseMaxMonthlyApiCostUsd, undefined);
    assert.equal(stripped.monthlyImages, 150);
  });
});
