import type {
  FacetalkBgmMood,
  FacetalkCharacterRole,
  FacetalkEnvironmentType,
  FacetalkPropType,
  FacetalkSceneItem,
  FacetalkSceneProp,
  FacetalkThreeShape,
  FacetalkVideoType,
} from '../shared/facetalk';

export interface McpToolCallTrace {
  tool: string;
  source: 'built-in-mcp' | 'external-mcp';
  summary: string;
}

export type TopicDomain =
  | 'ai-tech'
  | 'business-promo'
  | 'education'
  | 'finance-stats'
  | 'transport-journey'
  | 'village-story'
  | 'general-explainer';

export interface StoryEntityBlueprint {
  domain: TopicDomain;
  detectedVehicles: FacetalkPropType[];
  detectedProps: FacetalkPropType[];
  suggestedEnvironment: FacetalkEnvironmentType;
  suggestedCast: FacetalkCharacterRole[];
  sceneEntityHints: Array<{
    phrase: string;
    environment: FacetalkEnvironmentType;
    heroProp?: FacetalkSceneProp;
    secondaryProp?: FacetalkSceneProp;
  }>;
}

export function mcpClassifyTopicDomain(text: string): TopicDomain {
  const t = (text || '').toLowerCase();
  if (/\bai\b|artificial intelligence|machine learning|chatgpt|claude|gemini|software|app|coding|automation|tech|robot|এআই|সফটওয়্যার|অটোমেশন|অ্যাপ|রোবট/i.test(t)) {
    return 'ai-tech';
  }
  if (/রিকশা|ভ্যান|বাইক|গাড়ি|নৌকা|বাস|rickshaw|van|motorbike|bicycle|boat|journey|যাত্রা/i.test(t)) {
    return 'transport-journey';
  }
  if (/অফার|ছাড়|সেল|দোকান|ব্যবসা|offer|sale|discount|shop|store|ecommerce|marketing/i.test(t)) {
    return 'business-promo';
  }
  if (/স্কুল|কলেজ|পড়াশোনা|বই|শিক্ষা|student|teacher|school|study|exam|learning/i.test(t)) {
    return 'education';
  }
  if (/টাকা|বিনিয়োগ|আয়|লাভ|অর্থনীতি|finance|invest|money|profit|economy|percent|%/i.test(t)) {
    return 'finance-stats';
  }
  if (/গ্রাম|কৃষক|চাচা|দাদা|গল্প|village|farmer|story/i.test(t)) {
    return 'village-story';
  }
  return 'general-explainer';
}

const VEHICLE_KEYWORDS: Array<{ pattern: RegExp; prop: FacetalkPropType; env: FacetalkEnvironmentType; label: string }> = [
  { pattern: /রিকশা|rickshaw|riksha|রিক্সা/i, prop: 'rickshaw', env: 'city-street', label: 'Rickshaw' },
  { pattern: /ভ্যান|van|ভ্যানগাড়ি/i, prop: 'van', env: 'market-bazaar', label: 'Van' },
  { pattern: /বাইক|মোটরসাইকেল|motorcycle|motorbike|\bbike\b/i, prop: 'bike', env: 'city-street', label: 'Motorbike' },
  { pattern: /সাইকেল|bicycle|cycle/i, prop: 'bicycle', env: 'village-morning', label: 'Bicycle' },
  { pattern: /গাড়ি|কার|\bcar\b|taxi|ট্যাক্সি/i, prop: 'car', env: 'city-street', label: 'Car' },
  { pattern: /বাস|\bbus\b/i, prop: 'bus', env: 'city-street', label: 'Bus' },
  { pattern: /নৌকা|boat|নদী|river/i, prop: 'boat', env: 'village-morning', label: 'Boat' },
  { pattern: /দোকান|বাজার|market|shop|stall|ব্যবসা/i, prop: 'market-stall', env: 'market-bazaar', label: 'Market Stall' },
];

const OBJECT_KEYWORDS: Array<{ pattern: RegExp; prop: FacetalkPropType; env?: FacetalkEnvironmentType }> = [
  { pattern: /ল্যাপটপ|laptop|computer|কম্পিউটার|code|কোড/i, prop: 'laptop', env: 'office-studio' },
  { pattern: /বই|পড়া|book|study|স্কুল|school|ক্লাস/i, prop: 'book', env: 'classroom' },
  { pattern: /টাকা|পয়সা|money|income|আয়|লাভ|profit/i, prop: 'money-bag' },
  { pattern: /ফোন|phone|mobile|মোবাইল|app/i, prop: 'phone' },
  { pattern: /চা|কফি|coffee|tea/i, prop: 'coffee-cup' },
  { pattern: /রকেট|rocket|space|মহাশূন্য/i, prop: 'rocket', env: 'space-cosmos' },
  { pattern: /বাড়ি|ঘর|house|home|গ্রাম|village/i, prop: 'house', env: 'village-morning' },
  { pattern: /সময়|ঘড়ি|clock|morning|ভোর|সকাল/i, prop: 'clock', env: 'village-morning' },
  { pattern: /পুরস্কার|জয়|trophy|win|সফল|success/i, prop: 'trophy' },
  { pattern: /আইডিয়া|idea|lightbulb|বুদ্ধি/i, prop: 'lightbulb' },
  { pattern: /উপহার|gift|অফার|offer|ঈদ/i, prop: 'gift-box' },
  { pattern: /ক্যামেরা|camera|video|ভিডিও/i, prop: 'camera' },
];

/**
 * Calls an external MCP server via JSON-RPC 2.0 `tools/call` if MOTION_MCP_ENDPOINT is configured in .env.
 */
export async function callExternalMcpIfConfigured(
  toolName: string,
  args: Record<string, unknown>
): Promise<{ ok: boolean; result?: unknown }> {
  const endpoint = (process.env.MOTION_MCP_ENDPOINT || '').trim();
  if (!endpoint) return { ok: false };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (process.env.MOTION_MCP_TOKEN) {
        headers.Authorization = `Bearer ${process.env.MOTION_MCP_TOKEN}`;
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `mcp-${Date.now()}`,
          method: 'tools/call',
          params: { name: toolName, arguments: args },
        }),
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false };
      const data = (await res.json()) as { result?: unknown };
      return { ok: Boolean(data.result), result: data.result };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { ok: false };
  }
}

/**
 * Built-in MCP Tool: Extracts practical story entities (vehicles, props, environments, characters)
 * from Bangla & English narration scripts so visuals match the story 1:1.
 */
export function mcpExtractStoryEntities(script: string, phrases: string[]): StoryEntityBlueprint {
  const full = `${script}`;
  const domain = mcpClassifyTopicDomain(full);
  const detectedVehicles: FacetalkPropType[] = [];
  const detectedProps: FacetalkPropType[] = [];

  const domainDefaultEnv: Record<TopicDomain, FacetalkEnvironmentType> = {
    'ai-tech': 'cyber-lab',
    'business-promo': 'office-studio',
    education: 'classroom',
    'finance-stats': 'office-studio',
    'transport-journey': 'city-street',
    'village-story': 'village-morning',
    'general-explainer': 'office-studio',
  };
  let suggestedEnvironment: FacetalkEnvironmentType = domainDefaultEnv[domain];

  // Only detect vehicles if topic is transport/village/general — never inject cars into AI/tech/education!
  if (domain === 'transport-journey' || domain === 'village-story' || domain === 'general-explainer') {
    for (const vk of VEHICLE_KEYWORDS) {
      if (vk.pattern.test(full)) {
        if (!detectedVehicles.includes(vk.prop)) detectedVehicles.push(vk.prop);
        suggestedEnvironment = vk.env;
      }
    }
  }

  for (const ok of OBJECT_KEYWORDS) {
    // Skip domestic house prop for AI/tech unless explicitly a smart-home topic
    if (domain === 'ai-tech' && ok.prop === 'house' && !/smart home|স্মার্ট হোম/i.test(full)) {
      continue;
    }
    if (ok.pattern.test(full)) {
      if (!detectedProps.includes(ok.prop)) detectedProps.push(ok.prop);
      if (ok.env && detectedVehicles.length === 0 && domain !== 'ai-tech') {
        suggestedEnvironment = ok.env;
      }
    }
  }

  if (domain === 'ai-tech' && detectedProps.length === 0) {
    detectedProps.push('laptop', 'lightbulb', 'rocket');
  }

  if (/রাত|night|চাঁদ|তারকা/i.test(full) && domain !== 'ai-tech') suggestedEnvironment = 'night-sky';
  else if (/বন|জঙ্গল|forest|গাছ/i.test(full) && domain !== 'ai-tech') suggestedEnvironment = 'forest-trail';

  const suggestedCast: FacetalkCharacterRole[] = [];
  if (domain === 'ai-tech') {
    suggestedCast.push('robot', 'founder');
  } else {
    if (/করিম|চাচা|দাদা|বাবা|elder|old|বাবু/i.test(full)) suggestedCast.push('elder');
    if (/ছেলে|রহিম|boy|যুবক|তরুণ|রিকশাওয়ালা|driver/i.test(full)) suggestedCast.push('boy');
    if (/মেয়ে|girl|বোন|মা/i.test(full)) suggestedCast.push('girl');
    if (/শিক্ষক|teacher|স্যার/i.test(full)) suggestedCast.push('teacher');
    if (/দোকানদার|merchant|ব্যবসায়ী/i.test(full)) suggestedCast.push('merchant');
    if (/রোবট|robot/i.test(full)) suggestedCast.push('robot');
    if (suggestedCast.length === 0) {
      suggestedCast.push(domain === 'business-promo' ? 'founder' : 'boy', 'girl');
    }
  }

  const sceneEntityHints = phrases.map((phrase, idx) => {
    let env: FacetalkEnvironmentType = suggestedEnvironment;
    let heroProp: FacetalkSceneProp | undefined;
    let secondaryProp: FacetalkSceneProp | undefined;

    if (domain === 'transport-journey' || domain === 'village-story') {
      for (const vk of VEHICLE_KEYWORDS) {
        if (vk.pattern.test(phrase)) {
          env = vk.env;
          heroProp = {
            type: vk.prop,
            position: idx % 2 === 0 ? 'right' : 'left',
            motion: idx % 2 === 0 ? 'drive-right' : 'drive-left',
            size: 'hero',
          };
          break;
        }
      }
      if (!heroProp && detectedVehicles.length > 0 && idx % 2 === 0) {
        const vType = detectedVehicles[idx % detectedVehicles.length];
        heroProp = {
          type: vType,
          position: idx % 4 === 0 ? 'right' : 'left',
          motion: idx % 4 === 0 ? 'drive-right' : 'drive-left',
          size: 'hero',
        };
      }
    }

    for (const ok of OBJECT_KEYWORDS) {
      if (domain === 'ai-tech' && (ok.prop === 'house' || ok.prop === 'coffee-cup')) continue;
      if (ok.pattern.test(phrase)) {
        if (ok.env && domain !== 'ai-tech') env = ok.env;
        secondaryProp = {
          type: ok.prop,
          position: heroProp?.position === 'right' ? 'top-left' : 'top-right',
          motion: 'float',
          size: 'normal',
        };
        break;
      }
    }

    if (domain === 'ai-tech' && !secondaryProp) {
      const techProps: FacetalkPropType[] = ['laptop', 'rocket', 'lightbulb', 'phone'];
      secondaryProp = {
        type: techProps[idx % techProps.length],
        position: idx % 2 === 0 ? 'top-right' : 'top-left',
        motion: 'float',
        size: 'normal',
      };
    }

    return { phrase, environment: env, heroProp, secondaryProp };
  });

  return {
    domain,
    detectedVehicles,
    detectedProps,
    suggestedEnvironment,
    suggestedCast,
    sceneEntityHints,
  };
}

export function mcpSelect3DSubject(
  phrase: string,
  fullScript: string,
  idx: number,
  total: number
): FacetalkThreeShape {
  const p = `${phrase} ${fullScript}`.toLowerCase();
  if (/workflow|step|process|pipeline|automation|system|কাজ করে|ধাপ|প্রসেস|সিস্টেম|অটোমেশন/i.test(phrase)) {
    return 'workflow-pipeline';
  }
  if (/dashboard|ui|website|platform|tool|software|ড্যাশবোর্ড|ওয়েবসাইট|টুল|সফটওয়্যার/i.test(phrase)) {
    return '3d-ui-showcase';
  }
  if (/দ্রুত|সহজ|rocket|launch|fast|speed|growth|বড়|এগিয়ে|উন্নতি|future/i.test(phrase)) {
    return 'rocket';
  }
  if (/ফোন|মোবাইল|app|phone|mobile|social|reels|shorts|অ্যাপ/i.test(phrase)) {
    return 'smartphone';
  }
  if (/বিশ্ব|পৃথিবী|বাংলাদেশ|দেশ|world|global|earth|country|travel|nature/i.test(phrase)) {
    return 'globe';
  }
  if (/সাফল্য|জয়|পুরস্কার|trophy|win|best|top|number 1|সেরা/i.test(phrase)) {
    return 'trophy';
  }
  if (/ডাটা|হিসাব|টাকা|chart|data|stats|percent|%|আয়|লাভ|growth/i.test(phrase)) {
    return 'data-pillars';
  }
  if (/ai|robot|tech|code|smart|এআই|স্মার্ট/i.test(phrase)) {
    return idx % 2 === 0 ? 'workflow-pipeline' : '3d-ui-showcase';
  }
  if (idx === 0) return '3d-character';
  if (idx === total - 1) return /win|success|সাফল্য|সেরা|offer/i.test(p) ? 'trophy' : '3d-ui-showcase';
  const storyRotation: FacetalkThreeShape[] = [
    'workflow-pipeline',
    '3d-ui-showcase',
    'data-pillars',
    'rocket',
    'globe',
    '3d-character',
  ];
  return storyRotation[idx % storyRotation.length];
}

/**
 * Built-in MCP Tool: Ensures every cartoon/story scene has full-body characters
 * and practical visual vehicles/props matching the spoken narration,
 * while keeping 3D Stage scenes clean, clutter-free, and topic-matched.
 */
export function mcpEnrichScenesWithEntities(
  scenes: FacetalkSceneItem[],
  blueprint: StoryEntityBlueprint,
  fullScript = ''
): FacetalkSceneItem[] {
  return scenes.map((sc, idx) => {
    if (sc.sceneType === '3d-stage') {
      return {
        ...sc,
        environment: 'none',
        props: undefined,
        threeShape: sc.threeShape || mcpSelect3DSubject(sc.headline || '', fullScript, idx, scenes.length),
      };
    }

    const hint = blueprint.sceneEntityHints[idx];
    const isStory = sc.sceneType === 'cartoon-story' || sc.sceneType === 'cartoon-facetalk';
    if (!isStory && blueprint.detectedVehicles.length === 0) return sc;

    const existingProps = Array.isArray(sc.props) ? [...sc.props] : [];
    if (hint?.heroProp && !existingProps.some((p) => p.type === hint.heroProp!.type)) {
      existingProps.unshift(hint.heroProp);
    }
    if (hint?.secondaryProp && !existingProps.some((p) => p.type === hint.secondaryProp!.type)) {
      existingProps.push(hint.secondaryProp);
    }

    return {
      ...sc,
      environment:
        sc.environment && sc.environment !== 'none'
          ? sc.environment
          : hint?.environment || blueprint.suggestedEnvironment,
      props: existingProps.length > 0 ? existingProps.slice(0, 3) : sc.props,
    };
  });
}

/**
 * Built-in MCP Tool: Selects the best background music mood matching the story's
 * setting, emotional arc, and video style.
 */
export function mcpSelectBackgroundMusic(
  script: string,
  videoType?: FacetalkVideoType
): FacetalkBgmMood {
  const text = (script || '').toLowerCase();
  if (/কষ্ট|সংগ্রাম|কান্না|দুঃখ|স্বপ্ন|মা|বাবা|জীবন|emotion|sad|hope|struggle|heart/i.test(text)) {
    return 'emotional-story';
  }
  if (/গ্রাম|ভোর|সকাল|নদী|নৌকা|রিকশা|ভ্যান|কৃষক|পাখি|village|morning|river|rickshaw/i.test(text)) {
    return 'village-folk';
  }
  if (
    videoType === '3d-motion' ||
    /\bai\b|tech|software|app|code|automation|future|cyber|3d|এআই|সফটওয়্যার|স্মার্ট/i.test(text)
  ) {
    return 'tech-pulse';
  }
  if (/জয়|যুদ্ধ|রহস্য|ভয়|শক্তি|epic|power|action|battle|victory|সাহস/i.test(text)) {
    return 'cinematic-epic';
  }
  return 'upbeat-cartoon';
}

/**
 * Built-in MCP Tool: Reads live online documentation/knowledge (Wikipedia API)
 * for any technical, historical, or factual topic so the Director grounds the script & visuals.
 */
export async function mcpFetchTopicDocumentation(queryText: string): Promise<string> {
  const clean = (queryText || '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 5)
    .join(' ');
  if (!clean) return '';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      clean
    )}&srlimit=1&format=json&origin=*`;
    const sRes = await fetch(searchUrl, { signal: controller.signal });
    if (!sRes.ok) return '';
    const sJson = (await sRes.json()) as {
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    };
    const top = sJson.query?.search?.[0];
    if (!top?.title) return '';

    const sumRes = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(top.title)}`,
      { signal: controller.signal }
    );
    if (sumRes.ok) {
      const sumJson = (await sumRes.json()) as { title?: string; extract?: string };
      if (sumJson.extract) {
        return `Online Docs (${sumJson.title}): ${sumJson.extract.slice(0, 340)}`;
      }
    }
    return `Online Docs (${top.title}): ${(top.snippet || '').replace(/<[^>]+>/g, '').slice(0, 260)}`;
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}
