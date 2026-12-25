import test from 'node:test';
import assert from 'node:assert/strict';
import { extractText } from 'unpdf';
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
  parsePlainTextToStructuredDoc,
  resolveFileStudioModel,
  sanitizeGeneratedSvg,
  selectImageCandidateForPreferredModel,
  shouldPreferBuiltInDesign,
  type ImageCandidateModel,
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

test('sanitizeFileStudioFileName strips traversal and normalizes extension', async () => {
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

test('buildServerPdfBuffer renders genuine Bangla Unicode PDF without WinAnsi ? replacement', async () => {
  const banglaDoc: StructuredDocumentData = {
    title: 'বাংলাদেশের ডিজিটাল অর্থনীতি প্রতিবেদন',
    subtitle: 'প্রযুক্তি ও উন্নয়ন বিশ্লেষণ',
    author: 'SostaAI গবেষণা দল',
    date: '2026-12-15',
    sections: [
      {
        heading: 'মূল সারসংক্ষেপ',
        paragraphs: [
          'বাংলাদেশের তথ্যপ্রযুক্তি খাত দ্রুত এগিয়ে যাচ্ছে এবং অনলাইন সেবা ও ই-কমার্সে উল্লেখযোগ্য প্রবৃদ্ধি হয়েছে।',
        ],
        bullets: ['ঢাকা ও চট্টগ্রাম প্রধান কেন্দ্র', 'তরুণ উদ্যোক্তাদের অংশগ্রহণ বৃদ্ধি'],
        table: {
          headers: ['বিভাগ', 'ব্যবহারকারী', 'প্রবৃদ্ধি'],
          rows: [
            ['ঢাকা', '১,৮৪০', '২৪%'],
            ['চট্টগ্রাম', '৮৯০', '১৮%'],
          ],
        },
      },
    ],
  };

  const pdfBuf = await buildServerPdfBuffer(banglaDoc);
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(pdfBuf.length > 5000);
  assert.ok(!pdfBuf.toString('latin1').includes('SostaAI WinAnsi Fallback'));

  const extracted = await extractText(new Uint8Array(pdfBuf));
  const fullText = (extracted.text || []).join(' ');
  assert.ok(!fullText.includes('????'), 'PDF should not replace Bangla glyphs with question marks');
  assert.ok(fullText.includes('2026-12-15') || fullText.includes('SostaAI'));
  assert.ok(/[\u0980-\u09FF]/.test(fullText), 'PDF should contain real Bangla Unicode characters');
});

test('parsePlainTextToStructuredDoc preserves Bangla markdown headings, bullets, and paragraphs', () => {
  const md = `# বাংলা প্রজেক্ট পরিকল্পনা\n\n## প্রথম ধাপ\n- বাজার গবেষণা\n- প্রোটোটাইপ তৈরি\n\nসব কাজ নির্ধারিত সময়ে সম্পন্ন হবে।`;
  const doc = parsePlainTextToStructuredDoc(md, 'প্রজেক্ট পরিকল্পনা');
  assert.equal(doc.title, 'বাংলা প্রজেক্ট পরিকল্পনা');
  assert.equal(doc.sections.length, 1);
  assert.equal(doc.sections[0].heading, 'প্রথম ধাপ');
  assert.deepEqual(doc.sections[0].bullets, ['বাজার গবেষণা', 'প্রোটোটাইপ তৈরি']);
  assert.deepEqual(doc.sections[0].paragraphs, ['সব কাজ নির্ধারিত সময়ে সম্পন্ন হবে।']);
  assert.equal(sanitizeFileStudioFileName('বাংলা রিপোর্ট', '.pdf'), 'বাংলা-রিপোর্ট.pdf');
});

test('selectImageCandidateForPreferredModel matches the user selected GPT, Gemini, or exact image model family', () => {
  const pool: ImageCandidateModel[] = [
    {
      id: 'openai-gpt-image-1',
      displayName: 'GPT Image 1',
      modelKey: 'gpt-image-1',
      providerSlug: 'openai',
      baseUrl: 'https://api.openai.com/v1',
    },
    {
      id: 'mdl-or-nano-banana-2',
      displayName: 'Nano Banana 2',
      modelKey: 'google/gemini-3.1-flash-image',
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
    },
    {
      id: 'mdl-gemini-image',
      displayName: 'Gemini Flash Image',
      modelKey: 'gemini-3.1-flash-lite-image',
      providerSlug: 'google',
      baseUrl: '',
    },
    {
      id: 'mdl-or-gpt5-image',
      displayName: 'GPT-5 Image',
      modelKey: 'openai/gpt-5-image',
      providerSlug: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
    },
  ];

  // Selecting OpenRouter Gemini chat model picks OpenRouter Gemini image model first
  const forOrGemini = selectImageCandidateForPreferredModel(pool, {
    id: 'mdl-or-gemini-38-flash',
    modelKey: 'google/gemini-3.8-flash',
    providerSlug: 'openrouter',
    displayName: 'Gemini 3.8 Flash',
  });
  assert.equal(forOrGemini?.modelKey, 'google/gemini-3.1-flash-image');

  // Selecting direct Google Gemini chat model picks direct Google Gemini image model first
  const forDirectGemini = selectImageCandidateForPreferredModel(pool, {
    id: 'mdl-gemini-hydrogen',
    modelKey: 'gemini-2.5-flash',
    providerSlug: 'google',
    displayName: 'Gemini 2.5 Flash',
  });
  assert.equal(forDirectGemini?.modelKey, 'gemini-3.1-flash-lite-image');

  // Selecting OpenRouter GPT chat model picks OpenRouter GPT image model first
  const forOrGpt = selectImageCandidateForPreferredModel(pool, {
    id: 'mdl-or-gpt54',
    modelKey: 'openai/gpt-5.4',
    providerSlug: 'openrouter',
    displayName: 'GPT-5.4',
  });
  assert.equal(forOrGpt?.modelKey, 'openai/gpt-5-image');

  // Selecting direct OpenAI GPT chat model picks direct OpenAI GPT Image 1 first
  const forDirectGpt = selectImageCandidateForPreferredModel(pool, {
    id: 'mdl-gpt-4o',
    modelKey: 'gpt-4o',
    providerSlug: 'openai',
    displayName: 'GPT-4o',
  });
  assert.equal(forDirectGpt?.modelKey, 'gpt-image-1');

  // Selecting an image-capable model directly selects that exact model
  const exactImg = selectImageCandidateForPreferredModel(pool, {
    id: 'mdl-gemini-image',
    modelKey: 'gemini-3.1-flash-lite-image',
    providerSlug: 'google',
    displayName: 'Gemini Flash Image',
  });
  assert.equal(exactImg?.id, 'mdl-gemini-image');
});

test('resolveFileStudioModel returns a valid configured model and respects auto fallback', async () => {
  const autoResolved = await resolveFileStudioModel();
  assert.ok(autoResolved.modelKey.length > 0);
  assert.ok(autoResolved.displayName.length > 0);
});

