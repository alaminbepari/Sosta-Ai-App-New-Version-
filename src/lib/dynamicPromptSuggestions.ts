export type SuggestionCategory =
  | 'ecommerce'
  | 'ai-tech'
  | 'storytelling'
  | 'education'
  | 'cartoon'
  | 'islamic'
  | 'finance'
  | 'lifestyle'
  | 'product-photo'
  | 'cinematic'
  | 'bengali-art';

export interface DynamicMotionSuggestion {
  text: string;
  category: SuggestionCategory;
  badge: string;
}

export interface DynamicMediaSuggestion {
  mode: 'image' | 'video';
  text: string;
  category: SuggestionCategory;
  badge: string;
}

interface ActivityProfile {
  categoryCounts: Partial<Record<SuggestionCategory, number>>;
  recentPrompts: string[];
  bnCount: number;
  enCount: number;
  updatedAt: number;
}

const MOTION_ACTIVITY_KEY = 'sosta_motion_activity_v1';
const MEDIA_ACTIVITY_KEY = 'sosta_media_activity_v1';

const CATEGORY_KEYWORDS: Array<{ category: SuggestionCategory; pattern: RegExp }> = [
  {
    category: 'ecommerce',
    pattern:
      /shop|store|offer|discount|eid|sale|product|order|price|দোকান|অফার|ঈদ|ডিসকাউন্ট|পণ্য|দাম|কিনুন|সস্তা|প্যাকেজ/i,
  },
  {
    category: 'cartoon',
    pattern: /cartoon|2d|character|funny|kids|story|কার্টুন|গল্প|মজার|বাচ্চা|চরিত্র/i,
  },
  {
    category: 'islamic',
    pattern: /ramadan|eid|dua|hadith|quran|islamic|mosque|রমজান|দোয়া|ইসলামিক|মসজিদ|হাদিস/i,
  },
  {
    category: 'ai-tech',
    pattern: /ai|gpt|claude|automation|app|saas|code|tech|এআই|অটোমেশন|অ্যাপ|সফটওয়্যার|টেক/i,
  },
  {
    category: 'finance',
    pattern: /money|income|freelanc|business|saving|tk|taka|টাকা|আয়|ফ্রিল্যান্সিং|ব্যবসা|বাজেট/i,
  },
  {
    category: 'education',
    pattern: /learn|study|tips|hack|guide|how to|tutorial|শিখুন|টিপস|কীভাবে|পড়াশোনা|গাইড/i,
  },
  {
    category: 'product-photo',
    pattern: /headphones|watch|perfume|bottle|shoe|studio|minimalist|mockup|প্যাকেজিং|প্রোডাক্ট/i,
  },
  {
    category: 'cinematic',
    pattern: /drone|cinematic|neon|rain|tokyo|sunset|film|35mm|slow-motion|ড্রোন|সিনেম্যাটিক/i,
  },
  {
    category: 'bengali-art',
    pattern: /bengali|dhaka|tea stall|rickshaw|padma|village|বাংলা|ঢাকা|চা|গ্রাম|নদী|রিকশা/i,
  },
];

const MOTION_STORY_POOL: Array<{
  text: string;
  category: SuggestionCategory;
  lang: 'bn' | 'en';
}> = [
  {
    category: 'ecommerce',
    lang: 'bn',
    text: 'আমার অনলাইন দোকানের জন্য ঈদ অফারের একটা মজার ২ডি কার্টুন ভিডিও বানাও',
  },
  {
    category: 'ecommerce',
    lang: 'bn',
    text: 'মাত্র ১২০ টাকায় সেরা সার্ভিস—গ্রাহকের সমস্যা ও সমাধান নিয়ে একটা শর্টস প্রোমো বানাও',
  },
  {
    category: 'ai-tech',
    lang: 'bn',
    text: 'আধুনিক AI দিয়ে কীভাবে সময় বাঁচানো যায় তা নিয়ে একটা শর্টস অ্যানিমেশন বানাও',
  },
  {
    category: 'ai-tech',
    lang: 'bn',
    text: 'ছাত্র ও ফ্রিল্যান্সারদের জন্য সেরা ৩টি AI টিপস নিয়ে একটি দ্রুত গতির মোশন ভিডিও বানাও',
  },
  {
    category: 'cartoon',
    lang: 'bn',
    text: 'একজন অলস বন্ধু আর স্মার্ট AI রোবটের মজার কথোপকথন নিয়ে ২ডি কার্টুন গল্প বানাও',
  },
  {
    category: 'cartoon',
    lang: 'bn',
    text: 'দোকানদার ও ক্রেতার দারুণ বার্গেনিং নিয়ে ৩০ সেকেন্ডের একটি মজার অ্যানিমেটেড গল্প বানাও',
  },
  {
    category: 'storytelling',
    lang: 'bn',
    text: 'গ্রামের ছোট্ট উদ্যোক্তা কীভাবে অনলাইনে ব্যবসা বড় করল—অনুপ্রেরণামূলক গল্পের ভিডিও বানাও',
  },
  {
    category: 'storytelling',
    lang: 'bn',
    text: 'রাতের ঢাকার নিয়ন আলো আর স্বপ্নের পেছনে ছোটা এক তরুণের গল্প নিয়ে রিলস ভিডিও বানাও',
  },
  {
    category: 'finance',
    lang: 'bn',
    text: 'মাসে ৫ হাজার টাকা সেভিংস করে কীভাবে ১ বছরে বড় ফান্ড গড়া যায়—ইনফোগ্রাফিক ভিডিও বানাও',
  },
  {
    category: 'education',
    lang: 'bn',
    text: 'ইংরেজি বলার ভয় কাটানোর ৩টি সহজ অভ্যাস নিয়ে ডাইনামিক কাইনেটিক ভিডিও বানাও',
  },
  {
    category: 'islamic',
    lang: 'bn',
    text: 'সকালের ৩টি বরকতময় আমল ও মানসিক প্রশান্তি নিয়ে সুন্দর শান্ত মোশন ভিডিও বানাও',
  },
  {
    category: 'lifestyle',
    lang: 'bn',
    text: 'ফোন আসক্তি কমিয়ে সকালে ১ ঘণ্টা ফোকাসড থাকার ৫টি নিয়ম নিয়ে রিলস বানাও',
  },
  {
    category: 'ai-tech',
    lang: 'en',
    text: 'Create an energetic 2D cartoon promo explaining how smart automation saves 10 hours a week',
  },
  {
    category: 'ecommerce',
    lang: 'en',
    text: 'Make a punchy SaaS launch reel showing 3 before-and-after metrics with glowing charts',
  },
  {
    category: 'storytelling',
    lang: 'en',
    text: 'Create a 30-second inspiring story about a late-night coder building their first AI app',
  },
];

const MEDIA_PROMPT_POOL: Array<{
  mode: 'image' | 'video';
  text: string;
  category: SuggestionCategory;
}> = [
  {
    mode: 'image',
    category: 'product-photo',
    text: 'Minimalist studio product shot of luxury matte wireless headphones on dark slate with warm rim light',
  },
  {
    mode: 'video',
    category: 'cinematic',
    text: 'Cinematic slow-motion drone shot gliding over neon-lit rainy Tokyo streets at dusk, 35mm film look',
  },
  {
    mode: 'image',
    category: 'bengali-art',
    text: 'Modern Bengali tea stall at golden hour with warm sunlight, shallow depth of field, photorealistic',
  },
  {
    mode: 'image',
    category: 'product-photo',
    text: 'Luxury glass perfume bottle resting on wet volcanic rock with morning mist and golden sunbeams',
  },
  {
    mode: 'video',
    category: 'bengali-art',
    text: 'Peaceful wooden boat gliding across the misty Padma river at sunrise with golden reflections',
  },
  {
    mode: 'image',
    category: 'cartoon',
    text: 'Cute 3D Pixar-style Bengali shopkeeper mascot smiling with a glowing smartphone in a cozy shop',
  },
  {
    mode: 'video',
    category: 'product-photo',
    text: 'Sleek 360-degree studio turntable video of a matte black smartwatch with floating holographic UI',
  },
  {
    mode: 'image',
    category: 'ai-tech',
    text: 'Futuristic glassmorphism AI workspace desk overlooking a twilight skyline, ultra-clean 8k render',
  },
  {
    mode: 'image',
    category: 'ecommerce',
    text: 'Festive Eid gift box flat-lay with silk ribbons, warm lanterns, and crisp editorial lighting',
  },
  {
    mode: 'video',
    category: 'cinematic',
    text: 'Dynamic hyperlapse of clouds racing over green Sylhet tea gardens in morning sunlight',
  },
];

function detectCategory(prompt: string): SuggestionCategory {
  for (const item of CATEGORY_KEYWORDS) {
    if (item.pattern.test(prompt)) return item.category;
  }
  return 'storytelling';
}

function isBanglaText(text: string): boolean {
  return /[\u0980-\u09FF]/.test(text);
}

function readActivity(storageKey: string): ActivityProfile {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      return { categoryCounts: {}, recentPrompts: [], bnCount: 0, enCount: 0, updatedAt: 0 };
    }
    const parsed = JSON.parse(raw) as Partial<ActivityProfile>;
    return {
      categoryCounts: parsed.categoryCounts || {},
      recentPrompts: Array.isArray(parsed.recentPrompts) ? parsed.recentPrompts : [],
      bnCount: typeof parsed.bnCount === 'number' ? parsed.bnCount : 0,
      enCount: typeof parsed.enCount === 'number' ? parsed.enCount : 0,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return { categoryCounts: {}, recentPrompts: [], bnCount: 0, enCount: 0, updatedAt: 0 };
  }
}

function writeActivity(storageKey: string, profile: ActivityProfile): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

function recordActivity(storageKey: string, prompt: string): void {
  const clean = prompt.trim();
  if (!clean) return;
  const profile = readActivity(storageKey);
  const category = detectCategory(clean);
  profile.categoryCounts[category] = (profile.categoryCounts[category] || 0) + 1;
  profile.recentPrompts = [
    clean,
    ...profile.recentPrompts.filter((p) => p !== clean),
  ].slice(0, 12);
  if (isBanglaText(clean)) {
    profile.bnCount += 1;
  } else {
    profile.enCount += 1;
  }
  profile.updatedAt = Date.now();
  writeActivity(storageKey, profile);
}

export function recordMotionActivity(prompt: string): void {
  recordActivity(MOTION_ACTIVITY_KEY, prompt);
}

export function recordMediaActivity(prompt: string): void {
  recordActivity(MEDIA_ACTIVITY_KEY, prompt);
}

function topCategories(profile: ActivityProfile): SuggestionCategory[] {
  return (Object.entries(profile.categoryCounts) as Array<[SuggestionCategory, number]>)
    .sort((a, b) => b[1] - a[1])
    .map(([cat]) => cat);
}

export function getDynamicMotionSuggestions(
  sessionPrompts: string[] = [],
  seedOffset = 0
): DynamicMotionSuggestion[] {
  const profile = readActivity(MOTION_ACTIVITY_KEY);
  // Also fold in current/saved session prompts so existing users immediately get personalized suggestions
  for (const p of sessionPrompts.slice(0, 8)) {
    const cat = detectCategory(p);
    profile.categoryCounts[cat] = (profile.categoryCounts[cat] || 0) + 0.5;
    if (isBanglaText(p)) profile.bnCount += 0.5;
    else profile.enCount += 0.5;
  }

  const favCats = topCategories(profile);
  const hasActivity = favCats.length > 0;
  const recentSet = new Set(
    [...profile.recentPrompts, ...sessionPrompts].map((s) => s.trim().toLowerCase())
  );

  const unseen = MOTION_STORY_POOL.filter((item) => !recentSet.has(item.text.toLowerCase()));
  const pool = unseen.length >= 3 ? unseen : MOTION_STORY_POOL;

  const picked: DynamicMotionSuggestion[] = [];
  const usedTexts = new Set<string>();

  const pickOne = (
    candidates: typeof MOTION_STORY_POOL,
    badge: string,
    offset: number
  ): boolean => {
    const available = candidates.filter((c) => !usedTexts.has(c.text));
    if (available.length === 0) return false;
    const chosen = available[Math.abs(offset) % available.length];
    usedTexts.add(chosen.text);
    picked.push({ text: chosen.text, category: chosen.category, badge });
    return true;
  };

  // Slot 1: Based on user's top favorite category (if they have activity)
  if (hasActivity) {
    const favMatches = pool.filter((item) => favCats.includes(item.category));
    pickOne(favMatches, 'For You', seedOffset);
  }

  // Slot 2: Fresh story in preferred language
  const preferBn = profile.bnCount >= profile.enCount;
  const langMatches = pool.filter((item) => item.lang === (preferBn ? 'bn' : 'en'));
  pickOne(langMatches, hasActivity ? 'New Story' : 'Trending', seedOffset + 1);

  // Slot 3: Diverse category / English or alternate pick
  const altMatches = pool.filter((item) => !picked.some((p) => p.category === item.category));
  pickOne(altMatches.length > 0 ? altMatches : pool, 'Fresh Idea', seedOffset + 2);

  // Ensure always 3 items
  while (picked.length < 3 && picked.length < MOTION_STORY_POOL.length) {
    const ok = pickOne(MOTION_STORY_POOL, 'Idea', seedOffset + picked.length);
    if (!ok) break;
  }

  return picked;
}

export function getDynamicMediaSuggestions(
  recentPrompts: string[] = [],
  seedOffset = 0
): DynamicMediaSuggestion[] {
  const profile = readActivity(MEDIA_ACTIVITY_KEY);
  for (const p of recentPrompts.slice(0, 8)) {
    const cat = detectCategory(p);
    profile.categoryCounts[cat] = (profile.categoryCounts[cat] || 0) + 0.5;
  }

  const favCats = topCategories(profile);
  const hasActivity = favCats.length > 0;
  const recentSet = new Set(
    [...profile.recentPrompts, ...recentPrompts].map((s) => s.trim().toLowerCase())
  );

  const unseen = MEDIA_PROMPT_POOL.filter((item) => !recentSet.has(item.text.toLowerCase()));
  const pool = unseen.length >= 3 ? unseen : MEDIA_PROMPT_POOL;

  const picked: DynamicMediaSuggestion[] = [];
  const usedTexts = new Set<string>();

  const pickOne = (
    candidates: typeof MEDIA_PROMPT_POOL,
    badge: string,
    offset: number
  ): boolean => {
    const available = candidates.filter((c) => !usedTexts.has(c.text));
    if (available.length === 0) return false;
    const chosen = available[Math.abs(offset) % available.length];
    usedTexts.add(chosen.text);
    picked.push({
      mode: chosen.mode,
      text: chosen.text,
      category: chosen.category,
      badge,
    });
    return true;
  };

  if (hasActivity) {
    const favMatches = pool.filter((item) => favCats.includes(item.category));
    pickOne(favMatches, 'For You', seedOffset);
  }

  const videoCandidates = pool.filter((item) => item.mode === 'video');
  pickOne(videoCandidates.length > 0 ? videoCandidates : pool, 'Video Idea', seedOffset + 1);

  const imageCandidates = pool.filter((item) => item.mode === 'image');
  pickOne(imageCandidates.length > 0 ? imageCandidates : pool, 'Image Idea', seedOffset + 2);

  while (picked.length < 3 && picked.length < MEDIA_PROMPT_POOL.length) {
    const ok = pickOne(MEDIA_PROMPT_POOL, 'Idea', seedOffset + picked.length);
    if (!ok) break;
  }

  return picked;
}
