export type PowerAutoIntent =
  | { kind: 'deep_research' }
  | { kind: 'model_compare' }
  | { kind: 'code_sandbox' }
  | { kind: 'none' };

const DEEP_RESEARCH_RE =
  /(?:\b(?:deep\s+research|comprehensive\s+research|in-?depth\s+research|research\s+report|multi-?source\s+research|investigate\s+thoroughly)\b|বিস্তারিত\s*রিসার্চ|ডিপ\s*রিসার্চ|রিসার্চ\s*করে\s*রিপোর্ট)/i;

const MODEL_COMPARE_RE =
  /(?:\b(?:compare\s+(?:models?|gpt|chatgpt|claude|gemini|grok|groq)|side[\s-]?by[\s-]?side\s+compare|ai\s+council|ask\s+(?:multiple|both|all)\s+models?)\b|দুইটা\s*মডেল|সব\s*মডেল|মডেল\s*তুলনা)/i;

const CODE_SANDBOX_RE =
  /(?:\b(?:run\s+(?:this\s+)?(?:python|js|javascript|code|script)|execute\s+(?:this\s+)?(?:python|js|javascript|code)|calculate\s+(?:with|using)\s+python|plot\s+(?:a\s+)?(?:chart|graph|histogram)|data\s+analysis\s+with\s+python)\b|পাইথন\s*দিয়ে|কোড\s*রান\s*কর)/i;

export function detectPowerAutoIntent(prompt: string, mode: string): PowerAutoIntent {
  const clean = (prompt || '').trim();
  if (!clean || mode === 'coding') {
    return { kind: 'none' };
  }
  if (DEEP_RESEARCH_RE.test(clean)) {
    return { kind: 'deep_research' };
  }
  if (MODEL_COMPARE_RE.test(clean)) {
    return { kind: 'model_compare' };
  }
  if (CODE_SANDBOX_RE.test(clean)) {
    return { kind: 'code_sandbox' };
  }
  return { kind: 'none' };
}
