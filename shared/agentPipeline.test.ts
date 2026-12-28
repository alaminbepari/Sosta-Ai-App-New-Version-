import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TRIO_AGENT_CONFIG,
  normalizeTrioAgentConfig,
  selectCodingAgentTrio,
  shouldActivateTrioAgent,
  type TrioAgentConfig,
} from './agentPipeline';
import type { AIModelRecord, SubscriptionPlanRecord } from './types';

function makeModel(overrides: Partial<AIModelRecord> & { id: string; modelKey: string; displayName: string }): AIModelRecord {
  return {
    providerId: 'prov-openrouter',
    providerSlug: 'openrouter',
    providerName: 'OpenRouter',
    providerConfigured: true,
    providerActive: true,
    description: '',
    capabilities: ['chat', 'coding'],
    creditCostBase: 1,
    creditCostPer1kTokens: 1,
    providerInputCostPer1m: 0.5,
    providerOutputCostPer1m: 1.5,
    maxInputTokens: 128000,
    maxOutputTokens: 8192,
    minPlanTier: 0,
    isActive: true,
    accessibleOnCurrentPlan: true,
    ...overrides,
  };
}

const freePlan: SubscriptionPlanRecord = {
  id: 'plan-free',
  slug: 'free',
  name: 'Free',
  targetAudience: 'Starters',
  monthlyPriceUsd: 0,
  yearlyPriceUsd: 0,
  monthlyCredits: 1000,
  allowedModelIds: ['*'],
  maxInputTokens: 16000,
  maxOutputTokens: 4096,
  maxFileSizeMb: 5,
  dailyRequestLimit: 50,
  features: [],
  tierLevel: 0,
  isActive: true,
  updatedAt: new Date().toISOString(),
};

const proPlan: SubscriptionPlanRecord = {
  ...freePlan,
  id: 'plan-pro',
  slug: 'pro',
  name: 'Pro',
  monthlyPriceUsd: 19,
  tierLevel: 2,
};

test('shouldActivateTrioAgent blocks simple questions, guests by default, and free plans by default', () => {
  const heavyPrompt = 'Build a full e-commerce SaaS dashboard with inventory management and checkout';

  // Simple question never triggers Trio even on Pro
  assert.equal(
    shouldActivateTrioAgent({
      config: DEFAULT_TRIO_AGENT_CONFIG,
      requestedAgentMode: 'trio',
      effectiveMode: 'chat',
      originalMode: 'chat',
      prompt: 'Tmi ki code korte pari?',
      isGuest: false,
      plan: proPlan,
    }).active,
    false
  );

  // Small snippet in coding mode stays on built-in single agent under heavy_only
  assert.equal(
    shouldActivateTrioAgent({
      config: DEFAULT_TRIO_AGENT_CONFIG,
      requestedAgentMode: 'trio',
      effectiveMode: 'coding',
      originalMode: 'coding',
      prompt: 'Write a quick function to sort an array',
      isGuest: false,
      plan: proPlan,
    }).active,
    false
  );

  // Guest disabled by default
  assert.equal(
    shouldActivateTrioAgent({
      config: DEFAULT_TRIO_AGENT_CONFIG,
      requestedAgentMode: 'trio',
      effectiveMode: 'coding',
      originalMode: 'chat',
      prompt: heavyPrompt,
      isGuest: true,
    }).active,
    false
  );

  // Free plan disabled by default
  assert.equal(
    shouldActivateTrioAgent({
      config: DEFAULT_TRIO_AGENT_CONFIG,
      requestedAgentMode: 'trio',
      effectiveMode: 'coding',
      originalMode: 'chat',
      prompt: heavyPrompt,
      isGuest: false,
      plan: freePlan,
    }).active,
    false
  );

  // Pro plan + heavy project activates all 3 stages
  const proDecision = shouldActivateTrioAgent({
    config: DEFAULT_TRIO_AGENT_CONFIG,
    requestedAgentMode: 'trio',
    effectiveMode: 'coding',
    originalMode: 'chat',
    prompt: heavyPrompt,
    isGuest: false,
    plan: proPlan,
  });
  assert.equal(proDecision.active, true);
  assert.deepEqual(proDecision.enabledStages, ['architect', 'builder', 'reviewer']);

  // Plan confirmation reply after clarification still activates Trio using prior heavy prompt in history
  const confirmedPlanDecision = shouldActivateTrioAgent({
    config: DEFAULT_TRIO_AGENT_CONFIG,
    requestedAgentMode: 'trio',
    effectiveMode: 'coding',
    originalMode: 'coding',
    prompt: 'হ্যাঁ, বানানো শুরু করো',
    history: [
      { role: 'user', content: 'Amar ekta modern landing page banate hobe' },
      { role: 'assistant', content: 'Clarifying questions...' },
      { role: 'user', content: 'Dark theme, SaaS product' },
      { role: 'assistant', content: 'Plan summary...' },
    ],
    isGuest: false,
    plan: proPlan,
  });
  assert.equal(confirmedPlanDecision.active, true);
  assert.deepEqual(confirmedPlanDecision.enabledStages, ['architect', 'builder', 'reviewer']);
});

test('selectCodingAgentTrio honors admin slot model assignments and per-package stage & model overrides', () => {
  const gemini = makeModel({ id: 'mdl-gemini', modelKey: 'google/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' });
  const claude = makeModel({ id: 'mdl-claude', modelKey: 'anthropic/claude-sonnet-4', displayName: 'Claude Sonnet 4', minPlanTier: 2 });
  const deepseek = makeModel({ id: 'mdl-deepseek', modelKey: 'deepseek/deepseek-r1', displayName: 'DeepSeek R1', minPlanTier: 1 });
  const gpt = makeModel({ id: 'mdl-gpt', modelKey: 'openai/gpt-5', displayName: 'GPT-5', minPlanTier: 2 });

  const customConfig: TrioAgentConfig = normalizeTrioAgentConfig({
    enabled: true,
    activationMode: 'heavy_only',
    allowGuests: false,
    slots: {
      architect: { enabled: true, roleLabel: 'Lead Architect', modelId: 'mdl-deepseek' },
      builder: { enabled: true, roleLabel: 'Core Builder', modelId: 'mdl-claude' },
      reviewer: { enabled: true, roleLabel: 'QA Reviewer', modelId: 'mdl-gpt' },
    },
    planPolicies: {
      'plan-pro': {
        enabled: true,
        stages: { architect: true, builder: true, reviewer: false },
        modelOverrides: {
          builder: 'mdl-gemini',
        },
      },
    },
  });

  const decision = shouldActivateTrioAgent({
    config: customConfig,
    requestedAgentMode: 'trio',
    effectiveMode: 'coding',
    originalMode: 'chat',
    prompt: 'Build a complete multi-page CRM dashboard software with analytics',
    isGuest: false,
    plan: proPlan,
  });
  assert.equal(decision.active, true);
  assert.deepEqual(decision.enabledStages, ['architect', 'builder']);

  const members = selectCodingAgentTrio({
    candidateModels: [gemini, claude, deepseek, gpt],
    fallbackModel: gemini,
    plan: proPlan,
    trioConfig: customConfig,
    enabledStages: decision.enabledStages,
  });

  assert.equal(members.length, 2);
  assert.equal(members[0].stage, 'architect');
  assert.equal(members[0].model.id, 'mdl-deepseek');
  assert.equal(members[0].roleLabel, 'Lead Architect');
  assert.equal(members[1].stage, 'builder');
  assert.equal(members[1].model.id, 'mdl-gemini');
  assert.equal(members[1].roleLabel, 'Core Builder');
});
