import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FILE_STUDIO_CONFIG,
  FILE_STUDIO_NO_PLANS_SENTINEL,
  isPlanAllowedForFileStudio,
  normalizeFileStudioConfig,
  sanitizeFileStudioFileName,
  type StructuredDocumentData,
} from '../shared/fileStudio';
import {
  buildCsvFromStructured,
  buildDocxBuffer,
  buildMarkdownFromStructured,
  buildPptxBuffer,
  buildServerPdfBuffer,
  buildXmlFromStructured,
  buildXlsxBuffer,
  sanitizeGeneratedSvg,
  shouldPreferBuiltInDesign,
} from './fileStudioService';

const SAMPLE_DOC: StructuredDocumentData = {
  title: 'Q3 Sales & Inventory Report',
  subtitle: 'Prepared for Management Review',
  author: 'Operations Team',
  date: '2026-12-15',
  sections: [
    {
      heading: 'Executive Highlights',
      paragraphs: ['Total units shipped grew significantly while fulfillment cost dropped 9%.'],
      bullets: ['Revenue: $148,200', 'Active merchants: 412', 'Support CSAT: 97.4%'],
    },
    {
      heading: 'Regional Breakdown',
      paragraphs: ['Both core metropolitan markets outperformed quarterly projections.'],
      table: {
        headers: ['Region', 'Orders', 'Revenue (USD)'],
        rows: [
          ['Dhaka', '1,840', '$92,000'],
          ['Chattogram', '890', '$56,200'],
        ],
      },
    },
  ],
  sheets: [
    {
      name: 'Sales Summary',
      headers: ['Region', 'Orders', 'Revenue'],
      rows: [
        ['Dhaka', 1840, 92000],
        ['Chattogram', 890, 56200],
      ],
    },
  ],
  slides: [
    {
      title: 'Q3 Growth Overview',
      subtitle: 'Key metrics & takeaways',
      bullets: ['+24% QoQ Revenue', '412 Active Merchants', '97.4% CSAT'],
      notes: 'Open with revenue milestone.',
    },
    {
      title: 'Next Quarter Roadmap',
      bullets: ['Launch hybrid automation', 'Expand regional logistics'],
    },
  ],
};

test('normalizeFileStudioConfig enforces defaults, numeric clamps, and valid formats', () => {
  const normalized = normalizeFileStudioConfig({
    enabled: true,
    imageMode: 'invalid-mode',
    fileCreditCost: -5,
    imageCreditCost: 9999,
    maxDailyGenerations: -10,
    enabledFormats: ['pdf', 'docx', 'not-a-format', 'pdf'],
  });
  assert.equal(normalized.imageMode, DEFAULT_FILE_STUDIO_CONFIG.imageMode);
  assert.equal(normalized.fileCreditCost, 0);
  assert.equal(normalized.imageCreditCost, 100);
  assert.equal(normalized.maxDailyGenerations, 0);
  assert.deepEqual(normalized.enabledFormats, ['pdf', 'docx']);
});

test('isPlanAllowedForFileStudio handles open, restricted, admin override, and sentinel states', () => {
  assert.equal(isPlanAllowedForFileStudio('free', [], false), true);
  assert.equal(isPlanAllowedForFileStudio('pro', [FILE_STUDIO_NO_PLANS_SENTINEL], false), false);
  assert.equal(isPlanAllowedForFileStudio('pro', [FILE_STUDIO_NO_PLANS_SENTINEL], true), true);
  assert.equal(isPlanAllowedForFileStudio('pro', ['pro', 'business'], false), true);
  assert.equal(isPlanAllowedForFileStudio('free', ['pro', 'business'], false), false);
});

test('sanitizeFileStudioFileName strips traversal and normalizes extension', () => {
  const name = sanitizeFileStudioFileName('../../secret<script>report', '.pdf');
  assert.ok(!name.includes('..'));
  assert.ok(!name.includes('/'));
  assert.ok(!name.includes('<'));
  assert.ok(name.endsWith('.pdf'));
});

test('sanitizeGeneratedSvg removes scripts, event handlers, foreignObject, and javascript URIs', () => {
  const malicious = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" onload="alert(1)">
      <script>alert("xss")</script>
      <foreignObject width="100" height="100"><iframe src="https://evil.test"></iframe></foreignObject>
      <a href="javascript:alert(2)"><rect width="800" height="600" fill="#1e293b" onclick="steal()" /></a>
      <text x="40" y="80" fill="#fff">Safe Poster</text>
    </svg>
  `;
  const clean = sanitizeGeneratedSvg(malicious, 800, 600);
  assert.ok(clean.startsWith('<svg'));
  assert.ok(!clean.toLowerCase().includes('<script'));
  assert.ok(!clean.toLowerCase().includes('foreignobject'));
  assert.ok(!clean.toLowerCase().includes('<iframe'));
  assert.ok(!clean.toLowerCase().includes('onload='));
  assert.ok(!clean.toLowerCase().includes('onclick='));
  assert.ok(!clean.toLowerCase().includes('javascript:'));
  assert.ok(clean.includes('Safe Poster'));
});

test('shouldPreferBuiltInDesign routes posters, logos, infographics, and Bangla prompts to built-in SVG design', () => {
  assert.equal(shouldPreferBuiltInDesign('Create a modern Eid sale poster', 'poster'), true);
  assert.equal(shouldPreferBuiltInDesign('ঈদ অফার ৫০% ছাড় ব্যানার', 'auto'), true);
  assert.equal(shouldPreferBuiltInDesign('Minimalist coffee brand logo', 'logo'), true);
  assert.equal(shouldPreferBuiltInDesign('Golden hour sunset over Coxs Bazar beach', 'photo'), false);
});

test('buildDocxBuffer, buildXlsxBuffer, buildPptxBuffer, and buildServerPdfBuffer produce valid binary headers', async () => {
  const docxBuf = await buildDocxBuffer(SAMPLE_DOC);
  assert.ok(docxBuf.length > 500);
  assert.equal(docxBuf.subarray(0, 2).toString('utf8'), 'PK');

  const xlsxBuf = buildXlsxBuffer(SAMPLE_DOC);
  assert.ok(xlsxBuf.length > 500);
  assert.equal(xlsxBuf.subarray(0, 2).toString('utf8'), 'PK');

  const pptxBuf = await buildPptxBuffer(SAMPLE_DOC);
  assert.ok(pptxBuf.length > 500);
  assert.equal(pptxBuf.subarray(0, 2).toString('utf8'), 'PK');

  const pdfBuf = await buildServerPdfBuffer(SAMPLE_DOC);
  assert.ok(pdfBuf.length > 500);
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');
});

test('buildXmlFromStructured, buildCsvFromStructured, and buildMarkdownFromStructured format accurately', () => {
  const xml = buildXmlFromStructured(SAMPLE_DOC);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<document>'));
  assert.ok(xml.includes('Q3 Sales &amp; Inventory Report'));

  const csv = buildCsvFromStructured(SAMPLE_DOC);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('Region,Orders,Revenue'));
  assert.ok(csv.includes('Dhaka,1840,92000'));

  const md = buildMarkdownFromStructured(SAMPLE_DOC);
  assert.ok(md.includes('# Q3 Sales & Inventory Report'));
  assert.ok(md.includes('| Region | Orders | Revenue (USD) |'));
});
