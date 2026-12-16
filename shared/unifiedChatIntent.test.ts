import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectUnifiedChatIntent,
  isCapabilityOrInfoQuestion,
  isHeavyProjectBuildPrompt,
} from './unifiedChatIntent';

test('detectUnifiedChatIntent routes coding prompts in default chat mode automatically', () => {
  const r1 = detectUnifiedChatIntent({
    prompt: 'Build a sleek interactive expense tracker app in Next.js',
    mode: 'chat',
  });
  assert.equal(r1.kind, 'coding');

  const r2 = detectUnifiedChatIntent({
    prompt: 'amk ekta calculator website banau',
    mode: 'chat',
  });
  assert.equal(r2.kind, 'coding');

  const r3 = detectUnifiedChatIntent({
    prompt: 'Make a video player app in React with playlist controls',
    mode: 'chat',
  });
  assert.equal(r3.kind, 'coding');
});

test('detectUnifiedChatIntent keeps Banglish, Bangla, and English capability/info questions in regular chat', () => {
  const questions = [
    'Tmi ki code korte pari?',
    'Tmi ki code korte paro?',
    'Tumi ki website banate paro?',
    'Apni ki app design korte paren?',
    'Can you code?',
    'Can you write code?',
    'Can you build websites?',
    'তুমি কি কোড করতে পারো?',
    'What is React and how does JSX work?',
    'Explain Tailwind CSS grid layout',
    'Kya tum code kar sakte ho?',
  ];

  for (const prompt of questions) {
    const res = detectUnifiedChatIntent({ prompt, mode: 'chat' });
    assert.equal(res.kind, 'chat', `Expected chat for "${prompt}"`);
    assert.equal(isCapabilityOrInfoQuestion(prompt), true);
    assert.equal(isHeavyProjectBuildPrompt({ prompt, mode: 'chat' }), false);
  }
});

test('isHeavyProjectBuildPrompt activates Trio only for substantial software/website/full-app builds', () => {
  assert.equal(
    isHeavyProjectBuildPrompt({
      prompt: 'Build a full e-commerce web application with product catalog, shopping cart, checkout, and admin dashboard',
      mode: 'chat',
    }),
    true
  );
  assert.equal(
    isHeavyProjectBuildPrompt({
      prompt: 'Amk ekta full school management system software banau',
      mode: 'chat',
    }),
    true
  );
  assert.equal(
    isHeavyProjectBuildPrompt({
      prompt: 'Create a SaaS analytics dashboard with charts, sidebar, and user tables',
      mode: 'coding',
    }),
    true
  );

  // Small / quick coding requests stay on lightweight built-in single agent
  assert.equal(
    isHeavyProjectBuildPrompt({
      prompt: 'Write a JavaScript function to sort an array of numbers',
      mode: 'chat',
    }),
    false
  );
  assert.equal(
    isHeavyProjectBuildPrompt({
      prompt: 'Fix the button color to blue',
      mode: 'coding',
      hasExistingCodingArtifacts: true,
    }),
    false
  );
  assert.equal(
    isHeavyProjectBuildPrompt({
      prompt: 'amk ekta calculator website banau',
      mode: 'chat',
    }),
    false
  );
});

test('detectUnifiedChatIntent routes image and video prompts with aspect ratio & duration', () => {
  const img = detectUnifiedChatIntent({
    prompt: 'Create a futuristic Dhaka skyline 16:9 wallpaper illustration',
    mode: 'chat',
  });
  assert.equal(img.kind, 'image');
  assert.equal(img.imageAspectRatio, '16:9');

  const imgBn = detectUnifiedChatIntent({
    prompt: 'একটা সুন্দর লোগো বানিয়ে দাও',
    mode: 'chat',
  });
  assert.equal(imgBn.kind, 'image');

  const vid = detectUnifiedChatIntent({
    prompt: 'Generate a 10s vertical 9:16 video of ocean waves at sunset',
    mode: 'chat',
  });
  assert.equal(vid.kind, 'video');
  assert.equal(vid.videoAspectRatio, '9:16');
  assert.equal(vid.videoDuration, '10s');
});

test('detectUnifiedChatIntent avoids false positives on factual questions and honors overrides & follow-ups', () => {
  const q = detectUnifiedChatIntent({
    prompt: 'What is a video codec and how does image compression work?',
    mode: 'chat',
  });
  assert.equal(q.kind, 'chat');

  const override = detectUnifiedChatIntent({
    prompt: 'Golden cybernetic tiger',
    mode: 'chat',
    capabilityOverride: 'image',
  });
  assert.equal(override.kind, 'image');

  const followUp = detectUnifiedChatIntent({
    prompt: 'Make the header dark mode and fix the mobile padding',
    mode: 'chat',
    hasExistingCodingArtifacts: true,
  });
  assert.equal(followUp.kind, 'coding');
});

test('detectUnifiedChatIntent automatically detects PDF, Word, Excel, PowerPoint, and XML file requests in Bangla, Banglish, and English', () => {
  const banglishMcq = detectUnifiedChatIntent({
    prompt: 'amk class 3 er jonno 10ta mcq posno mala Kore dau pdf ba word file format a',
    mode: 'chat',
  });
  assert.equal(banglishMcq.kind, 'file');
  assert.equal(banglishMcq.fileFormat, 'pdf');
  assert.deepEqual(banglishMcq.secondaryFileFormats, ['docx']);

  const bnWord = detectUnifiedChatIntent({
    prompt: 'ক্লাস ৫ এর বিজ্ঞান প্রশ্নপত্র ওয়ার্ড ফাইলে বানিয়ে দাও',
    mode: 'chat',
  });
  assert.equal(bnWord.kind, 'file');
  assert.equal(bnWord.fileFormat, 'docx');

  const excel = detectUnifiedChatIntent({
    prompt: 'Monthly household budget Excel sheet kore dau',
    mode: 'chat',
  });
  assert.equal(excel.kind, 'file');
  assert.equal(excel.fileFormat, 'xlsx');

  const pptx = detectUnifiedChatIntent({
    prompt: 'Create a 5 slide PowerPoint presentation on Renewable Energy',
    mode: 'chat',
  });
  assert.equal(pptx.kind, 'file');
  assert.equal(pptx.fileFormat, 'pptx');

  const xml = detectUnifiedChatIntent({
    prompt: 'Generate an XML product catalog for 5 laptops',
    mode: 'chat',
  });
  assert.equal(xml.kind, 'file');
  assert.equal(xml.fileFormat, 'xml');

  // Factual questions about file formats stay in regular chat
  const infoPdf = detectUnifiedChatIntent({
    prompt: 'What is a PDF file and how does XML work?',
    mode: 'chat',
  });
  assert.equal(infoPdf.kind, 'chat');
});

test('detectUnifiedChatIntent routes thumbnails, posters, and banners to image with smart aspect ratio and style', () => {
  const ytThumb = detectUnifiedChatIntent({
    prompt: 'YouTube video er jonno ekta gaming thumbnail banau',
    mode: 'chat',
  });
  assert.equal(ytThumb.kind, 'image');
  assert.equal(ytThumb.imageAspectRatio, '16:9');
  assert.equal(ytThumb.imageStyle, 'poster');

  const bnPoster = detectUnifiedChatIntent({
    prompt: 'ঈদ অফার ৫০% ছাড়ের জন্য একটা পোস্টার বানিয়ে দাও',
    mode: 'chat',
  });
  assert.equal(bnPoster.kind, 'image');
  assert.equal(bnPoster.imageAspectRatio, '3:4');
  assert.equal(bnPoster.imageStyle, 'poster');
});

test('detectUnifiedChatIntent handles casual Banglish doc, word, xl, and proposal pdf requests', () => {
  const xl = detectUnifiedChatIntent({
    prompt: 'maseer khoroch er hisab ekta xl a banai dau',
    mode: 'chat',
  });
  assert.equal(xl.kind, 'file');
  assert.equal(xl.fileFormat, 'xlsx');

  const word = detectUnifiedChatIntent({
    prompt: 'amk ekta job application word a kore dau',
    mode: 'chat',
  });
  assert.equal(word.kind, 'file');
  assert.equal(word.fileFormat, 'docx');

  const doc = detectUnifiedChatIntent({
    prompt: 'Make a doc for our weekly team meeting notes',
    mode: 'chat',
  });
  assert.equal(doc.kind, 'file');
  assert.equal(doc.fileFormat, 'docx');

  const proposalPdf = detectUnifiedChatIntent({
    prompt: 'Create a website proposal in pdf for an ecommerce client',
    mode: 'chat',
  });
  assert.equal(proposalPdf.kind, 'file');
  assert.equal(proposalPdf.fileFormat, 'pdf');

  // Explicit file-tool app requests still route to coding
  const pdfConverterApp = detectUnifiedChatIntent({
    prompt: 'Build a pdf converter web app in React',
    mode: 'chat',
  });
  assert.equal(pdfConverterApp.kind, 'coding');
});

test('detectUnifiedChatIntent keeps PDF/Word/Excel analysis and reading prompts in regular chat while keeping explicit conversions in file mode', () => {
  const analysisPrompts = [
    'Summarize this PDF for me',
    'I want you to analyze the attached PDF and give key insights',
    'Read the PDF and write a short reply',
    'Explain the numbers in this Excel sheet',
    'Translate this Word document into Bangla',
    'I need help reading this PDF',
    'Is there any error in this XML file?',
  ];

  for (const prompt of analysisPrompts) {
    const res = detectUnifiedChatIntent({ prompt, mode: 'chat' });
    assert.equal(res.kind, 'chat', `Expected chat for "${prompt}"`);
  }

  const convertToWord = detectUnifiedChatIntent({
    prompt: 'Convert this PDF summary into a Word doc',
    mode: 'chat',
  });
  assert.equal(convertToWord.kind, 'file');

  const createSummaryPdf = detectUnifiedChatIntent({
    prompt: 'Create a PDF summarizing these meeting notes',
    mode: 'chat',
  });
  assert.equal(createSummaryPdf.kind, 'file');
  assert.equal(createSummaryPdf.fileFormat, 'pdf');
});


