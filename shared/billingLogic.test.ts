import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_PORTAL_PATH,
  CREDITS_PER_USD,
  GUEST_FREE_CHAT_LIMIT,
  MEDIA_RETAIL_MULTIPLIER,
  calculateOpenRouterCredits,
  calculatePlanEffectivePricing,
  calculateRequestCredits,
  canAccessModel,
  checkDailyRequestQuota,
  escapeCsvCell,
  estimateProviderCostUsd,
  estimateTokenCount,
  evaluateGuestChatQuota,
  extractOpenRouterImageUrl,
  formatPostOutputUsageLabel,
  formatUsdPrice,
  getImageModelCapabilities,
  getNextCycleDate,
  getRetailMultiplierForMargin,
  isAdminPortalPath,
  isAllowedProviderBaseUrl,
  isChatCapableModel,
  isPremiumSubscription,
  isPromoCampaignActive,
  isSafeHttpUrl,
  normalizeImageGenerationParams,
  normalizePhoneNumber,
  parseFriendlyProviderError,
  parseOpenRouterAffordableTokens,
  parsePromoCampaign,
  resolveEffectiveOpenRouterMaxTokens,
  shouldResetBillingCycle,
  shouldUseOpenRouterCacheControl,
  trimConversationHistoryForCost,
  validateAttachmentLimits,
  validateCreditBalance,
  validatePhoneInput,
  validateRegistrationInput,
} from './billingLogic';

test('estimateTokenCount approximates tokens reliably', () => {
  assert.equal(estimateTokenCount(''), 0);
  assert.equal(estimateTokenCount('hi'), 1);
  assert.equal(estimateTokenCount('12345678'), 2);
});

test('calculateRequestCredits enforces base cost plus token multiplier with minimum 1 credit', () => {
  assert.equal(
    calculateRequestCredits({
      creditCostBase: 1,
      creditCostPer1kTokens: 2,
      inputTokens: 500,
      outputTokens: 500,
    }),
    3
  );
  assert.equal(
    calculateRequestCredits({
      creditCostBase: 0,
      creditCostPer1kTokens: 0,
      inputTokens: 100,
      outputTokens: 100,
    }),
    1
  );
});

test('estimateProviderCostUsd computes accurate 6-decimal provider API cost', () => {
  const cost = estimateProviderCostUsd({
    providerInputCostPer1m: 0.5,
    providerOutputCostPer1m: 1.5,
    inputTokens: 1000,
    outputTokens: 2000,
  });
  assert.equal(cost, 0.0035);
});

test('calculateOpenRouterCredits applies 60% profit margin directly on real OpenRouter USD cost', () => {
  assert.equal(CREDITS_PER_USD, 500_000);
  assert.equal(getRetailMultiplierForMargin(60), 2.5);
  assert.equal(getRetailMultiplierForMargin(50), 2);

  // GPT-6 Luna ($0.10/1M in, $0.50/1M out) for 1000 in + 1000 out -> $0.0006 provider cost
  // At 60% margin (2.5x) -> $0.0015 retail -> 750 credits (500,000 cr = $1.00)
  const tokenBased = calculateOpenRouterCredits({
    providerInputCostPer1m: 0.1,
    providerOutputCostPer1m: 0.5,
    inputTokens: 1000,
    outputTokens: 1000,
    profitMarginPercent: 60,
  });
  assert.equal(tokenBased.providerCostUsd, 0.0006);
  assert.equal(tokenBased.retailUsd, 0.0015);
  assert.equal(tokenBased.profitUsd, 0.0009);
  assert.equal(tokenBased.creditsUsed, 750);

  // Live OpenRouter usage.cost takes precedence over estimated token cost
  const liveCost = calculateOpenRouterCredits({
    actualCostUsd: 0.04,
    providerInputCostPer1m: 1,
    providerOutputCostPer1m: 5,
    inputTokens: 100,
    outputTokens: 100,
    profitMarginPercent: 60,
  });
  assert.equal(liveCost.providerCostUsd, 0.04);
  assert.equal(liveCost.retailUsd, 0.1);
  assert.equal(liveCost.creditsUsed, 50_000);

  // Image & Video media generation uses exact 1.5x retail multiplier over OpenRouter USD cost
  assert.equal(MEDIA_RETAIL_MULTIPLIER, 1.5);
  const mediaCost = calculateOpenRouterCredits({
    actualCostUsd: 0.04,
    providerInputCostPer1m: 0,
    providerOutputCostPer1m: 0,
    inputTokens: 0,
    outputTokens: 0,
    retailMultiplierOverride: MEDIA_RETAIL_MULTIPLIER,
  });
  assert.equal(mediaCost.retailMultiplier, 1.5);
  assert.equal(mediaCost.providerCostUsd, 0.04);
  assert.equal(mediaCost.retailUsd, 0.06);
  assert.equal(mediaCost.profitUsd, 0.02);
  assert.equal(mediaCost.creditsUsed, 30_000);
});

test('shouldUseOpenRouterCacheControl enables prompt caching only for Anthropic and Google OpenRouter models', () => {
  assert.equal(shouldUseOpenRouterCacheControl('anthropic/claude-sonnet-4.5'), true);
  assert.equal(shouldUseOpenRouterCacheControl('google/gemini-2.5-flash'), true);
  assert.equal(shouldUseOpenRouterCacheControl('openai/gpt-4o-mini'), false);
  assert.equal(shouldUseOpenRouterCacheControl('x-ai/grok-4'), false);
  assert.equal(shouldUseOpenRouterCacheControl(''), false);
});

test('trimConversationHistoryForCost caps history length, condenses older turns, and preserves latest messages intact', () => {
  const longOldText = 'A'.repeat(2500);
  const longRecentText = 'B'.repeat(2500);
  const longFileText = 'F'.repeat(3000);

  const rawHistory = Array.from({ length: 12 }, (_, idx) => ({
    role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: idx < 10 ? `${idx}:${longOldText}` : `${idx}:${longRecentText}`,
    attachments:
      idx === 5
        ? [
            { kind: 'image', name: 'old.png', dataBase64: 'AAAA' },
            { kind: 'text', name: 'notes.txt', textContent: longFileText },
          ]
        : idx === 11
          ? [{ kind: 'image', name: 'fresh.png', dataBase64: 'BBBB' }]
          : [],
  }));

  const trimmed = trimConversationHistoryForCost(rawHistory, {
    maxMessages: 8,
    maxOlderMessageChars: 1200,
    maxOlderAttachmentChars: 1500,
    preserveRecentCount: 2,
  });

  // Kept only last 8 messages (indices 4..11)
  assert.equal(trimmed.length, 8);
  assert.equal(trimmed[0].content.startsWith('4:'), true);

  // Older messages (indices 4..9 -> trimmed[0..5]) condensed
  assert.equal(trimmed[0].content.includes('[earlier context condensed]'), true);
  assert.equal(trimmed[0].content.length < 1300, true);

  // Older message at original idx 5 (trimmed[1]) dropped old image and truncated long text file
  assert.equal(trimmed[1].attachments?.length, 1);
  assert.equal(trimmed[1].attachments?.[0].kind, 'text');
  assert.equal(trimmed[1].attachments?.[0].textContent?.includes('[file excerpt truncated]'), true);

  // Most recent 2 messages (trimmed[6], trimmed[7]) preserved verbatim including fresh image
  assert.equal(trimmed[6].content, `10:${longRecentText}`);
  assert.equal(trimmed[7].content, `11:${longRecentText}`);
  assert.equal(trimmed[7].attachments?.length, 1);
  assert.equal(trimmed[7].attachments?.[0].kind, 'image');
});

test('formatPostOutputUsageLabel renders token-only metadata and hides credits', () => {
  assert.equal(formatPostOutputUsageLabel({ creditsUsed: 0, inputTokens: 0, outputTokens: 0 }), null);
  const chatUsage = formatPostOutputUsageLabel({
    creditsUsed: 750,
    inputTokens: 420,
    outputTokens: 820,
  });
  assert.equal(chatUsage?.compact, '1.2k tok');
  assert.equal(chatUsage?.compact.includes('cr'), false);
  assert.equal(chatUsage?.tooltip.includes('cr'), false);
  assert.match(chatUsage?.tooltip || '', /1,240/);

  // Credits-only without token counts stays hidden
  assert.equal(formatPostOutputUsageLabel({ creditsUsed: 1500 }), null);
});

test('canAccessModel enforces model active status, plan status, and tier/allowlist', () => {
  const freePlan = {
    allowedModelIds: ['mdl-gemini-hydrogen'],
    tierLevel: 0,
    isActive: true,
  };
  const proModel = {
    id: 'mdl-claude-sonnet',
    minPlanTier: 2,
    isActive: true,
  };
  const freeModel = {
    id: 'mdl-gemini-hydrogen',
    minPlanTier: 0,
    isActive: true,
  };

  assert.equal(canAccessModel(freePlan, freeModel).allowed, true);
  assert.equal(canAccessModel(freePlan, proModel).allowed, false);
  assert.equal(
    canAccessModel({ allowedModelIds: ['*'], tierLevel: 3, isActive: true }, proModel).allowed,
    true
  );
  assert.equal(
    canAccessModel(freePlan, { ...freeModel, isActive: false }).allowed,
    false
  );
});

test('validateCreditBalance prevents negative credit balances', () => {
  assert.deepEqual(validateCreditBalance(10, 10), { sufficient: true, deficit: 0 });
  assert.deepEqual(validateCreditBalance(4, 9), { sufficient: false, deficit: 5 });
});

test('billing cycle reset detection and renewal date advancement', () => {
  const now = new Date('2026-06-15T12:00:00.000Z');
  assert.equal(shouldResetBillingCycle('2026-06-15T11:59:59.000Z', now), true);
  assert.equal(shouldResetBillingCycle('2026-06-16T00:00:00.000Z', now), false);

  const nextMonth = getNextCycleDate('monthly', now);
  assert.equal(nextMonth.startsWith('2026-07-15'), true);
  const nextYear = getNextCycleDate('yearly', now);
  assert.equal(nextYear.startsWith('2027-06-15'), true);
});

test('validateAttachmentLimits enforces size, count, and safe MIME types', () => {
  assert.equal(
    validateAttachmentLimits([{ sizeBytes: 1024, mimeType: 'text/plain' }], 5).valid,
    true
  );
  assert.equal(
    validateAttachmentLimits([{ sizeBytes: 10 * 1024 * 1024, mimeType: 'image/png' }], 5).valid,
    false
  );
  assert.equal(
    validateAttachmentLimits([{ sizeBytes: 1024, mimeType: 'application/x-msdownload' }], 5).valid,
    false
  );
});

test('isSafeHttpUrl blocks javascript and data schemes', () => {
  assert.equal(isSafeHttpUrl('https://zelora.ai/docs'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
});

test('validateRegistrationInput validates name, email, and minimum password length', () => {
  assert.equal(
    validateRegistrationInput({
      name: 'Nadia Rahman',
      email: 'nadia@company.io',
      password: 'strongpassword123',
    }).valid,
    true
  );
  assert.equal(
    validateRegistrationInput({
      name: 'N',
      email: 'nadia@company.io',
      password: 'strongpassword123',
    }).valid,
    false
  );
  assert.equal(
    validateRegistrationInput({
      name: 'Nadia Rahman',
      email: 'bad-email',
      password: 'strongpassword123',
    }).valid,
    false
  );
  assert.equal(
    validateRegistrationInput({
      name: 'Nadia Rahman',
      email: 'nadia@company.io',
      password: 'short',
    }).valid,
    false
  );
});

test('evaluateGuestChatQuota enforces 5-chat guest limit and boundary values', () => {
  assert.equal(GUEST_FREE_CHAT_LIMIT, 5);
  assert.deepEqual(evaluateGuestChatQuota(0), {
    allowed: true,
    used: 0,
    remaining: 5,
    limit: 5,
  });
  assert.deepEqual(evaluateGuestChatQuota(4), {
    allowed: true,
    used: 4,
    remaining: 1,
    limit: 5,
  });
  assert.deepEqual(evaluateGuestChatQuota(5), {
    allowed: false,
    used: 5,
    remaining: 0,
    limit: 5,
  });
  assert.deepEqual(evaluateGuestChatQuota(7), {
    allowed: false,
    used: 7,
    remaining: 0,
    limit: 5,
  });
});

test('normalizePhoneNumber and validatePhoneInput handle international numbers cleanly', () => {
  assert.equal(normalizePhoneNumber('+880 1712-345678'), '+8801712345678');
  assert.equal(normalizePhoneNumber('(415) 555-2671'), '+4155552671');
  assert.equal(validatePhoneInput('+880 1712-345678').valid, true);
  assert.equal(validatePhoneInput('123').valid, false);
  assert.equal(validatePhoneInput('123456789012345678').valid, false);
});

test('isAdminPortalPath strictly matches dedicated admin portal route only', () => {
  assert.equal(ADMIN_PORTAL_PATH, '/zelora-admin');
  assert.equal(isAdminPortalPath('/zelora-admin'), true);
  assert.equal(isAdminPortalPath('/zelora-admin/'), true);
  assert.equal(isAdminPortalPath('/'), false);
  assert.equal(isAdminPortalPath('/admin'), false);
  assert.equal(isAdminPortalPath('/zelora-admin-fake'), false);
});

test('getImageModelCapabilities & normalizeImageGenerationParams match Gemini image model specs', () => {
  const flash = getImageModelCapabilities('gemini-3.1-flash-lite-image');
  assert.equal(flash.supportsImageSize, false);
  assert.equal(flash.supportsGoogleSearch, false);
  assert.equal(flash.supportsImageSearch, false);
  assert.deepEqual(normalizeImageGenerationParams('gemini-3.1-flash-lite-image', '4:1', '4K'), {
    aspectRatio: '1:1',
  });

  const nb21 = getImageModelCapabilities('gemini-nano-banana-2.1');
  assert.equal(nb21.supportsImageSize, true);
  assert.equal(nb21.supportsGoogleSearch, true);
  assert.equal(nb21.supportsImageSearch, true);
  assert.deepEqual(normalizeImageGenerationParams('gemini-nano-banana-2.1', '4:1', '4K'), {
    aspectRatio: '4:1',
    imageSize: '4K',
  });

  const proImg = getImageModelCapabilities('gemini-3-pro-image');
  assert.equal(proImg.supportsImageSize, true);
  assert.equal(proImg.supportsGoogleSearch, true);
  assert.equal(proImg.supportsImageSearch, false);
  assert.deepEqual(normalizeImageGenerationParams('gemini-3-pro-image', '16:9', '2K'), {
    aspectRatio: '16:9',
    imageSize: '2K',
  });
});

test('parseFriendlyProviderError converts raw Gemini free-tier quota JSON into brand-safe guidance without leaking provider keys', () => {
  const raw429 = JSON.stringify({
    error: {
      code: 429,
      message:
        'You exceeded your current quota.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0',
      status: 'RESOURCE_EXHAUSTED',
    },
  });
  const friendly = parseFriendlyProviderError(raw429, 'image');
  assert.equal(friendly.startsWith('{'), false);
  assert.equal(/openrouter|api key|google ai studio|gemini/i.test(friendly), false);
  assert.equal(/temporarily unavailable|try again/i.test(friendly), true);
});

test('extractOpenRouterImageUrl handles OpenRouter message.images, multipart content, and data arrays', () => {
  const fromImages = extractOpenRouterImageUrl({
    choices: [
      {
        message: {
          content: 'Rendered image',
          images: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }],
        },
      },
    ],
  });
  assert.deepEqual(fromImages, {
    imageUrl: 'data:image/png;base64,AAAA',
    revisedPrompt: 'Rendered image',
  });

  const fromMultipart = extractOpenRouterImageUrl({
    choices: [
      {
        message: {
          content: [
            { type: 'text', text: 'Caption' },
            { type: 'image_url', image_url: { url: 'https://openrouter.ai/img/1.png' } },
          ],
        },
      },
    ],
  });
  assert.deepEqual(fromMultipart, {
    imageUrl: 'https://openrouter.ai/img/1.png',
    revisedPrompt: 'Caption',
  });

  assert.equal(extractOpenRouterImageUrl({}).imageUrl, null);
});

test('resolveEffectiveOpenRouterMaxTokens caps oversized chat token reservations sensibly', () => {
  assert.equal(resolveEffectiveOpenRouterMaxTokens(16384), 2048);
  assert.equal(resolveEffectiveOpenRouterMaxTokens(1024), 1024);
  assert.equal(resolveEffectiveOpenRouterMaxTokens(100), 256);
  assert.equal(resolveEffectiveOpenRouterMaxTokens(0), 2048);
});

test('parseOpenRouterAffordableTokens extracts safe retry token budget from OpenRouter 402 JSON', () => {
  const err402 = JSON.stringify({
    error: {
      code: 402,
      message:
        "This request requires more credits, or fewer max_tokens. You requested up to 16384 tokens, but can only afford 3905. To increase, visit https://openrouter.ai/workspaces/default/keys/abc123 and adjust the key's monthly limit",
    },
  });
  const budget = parseOpenRouterAffordableTokens(err402);
  assert.equal(budget, 3592);

  // Near-empty balance cannot safely complete a chat reply
  assert.equal(parseOpenRouterAffordableTokens('You requested up to 2048 tokens, but can only afford 80.'), null);
  assert.equal(parseOpenRouterAffordableTokens('unrelated error'), null);
});

test('parseFriendlyProviderError hides OpenRouter, key URLs, and credit limit details on 402 errors', () => {
  const err402 = JSON.stringify({
    error: {
      code: 402,
      message:
        "This request requires more credits, or fewer max_tokens. You requested up to 16384 tokens, but can only afford 100. To increase, visit https://openrouter.ai/workspaces/default/keys/secretkeyhash123 and adjust the key's monthly limit",
    },
  });
  const friendly = parseFriendlyProviderError(err402, 'chat');
  assert.equal(friendly.includes('secretkeyhash123'), false);
  assert.equal(friendly.includes('openrouter.ai'), false);
  assert.equal(/openrouter|spending limit|top up|api key/i.test(friendly), false);
  assert.equal(/temporarily|try again/i.test(friendly), true);
});

test('parseFriendlyProviderError translates OpenRouter 401 User not found into a professional system message', () => {
  const err401 = JSON.stringify({
    error: {
      message: 'User not found.',
      code: 401,
    },
  });
  const friendly = parseFriendlyProviderError(err401, 'chat');
  assert.equal(/openrouter|api key|settings|secrets/i.test(friendly), false);
  assert.equal(/temporarily|try again/i.test(friendly), true);
});

test('isPremiumSubscription identifies paid plans and excludes guests and free plans', () => {
  assert.equal(isPremiumSubscription(null), false);
  assert.equal(isPremiumSubscription(undefined), false);
  assert.equal(isPremiumSubscription({ planSlug: 'free', planName: 'Free' }), false);
  assert.equal(isPremiumSubscription({ planSlug: 'starter', planName: 'Starter' }), true);
  assert.equal(isPremiumSubscription({ planSlug: 'pro', planName: 'Pro' }), true);
  assert.equal(isPremiumSubscription({ planSlug: 'enterprise', planName: 'Enterprise' }), true);
});

test('isChatCapableModel excludes image-only and video-only models while keeping chat/reasoning models', () => {
  assert.equal(isChatCapableModel({ capabilities: ['chat', 'vision'] }), true);
  assert.equal(isChatCapableModel({ capabilities: ['chat', 'coding'] }), true);
  assert.equal(isChatCapableModel({ capabilities: ['image'] }), false);
  assert.equal(isChatCapableModel({ capabilities: ['video'] }), false);
  assert.equal(isChatCapableModel({ capabilities: ['image', 'video'] }), false);
});

test('validateAttachmentLimits permits Word .docx documents alongside PDF and images', () => {
  const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  assert.equal(validateAttachmentLimits([{ sizeBytes: 512_000, mimeType: docxMime }], 5).valid, true);
  assert.equal(validateAttachmentLimits([{ sizeBytes: 512_000, mimeType: 'application/pdf' }], 5).valid, true);
});

test('checkDailyRequestQuota enforces daily request ceilings accurately', () => {
  assert.deepEqual(checkDailyRequestQuota(0, 50), { allowed: true, used: 0, limit: 50, remaining: 50 });
  assert.deepEqual(checkDailyRequestQuota(49, 50), { allowed: true, used: 49, limit: 50, remaining: 1 });
  assert.deepEqual(checkDailyRequestQuota(50, 50), { allowed: false, used: 50, limit: 50, remaining: 0 });
  assert.deepEqual(checkDailyRequestQuota(75, 50), { allowed: false, used: 75, limit: 50, remaining: 0 });
  // Non-positive limit safely clamps to minimum limit of 1 (fail-closed)
  assert.deepEqual(checkDailyRequestQuota(0, 0), { allowed: true, used: 0, limit: 1, remaining: 1 });
  assert.equal(checkDailyRequestQuota(1, 0).allowed, false);
});

test('escapeCsvCell neutralizes spreadsheet formula injection and properly quotes commas/newlines', () => {
  assert.equal(escapeCsvCell('hello'), '"hello"');
  assert.equal(escapeCsvCell('hello, world'), '"hello, world"');
  assert.equal(escapeCsvCell('=SUM(A1:A5)'), `"'=SUM(A1:A5)"`);
  assert.equal(escapeCsvCell('+cmd|/C calc'), `"'+cmd|/C calc"`);
  assert.equal(escapeCsvCell('-2+3'), `"'-2+3"`);
  assert.equal(escapeCsvCell('@evil'), `"'@evil"`);
  assert.equal(escapeCsvCell(null), '""');
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
});

test('isAllowedProviderBaseUrl requires public HTTPS endpoints and blocks private/loopback/metadata targets', () => {
  assert.equal(isAllowedProviderBaseUrl('https://api.openai.com/v1').valid, true);
  assert.equal(isAllowedProviderBaseUrl('https://openrouter.ai/api/v1').valid, true);
  assert.equal(isAllowedProviderBaseUrl('http://api.openai.com/v1').valid, false);
  assert.equal(isAllowedProviderBaseUrl('https://localhost:3000/api').valid, false);
  assert.equal(isAllowedProviderBaseUrl('https://127.0.0.1/v1').valid, false);
  assert.equal(isAllowedProviderBaseUrl('https://[::1]/v1').valid, false);
  assert.equal(isAllowedProviderBaseUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(isAllowedProviderBaseUrl('https://10.0.0.1/v1').valid, false);
  assert.equal(isAllowedProviderBaseUrl('https://192.168.1.10/v1').valid, false);
  assert.equal(isAllowedProviderBaseUrl('https://172.16.0.1/v1').valid, false);
  assert.equal(isAllowedProviderBaseUrl('javascript:alert(1)').valid, false);
});

test('promo campaign parsing, expiry checks, and effective pricing discounts work accurately', () => {
  const campaign = parsePromoCampaign(
    JSON.stringify({
      enabled: true,
      title: 'Eid 50% Mega Offer',
      badgeText: '50% OFF',
      discountPercent: 50,
      appliesToCycle: 'monthly',
      targetPlanIds: ['plan-pro'],
      endsAt: '2027-01-01T00:00:00.000Z',
    })
  );

  const beforeExpiry = new Date('2026-12-01T00:00:00.000Z');
  const afterExpiry = new Date('2027-02-01T00:00:00.000Z');
  assert.equal(isPromoCampaignActive(campaign, beforeExpiry), true);
  assert.equal(isPromoCampaignActive(campaign, afterExpiry), false);

  const proPricing = calculatePlanEffectivePricing(
    { id: 'plan-pro', monthlyPriceUsd: 29, yearlyPriceUsd: 278 },
    campaign,
    beforeExpiry
  );
  assert.equal(proPricing.monthlyEffectiveUsd, 14.5);
  assert.equal(proPricing.monthlyDiscountPercent, 50);
  assert.equal(proPricing.yearlyEffectiveUsd, 278);
  assert.equal(proPricing.yearlyDiscountPercent, 0);
  assert.equal(formatUsdPrice(proPricing.monthlyEffectiveUsd), '14.50');
  assert.equal(formatUsdPrice(29), '29');

  const starterPricing = calculatePlanEffectivePricing(
    { id: 'plan-starter', monthlyPriceUsd: 9, yearlyPriceUsd: 86 },
    campaign,
    beforeExpiry
  );
  assert.equal(starterPricing.hasAnyDiscount, false);
  assert.equal(starterPricing.monthlyEffectiveUsd, 9);
});

test('parseFriendlyProviderError hides FreeModel paid-model pricing URLs and permission_error details', () => {
  const err403 = JSON.stringify({
    error: {
      message:
        'Claude Sonnet 5.5 is a paid model. Plans start at $1.49 for 30 days. Buy a plan to use it: https://freemodel.in/pricing?utm_source=api',
      type: 'permission_error',
    },
  });
  const friendly = parseFriendlyProviderError(err403, 'chat');
  assert.equal(friendly.includes('freemodel.in'), false);
  assert.equal(friendly.includes('paid model'), false);
  assert.equal(/temporarily|switch to another/i.test(friendly), true);
});






