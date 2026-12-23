import type { ImageAspectRatio, WorkspaceMode } from './types';
import type { FileStudioFormat, FileStudioImageStyle } from './fileStudio';

export type UnifiedCapabilityMode = 'auto' | 'coding' | 'image' | 'video';
export type UnifiedTurnIntentKind = 'chat' | 'coding' | 'image' | 'video' | 'file';

export interface UnifiedTurnIntent {
  kind: UnifiedTurnIntentKind;
  imageAspectRatio: ImageAspectRatio;
  imageStyle?: FileStudioImageStyle;
  videoAspectRatio: '16:9' | '9:16';
  videoDuration: '5s' | '8s' | '10s' | '15s';
  fileFormat?: FileStudioFormat;
  secondaryFileFormats?: Array<Exclude<FileStudioFormat, 'image' | 'svg'>>;
}

const CODE_BUILD_NOUN_RE =
  /(?:\b(?:app|web\s*app|webapp|website|site|webpage|landing\s*page|dashboard|widget|component|calculator|tracker|portfolio|game|navbar|sidebar|modal|form|login\s*page|admin\s*panel|kanban|todo|timer|pomodoro|chart|table|card|button|layout|software|platform|portal|next\.?js|react|typescript|javascript|html|css|tailwind|(?:python|bash|shell|powershell|sql|node|js|ts|automation)\s+script|api|ui)\b|অ্যাপ|ওয়েবসাইট|ওয়েবসাইট|সফটওয়্যার|সফটওয়্যার|ড্যাশবোর্ড)/i;

const CODE_ACTION_RE =
  /(?:\b(?:build|create|make|design|develop|generate|write|fix|edit|update|change|add|refactor|improve|convert|implement|banau|banao|baniye\s*(?:dao|dau|de|den)|likhe\s*(?:dao|dau|de|den)|kore\s*(?:dao|dau|de|den)|toiri\s*kor|tairi\s*kor)\b|বানাও|বানিয়ে\s*দাও|বানিয়ে\s*দাও|তৈরি\s*কর|লিখে\s*দাও|ঠিক\s*কর)/i;

const VIDEO_TARGET_RE =
  /(?:\b(?:video|videos|clip|reel|animation|animated\s+video|short\s+film|motion\s+video|cinematic\s+video|text[\s-]to[\s-]video)\b|ভিডিও)/i;

const IMAGE_TARGET_RE =
  /(?:\b(?:image|images|picture|pic|photo|photograph|illustration|artwork|painting|drawing|sketch|poster|postar|thumbnail|thambnail|thumb|banner|banar|flyer|brochure|cover\s*(?:photo|image|art)?|infographic|wallpaper|avatar|portrait|logo|icon|chobi|chhobi)\b|ছবি|ইমেজ|লোগো|পোস্টার|থাম্বনেইল|থাম্বনেল|ব্যানার|ইনফোগ্রাফিক)/i;

const MEDIA_ACTION_RE =
  /(?:\b(?:generate|create|make|draw|paint|render|sketch|design|produce|prepare|show\s+me|turn\s+into|give\s+me|banau|banao|baniye|ako|kore\s*dau|kore\s*dao|kore\s*de|kore\s*den|toiri|tairi|chai|lagbe|dorkar|dao|dau)\b|বানাও|বানিয়ে|বানিয়ে|আঁকো|আঁক|এঁকে|তৈরি|করে\s*দাও|দাও|দিন|চাই|লাগবে|দরকার)/i;

const FILE_ACTION_RE =
  /(?:\b(?:generate|create|make|prepare|write|draft|compose|export|convert|build|design|give\s+me|send\s+me|download|save\s+as|need|want|banau|banao|banai|baniye|banie|likhe|kore\s*(?:dau|dao|de|den)|koro|kor|toiri|tairi|(?:form[ae]t|file)\s+(?:a|e|te)|chai|lagbe|dorkar|dao|dau|din)\b|বানাও|বানিয়ে|বানিয়ে|করে\s*দাও|লিখে\s*দাও|তৈরি|ফরম্যাটে|ফাইলে|দাও|দিন|চাই|লাগবে|দরকার)/i;

const EXISTING_FILE_ANALYSIS_RE =
  /(?:\b(?:summariz(?:e|ing)|summaris(?:e|ing)|summary\s+of|analyz(?:e|ing)|analys(?:e|ing)|analysis\s+of|review(?:ing)?|inspect(?:ing)?|read(?:ing)?|extract(?:ing)?|explain(?:ing)?|translat(?:e|ing)|proofread(?:ing)?|check(?:ing)?|debug(?:ging)?|fix(?:ing)?|pars(?:e|ing)|answer(?:\s+questions?)?\s+(?:from|about|on)|find\s+(?:in|errors?)|any\s+errors?|search\s+in|what\s+does|tell\s+me\s+(?:about|what))\b|সারাংশ|ব্যাখ্যা|পড়ে\s*(?:দাও|বলো|শোনাও)|অনুবাদ|বিশ্লেষণ)/i;

const EXPLICIT_FILE_EXPORT_RE =
  /(?:\b(?:generate|create|make|prepare|draft|export|convert|build|download|save\s+as|banau|banao|banai|baniye|banie|kore\s*(?:dau|dao|de|den)|toiri|tairi)\b|বানাও|বানিয়ে|বানিয়ে|করে\s*দাও|তৈরি)/i;

const NON_GENERATION_QUESTION_RE =
  /^\s*(?:what\s+is|what\s+are|what\s+does|explain|how\s+does|how\s+do|how\s+to|why\s+|tell\s+me\s+about|compare|difference\s+between|search\s+|define\s+|who\s+is|when\s+did|kivabe|ki\s+vabe|কিভাবে|কীভাবে|কেন\s+)/i;

// Detects capability / conversational questions like "Tmi ki code korte pari?", "Can you code?",
// "তুমি কি কোড করতে পারো?", "Kya tum website bana sakte ho?" so they stay in regular chat.
const CAPABILITY_QUESTION_RE =
  /(?:^\s*(?:tmi|tumi|apni|tui|vai|bhai|bro|ai|sosta\s*ai)?\s*(?:ki|kya)\b.*\b(?:paro|pari|paren|parbe|parba|parben|jano|janen|sakte\s*ho|sakti\s*ho|sakta\s*hai)\b|^\s*(?:তুমি|আপনি|তুই)\s+কি(?:\s|$).*(?:পারো|পারেন|পারি|জানো|জানেন|করতে\s*পার)|^\s*(?:can|could|do|are)\s+(?:you|u)\s+(?:actually\s+|really\s+)?(?:able\s+to\s+)?(?:code|program|write\s+code|do\s+coding|build\s+(?:apps?|websites?|software|code|projects?)|make\s+(?:apps?|websites?|software|code|projects?|pdfs?|files?|docs?|word\s+files?|excel|images?|posters?|thumbnails?)|create\s+(?:apps?|websites?|software|code|projects?|pdfs?|files?|docs?|word\s+files?|excel|images?|posters?|thumbnails?)|generate\s+(?:images?|videos?|code|pdfs?|files?)|help\s+(?:me\s+)?with\s+coding|debug|develop)\s*\??\s*$)/i;

// Heavy / complex project indicators that genuinely benefit from the 3-AI Trio pipeline.
const HEAVY_PROJECT_NOUN_RE =
  /(?:\b(?:full[\s-]?(?:stack|featured|scale|working|blown)?\s*(?:app|web\s*app|webapp|website|software|platform|system|project|site)|software|saas|e-?commerce|online\s+store|marketplace|dashboard|admin\s+panel|crm|erp|pos|lms|cms|hms|booking\s+(?:app|system|platform|website)|management\s+system|social\s+(?:media|network)|chat\s+app|streaming\s+(?:app|platform)|banking\s+app|fintech|analytics\s+(?:platform|dashboard)|project\s+management|multi[\s-]?page|complete\s+(?:app|website|system|platform|game|software)|enterprise|portal|clone|inventory|hospital|school|restaurant|hotel|real\s+estate|delivery|ride[\s-]?sharing|learning\s+platform|expense\s+tracker\s+app|portfolio\s+website|landing\s+page)\b|সফটওয়্যার|সফটওয়্যার|ই-কমার্স|ম্যানেজমেন্ট\s*সিস্টেম|পূর্ণাঙ্গ|বড়\s*(?:অ্যাপ|ওয়েবসাইট|সফটওয়্যার|প্রজেক্ট)|ড্যাশবোর্ড|\bboro\s*(?:app|website|software|project)\b|\bfull\s*(?:website|app|software|project)\b)/i;

// Lightweight single-snippet or quick-fix prompts that should stay on the fast single built-in agent.
const SMALL_CODING_TASK_RE =
  /(?:\b(?:function|snippet|regex|regular\s+expression|one[\s-]?liner|example\s+of|syntax\s+error|typo|console\.log|sort\s+(?:an?\s+)?array|fibonacci|palindrome|factorial|sql\s+query|css\s+(?:snippet|trick|class)|change\s+(?:the\s+)?(?:color|text|title|font|padding|margin|size)|rename\s+|fix\s+(?:this|the)\s+(?:bug|error|typo|padding|margin|alignment))\b)/i;

const FILE_FORMAT_PATTERNS: Array<{ format: FileStudioFormat; regex: RegExp }> = [
  { format: 'pdf', regex: /(?:\bpdf\b|\.\s*pdf\b|পিডিএফ)/i },
  {
    format: 'docx',
    regex: /(?:\b(?:docx|ms\s*word|word(?:\s+(?:file|doc|document|form[ae]t|a|e|te))?|(?:a|an|in|into|as|to)\s+doc\b|\bdoc\s+(?:file|form[ae]t|a|e|te)\b|\.docx?)\b|ওয়ার্ড(?:\s*(?:ফাইল|ডক|ফরম্যাট))?|ওয়ার্ড(?:\s*(?:ফাইল|ডক|ফরম্যাট))?|ডক\s*ফাইল)/i,
  },
  {
    format: 'xlsx',
    regex: /(?:\b(?:xlsx|xlxs|xls|xl|excel(?:\s+(?:file|sheet|spreadsheet|form[ae]t|a|e|te))?|spreadsheet(?:\s+(?:file|form[ae]t))?)\b|এক্সেল(?:\s*(?:ফাইল|শিট|ফরম্যাট))?)/i,
  },
  {
    format: 'pptx',
    regex: /(?:\b(?:pptx|ppt|power\s*point|powerpoint|presentation\s+(?:file|slides?|deck)|slide\s*deck)\b|পাওয়ার\s*পয়েন্ট|পাওয়ার\s*পয়েন্ট|প্রেজেন্টেশন\s*ফাইল)/i,
  },
  {
    format: 'xml',
    regex: /(?:\bxml\b|\.\s*xml\b)/i,
  },
  {
    format: 'csv',
    regex: /(?:\bcsv\s*(?:file|format|sheet|data|export)?\b|\.\s*csv\b)/i,
  },
  {
    format: 'json',
    regex: /(?:\bjson\s+(?:file|format|export|dataset)\b|\.\s*json\b)/i,
  },
  {
    format: 'md',
    regex: /(?:\b(?:markdown|\.md)\s+(?:file|document|format)\b)/i,
  },
  {
    format: 'txt',
    regex: /(?:\b(?:\.txt|text\s+file|plain\s*text\s+file|notepad\s+file)\b)/i,
  },
  {
    format: 'svg',
    regex: /(?:\bsvg\s+(?:file|vector|format|download)\b|\.\s*svg\b)/i,
  },
  {
    format: 'html',
    regex: /(?:\b(?:download|export|save)\b.*\bhtml\s+file\b|\b\.html\s+file\b)/i,
  },
];

function detectRequestedFileFormats(prompt: string): FileStudioFormat[] {
  const matches: Array<{ format: FileStudioFormat; index: number }> = [];
  for (const { format, regex } of FILE_FORMAT_PATTERNS) {
    const m = regex.exec(prompt);
    if (m) {
      matches.push({ format, index: m.index });
    }
  }
  matches.sort((a, b) => a.index - b.index);
  return matches.map((m) => m.format);
}

function extractVideoDuration(prompt: string): '5s' | '8s' | '10s' | '15s' {
  if (/\b15\s*(?:s|sec|secs|second|seconds)\b/i.test(prompt)) return '15s';
  if (/\b10\s*(?:s|sec|secs|second|seconds)\b/i.test(prompt)) return '10s';
  if (/\b8\s*(?:s|sec|secs|second|seconds)\b/i.test(prompt)) return '8s';
  return '5s';
}

function extractImageAspectRatio(prompt: string): ImageAspectRatio {
  if (
    /\b16\s*:\s*9\b|\bwidescreen\b|\blandscape\b|\bbanner\b|\bbanar\b|\b(?:youtube\s+)?(?:thumbnail|thambnail|thumb)\b|থাম্বনেইল|থাম্বনেল|ব্যানার/i.test(
      prompt
    )
  ) {
    return '16:9';
  }
  if (/\b9\s*:\s*16\b|\bvertical\b|\bstory\b|\breels?\b|\bshorts?\b|\bwallpaper\b/i.test(prompt)) {
    return '9:16';
  }
  if (/\b4\s*:\s*3\b/i.test(prompt)) return '4:3';
  if (/\b3\s*:\s*4\b|\bportrait\b|\bposter\b|\bpostar\b|\bflyer\b|পোস্টার/i.test(prompt)) {
    return '3:4';
  }
  return '1:1';
}

function extractImageStyle(prompt: string): FileStudioImageStyle {
  if (/\b(?:logo|brand\s*mark|emblem|icon)\b|লোগো/i.test(prompt)) return 'logo';
  if (/\b(?:infographic|timeline\s*graphic|comparison\s*graphic|data\s*poster)\b|ইনফোগ্রাফিক/i.test(prompt)) {
    return 'infographic';
  }
  if (
    /\b(?:thumbnail|thambnail|thumb|poster|postar|banner|banar|flyer|brochure|cover|ad\s*creative|offer)\b|পোস্টার|থাম্বনেইল|থাম্বনেল|ব্যানার/i.test(
      prompt
    )
  ) {
    return 'poster';
  }
  if (/\b(?:illustration|cartoon|anime|sketch|drawing|painting|vector\s*art|watercolor)\b|আঁকো|এঁকে/i.test(prompt)) {
    return 'illustration';
  }
  if (/\b(?:realistic|photorealistic|photo|photograph|dslr|cinematic|portrait|real\s+life)\b/i.test(prompt)) {
    return 'photo';
  }
  return 'auto';
}

export function isCapabilityOrInfoQuestion(prompt: string): boolean {
  const trimmed = (prompt || '').trim();
  if (!trimmed) return false;
  return CAPABILITY_QUESTION_RE.test(trimmed) || NON_GENERATION_QUESTION_RE.test(trimmed);
}

/**
 * Determines whether a coding prompt represents a heavy, multi-part software/website/full-app
 * build that warrants activating the 3-AI Trio Agent instead of the lightweight built-in single agent.
 */
export function isHeavyProjectBuildPrompt(params: {
  prompt: string;
  mode: WorkspaceMode;
  hasExistingCodingArtifacts?: boolean;
}): boolean {
  const prompt = (params.prompt || '').trim();
  if (!prompt) return false;

  // Never trigger Trio on capability or informational questions
  if (isCapabilityOrInfoQuestion(prompt)) {
    return false;
  }

  const hasHeavyNoun = HEAVY_PROJECT_NOUN_RE.test(prompt);
  const hasSmallTaskOnly = SMALL_CODING_TASK_RE.test(prompt) && !hasHeavyNoun;
  if (hasSmallTaskOnly) {
    return false;
  }

  // Short incremental edits on an already-generated app should stay fast on the built-in single agent
  if (params.hasExistingCodingArtifacts && prompt.length < 150 && !hasHeavyNoun) {
    return false;
  }

  const hasBuildVerb = CODE_ACTION_RE.test(prompt);
  const hasCodeNoun = CODE_BUILD_NOUN_RE.test(prompt);

  // Explicit heavy software/website/platform/dashboard/full-app build
  if (hasHeavyNoun && (hasBuildVerb || params.mode === 'coding' || prompt.length >= 45)) {
    return true;
  }

  // Detailed multi-requirement project specification (e.g. multiple modules/features requested)
  const featureSeparators = (prompt.match(/(?:,| and | with | plus |\n|•|- )/gi) || []).length;
  if (hasBuildVerb && hasCodeNoun && (prompt.length >= 140 || featureSeparators >= 3)) {
    return true;
  }

  return false;
}

/**
 * Classifies what a single unified Chat message is asking for (interactive coding/Canvas app,
 * background file generation [PDF/DOCX/XLSX/PPTX/XML/etc.], inline AI image/poster/thumbnail,
 * inline AI video generation, or general/web chat), so users can access every capability directly
 * from the default Chat interface without switching menus.
 */
export function detectUnifiedChatIntent(params: {
  prompt: string;
  mode: WorkspaceMode;
  capabilityOverride?: UnifiedCapabilityMode;
  hasExistingCodingArtifacts?: boolean;
}): UnifiedTurnIntent {
  const prompt = (params.prompt || '').trim();
  const imageAspectRatio = extractImageAspectRatio(prompt);
  const imageStyle = extractImageStyle(prompt);
  const videoAspectRatio: '16:9' | '9:16' = /\b9\s*:\s*16\b|\bvertical\b|\breels?\b|\bshorts?\b|\bportrait\b/i.test(
    prompt
  )
    ? '9:16'
    : '16:9';
  const videoDuration = extractVideoDuration(prompt);

  if (params.mode === 'coding') {
    return { kind: 'coding', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
  }

  if (params.mode !== 'chat') {
    return { kind: 'chat', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
  }

  if (params.capabilityOverride && params.capabilityOverride !== 'auto') {
    return {
      kind: params.capabilityOverride,
      imageAspectRatio,
      imageStyle,
      videoAspectRatio,
      videoDuration,
    };
  }

  // Capability questions ("Tmi ki code korte paro?", "Can you code?") and factual questions
  // ("What is React?", "Explain closures") ALWAYS stay in standard chat mode.
  if (CAPABILITY_QUESTION_RE.test(prompt)) {
    return { kind: 'chat', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
  }

  const hasCodeBuildNoun = CODE_BUILD_NOUN_RE.test(prompt);
  const hasCodeAction = CODE_ACTION_RE.test(prompt);
  const hasVideoTarget = VIDEO_TARGET_RE.test(prompt);
  const hasImageTarget = IMAGE_TARGET_RE.test(prompt);
  const hasMediaAction = MEDIA_ACTION_RE.test(prompt);
  const hasFileAction = FILE_ACTION_RE.test(prompt);
  const requestedFileFormats = detectRequestedFileFormats(prompt);
  const isPureInformationalQuestion = NON_GENERATION_QUESTION_RE.test(prompt);

  if (isPureInformationalQuestion && !hasCodeAction && !hasFileAction) {
    return { kind: 'chat', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
  }

  // Background document/file generation (PDF, Word/DOCX, Excel/XLSX, PowerPoint/PPTX, XML, CSV, etc.)
  // Skip only if user is explicitly asking to build a file-tool/converter/viewer web app
  const isBuildingSoftwareAboutFiles =
    /\b(?:(?:pdf|word|docx|excel|xlsx|xl|csv|json|xml|markdown|html)\s+(?:converter|viewer|editor|reader|parser|generator)\s+(?:app|web\s*app|webapp|website|tool|component)|(?:react|next\.?js)\s+(?:pdf|word|excel|csv)\s+(?:app|component|viewer|editor))\b/i.test(
      prompt
    );
  const isAnalyzingExistingFile =
    EXISTING_FILE_ANALYSIS_RE.test(prompt) && !EXPLICIT_FILE_EXPORT_RE.test(prompt);
  if (
    !isPureInformationalQuestion &&
    requestedFileFormats.length > 0 &&
    !isBuildingSoftwareAboutFiles &&
    !isAnalyzingExistingFile &&
    hasFileAction
  ) {
    const [primaryFormat, ...restFormats] = requestedFileFormats;
    const secondary = restFormats.filter(
      (f): f is Exclude<FileStudioFormat, 'image' | 'svg'> => f !== 'image' && f !== 'svg'
    );
    return {
      kind: 'file',
      fileFormat: primaryFormat,
      secondaryFileFormats: secondary.length > 0 ? secondary : undefined,
      imageAspectRatio,
      imageStyle,
      videoAspectRatio,
      videoDuration,
    };
  }

  // Explicit code/app builds win if user asks to build a video player app / image gallery website
  if (
    hasCodeBuildNoun &&
    hasCodeAction &&
    !/\b(logo|poster|postar|photo|picture|portrait|thumbnail|thambnail|banner|banar|flyer|infographic|video\s+of|clip\s+of)\b|পোস্টার|থাম্বনেইল|থাম্বনেল|ব্যানার|লোগো/i.test(
      prompt
    )
  ) {
    return { kind: 'coding', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
  }

  // Note: "video er jonno thumbnail banau" mentions "video" as context for a thumbnail!
  // Let thumbnail/poster/banner image intent win over video when both appear.
  const isThumbnailOrPosterForVideo =
    /\b(?:thumbnail|thambnail|thumb|poster|postar|banner|banar|cover)\b|থাম্বনেইল|থাম্বনেল|পোস্টার|ব্যানার/i.test(
      prompt
    );

  if (!isPureInformationalQuestion && hasVideoTarget && hasMediaAction && !isThumbnailOrPosterForVideo) {
    return { kind: 'video', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
  }

  if (
    !isPureInformationalQuestion &&
    hasImageTarget &&
    hasMediaAction &&
    (!hasCodeBuildNoun || isThumbnailOrPosterForVideo)
  ) {
    return { kind: 'image', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
  }

  // Follow-ups in an active coding conversation (e.g. "make the button green" / "fix this error") stay in coding
  if (params.hasExistingCodingArtifacts && !hasImageTarget && !hasVideoTarget && requestedFileFormats.length === 0) {
    if (
      hasCodeBuildNoun ||
      hasCodeAction ||
      /\b(color|dark\s*mode|mobile|responsive|footer|header|error|bug|preview)\b/i.test(prompt)
    ) {
      return { kind: 'coding', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
    }
  }

  return { kind: 'chat', imageAspectRatio, imageStyle, videoAspectRatio, videoDuration };
}
