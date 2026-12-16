const EXPLICIT_URL_PATTERN =
  /(?:https?:\/\/[^\s<>"{}|\\^`[\]]+|\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>"{}|\\^`[\]]*)?)/i;

const EXPLICIT_WEB_LOOKUP_PATTERNS: RegExp[] = [
  /\b(search\s+(?:the\s+)?web|search\s+online|web\s+search|google\s+(?:for|this|that|it)|look\s+up\s+(?:online|on\s+(?:the\s+)?web)|browse\s+(?:the\s+)?web|fetch\s+(?:this\s+)?url|read\s+(?:this\s+)?(?:link|page|url)|open\s+(?:this\s+)?(?:link|url)|check\s+online|find\s+(?:online|sources)|cite\s+sources|official\s+docs)\b/i,
  /\b(latest\s+(?:news|version|release|price|prices|update|updates|score|scores|model|models|benchmark|data)|current\s+(?:price|prices|weather|news|version|rate|ceo|president|prime\s+minister|chief\s+adviser|status|score)|today'?s\s+(?:news|weather|price|match|score|rate|headlines?)|tonight'?s\s+(?:match|game)|live\s+(?:score|scores|price|weather|news|updates?)|this\s+(?:week|month|year)'?s\s+(?:news|release)|breaking\s+news|release\s+(?:date|notes)|changelog|weather\s+(?:in|of|for|today|tomorrow)|exchange\s+rate|stock\s+price|share\s+price|crypto\s+price|bitcoin\s+price|gold\s+price|dollar\s+rate)\b/i,
  /\b(?:(?:price|cost|rate)\s+(?:of|in)\s+(?:gold|silver|bitcoin|btc|eth|ethereum|dollar|usd|euro|iphone|samsung|macbook|pixel)|who\s+(?:is\s+the\s+(?:current|new|present)\s+|won\s+(?:the\s+)?(?:last|latest|today'?s|202[4-9])))/i,
  /\b(?:in|for|of|since|after|from|until|during|on)\s+202[5-9]\b/i,
  /\b(ajker\s+(?:khobor|news|weather|abohawa|dam|price|match|score|rate)|ekhon\s+(?:price|koto|weather|abohawa|rate|dam)|koto\s+taka|(?:dam|price)\s+koto|notun\s+(?:version|update|news|phone|model|khobor)|net\s+theke\s+(?:search|khuje|dekho|bolo)|web\s+theke\s+(?:search|khuje|dekho|bolo)|online\s+(?:search|theke|dekho)|google\s+kore|search\s+kore\s+(?:dau|dao|dekho|bolo)|link\s*ta\s*(?:dekho|poro|open)|bortoman\s+(?:prodhanmontri|president|ceo|pm|dam))\b/i,
  /(ওয়েব\s*সার্চ|গুগল\s*কর|সার্চ\s*কর|নেট\s*থেকে|ইন্টারনেটে|অনলাইনে\s*খুঁজ|খুঁজে\s*বের\s*কর|আজকের\s*(?:খবর|আবহাওয়া|আবহাওয়া|দাম|রেট|খেলা)|সর্বশেষ\s*(?:খবর|আপডেট|দাম|তথ্য)|লাইভ\s*স্কোর|দাম\s*কত|কত\s*টাকা|ডলার\s*রেট|স্বর্ণের\s*দাম|বর্তমান\s*(?:প্রধানমন্ত্রী|প্রেসিডেন্ট|সিইও|দাম)|লিংক\s*(?:পড়|পড়|দেখ))/u,
];

/**
 * Autonomous background web-research monitor:
 * Evaluates whether a user prompt benefits from real-time public web search or URL reading,
 * so live web tools turn ON automatically when needed and stay OFF otherwise.
 */
export function detectAutoWebResearch(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (!trimmed) return false;
  if (EXPLICIT_URL_PATTERN.test(trimmed)) return true;
  return EXPLICIT_WEB_LOOKUP_PATTERNS.some((pattern) => pattern.test(trimmed));
}
