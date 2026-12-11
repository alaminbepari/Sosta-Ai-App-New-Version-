const EXPLICIT_URL_PATTERN = /https?:\/\/[^\s<>"{}|\\^`[\]]+/i;

const EXPLICIT_WEB_LOOKUP_PATTERNS: RegExp[] = [
  /\b(search\s+(?:the\s+)?web|search\s+online|web\s+search|google\s+(?:for|this|that|it)|look\s+up\s+(?:online|on\s+(?:the\s+)?web)|browse\s+(?:the\s+)?web|fetch\s+(?:this\s+)?url|read\s+(?:this\s+)?(?:link|page|url)|open\s+(?:this\s+)?(?:link|url)|find\s+(?:online|sources)|cite\s+sources|official\s+docs)\b/i,
  /\b(latest\s+(?:news|version|release|price|prices|update|updates|score|scores|model|models|benchmark)|current\s+(?:price|prices|weather|news|version|rate|ceo|president|prime\s+minister|status)|today'?s\s+(?:news|weather|price|match|score|rate)|tonight'?s\s+(?:match|game)|live\s+(?:score|scores|price|weather|news)|this\s+(?:week|month|year)'?s\s+(?:news|release)|breaking\s+news|release\s+(?:date|notes)|changelog|weather\s+(?:in|of|for)|exchange\s+rate|stock\s+price|crypto\s+price|bitcoin\s+price)\b/i,
  /\b(?:in|for|of|since|after)\s+202[5-9]\b/i,
  /\b(ajker\s+(?:khobor|news|weather|dam|price|match|score)|ekhon\s+(?:price|koto|weather|rate)|koto\s+taka|notun\s+(?:version|update|news|phone|model)|net\s+theke\s+(?:search|khuje|dekho)|web\s+theke\s+(?:search|khuje|dekho)|online\s+(?:search|theke)|google\s+kore)\b/i,
  /(ওয়েব\s*সার্চ|গুগল\s*কর|আজকের\s*(?:খবর|আবহাওয়া|দাম)|সর্বশেষ\s*(?:খবর|আপডেট|দাম|তথ্য)|লাইভ\s*স্কোর|দাম\s*কত|কত\s*টাকা|লিংক\s*(?:পড়|দেখ))/u,
];

/**
 * Autonomous background web-research monitor:
 * Evaluates whether a user prompt benefits from real-time public web search or URL reading,
 * so the built-in agent silently turns on live web tools without requiring a UI toggle.
 */
export function detectAutoWebResearch(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (!trimmed) return false;
  if (EXPLICIT_URL_PATTERN.test(trimmed)) return true;
  return EXPLICIT_WEB_LOOKUP_PATTERNS.some((pattern) => pattern.test(trimmed));
}
