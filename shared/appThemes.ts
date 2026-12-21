export type AppColorThemeId =
  | 'emerald-graphite'
  | 'midnight-indigo'
  | 'obsidian-amber'
  | 'royal-violet'
  | 'claude-editorial';

export interface AppColorThemePalette {
  id: AppColorThemeId;
  name: string;
  subtitle: string;
  badge?: string;
  dark: {
    bg: string;
    sidebar: string;
    surface: string;
    surfaceHover: string;
    border: string;
    accent: string;
    accentHover: string;
    accentText: string;
    text: string;
    mutedText: string;
  };
  light: {
    bg: string;
    sidebar: string;
    surface: string;
    surfaceHover: string;
    border: string;
    accent: string;
    accentHover: string;
    accentText: string;
    text: string;
    mutedText: string;
  };
}

export const DEFAULT_APP_COLOR_THEME: AppColorThemeId = 'emerald-graphite';

export const APP_COLOR_THEMES: AppColorThemePalette[] = [
  {
    id: 'emerald-graphite',
    name: 'Emerald Graphite',
    subtitle: 'Fresh emerald accent with calm dark graphite & crisp light surfaces.',
    badge: 'Default',
    dark: {
      bg: '#121514',
      sidebar: '#0D100F',
      surface: '#1A201E',
      surfaceHover: '#222A27',
      border: '#27302D',
      accent: '#10B981',
      accentHover: '#059669',
      accentText: '#052E20',
      text: '#F2F5F4',
      mutedText: '#9CA8A3',
    },
    light: {
      bg: '#F7FAF9',
      sidebar: '#EEF5F2',
      surface: '#FFFFFF',
      surfaceHover: '#E7F1ED',
      border: '#DCE6E2',
      accent: '#059669',
      accentHover: '#047857',
      accentText: '#FFFFFF',
      text: '#0D1B16',
      mutedText: '#5A6B64',
    },
  },
  {
    id: 'midnight-indigo',
    name: 'Midnight Indigo',
    subtitle: 'Deep navy-charcoal canvas paired with electric indigo-blue.',
    dark: {
      bg: '#0F111A',
      sidebar: '#0A0C13',
      surface: '#181B28',
      surfaceHover: '#212638',
      border: '#272C42',
      accent: '#4F6BFF',
      accentHover: '#3B5BFF',
      accentText: '#FFFFFF',
      text: '#F4F5F7',
      mutedText: '#98A0B8',
    },
    light: {
      bg: '#F6F8FF',
      sidebar: '#EDF1FF',
      surface: '#FFFFFF',
      surfaceHover: '#E5EBFF',
      border: '#DCE3F7',
      accent: '#3B5BFF',
      accentHover: '#2948E8',
      accentText: '#FFFFFF',
      text: '#0F172A',
      mutedText: '#5A647E',
    },
  },
  {
    id: 'obsidian-amber',
    name: 'Obsidian Amber',
    subtitle: 'Sleek obsidian dark mode with warm amber gold highlights.',
    dark: {
      bg: '#141416',
      sidebar: '#0E0E10',
      surface: '#1E1E22',
      surfaceHover: '#27272D',
      border: '#2D2D34',
      accent: '#F59E0B',
      accentHover: '#D97706',
      accentText: '#0A0A0A',
      text: '#FAFAFA',
      mutedText: '#A1A1AA',
    },
    light: {
      bg: '#FFFCF7',
      sidebar: '#FBF5EA',
      surface: '#FFFFFF',
      surfaceHover: '#F6ECDA',
      border: '#EDE3D2',
      accent: '#D97706',
      accentHover: '#B45309',
      accentText: '#FFFFFF',
      text: '#18181B',
      mutedText: '#71717A',
    },
  },
  {
    id: 'royal-violet',
    name: 'Royal Violet',
    subtitle: 'Deep plum-slate workspace with vibrant violet accents.',
    dark: {
      bg: '#13111C',
      sidebar: '#0D0B14',
      surface: '#1D1A2B',
      surfaceHover: '#27233A',
      border: '#2E2942',
      accent: '#8B5CF6',
      accentHover: '#7C3AED',
      accentText: '#FFFFFF',
      text: '#F5F3FF',
      mutedText: '#A39BBF',
    },
    light: {
      bg: '#FAF8FF',
      sidebar: '#F2EEFF',
      surface: '#FFFFFF',
      surfaceHover: '#EAE3FF',
      border: '#E3DCF7',
      accent: '#7C3AED',
      accentHover: '#6D28D9',
      accentText: '#FFFFFF',
      text: '#1E1B2E',
      mutedText: '#655D80',
    },
  },
  {
    id: 'claude-editorial',
    name: 'Claude Editorial',
    subtitle: 'Warm Anthropic-inspired parchment & terracotta editorial palette.',
    badge: 'Claude Style',
    dark: {
      bg: '#191817',
      sidebar: '#131211',
      surface: '#242220',
      surfaceHover: '#2E2B28',
      border: '#35322E',
      accent: '#D97757',
      accentHover: '#C96442',
      accentText: '#FFFFFF',
      text: '#F5F2EB',
      mutedText: '#A69F95',
    },
    light: {
      bg: '#FAF9F6',
      sidebar: '#F3F1EC',
      surface: '#FFFFFF',
      surfaceHover: '#ECE9E1',
      border: '#E6E2D8',
      accent: '#C96442',
      accentHover: '#B55333',
      accentText: '#FFFFFF',
      text: '#1F1E1D',
      mutedText: '#6B665E',
    },
  },
];

export function normalizeAppColorTheme(raw?: unknown): AppColorThemeId {
  if (typeof raw !== 'string') return DEFAULT_APP_COLOR_THEME;
  const cleaned = raw.trim().toLowerCase();
  const match = APP_COLOR_THEMES.find((t) => t.id === cleaned);
  return match ? match.id : DEFAULT_APP_COLOR_THEME;
}

export function getAppColorThemePalette(id?: unknown): AppColorThemePalette {
  const normalized = normalizeAppColorTheme(id);
  return APP_COLOR_THEMES.find((t) => t.id === normalized) || APP_COLOR_THEMES[0];
}
