import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSvgMarkup } from './svgSanitizer';

test('sanitizeSvgMarkup blocks slash-delimited event handlers and entity-encoded XSS URIs', () => {
  const slashPayload = '<svg/onload=alert(1)><rect/onclick=alert(2) width="10" height="10"/></svg>';
  const cleanedSlash = sanitizeSvgMarkup(slashPayload);
  assert.equal(/on(?:load|click)\s*=/i.test(cleanedSlash), false);
  assert.ok(cleanedSlash.startsWith('<svg'));

  const entityUri = '<svg><a href="&#x6a;avascript:alert(1)"><text>x</text></a></svg>';
  const cleanedEntity = sanitizeSvgMarkup(entityUri);
  assert.equal(/javascript:/i.test(cleanedEntity), false);
  assert.equal(/href=/i.test(cleanedEntity), false);

  const svgDataUri = '<svg><image href="data:image/svg+xml;base64,PHN2Zy8+" /></svg>';
  const cleanedData = sanitizeSvgMarkup(svgDataUri);
  assert.equal(/data:image\/svg\+xml/i.test(cleanedData), false);

  const safeSvg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#ff0000"/></svg>';
  assert.equal(sanitizeSvgMarkup(safeSvg), safeSvg);
});
