import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeSvgMarkup } from './svgSanitizer';

test('sanitizeSvgMarkup preserves valid SVG primitives and gradients', () => {
  const safe = '<svg viewBox="0 0 100 100"><defs><linearGradient id="g"><stop offset="0%" stop-color="#fff"/></linearGradient></defs><circle cx="50" cy="50" r="40" fill="url(#g)"/></svg>';
  const out = sanitizeSvgMarkup(safe);
  assert.ok(out.startsWith('<svg'));
  assert.ok(out.includes('<linearGradient id="g">'));
  assert.ok(out.includes('<circle cx="50" cy="50" r="40"'));
});

test('sanitizeSvgMarkup strips script, foreignObject, event handlers, and javascript URIs', () => {
  const dirty =
    '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><foreignObject><div>xss</div></foreignObject><a href="javascript:alert(3)"><circle cx="5" cy="5" r="4" onclick="evil()"/></a><animate attributeName="href" values="javascript:alert(4)"/><style>@import url("https://evil.test/x.css"); .a{fill:red;}</style></svg>';
  const out = sanitizeSvgMarkup(dirty);
  assert.ok(!/script/i.test(out));
  assert.ok(!/foreignObject/i.test(out));
  assert.ok(!/onload=/i.test(out));
  assert.ok(!/onclick=/i.test(out));
  assert.ok(!/javascript:/i.test(out));
  assert.ok(!/@import/i.test(out));
  assert.ok(out.includes('<circle cx="5" cy="5" r="4"'));
});

test('sanitizeSvgMarkup returns empty string when no svg root exists', () => {
  assert.equal(sanitizeSvgMarkup('<div>not svg</div>'), '');
  assert.equal(sanitizeSvgMarkup(''), '');
});
