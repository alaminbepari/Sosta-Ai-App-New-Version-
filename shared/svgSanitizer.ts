/**
 * Strict SVG markup sanitizer for AI-generated vector graphics rendered into DOM or motion previews.
 * Removes executable elements, inline event handlers, and unsafe URI schemes while preserving
 * visual vector primitives, gradients, filters, paths, and text elements.
 */
const DANGEROUS_TAG_BLOCK_RE =
  /<(script|foreignObject|iframe|object|embed|applet|meta|link|base|form|input|button|textarea|select)\b[\s\S]*?<\/\1\s*>/gi;

const DANGEROUS_SELF_CLOSING_TAG_RE =
  /<(script|foreignObject|iframe|object|embed|applet|meta|link|base|form|input|button|textarea|select)\b[^>]*\/?>/gi;

const EVENT_HANDLER_ATTR_RE =
  /\s+on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;

const UNSAFE_URI_ATTR_RE =
  /\s+(href|xlink:href|src|formaction|poster|action)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*(?!image\/(?:png|jpeg|jpg|webp|gif);base64,))[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*(?!image\/(?:png|jpeg|jpg|webp|gif);base64,))[^']*'|(?:javascript|vbscript|data:)[^\s>]+)/gi;

const DANGEROUS_ANIM_ATTR_RE =
  /<(animate|set)\b[^>]*\battributeName\s*=\s*(?:"\s*(?:href|xlink:href|on[a-z0-9_-]*)\s*"|'\s*(?:href|xlink:href|on[a-z0-9_-]*)\s*')[^>]*\/?>(?:<\/\1\s*>)?/gi;

export function sanitizeSvgMarkup(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const svgStart = trimmed.search(/<svg\b/i);
  if (svgStart === -1) return '';

  let cleaned = trimmed.slice(svgStart);
  const svgEnd = cleaned.search(/<\/svg\s*>/i);
  if (svgEnd !== -1) {
    cleaned = cleaned.slice(0, svgEnd + 6);
  }

  // Strip dangerous container elements and self-closing variants (repeat to defeat nested tags)
  let prev: string;
  do {
    prev = cleaned;
    cleaned = cleaned
      .replace(DANGEROUS_TAG_BLOCK_RE, '')
      .replace(DANGEROUS_SELF_CLOSING_TAG_RE, '')
      .replace(DANGEROUS_ANIM_ATTR_RE, '');
  } while (cleaned !== prev);

  // Neutralize CSS @import / expression / javascript: inside <style> blocks
  cleaned = cleaned.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_full, cssBody: string) => {
    const safeCss = String(cssBody)
      .replace(/@import\b[^;]*;?/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/javascript\s*:/gi, '')
      .replace(/vbscript\s*:/gi, '')
      .replace(/url\s*\(\s*["']?\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^)]*\)/gi, '');
    return `<style>${safeCss}</style>`;
  });

  // Strip inline event handlers and unsafe URI attributes
  cleaned = cleaned
    .replace(EVENT_HANDLER_ATTR_RE, '')
    .replace(UNSAFE_URI_ATTR_RE, '');

  // Final check to ensure root is still an <svg> element
  if (!/^<svg\b/i.test(cleaned)) {
    return '';
  }

  return cleaned;
}
