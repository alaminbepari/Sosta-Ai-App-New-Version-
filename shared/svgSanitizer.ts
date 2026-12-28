/**
 * Strict SVG markup sanitizer for AI-generated vector graphics rendered into DOM or motion previews.
 * Removes executable elements, inline event handlers, and unsafe URI schemes while preserving
 * visual vector primitives, gradients, filters, paths, and text elements.
 */
const DANGEROUS_TAG_NAMES = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'meta',
  'link',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
]);

const DANGEROUS_TAG_BLOCK_RE =
  /<(script|foreignObject|iframe|object|embed|applet|meta|link|base|form|input|button|textarea|select)\b[\s\S]*?<\/\1\s*>/gi;

const DANGEROUS_SELF_CLOSING_TAG_RE =
  /<(script|foreignObject|iframe|object|embed|applet|meta|link|base|form|input|button|textarea|select)\b[^>]*\/?>/gi;

// Match event handlers preceded by whitespace, slash (<svg/onload=...>), or quote boundary
const EVENT_HANDLER_ATTR_RE =
  /([\s/])on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>/]+)/gi;

const URI_ATTR_RE =
  /([\s/])(href|xlink:href|src|formaction|poster|action)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+))/gi;

const DANGEROUS_ANIM_ATTR_RE =
  /<(animate|set)\b[^>]*\battributeName\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+))[^>]*\/?>(?:<\/\1\s*>)?/gi;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);?/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n');
}

function isUnsafeUriValue(rawVal: string): boolean {
  // Strip ASCII control chars and whitespace before scheme inspection
  const normalized = decodeHtmlEntities(rawVal).replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (!normalized) return false;
  if (normalized.startsWith('javascript:') || normalized.startsWith('vbscript:')) {
    return true;
  }
  if (normalized.startsWith('data:')) {
    return !/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(normalized);
  }
  return false;
}

function sanitizeSvgWithDomParser(cleaned: string): string {
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') {
    return cleaned;
  }
  try {
    const doc = new DOMParser().parseFromString(cleaned, 'image/svg+xml');
    if (doc.querySelector('parsererror')) {
      return cleaned;
    }
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') {
      return '';
    }

    const walk = (el: Element) => {
      const children = Array.from(el.children);
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (DANGEROUS_TAG_NAMES.has(tag)) {
          child.remove();
          continue;
        }
        if (tag === 'animate' || tag === 'set') {
          const attrName = decodeHtmlEntities(child.getAttribute('attributeName') || '')
            .trim()
            .toLowerCase();
          if (attrName === 'href' || attrName === 'xlink:href' || attrName.startsWith('on')) {
            child.remove();
            continue;
          }
        }
        walk(child);
      }

      for (const attr of Array.from(el.attributes)) {
        const nameLower = attr.name.toLowerCase();
        if (nameLower.startsWith('on')) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (
          nameLower === 'href' ||
          nameLower === 'xlink:href' ||
          nameLower === 'src' ||
          nameLower === 'formaction' ||
          nameLower === 'poster' ||
          nameLower === 'action'
        ) {
          if (isUnsafeUriValue(attr.value)) {
            el.removeAttribute(attr.name);
          }
        }
      }
    };

    walk(root);
    return new XMLSerializer().serializeToString(root);
  } catch {
    return cleaned;
  }
}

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
      .replace(DANGEROUS_ANIM_ATTR_RE, (full, _tag, dq, sq, bare) => {
        const attrName = decodeHtmlEntities(dq ?? sq ?? bare ?? '').trim().toLowerCase();
        if (attrName === 'href' || attrName === 'xlink:href' || attrName.startsWith('on')) {
          return '';
        }
        return full;
      });
  } while (cleaned !== prev);

  // Neutralize CSS @import / expression / javascript: inside <style> blocks
  cleaned = cleaned.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_full, cssBody: string) => {
    const safeCss = String(cssBody)
      .replace(/@import\b[^;]*;?/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/javascript\s*:/gi, '')
      .replace(/vbscript\s*:/gi, '')
      .replace(/url\s*\(\s*["']?\s*(?:javascript|vbscript|data\s*:\s*(?:text\/html|image\/svg\+xml))[^)]*\)/gi, '');
    return `<style>${safeCss}</style>`;
  });

  // Strip inline event handlers (including slash-delimited like <svg/onload=...>) and unsafe URI attributes
  cleaned = cleaned
    .replace(EVENT_HANDLER_ATTR_RE, '$1')
    .replace(URI_ATTR_RE, (full, sep: string, _attr: string, dq, sq, bare) => {
      const val = dq ?? sq ?? bare ?? '';
      return isUnsafeUriValue(val) ? sep : full;
    });

  cleaned = sanitizeSvgWithDomParser(cleaned);

  // Final check to ensure root is still an <svg> element
  if (!/^<svg\b/i.test(cleaned)) {
    return '';
  }

  return cleaned;
}
