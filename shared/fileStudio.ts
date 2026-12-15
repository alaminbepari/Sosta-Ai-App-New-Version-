export type FileStudioFormat =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'xml'
  | 'csv'
  | 'json'
  | 'html'
  | 'md'
  | 'txt'
  | 'svg'
  | 'image';

export type FileStudioCategory =
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'data'
  | 'web'
  | 'image';

export type FileStudioImageMode = 'hybrid' | 'free-only' | 'design-only' | 'paid-first';

export type FileStudioImageStyle =
  | 'auto'
  | 'photo'
  | 'poster'
  | 'logo'
  | 'infographic'
  | 'illustration';

export type FileStudioAspectRatio = '1:1' | '16:9' | '9:16' | '4:3' | '3:4';

export interface FileStudioFormatMeta {
  id: FileStudioFormat;
  label: string;
  shortLabel: string;
  extension: string;
  mimeType: string;
  category: FileStudioCategory;
  description: string;
}

export const FILE_STUDIO_FORMATS: FileStudioFormatMeta[] = [
  {
    id: 'pdf',
    label: 'PDF Document',
    shortLabel: 'PDF',
    extension: '.pdf',
    mimeType: 'application/pdf',
    category: 'document',
    description: 'Print-ready reports, CVs, invoices, and proposals (Bangla & English)',
  },
  {
    id: 'docx',
    label: 'Word Document',
    shortLabel: 'DOCX',
    extension: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    category: 'document',
    description: 'Editable Microsoft Word files with headings, bullets, and tables',
  },
  {
    id: 'xlsx',
    label: 'Excel Spreadsheet',
    shortLabel: 'XLSX',
    extension: '.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    category: 'spreadsheet',
    description: 'Multi-sheet Excel workbooks for budgets, trackers, and catalogs',
  },
  {
    id: 'pptx',
    label: 'PowerPoint Slides',
    shortLabel: 'PPTX',
    extension: '.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    category: 'presentation',
    description: 'Styled presentation slide decks ready for PowerPoint & Google Slides',
  },
  {
    id: 'xml',
    label: 'XML File',
    shortLabel: 'XML',
    extension: '.xml',
    mimeType: 'application/xml',
    category: 'data',
    description: 'Well-formed structured XML feeds, configs, and catalogs',
  },
  {
    id: 'csv',
    label: 'CSV Table',
    shortLabel: 'CSV',
    extension: '.csv',
    mimeType: 'text/csv;charset=utf-8',
    category: 'spreadsheet',
    description: 'UTF-8 spreadsheet tables compatible with Excel and databases',
  },
  {
    id: 'json',
    label: 'JSON Data',
    shortLabel: 'JSON',
    extension: '.json',
    mimeType: 'application/json',
    category: 'data',
    description: 'Clean validated JSON schemas, mock datasets, and API payloads',
  },
  {
    id: 'html',
    label: 'HTML Page',
    shortLabel: 'HTML',
    extension: '.html',
    mimeType: 'text/html;charset=utf-8',
    category: 'web',
    description: 'Standalone styled web pages, email templates, and interactive cards',
  },
  {
    id: 'md',
    label: 'Markdown Doc',
    shortLabel: 'MD',
    extension: '.md',
    mimeType: 'text/markdown;charset=utf-8',
    category: 'document',
    description: 'Structured READMEs, technical documentation, and notes',
  },
  {
    id: 'txt',
    label: 'Plain Text',
    shortLabel: 'TXT',
    extension: '.txt',
    mimeType: 'text/plain;charset=utf-8',
    category: 'document',
    description: 'Clean unformatted text files, scripts, and copy',
  },
  {
    id: 'svg',
    label: 'SVG Vector Graphic',
    shortLabel: 'SVG',
    extension: '.svg',
    mimeType: 'image/svg+xml',
    category: 'image',
    description: 'Scalable vector logos, diagrams, banners, and icons',
  },
  {
    id: 'image',
    label: 'Hybrid AI Image',
    shortLabel: 'IMG',
    extension: '.png',
    mimeType: 'image/png',
    category: 'image',
    description: 'Zero-cost hybrid AI photos, posters, logos, and Bangla graphics',
  },
];

export const FILE_STUDIO_FORMAT_IDS: FileStudioFormat[] = FILE_STUDIO_FORMATS.map((f) => f.id);
const VALID_FORMAT_SET = new Set<string>(FILE_STUDIO_FORMAT_IDS);

export const FILE_STUDIO_IMAGE_MODE_OPTIONS: Array<{
  id: FileStudioImageMode;
  label: string;
  description: string;
}> = [
  {
    id: 'hybrid',
    label: 'Hybrid Smart (Recommended)',
    description:
      'Design/poster/Bangla prompts use Built-in AI Design Engine; photos use Free Keyless Flux AI (or Paid API if enabled) with automatic backup.',
  },
  {
    id: 'free-only',
    label: '100% Free ($0 Extra Cost)',
    description:
      'Strictly uses Free Keyless Flux AI + Built-in Design Engine. Never calls paid image APIs.',
  },
  {
    id: 'design-only',
    label: 'Built-in Design Engine Only',
    description:
      'Self-hosted SVG/PNG graphics powered solely by your existing chat model. Ideal for posters, logos, banners & Bangla graphics.',
  },
  {
    id: 'paid-first',
    label: 'Paid Image API First',
    description:
      'Uses configured Paid Image API first, falling back to Free Keyless Flux AI and Built-in Design Engine if unavailable.',
  },
];

export const FILE_STUDIO_NO_PLANS_SENTINEL = '__none__';

export interface FileStudioAdminConfig {
  enabled: boolean;
  modelId: string;
  imageMode: FileStudioImageMode;
  enableFreeKeylessImage: boolean;
  enableBuiltInDesignEngine: boolean;
  enablePaidImageApi: boolean;
  enabledFormats: FileStudioFormat[];
  fileCreditCost: number;
  imageCreditCost: number;
  maxDailyGenerations: number;
  allowedPlanSlugs: string[];
}

export const DEFAULT_FILE_STUDIO_CONFIG: FileStudioAdminConfig = {
  enabled: true,
  modelId: 'auto',
  imageMode: 'hybrid',
  enableFreeKeylessImage: true,
  enableBuiltInDesignEngine: true,
  enablePaidImageApi: false,
  enabledFormats: [...FILE_STUDIO_FORMAT_IDS],
  fileCreditCost: 1,
  imageCreditCost: 2,
  maxDailyGenerations: 50,
  allowedPlanSlugs: [],
};

export interface StructuredDocumentData {
  title: string;
  subtitle?: string;
  author?: string;
  date?: string;
  sections: Array<{
    heading: string;
    paragraphs?: string[];
    bullets?: string[];
    table?: {
      headers: string[];
      rows: string[][];
    };
  }>;
  sheets?: Array<{
    name: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  }>;
  slides?: Array<{
    title: string;
    subtitle?: string;
    bullets: string[];
    accentColor?: string;
    notes?: string;
  }>;
}

export interface FileStudioItemRecord {
  id: string;
  userId: string;
  title: string;
  prompt: string;
  format: FileStudioFormat;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  engineLabel: string;
  previewKind: 'document' | 'spreadsheet' | 'presentation' | 'code' | 'html' | 'svg' | 'image';
  previewText?: string;
  structuredData?: StructuredDocumentData | null;
  binaryBase64?: string;
  aspectRatio?: FileStudioAspectRatio;
  createdAt: string;
}

export function normalizeFileStudioConfig(raw: unknown): FileStudioAdminConfig {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>;
    } catch {
      obj = null;
    }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }

  if (!obj) {
    return {
      ...DEFAULT_FILE_STUDIO_CONFIG,
      enabledFormats: [...DEFAULT_FILE_STUDIO_CONFIG.enabledFormats],
      allowedPlanSlugs: [...DEFAULT_FILE_STUDIO_CONFIG.allowedPlanSlugs],
    };
  }

  const rawImageMode = String(obj.imageMode || 'hybrid');
  const imageMode: FileStudioImageMode =
    rawImageMode === 'free-only' ||
    rawImageMode === 'design-only' ||
    rawImageMode === 'paid-first' ||
    rawImageMode === 'hybrid'
      ? rawImageMode
      : 'hybrid';

  const enabledFormats: FileStudioFormat[] = Array.isArray(obj.enabledFormats)
    ? Array.from(
        new Set(
          obj.enabledFormats
            .map((v) => String(v || '').trim().toLowerCase())
            .filter((v): v is FileStudioFormat => VALID_FORMAT_SET.has(v))
        )
      )
    : [...FILE_STUDIO_FORMAT_IDS];

  const allowedPlanSlugs = Array.isArray(obj.allowedPlanSlugs)
    ? Array.from(
        new Set(
          obj.allowedPlanSlugs
            .map((v) => String(v || '').trim().toLowerCase())
            .filter(Boolean)
        )
      )
    : [];

  const clampInt = (val: unknown, fallback: number, min: number, max: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  return {
    enabled: obj.enabled !== false,
    modelId: typeof obj.modelId === 'string' && obj.modelId.trim() ? obj.modelId.trim() : 'auto',
    imageMode,
    enableFreeKeylessImage: obj.enableFreeKeylessImage !== false,
    enableBuiltInDesignEngine: obj.enableBuiltInDesignEngine !== false,
    enablePaidImageApi: Boolean(obj.enablePaidImageApi),
    enabledFormats,
    fileCreditCost: clampInt(obj.fileCreditCost, DEFAULT_FILE_STUDIO_CONFIG.fileCreditCost, 0, 100),
    imageCreditCost: clampInt(obj.imageCreditCost, DEFAULT_FILE_STUDIO_CONFIG.imageCreditCost, 0, 100),
    maxDailyGenerations: clampInt(
      obj.maxDailyGenerations,
      DEFAULT_FILE_STUDIO_CONFIG.maxDailyGenerations,
      0,
      10000
    ),
    allowedPlanSlugs,
  };
}

export function isPlanAllowedForFileStudio(
  planSlug: string | null | undefined,
  allowedPlanSlugs: string[],
  isAdmin: boolean
): boolean {
  if (isAdmin) return true;
  if (!allowedPlanSlugs || allowedPlanSlugs.length === 0) return true;
  if (allowedPlanSlugs.includes(FILE_STUDIO_NO_PLANS_SENTINEL)) return false;
  const slug = (planSlug || 'free').trim().toLowerCase();
  return allowedPlanSlugs.map((s) => s.toLowerCase()).includes(slug);
}

export function getFileStudioFormatMeta(format: FileStudioFormat): FileStudioFormatMeta {
  return FILE_STUDIO_FORMATS.find((f) => f.id === format) ?? FILE_STUDIO_FORMATS[0];
}

export function sanitizeFileStudioFileName(rawTitle: string, extension: string): string {
  const cleanBase = (rawTitle || 'generated-file')
    .replace(/\.\.+/g, '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/^\.+/, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  const base = cleanBase || 'generated-file';
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  return base.toLowerCase().endsWith(ext.toLowerCase()) ? base : `${base}${ext}`;
}
