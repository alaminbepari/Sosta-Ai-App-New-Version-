import { useEffect, useId, useState } from 'react';
import {
  getProviderFamilyMeta,
  isSafeBrandHexColor,
  isSafeBrandLogoUrl,
  type AIProviderFamilyId,
  type ProviderFamilyBrandOverride,
} from '../lib/providerFamilyUtils';

interface ProviderBrandLogoProps {
  family: AIProviderFamilyId;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Optional model-level or preview-level custom logo URL override */
  logoUrl?: string | null;
  /** Optional live preview override (used inside the Admin brand editor before saving) */
  brandingOverride?: ProviderFamilyBrandOverride | null;
}

const DYNAMIC_BRAND_COLORS: Record<string, string> = {
  deepseek: 'bg-[#4D6BFE] text-white',
  'meta-llama': 'bg-[#0668E1] text-white',
  qwen: 'bg-[#615CED] text-white',
  mistralai: 'bg-[#F54E00] text-white',
  perplexity: 'bg-[#20808D] text-white',
  cohere: 'bg-[#39594D] text-white',
  moonshotai: 'bg-[#111827] text-white dark:bg-[#F3F4F6] dark:text-[#111827]',
  minimax: 'bg-[#E11D48] text-white',
  'z-ai': 'bg-[#2563EB] text-white',
  nvidia: 'bg-[#76B900] text-white',
  amazon: 'bg-[#FF9900] text-[#111827]',
  microsoft: 'bg-[#00A4EF] text-white',
  freemodel: 'bg-[#059669] text-white',
};

function getBrandAccentClass(family: string): string {
  const key = family.toLowerCase();
  if (DYNAMIC_BRAND_COLORS[key]) return DYNAMIC_BRAND_COLORS[key];
  const palette = [
    'bg-[#3B5BFF] text-white',
    'bg-[#0D9488] text-white',
    'bg-[#7C3AED] text-white',
    'bg-[#D97706] text-white',
    'bg-[#0284C7] text-white',
    'bg-[#475569] text-white',
  ];
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function getContrastingTextColor(hex: string): string {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.65 ? '#111827' : '#FFFFFF';
}

/**
 * Renders custom uploaded/HTTPS provider or model logos when configured by Admin,
 * custom monogram badges when customized, official brand marks for ChatGPT, Gemini,
 * Claude, and Grok, or crisp default monograms for dynamically added providers.
 */
export function ProviderBrandLogo({
  family,
  size = 'md',
  className = '',
  logoUrl,
  brandingOverride,
}: ProviderBrandLogoProps) {
  const gradId = useId();
  const dim =
    size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-7 h-7' : 'w-[18px] h-[18px]';
  const textSize =
    size === 'sm' ? 'text-[8.5px]' : size === 'lg' ? 'text-[12px]' : 'text-[9.5px]';

  const meta = getProviderFamilyMeta(
    family,
    brandingOverride ? { [family]: brandingOverride } : undefined
  );

  const explicitLogo = logoUrl && isSafeBrandLogoUrl(logoUrl) ? logoUrl : null;
  const overrideLogo =
    brandingOverride?.logoUrl && isSafeBrandLogoUrl(brandingOverride.logoUrl)
      ? brandingOverride.logoUrl
      : null;
  const familyLogo = meta.logoUrl && isSafeBrandLogoUrl(meta.logoUrl) ? meta.logoUrl : null;
  const resolvedLogoUrl = explicitLogo || overrideLogo || familyLogo;

  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedLogoUrl]);

  if (resolvedLogoUrl && !imgFailed) {
    return (
      <img
        src={resolvedLogoUrl}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${dim} rounded-[5px] object-cover shrink-0 select-none ${className}`}
      />
    );
  }

  const customBadgeText = (brandingOverride?.badgeText ?? meta.badgeText)?.trim() || null;
  const customBadgeColor =
    (brandingOverride?.badgeColor && isSafeBrandHexColor(brandingOverride.badgeColor)
      ? brandingOverride.badgeColor
      : null) ||
    (meta.badgeColor && isSafeBrandHexColor(meta.badgeColor) ? meta.badgeColor : null);

  if (customBadgeText || customBadgeColor) {
    const words = meta.shortLabel.split(/\s+/).filter(Boolean);
    const fallbackInitials =
      words.length >= 2
        ? `${words[0][0]}${words[1][0]}`.toUpperCase()
        : meta.shortLabel.slice(0, 2).toUpperCase();
    const badgeChars = (customBadgeText || fallbackInitials).slice(0, 3).toUpperCase();

    return (
      <span
        aria-hidden="true"
        style={
          customBadgeColor
            ? {
                backgroundColor: customBadgeColor,
                color: getContrastingTextColor(customBadgeColor),
              }
            : undefined
        }
        className={`${dim} rounded-[5px] inline-flex items-center justify-center font-display font-bold leading-none select-none shrink-0 ${textSize} ${
          customBadgeColor ? '' : getBrandAccentClass(family)
        } ${className}`}
      >
        {badgeChars}
      </span>
    );
  }

  if (family === 'chatgpt') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        className={`${dim} shrink-0 text-[#10A37F] ${className}`}
      >
        <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" />
      </svg>
    );
  }

  if (family === 'gemini') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={`${dim} shrink-0 ${className}`}
      >
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4285F4" />
            <stop offset="50%" stopColor="#9B72CB" />
            <stop offset="100%" stopColor="#D96570" />
          </linearGradient>
        </defs>
        <path
          d="M12 1.5C12.35 6.85 16.65 11.15 22 11.5C16.65 11.85 12.35 16.15 12 21.5C11.65 16.15 7.35 11.85 2 11.5C7.35 11.15 11.65 6.85 12 1.5Z"
          fill={`url(#${gradId})`}
        />
      </svg>
    );
  }

  if (family === 'claude') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        className={`${dim} shrink-0 text-[#D97757] ${className}`}
      >
        <path d="M12 1.75c.62 0 1.12.5 1.12 1.12v5.36l3.79-3.79a1.12 1.12 0 1 1 1.58 1.58l-3.79 3.79h5.36a1.12 1.12 0 1 1 0 2.24h-5.36l3.79 3.79a1.12 1.12 0 1 1-1.58 1.58l-3.79-3.79v5.36a1.12 1.12 0 1 1-2.24 0v-5.36l-3.79 3.79a1.12 1.12 0 1 1-1.58-1.58l3.79-3.79H3.94a1.12 1.12 0 1 1 0-2.24h5.36L5.51 6.02a1.12 1.12 0 1 1 1.58-1.58l3.79 3.79V2.87c0-.62.5-1.12 1.12-1.12Z" />
      </svg>
    );
  }

  if (family === 'grok') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={`${dim} shrink-0 text-[#111111] dark:text-[#F5F5F5] ${className}`}
      >
        <path
          d="M18.9 5.1C15.5 2.4 10.4 2.7 7.1 6C3.7 9.4 3.4 14.7 6.3 18.4C9.2 22.1 14.5 22.7 18.2 19.7C20.5 17.8 21.6 15 21.3 12.2"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M8.4 15.6L20.5 3.5"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="round"
        />
        <path
          d="M8.8 9.2L15.4 15.8"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (family === 'deepseek') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        className={`${dim} shrink-0 text-[#4D6BFE] ${className}`}
      >
        <path d="M21.45 10.65c-.36-.22-.85-.06-1.28.25-.43.31-.88.78-1.41.93-.24.07-.52.04-.72-.11-.19-.14-.26-.41-.34-.64-.46-1.38-1.4-2.63-2.68-3.41-1.38-.84-3.11-1.08-4.74-.86-.63.09-1.26.25-1.84.51-.29-.75-.84-1.41-1.57-1.79-.58-.31-1.26-.42-1.91-.32-.27.04-.41.36-.24.57.33.42.73.81.94 1.3.13.31.17.66.1 1-.68.47-1.31 1.04-1.81 1.71-.91 1.21-1.37 2.75-1.29 4.27.09 1.67.84 3.29 2.09 4.41 1.27 1.13 2.98 1.74 4.69 1.74 1.98 0 3.92-.78 5.38-2.12.97-.89 1.74-2.01 2.24-3.23.22-.53.39-1.09.61-1.61.26-.62.63-1.2 1.12-1.67.27-.26.68-.59.65-1.01-.01-.15-.1-.28-.24-.36zm-10.37 4.41c-.56 0-1.02-.46-1.02-1.02s.46-1.02 1.02-1.02 1.02.46 1.02 1.02-.46 1.02-1.02 1.02z" />
      </svg>
    );
  }

  const lowerFam = String(family).toLowerCase();
  if (
    lowerFam === 'meta-llama' ||
    lowerFam === 'meta' ||
    lowerFam === 'muse' ||
    lowerFam === 'muse-ai'
  ) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={`${dim} shrink-0 text-[#0668E1] ${className}`}
      >
        <path
          d="M6.89 17.5c-2.08 0-3.39-1.56-3.39-3.95 0-3.07 2.01-7.05 4.94-7.05 1.62 0 2.75.99 3.56 2.15.81-1.16 1.94-2.15 3.56-2.15 2.93 0 4.94 3.98 4.94 7.05 0 2.39-1.31 3.95-3.39 3.95-1.71 0-2.86-1.12-4.29-3.44l-.82-1.35-.82 1.35C9.75 16.38 8.6 17.5 6.89 17.5Z"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Dynamic brand monogram for auto-added AI providers (Qwen, Mistral, etc.)
  const words = meta.shortLabel.split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : meta.shortLabel.slice(0, 2).toUpperCase();

  return (
    <span
      aria-hidden="true"
      className={`${dim} rounded-[5px] inline-flex items-center justify-center font-display font-bold leading-none select-none shrink-0 ${textSize} ${getBrandAccentClass(
        family
      )} ${className}`}
    >
      {initials}
    </span>
  );
}
