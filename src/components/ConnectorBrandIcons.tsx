import { BookOpen, Globe, Plug, Database, Zap, Video, MessageSquare } from 'lucide-react';
import type { McpConnectorType } from '../../shared/types';

/**
 * Crisp rosette verification badge matching the reference directory screenshot.
 */
export function VerifiedSealIcon({ className = 'w-[15px] h-[15px]' }: { className?: string }) {
  return (
    <svg
      className={`${className} text-[#5A5A60] dark:text-[#A8A8B0] shrink-0`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-label="Verified connector"
    >
      <path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

/**
 * Resolve an iconKey from a server record's name / connectorType so even custom-connected
 * presets (e.g., Notion, Slack, Supabase, Shopify) show their real brand icon inside the chat input popover.
 */
export function resolveConnectorIconKey(name: string, connectorType?: McpConnectorType): string {
  if (connectorType === 'builtin_web') return 'web';
  if (connectorType === 'builtin_context7') return 'context7';
  if (connectorType === 'builtin_github') return 'github';

  const n = name.trim().toLowerCase();
  if (n.includes('google drive') || n === 'gdrive') return 'gdrive';
  if (n.includes('gmail')) return 'gmail';
  if (n.includes('google calendar') || n.includes('calendar')) return 'gcalendar';
  if (n.includes('google sheets') || n.includes('sheets')) return 'gsheets';
  if (n.includes('google docs') || n.includes('docs')) return 'gdocs';
  if (n.includes('slack')) return 'slack';
  if (n.includes('canva')) return 'canva';
  if (n.includes('notion')) return 'notion';
  if (n.includes('microsoft') || n.includes('outlook') || n.includes('onedrive')) return 'm365';
  if (n.includes('github')) return 'github';
  if (n.includes('supabase')) return 'supabase';
  if (n.includes('firebase')) return 'firebase';
  if (n.includes('figma')) return 'figma';
  if (n.includes('linear')) return 'linear';
  if (n.includes('jira')) return 'jira';
  if (n.includes('stripe')) return 'stripe';
  if (n.includes('shopify')) return 'shopify';
  if (n.includes('hubspot')) return 'hubspot';
  if (n.includes('woocommerce') || n.includes('woo')) return 'woocommerce';
  if (n.includes('paypal')) return 'paypal';
  if (n.includes('vercel')) return 'vercel';
  if (n.includes('cloudflare')) return 'cloudflare';
  if (n.includes('sentry')) return 'sentry';
  if (n.includes('whatsapp')) return 'whatsapp';
  if (n.includes('discord')) return 'discord';
  if (n.includes('telegram')) return 'telegram';
  if (n.includes('zoom')) return 'zoom';
  if (n.includes('youtube')) return 'youtube';
  if (n.includes('trello')) return 'trello';
  if (n.includes('asana')) return 'asana';
  if (n.includes('airtable')) return 'airtable';
  if (n.includes('dropbox')) return 'dropbox';
  if (n.includes('miro')) return 'miro';
  if (n.includes('postgres') || n.includes('sql')) return 'postgres';
  if (n.includes('zapier')) return 'zapier';
  if (n.includes('context7')) return 'context7';
  if (n.includes('web search')) return 'web';
  return 'custom';
}

export function BrandConnectorLogo({
  iconKey,
  size = 'md',
}: {
  iconKey: string;
  size?: 'xs' | 'sm' | 'md';
}) {
  const dim = size === 'xs' ? 'w-3.5 h-3.5' : size === 'sm' ? 'w-4 h-4' : 'w-[22px] h-[22px]';
  const badgeDim =
    size === 'xs'
      ? 'w-4 h-4 rounded text-[9px]'
      : size === 'sm'
      ? 'w-5 h-5 rounded-md text-[10px]'
      : 'w-[26px] h-[26px] rounded-[7px] text-[12px]';

  switch (iconKey) {
    case 'gdrive':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#0066DA" d="M8.5 14.5 4.8 21h14.4l3.7-6.5H8.5Z" />
          <path fill="#00AC47" d="M15.5 3H8.5L1 16l3.8 5L12 8.5 15.5 3Z" />
          <path fill="#FFBA00" d="M23 16 15.5 3h-7l7.5 13H23Z" />
          <path fill="#00832D" d="M4.8 21 8.5 14.5 12 8.5 8.5 3 1 16l3.8 5Z" opacity="0.22" />
        </svg>
      );
    case 'gmail':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#EA4335" d="M20 5.5 12 11.5 4 5.5v13h3v-8.5l5 3.75 5-3.75v8.5h3v-13Z" />
          <path fill="#4285F4" d="M2 7.2V18a1.5 1.5 0 0 0 1.5 1.5H6v-9.6L2 7.2Z" />
          <path fill="#34A853" d="M22 7.2V18a1.5 1.5 0 0 1-1.5 1.5H18v-9.6l4-2.7Z" />
          <path fill="#FBBC05" d="M18 9.9V5.5l2-1.2A1.5 1.5 0 0 1 22 5.6v1.6l-4 2.7Z" />
          <path fill="#C5221F" d="M6 9.9V5.5L4 4.3A1.5 1.5 0 0 0 2 5.6v1.6l4 2.7Z" />
        </svg>
      );
    case 'gcalendar':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3.5" fill="#4285F4" />
          <rect x="6" y="7" width="12" height="11" rx="1.5" fill="#FFFFFF" />
          <path fill="#EA4335" d="M16 18h5v-2.5L18.5 18H16Z" />
          <path fill="#FBBC05" d="M18 7h3v9h-3V7Z" />
          <path fill="#34A853" d="M6 18h10v3H6v-3Z" />
          <text
            x="12"
            y="15.3"
            textAnchor="middle"
            fontSize="7.4"
            fontWeight="700"
            fill="#1A73E8"
            fontFamily="system-ui, sans-serif"
          >
            31
          </text>
        </svg>
      );
    case 'gsheets':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#0F9D58" d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" />
          <path fill="#87CEAC" d="M14 2v5h5l-5-5Z" />
          <path
            stroke="#FFFFFF"
            strokeWidth="1.5"
            d="M7.5 11.5h9M7.5 15h9M11.5 11.5V18"
            fill="none"
          />
          <rect x="7.5" y="11.5" width="9" height="6.5" rx="0.5" stroke="#FFFFFF" strokeWidth="1.4" fill="none" />
        </svg>
      );
    case 'gdocs':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" />
          <path fill="#A1C2FA" d="M14 2v5h5l-5-5Z" />
          <path stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" d="M8 12h8M8 15h8M8 18h5" />
        </svg>
      );
    case 'slack':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <rect x="10.2" y="2.5" width="3" height="7" rx="1.5" fill="#2EB67D" />
          <circle cx="7.5" cy="7.5" r="1.6" fill="#36C5F0" />
          <rect x="2.5" y="10.2" width="7" height="3" rx="1.5" fill="#36C5F0" />
          <circle cx="7.5" cy="16.5" r="1.6" fill="#E01E5A" />
          <rect x="10.2" y="14.5" width="3" height="7" rx="1.5" fill="#E01E5A" />
          <circle cx="16.5" cy="16.5" r="1.6" fill="#ECB22E" />
          <rect x="14.5" y="10.2" width="7" height="3" rx="1.5" fill="#ECB22E" />
          <circle cx="16.5" cy="7.5" r="1.6" fill="#2EB67D" />
        </svg>
      );
    case 'canva':
      return (
        <div
          className={`${badgeDim} bg-gradient-to-br from-[#00C4CC] via-[#3B82F6] to-[#7D2AE8] text-white flex items-center justify-center font-serif italic font-bold shadow-xs`}
        >
          C
        </div>
      );
    case 'notion':
      return (
        <div
          className={`${badgeDim} border border-[#191919] dark:border-[#E5E5E5] bg-white dark:bg-[#1A1A1A] text-[#111111] dark:text-white flex items-center justify-center font-serif font-bold`}
        >
          N
        </div>
      );
    case 'm365':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="8.2" height="8.2" rx="1" fill="#F25022" />
          <rect x="12.8" y="3" width="8.2" height="8.2" rx="1" fill="#7FBA00" />
          <rect x="3" y="12.8" width="8.2" height="8.2" rx="1" fill="#00A4EF" />
          <rect x="12.8" y="12.8" width="8.2" height="8.2" rx="1" fill="#FFB900" />
        </svg>
      );
    case 'github':
      return (
        <svg
          className={`${dim} text-[#181717] dark:text-white`}
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.62 1.59.23 2.76.11 3.05.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.26 5.67.42.36.79 1.07.79 2.15 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
        </svg>
      );
    case 'supabase':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#3ECF8E" d="M13.3 21.2c-.6.7-1.8.3-1.8-.6V13h7.9c1.2 0 1.8 1.4 1 2.3l-7.1 5.9Z" />
          <path fill="#249361" d="M10.7 2.8c.6-.7 1.8-.3 1.8.6V11H4.6c-1.2 0-1.8-1.4-1-2.3l7.1-5.9Z" />
        </svg>
      );
    case 'firebase':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#FFA000" d="M5.5 17.8 8.3 4.3c.15-.7 1.1-.8 1.4-.15L12 8.7l-6.5 9.1Z" />
          <path fill="#F57C00" d="M5.5 17.8 14.3 9.1l1.8-3.4c.3-.6 1.2-.5 1.35.2L19 17.8l-7 4-6.5-4Z" />
          <path fill="#FFCA28" d="M5.5 17.8 15.8 7.5 19 17.8l-7 4-6.5-4Z" />
        </svg>
      );
    case 'figma':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#F24E1E" d="M8.5 3h3.5v6H8.5a3 3 0 0 1 0-6Z" />
          <path fill="#FF7262" d="M12 3h3.5a3 3 0 0 1 0 6H12V3Z" />
          <path fill="#A259FF" d="M8.5 9H12v6H8.5a3 3 0 0 1 0-6Z" />
          <circle cx="15" cy="12" r="3" fill="#1ABCFE" />
          <path fill="#0ACF83" d="M8.5 15H12v3a3 3 0 1 1-3.5-3Z" />
        </svg>
      );
    case 'linear':
      return (
        <div className={`${badgeDim} bg-[#5E6AD2] text-white flex items-center justify-center font-bold`}>
          L
        </div>
      );
    case 'jira':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#2684FF" d="M20.5 3H11a4.5 4.5 0 0 0 4.5 4.5h1.5V9a4.5 4.5 0 0 0 4.5 4.5V4a1 1 0 0 0-1-1Z" />
          <path fill="#0052CC" d="M15.5 8H6a4.5 4.5 0 0 0 4.5 4.5H12V14a4.5 4.5 0 0 0 4.5 4.5V9a1 1 0 0 0-1-1Z" />
          <path fill="#4C9AFF" d="M10.5 13H3.5A3.5 3.5 0 0 0 7 16.5h1.5V18A3.5 3.5 0 0 0 12 21.5V14.5a1.5 1.5 0 0 0-1.5-1.5Z" />
        </svg>
      );
    case 'stripe':
      return (
        <div className={`${badgeDim} bg-[#635BFF] text-white flex items-center justify-center font-bold`}>
          S
        </div>
      );
    case 'shopify':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#95BF47" d="M18.6 6.2c-.05-.3-.3-.5-.55-.5-.25 0-2.1-.15-2.1-.15s-1.4-1.35-1.55-1.5c-.15-.15-.45-.1-.55-.08l-.8.25C12.5 3 11.7 2.2 10.5 2.2c-1.55 0-2.7 1.55-3.1 2.95l-1.9.6c-.6.2-.6.25-.68.8L3.5 19.8 15.2 22l5.3-1.2-1.9-14.6Z" />
          <path fill="#5E8E3E" d="M15.2 22l5.3-1.2-1.9-14.6c-.05-.3-.3-.5-.55-.5h-2.85V22Z" />
          <path fill="#FFFFFF" d="M12.2 10.6c-.45-.2-1-.3-1.45-.15-.65.2-.75.7-.3 1.05.55.4 1.65.85 1.75 2.15.1 1.45-.85 2.4-2.3 2.45-.9.02-1.65-.25-2.1-.6l.45-1.25c.45.3 1.05.5 1.55.45.55-.02.9-.35.85-.8-.03-.4-.4-.65-1.05-.95-1-.45-1.7-1-1.65-2.05.05-1.2 1-2.1 2.45-2.15.75-.02 1.35.15 1.75.4l-.4 1.45Z" />
        </svg>
      );
    case 'hubspot':
      return (
        <div className={`${badgeDim} bg-[#FF7A59] text-white flex items-center justify-center font-bold`}>
          H
        </div>
      );
    case 'woocommerce':
      return (
        <div className={`${badgeDim} bg-[#7F54B3] text-white flex items-center justify-center font-bold`}>
          W
        </div>
      );
    case 'paypal':
      return (
        <div className={`${badgeDim} bg-[#003087] text-white flex items-center justify-center font-bold italic`}>
          P
        </div>
      );
    case 'vercel':
      return (
        <svg className={`${dim} text-[#0D0D0D] dark:text-white`} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 4 21 19.5H3L12 4Z" />
        </svg>
      );
    case 'cloudflare':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#F38020"
            d="M17.5 17.5H6.8a3.8 3.8 0 0 1-.4-7.58A5.5 5.5 0 0 1 17 9.1a3.6 3.6 0 0 1 3.5 3.6c0 2.65-1.35 4.8-3 4.8Z"
          />
        </svg>
      );
    case 'sentry':
      return (
        <div className={`${badgeDim} bg-[#362D59] text-white flex items-center justify-center font-bold`}>
          S
        </div>
      );
    case 'whatsapp':
      return (
        <div className={`${badgeDim} bg-[#25D366] text-white flex items-center justify-center`}>
          <MessageSquare className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        </div>
      );
    case 'discord':
      return (
        <div className={`${badgeDim} bg-[#5865F2] text-white flex items-center justify-center font-bold`}>
          D
        </div>
      );
    case 'telegram':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#229ED9" />
          <path fill="#FFFFFF" d="M16.9 7.8 6.4 11.8c-.7.3-.7.7-.1.9l2.7.8 6.2-3.9c.3-.2.6-.1.3.1l-5 4.5-.2 2.8c.3 0 .4-.1.6-.3l1.4-1.3 2.8 2.1c.5.3.9.1 1-.5l1.8-8.6c.2-.7-.3-1.1-1-.6Z" />
        </svg>
      );
    case 'zoom':
      return (
        <div className={`${badgeDim} bg-[#2D8CFF] text-white flex items-center justify-center`}>
          <Video className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        </div>
      );
    case 'youtube':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <rect x="2" y="5" width="20" height="14" rx="4" fill="#FF0000" />
          <path fill="#FFFFFF" d="m10 9.2 5.2 2.8L10 14.8V9.2Z" />
        </svg>
      );
    case 'trello':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3.5" fill="#0079BF" />
          <rect x="6" y="6" width="5" height="11" rx="1.2" fill="#FFFFFF" />
          <rect x="13" y="6" width="5" height="7" rx="1.2" fill="#FFFFFF" />
        </svg>
      );
    case 'asana':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="7.5" r="3.4" fill="#F06A6A" />
          <circle cx="7" cy="15.8" r="3.4" fill="#F06A6A" />
          <circle cx="17" cy="15.8" r="3.4" fill="#F06A6A" />
        </svg>
      );
    case 'airtable':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#FCB400" d="M11.6 4.2 3.8 7.6c-.4.2-.4.7 0 .9l7.8 3.3c.3.1.6.1.9 0l7.7-3.3c.4-.2.4-.7 0-.9l-7.7-3.4a1.2 1.2 0 0 0-.9 0Z" />
          <path fill="#18BFFF" d="M12.6 13.1v6.8c0 .4.4.7.8.5l7.2-3.1c.3-.1.4-.4.4-.7V9.8c0-.4-.4-.7-.8-.5l-7.2 3.1c-.2.1-.4.4-.4.7Z" />
          <path fill="#F82B60" d="M11.4 13.1 4.2 9.9c-.4-.2-.8.1-.8.5v6.7c0 .3.2.6.5.7l7.1 3.1c.4.2.8-.1.8-.5v-6.7c0-.3-.2-.5-.4-.6Z" />
        </svg>
      );
    case 'dropbox':
      return (
        <svg className={dim} viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#0061FF" d="M7.5 4 2 7.5 7.5 11 12 7.5 7.5 4Zm9 0L12 7.5 16.5 11 22 7.5 16.5 4ZM2 14.5 7.5 18l4.5-3.5L7.5 11 2 14.5Zm14.5-3.5L12 14.5l4.5 3.5 5.5-3.5-5.5-3.5ZM12 15.8l-4.5 3.2-1.5-1v1.2L12 22l6-2.8V18l-1.5 1-4.5-3.2Z" />
        </svg>
      );
    case 'miro':
      return (
        <div className={`${badgeDim} bg-[#FFD02F] text-[#050038] flex items-center justify-center font-extrabold`}>
          M
        </div>
      );
    case 'postgres':
      return (
        <div className={`${badgeDim} bg-[#336791] text-white flex items-center justify-center`}>
          <Database className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        </div>
      );
    case 'zapier':
      return (
        <div className={`${badgeDim} bg-[#FF4F00] text-white flex items-center justify-center`}>
          <Zap className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        </div>
      );
    case 'context7':
      return (
        <div className={`${badgeDim} bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center`}>
          <BookOpen className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        </div>
      );
    case 'web':
      return (
        <div className={`${badgeDim} bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center`}>
          <Globe className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        </div>
      );
    default:
      return (
        <div className={`${badgeDim} bg-[#2563EB]/12 text-[#2563EB] dark:text-[#7AB3FF] flex items-center justify-center`}>
          <Plug className={size === 'xs' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} />
        </div>
      );
  }
}
