/**
 * Normalizes common Banglish phonetic typos (e.g. "korea dau" -> "kore dau")
 * so AI models never misinterpret Banglish verbs as country/brand nouns.
 */
const BANGLISH_TYPO_RULES: Array<[RegExp, string]> = [
  [/\bkorea\s+(dau|dao|de|den|dis|diye)\b/gi, 'kore $1'],
  [/\bkoriya\s+(dau|dao|de|den|dis|diye)\b/gi, 'kore $1'],
  [/\bkoria\s+(dau|dao|de|den|dis|diye)\b/gi, 'kore $1'],
  [/\bkorba\s+(dau|dao|de|den)\b/gi, 'kore $1'],
  [/\bbanay\s+(dau|dao|de|den)\b/gi, 'baniye $1'],
  [/\bbanya\s+(dau|dao|de|den)\b/gi, 'baniye $1'],
  [/\b(bujtesi|bujhtesi|bujteci|bujhteci)\s+na\b/gi, 'bujhte parchi na'],
  [/\b(kno|keno)\s+(hosse|hocce|hoce)\s+na\b/gi, 'keno hocche na'],
  [/\binteriro\b/gi, 'interior'],
  [/\bautocado\b/gi, 'autocad'],
  [/\bsortcut\b/gi, 'shortcut'],
];

export function normalizeBanglishPrompt(raw: string): string {
  let out = raw || '';
  for (const [pattern, replacement] of BANGLISH_TYPO_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}
