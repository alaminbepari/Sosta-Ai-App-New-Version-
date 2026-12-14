import React from 'react';
import { AbsoluteFill } from 'remotion';
import type {
  FacetalkCharacterExpression,
  FacetalkCharacterPose,
  FacetalkCharacterRole,
  FacetalkEnvironmentType,
  FacetalkPropType,
  FacetalkSceneProp,
} from '../../../shared/facetalk';

export const CartoonEnvironmentLayer: React.FC<{
  environment?: FacetalkEnvironmentType;
  frame: number;
  scale: number;
  accentColor: string;
}> = ({ environment, frame, scale, accentColor }) => {
  if (!environment || environment === 'none') return null;

  const cloudShift = (frame * 0.45) % 140;
  const sway = Math.sin(frame * 0.05) * 3;

  const skyThemes: Record<Exclude<FacetalkEnvironmentType, 'none'>, { skyTop: string; skyBot: string; ground: string; groundTop: string }> = {
    'village-morning': { skyTop: '#38BDF8', skyBot: '#FEF3C7', ground: '#15803D', groundTop: '#22C55E' },
    'forest-trail': { skyTop: '#0F766E', skyBot: '#A7F3D0', ground: '#14532D', groundTop: '#166534' },
    classroom: { skyTop: '#FEF9C3', skyBot: '#FDE68A', ground: '#78350F', groundTop: '#92400E' },
    'city-street': { skyTop: '#1E293B', skyBot: '#475569', ground: '#1E293B', groundTop: '#334155' },
    'office-studio': { skyTop: '#1E1B4B', skyBot: '#312E81', ground: '#1E293B', groundTop: '#334155' },
    'home-living': { skyTop: '#FDE68A', skyBot: '#FED7AA', ground: '#7C2D12', groundTop: '#9A3412' },
    'night-sky': { skyTop: '#020617', skyBot: '#1E1B4B', ground: '#0F172A', groundTop: '#1E293B' },
    'market-bazaar': { skyTop: '#0EA5E9', skyBot: '#FDE047', ground: '#78350F', groundTop: '#B45309' },
    'space-cosmos': { skyTop: '#020617', skyBot: '#3B0764', ground: '#1E1B4B', groundTop: '#312E81' },
    'cyber-lab': { skyTop: '#090D16', skyBot: '#0F172A', ground: '#020617', groundTop: '#164E63' },
  };

  const theme = skyThemes[environment] || skyThemes['village-morning'];
  const isNight = environment === 'night-sky' || environment === 'space-cosmos' || environment === 'cyber-lab' || environment === 'city-street';

  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden', opacity: 0.92 }}>
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice" style={{ width: '100%', height: '100%' }}>
        <defs>
          <linearGradient id={`sky-${environment}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={theme.skyTop} />
            <stop offset="100%" stopColor={theme.skyBot} />
          </linearGradient>
        </defs>

        {/* Sky / Room Wall */}
        <rect x="0" y="0" width="1000" height="1000" fill={`url(#sky-${environment})`} />

        {/* Stars / Sun / Moon */}
        {isNight ? (
          <g>
            {[
              [120, 110], [260, 180], [420, 90], [640, 150], [820, 100], [910, 210], [180, 290], [740, 260],
            ].map(([sx, sy], i) => (
              <circle
                key={i}
                cx={sx}
                cy={sy}
                r={2.5 + ((frame + i * 7) % 12 === 0 ? 2 : 0)}
                fill="#FFFFFF"
                opacity={0.7 + Math.sin(frame * 0.08 + i) * 0.25}
              />
            ))}
            {environment !== 'cyber-lab' && (
              <circle cx="800" cy="170" r="46" fill="#FEF08A" opacity="0.9" />
            )}
          </g>
        ) : environment !== 'classroom' && environment !== 'home-living' && environment !== 'office-studio' ? (
          <g>
            <circle cx="820" cy="150" r="56" fill="#FDE047" opacity="0.92" />
            <circle cx="820" cy="150" r="78" fill="#FDE047" opacity="0.22" />
            {/* Drifting Clouds */}
            <g transform={`translate(${cloudShift - 40}, 0)`} opacity="0.85">
              <ellipse cx="190" cy="150" rx="68" ry="28" fill="#FFFFFF" />
              <ellipse cx="230" cy="135" rx="45" ry="26" fill="#FFFFFF" />
              <ellipse cx="560" cy="210" rx="75" ry="26" fill="#FFFFFF" />
              <ellipse cx="605" cy="195" rx="48" ry="24" fill="#FFFFFF" />
            </g>
          </g>
        ) : null}

        {/* Environment-Specific Scenery */}
        {(environment === 'village-morning' || environment === 'forest-trail') && (
          <g>
            <path d="M0 680 Q240 540 520 670 T1000 640 L1000 1000 L0 1000 Z" fill="#16A34A" opacity="0.65" />
            <path d="M0 720 Q340 620 680 710 T1000 690 L1000 1000 L0 1000 Z" fill={theme.groundTop} />
            {/* Village Hut */}
            {environment === 'village-morning' && (
              <g transform="translate(110, 520)">
                <rect x="20" y="75" width="140" height="95" rx="6" fill="#FEF3C7" stroke="#92400E" strokeWidth="4" />
                <polygon points="0,80 90,15 180,80" fill="#D97706" stroke="#78350F" strokeWidth="4" />
                <rect x="72" y="110" width="36" height="60" rx="4" fill="#78350F" />
                <rect x="34" y="102" width="26" height="26" rx="3" fill="#38BDF8" stroke="#78350F" strokeWidth="3" />
              </g>
            )}
            {/* Swaying Cartoon Trees */}
            {[740, 860, ...(environment === 'forest-trail' ? [120, 250] : [])].map((tx, idx) => (
              <g key={idx} transform={`translate(${tx}, 520) rotate(${sway * (idx % 2 === 0 ? 0.4 : -0.4)}, 30, 180)`}>
                <rect x="22" y="95" width="20" height="90" rx="4" fill="#78350F" />
                <circle cx="32" cy="70" r="48" fill="#15803D" />
                <circle cx="12" cy="86" r="34" fill="#16A34A" />
                <circle cx="52" cy="86" r="34" fill="#22C55E" />
              </g>
            ))}
          </g>
        )}

        {environment === 'classroom' && (
          <g>
            <rect x="140" y="150" width="720" height="310" rx="14" fill="#14532D" stroke="#92400E" strokeWidth="14" />
            <text x="500" y="255" textAnchor="middle" fill="#E2E8F0" fontSize="34" fontWeight="700" opacity="0.75">
              A + B = IDEA
            </text>
            <line x1="250" y1="310" x2="750" y2="310" stroke="#FDE047" strokeWidth="4" strokeDasharray="10 8" opacity="0.6" />
            <rect x="0" y="680" width="1000" height="320" fill={theme.groundTop} />
          </g>
        )}

        {environment === 'office-studio' && (
          <g>
            <rect x="90" y="160" width="320" height="240" rx="12" fill="#0EA5E9" opacity="0.35" stroke="#475569" strokeWidth="8" />
            <rect x="580" y="180" width="300" height="190" rx="10" fill="#1E293B" stroke={accentColor} strokeWidth="4" opacity="0.75" />
            <rect x="0" y="690" width="1000" height="310" fill={theme.groundTop} />
          </g>
        )}

        {environment === 'home-living' && (
          <g>
            <rect x="120" y="180" width="220" height="180" rx="10" fill="#BAE6FD" stroke="#9A3412" strokeWidth="10" />
            <line x1="230" y1="180" x2="230" y2="360" stroke="#9A3412" strokeWidth="6" />
            <line x1="120" y1="270" x2="340" y2="270" stroke="#9A3412" strokeWidth="6" />
            {/* Sofa silhouette */}
            <rect x="540" y="540" width="320" height="140" rx="22" fill="#EA580C" opacity="0.82" />
            <rect x="0" y="680" width="1000" height="320" fill={theme.groundTop} />
          </g>
        )}

        {(environment === 'city-street' || environment === 'market-bazaar') && (
          <g>
            {[70, 210, 380, 560, 730, 860].map((bx, i) => {
              const bh = 250 + (i % 3) * 80;
              return (
                <g key={i}>
                  <rect
                    x={bx}
                    y={690 - bh}
                    width="115"
                    height={bh}
                    rx="6"
                    fill={environment === 'market-bazaar' ? (i % 2 === 0 ? '#F59E0B' : '#DC2626') : '#0F172A'}
                    opacity="0.88"
                  />
                  <rect x={bx + 20} y={715 - bh} width="24" height="32" rx="3" fill="#FDE047" opacity="0.75" />
                  <rect x={bx + 65} y={715 - bh} width="24" height="32" rx="3" fill="#FDE047" opacity="0.55" />
                </g>
              );
            })}
            <rect x="0" y="690" width="1000" height="310" fill={theme.groundTop} />
            <line x1="0" y1="780" x2="1000" y2="780" stroke="#FACC15" strokeWidth="6" strokeDasharray="36 28" opacity="0.6" />
          </g>
        )}

        {(environment === 'space-cosmos' || environment === 'cyber-lab') && (
          <g>
            <circle cx="230" cy="240" r="65" fill={accentColor} opacity="0.35" />
            <ellipse cx="230" cy="240" rx="115" ry="24" fill="none" stroke="#FFFFFF" strokeWidth="4" opacity="0.4" transform="rotate(-18 230 240)" />
            <rect x="0" y="700" width="1000" height="300" fill={theme.groundTop} opacity="0.85" />
            <line x1="0" y1="700" x2="1000" y2="700" stroke={accentColor} strokeWidth="4" opacity="0.75" />
          </g>
        )}

        {environment === 'night-sky' && (
          <g>
            <path d="M0 700 Q300 620 650 695 T1000 675 L1000 1000 L0 1000 Z" fill={theme.groundTop} />
          </g>
        )}

        {/* Ground Base */}
        <rect x="0" y="740" width="1000" height="260" fill={theme.ground} opacity="0.72" />
      </svg>

      {/* Readability Scrim */}
      <AbsoluteFill
        style={{
          background: 'linear-gradient(180deg, rgba(0,0,0,0.28) 0%, rgba(0,0,0,0.08) 45%, rgba(0,0,0,0.45) 100%)',
        }}
      />
      <div style={{ display: 'none' }}>{Math.round(scale * 10)}</div>
    </AbsoluteFill>
  );
};

const HERO_VEHICLE_TYPES = new Set<FacetalkPropType>([
  'rickshaw',
  'van',
  'bike',
  'bicycle',
  'car',
  'bus',
  'boat',
  'market-stall',
]);

const SpokedWheel: React.FC<{ cx: number | string; cy: number | string; r: number | string; rot: number; rimColor?: string }> = ({
  cx,
  cy,
  r,
  rot,
  rimColor = '#E2E8F0',
}) => {
  const nr = Number(r);
  return (
    <g transform={`translate(${cx}, ${cy}) rotate(${rot})`}>
      <circle cx="0" cy="0" r={nr} fill="none" stroke="#0F172A" strokeWidth="4.5" />
      <circle cx="0" cy="0" r={nr - 2.5} fill="none" stroke={rimColor} strokeWidth="2" />
      <line x1={-nr + 3} y1="0" x2={nr - 3} y2="0" stroke={rimColor} strokeWidth="1.8" />
      <line x1="0" y1={-nr + 3} x2="0" y2={nr - 3} stroke={rimColor} strokeWidth="1.8" />
      <line x1={-(nr - 4) * 0.7} y1={-(nr - 4) * 0.7} x2={(nr - 4) * 0.7} y2={(nr - 4) * 0.7} stroke={rimColor} strokeWidth="1.5" />
      <line x1={-(nr - 4) * 0.7} y1={(nr - 4) * 0.7} x2={(nr - 4) * 0.7} y2={-(nr - 4) * 0.7} stroke={rimColor} strokeWidth="1.5" />
      <circle cx="0" cy="0" r="3" fill="#F59E0B" />
    </g>
  );
};

export const CartoonPropGraphic: React.FC<{
  type: FacetalkPropType;
  size: number;
  accentColor: string;
  frame?: number;
}> = ({ type, size, accentColor, frame = 0 }) => {
  const wheelRot = frame * 9;

  switch (type) {
    case 'rickshaw':
      return (
        <svg width={size * 1.45} height={size} viewBox="0 0 180 120">
          {/* Ground shadow */}
          <ellipse cx="90" cy="112" rx="74" ry="6" fill="rgba(0,0,0,0.28)" />
          {/* Colorful Hood / Canopy */}
          <path d="M22 68 Q18 22 62 20 L84 20 Q92 42 86 68 Z" fill="#EF4444" stroke="#FDE047" strokeWidth="3" />
          <path d="M24 44 L86 44" stroke="#22C55E" strokeWidth="4" />
          <circle cx="48" cy="34" r="6" fill="#FDE047" />
          {/* Passenger Seat & Body */}
          <rect x="34" y="64" width="52" height="20" rx="5" fill="#1D4ED8" stroke="#FACC15" strokeWidth="2.5" />
          <path d="M86 76 L132 76 L142 46 L132 46" fill="none" stroke="#16A34A" strokeWidth="5" strokeLinecap="round" />
          {/* Driver Saddle & Handlebars */}
          <rect x="104" y="54" width="16" height="6" rx="3" fill="#1E293B" />
          <line x1="112" y1="60" x2="112" y2="82" stroke="#16A34A" strokeWidth="4" />
          <path d="M132 46 L148 40 M132 46 L144 50" stroke="#CBD5E1" strokeWidth="3.5" strokeLinecap="round" />
          {/* Headlight */}
          <circle cx="145" cy="56" r="4" fill="#FDE047" />
          {/* 3 Spoked Wheels */}
          <SpokedWheel cx="46" cy="92" r="18" rot={wheelRot} rimColor="#FDE047" />
          <SpokedWheel cx="72" cy="92" r="17" rot={wheelRot} rimColor="#FDE047" />
          <SpokedWheel cx="142" cy="92" r="18" rot={wheelRot} rimColor="#FDE047" />
        </svg>
      );
    case 'van':
      return (
        <svg width={size * 1.45} height={size} viewBox="0 0 180 120">
          <ellipse cx="90" cy="112" rx="76" ry="6" fill="rgba(0,0,0,0.28)" />
          {/* Flatbed Cargo & Crates */}
          <rect x="18" y="68" width="84" height="14" rx="3" fill="#92400E" stroke="#FDE047" strokeWidth="2.5" />
          <rect x="26" y="42" width="32" height="26" rx="3" fill="#F59E0B" stroke="#78350F" strokeWidth="2.5" />
          <rect x="62" y="48" width="32" height="20" rx="3" fill="#10B981" stroke="#065F46" strokeWidth="2.5" />
          {/* Van Frame & Handlebar */}
          <path d="M102 78 L138 78 L146 44 L132 42" fill="none" stroke="#0284C7" strokeWidth="5" strokeLinecap="round" />
          <rect x="110" y="54" width="16" height="6" rx="3" fill="#0F172A" />
          <line x1="118" y1="60" x2="118" y2="82" stroke="#0284C7" strokeWidth="4" />
          <SpokedWheel cx="44" cy="92" r="18" rot={wheelRot} />
          <SpokedWheel cx="82" cy="92" r="18" rot={wheelRot} />
          <SpokedWheel cx="144" cy="92" r="18" rot={wheelRot} />
        </svg>
      );
    case 'bike':
      return (
        <svg width={size * 1.35} height={size} viewBox="0 0 160 110">
          <ellipse cx="80" cy="102" rx="64" ry="5" fill="rgba(0,0,0,0.28)" />
          {/* Motorcycle Body */}
          <path d="M40 62 Q72 44 108 52 L124 38 L132 42" fill="none" stroke={accentColor} strokeWidth="7" strokeLinecap="round" />
          <path d="M52 54 Q76 48 96 58 L88 74 L48 74 Z" fill={accentColor} stroke="#FFFFFF" strokeWidth="2" />
          <rect x="48" y="48" width="32" height="8" rx="4" fill="#0F172A" />
          {/* Headlight + Beam */}
          <circle cx="126" cy="48" r="5" fill="#FDE047" />
          <polygon points="131,45 156,36 156,60 131,51" fill="#FDE047" opacity="0.25" />
          <SpokedWheel cx="40" cy="84" r="17" rot={wheelRot} rimColor="#94A3B8" />
          <SpokedWheel cx="122" cy="84" r="17" rot={wheelRot} rimColor="#94A3B8" />
        </svg>
      );
    case 'bicycle':
      return (
        <svg width={size * 1.35} height={size} viewBox="0 0 160 110">
          <ellipse cx="80" cy="102" rx="60" ry="5" fill="rgba(0,0,0,0.25)" />
          <polygon points="40,84 74,52 106,52 80,84" fill="none" stroke={accentColor} strokeWidth="4.5" strokeLinejoin="round" />
          <line x1="106" y1="52" x2="120" y2="84" stroke={accentColor} strokeWidth="4.5" />
          <line x1="102" y1="40" x2="118" y2="40" stroke="#E2E8F0" strokeWidth="4" strokeLinecap="round" />
          <rect x="66" y="45" width="16" height="6" rx="3" fill="#0F172A" />
          <SpokedWheel cx="40" cy="84" r="18" rot={wheelRot} />
          <SpokedWheel cx="120" cy="84" r="18" rot={wheelRot} />
        </svg>
      );
    case 'car':
      return (
        <svg width={size * 1.4} height={size} viewBox="0 0 170 110">
          <ellipse cx="85" cy="100" rx="70" ry="6" fill="rgba(0,0,0,0.3)" />
          <path d="M18 68 L28 42 Q42 32 70 32 L106 32 Q126 34 136 52 L154 58 L154 80 L18 80 Z" fill={accentColor} stroke="#FFFFFF" strokeWidth="2.5" />
          <path d="M40 42 L68 42 L68 56 L32 56 Z M76 42 L110 42 L124 56 L76 56 Z" fill="#BAE6FD" opacity="0.9" />
          <circle cx="148" cy="64" r="5" fill="#FDE047" />
          <SpokedWheel cx="46" cy="82" r="15" rot={wheelRot} rimColor="#E2E8F0" />
          <SpokedWheel cx="126" cy="82" r="15" rot={wheelRot} rimColor="#E2E8F0" />
        </svg>
      );
    case 'bus':
      return (
        <svg width={size * 1.5} height={size} viewBox="0 0 190 110">
          <ellipse cx="95" cy="102" rx="80" ry="6" fill="rgba(0,0,0,0.3)" />
          <rect x="16" y="24" width="156" height="58" rx="10" fill="#F59E0B" stroke="#FFFFFF" strokeWidth="2.5" />
          {[28, 58, 88, 118].map((wx, i) => (
            <rect key={i} x={wx} y="34" width="22" height="20" rx="3" fill="#E0F2FE" />
          ))}
          <rect x="146" y="34" width="20" height="24" rx="4" fill="#BAE6FD" />
          <SpokedWheel cx="48" cy="84" r="15" rot={wheelRot} />
          <SpokedWheel cx="142" cy="84" r="15" rot={wheelRot} />
        </svg>
      );
    case 'boat':
      return (
        <svg width={size * 1.4} height={size} viewBox="0 0 170 110">
          <path d="M18 72 L152 72 L134 94 L36 94 Z" fill="#92400E" stroke="#FDE047" strokeWidth="2.5" />
          <line x1="85" y1="18" x2="85" y2="72" stroke="#E2E8F0" strokeWidth="4" />
          <polygon points="88,20 134,58 88,64" fill="#F8FAFC" opacity="0.95" />
          <path d="M10 96 Q45 88 85 96 T160 96" fill="none" stroke="#38BDF8" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );
    case 'market-stall':
      return (
        <svg width={size * 1.35} height={size} viewBox="0 0 160 120">
          <rect x="20" y="64" width="120" height="44" rx="4" fill="#B45309" stroke="#FDE047" strokeWidth="2.5" />
          <line x1="26" y1="36" x2="26" y2="64" stroke="#78350F" strokeWidth="5" />
          <line x1="134" y1="36" x2="134" y2="64" stroke="#78350F" strokeWidth="5" />
          <polygon points="10,40 24,14 136,14 150,40" fill="#EF4444" stroke="#FFFFFF" strokeWidth="2.5" />
          <circle cx="52" cy="58" r="7" fill="#22C55E" />
          <circle cx="72" cy="58" r="7" fill="#F59E0B" />
          <circle cx="92" cy="58" r="7" fill="#EF4444" />
          <circle cx="112" cy="58" r="7" fill="#FACC15" />
        </svg>
      );
    case 'laptop':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <rect x="14" y="16" width="52" height="34" rx="5" fill="#1E293B" stroke="#E2E8F0" strokeWidth="3" />
          <rect x="20" y="22" width="40" height="22" rx="2" fill={accentColor} opacity="0.85" />
          <path d="M6 54 L74 54 L68 64 L12 64 Z" fill="#94A3B8" />
        </svg>
      );
    case 'book':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <path d="M12 20 Q26 14 40 22 Q54 14 68 20 L68 58 Q54 52 40 60 Q26 52 12 58 Z" fill="#FEF3C7" stroke="#92400E" strokeWidth="3" />
          <line x1="40" y1="22" x2="40" y2="60" stroke="#92400E" strokeWidth="3" />
        </svg>
      );
    case 'coffee-cup':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <path d="M20 30 L56 30 L52 60 Q38 66 24 60 Z" fill="#FFFFFF" stroke="#78350F" strokeWidth="3" />
          <path d="M56 35 Q68 35 68 45 Q68 53 54 53" fill="none" stroke="#FFFFFF" strokeWidth="4" />
          <path d="M30 20 Q34 12 30 8 M42 20 Q46 12 42 8" stroke="#FDE047" strokeWidth="3" fill="none" strokeLinecap="round" />
        </svg>
      );
    case 'phone':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <rect x="24" y="10" width="32" height="60" rx="7" fill="#0F172A" stroke="#E2E8F0" strokeWidth="3" />
          <rect x="28" y="18" width="24" height="40" rx="3" fill={accentColor} opacity="0.9" />
          <circle cx="40" cy="64" r="2.5" fill="#E2E8F0" />
        </svg>
      );
    case 'rocket':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <path d="M40 8 Q56 26 52 52 L28 52 Q24 26 40 8 Z" fill="#F8FAFC" stroke="#0F172A" strokeWidth="3" />
          <circle cx="40" cy="30" r="7" fill="#38BDF8" />
          <path d="M28 42 L16 56 L28 54 Z M52 42 L64 56 L52 54 Z" fill={accentColor} />
          <path d="M34 54 L40 72 L46 54 Z" fill="#F59E0B" />
        </svg>
      );
    case 'money-bag':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <path d="M30 20 L50 20 L46 28 L34 28 Z" fill="#D97706" />
          <path d="M24 30 Q14 52 24 64 Q40 70 56 64 Q66 52 56 30 Z" fill="#F59E0B" stroke="#78350F" strokeWidth="3" />
          <text x="40" y="54" textAnchor="middle" fill="#78350F" fontSize="22" fontWeight="900">৳</text>
        </svg>
      );
    case 'trophy':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <path d="M22 18 L58 18 L52 44 Q40 52 28 44 Z" fill="#FACC15" stroke="#854D0E" strokeWidth="3" />
          <rect x="36" y="46" width="8" height="14" fill="#CA8A04" />
          <rect x="26" y="60" width="28" height="8" rx="3" fill="#854D0E" />
        </svg>
      );
    case 'lightbulb':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <circle cx="40" cy="32" r="18" fill="#FDE047" stroke="#CA8A04" strokeWidth="3" />
          <rect x="32" y="50" width="16" height="14" rx="4" fill="#94A3B8" />
        </svg>
      );
    case 'clock':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <circle cx="40" cy="40" r="26" fill="#FFFFFF" stroke={accentColor} strokeWidth="5" />
          <line x1="40" y1="40" x2="40" y2="24" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" />
          <line x1="40" y1="40" x2="52" y2="44" stroke={accentColor} strokeWidth="4" strokeLinecap="round" />
        </svg>
      );
    case 'megaphone':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <path d="M16 34 L58 18 L58 58 L16 44 Z" fill={accentColor} stroke="#FFFFFF" strokeWidth="3" />
          <rect x="24" y="44" width="10" height="18" rx="3" fill="#334155" />
        </svg>
      );
    case 'gift-box':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <rect x="16" y="30" width="48" height="36" rx="4" fill="#EF4444" stroke="#FFFFFF" strokeWidth="2.5" />
          <rect x="36" y="30" width="8" height="36" fill="#FDE047" />
          <rect x="14" y="24" width="52" height="10" rx="3" fill="#DC2626" />
        </svg>
      );
    case 'camera':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <rect x="12" y="24" width="56" height="38" rx="8" fill="#1E293B" stroke="#E2E8F0" strokeWidth="3" />
          <circle cx="40" cy="43" r="12" fill={accentColor} stroke="#FFFFFF" strokeWidth="3" />
        </svg>
      );
    case 'house':
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <rect x="18" y="36" width="44" height="32" rx="3" fill="#FEF3C7" stroke="#92400E" strokeWidth="3" />
          <polygon points="10,38 40,14 70,38" fill={accentColor} stroke="#78350F" strokeWidth="3" />
          <rect x="34" y="48" width="12" height="20" fill="#78350F" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 80 80">
          <rect x="14" y="18" width="52" height="38" rx="6" fill="#1E293B" stroke={accentColor} strokeWidth="3" />
          <polyline points="22,46 34,34 44,40 58,24" fill="none" stroke={accentColor} strokeWidth="4" strokeLinecap="round" />
        </svg>
      );
  }
};

export const CartoonPropsLayer: React.FC<{
  propsList?: FacetalkSceneProp[];
  frame: number;
  scale: number;
  accentColor: string;
}> = ({ propsList, frame, scale, accentColor }) => {
  if (!propsList || propsList.length === 0) return null;

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {propsList.slice(0, 4).map((prop, idx) => {
        const isHero = prop.size === 'hero' || HERO_VEHICLE_TYPES.has(prop.type);
        const motion = prop.motion || (isHero ? 'drive-right' : 'float');
        const dy =
          motion === 'bounce' || motion === 'drive-right' || motion === 'drive-left'
            ? -Math.abs(Math.sin(frame * 0.25 + idx)) * (isHero ? 4 : 12) * scale
            : motion === 'float'
            ? Math.sin(frame * 0.07 + idx * 1.4) * 9 * scale
            : 0;
        const dx =
          motion === 'drive-right'
            ? (((frame * 2.2) % 90) - 45) * scale
            : motion === 'drive-left'
            ? (45 - ((frame * 2.2) % 90)) * scale
            : 0;
        const rot = motion === 'spin-slow' ? frame * 1.2 : isHero ? 0 : Math.sin(frame * 0.05 + idx) * 4;
        const sc = motion === 'pulse' ? 1 + Math.sin(frame * 0.14 + idx) * 0.08 : 1;

        const heroPos: Record<FacetalkSceneProp['position'], React.CSSProperties> = {
          left: { left: '6%', bottom: '25%' },
          center: { left: '50%', bottom: '25%', transform: 'translateX(-50%)' },
          right: { right: '6%', bottom: '25%' },
          'top-left': { left: '8%', top: '18%' },
          'top-right': { right: '8%', top: '18%' },
        };
        const normalPos: Record<FacetalkSceneProp['position'], React.CSSProperties> = {
          left: { left: '7%', bottom: '28%' },
          center: { left: '50%', bottom: '30%', transform: 'translateX(-50%)' },
          right: { right: '7%', bottom: '28%' },
          'top-left': { left: '8%', top: '16%' },
          'top-right': { right: '8%', top: '16%' },
        };

        const basePos = (isHero ? heroPos : normalPos)[prop.position] || normalPos.right;
        const baseTransform = basePos.transform ? `${basePos.transform} ` : '';

        return (
          <div
            key={`${prop.type}-${idx}`}
            style={{
              position: 'absolute',
              ...basePos,
              transform: `${baseTransform}translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(${sc})`,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 4 * scale,
              filter: 'drop-shadow(0 12px 20px rgba(0,0,0,0.45))',
            }}
          >
            {isHero ? (
              <CartoonPropGraphic
                type={prop.type}
                size={Math.round(158 * scale)}
                accentColor={accentColor}
                frame={frame}
              />
            ) : (
              <div
                style={{
                  padding: 8 * scale,
                  borderRadius: 16 * scale,
                  background: 'rgba(15,23,42,0.55)',
                  border: `1.5px solid ${accentColor}66`,
                  backdropFilter: 'blur(6px)',
                }}
              >
                <CartoonPropGraphic
                  type={prop.type}
                  size={Math.round(56 * scale)}
                  accentColor={accentColor}
                  frame={frame}
                />
              </div>
            )}
            {prop.label && (
              <span
                style={{
                  fontSize: Math.max(10, 12 * scale),
                  fontWeight: 700,
                  color: '#FFFFFF',
                  background: 'rgba(0,0,0,0.75)',
                  padding: `${2 * scale}px ${8 * scale}px`,
                  borderRadius: 999,
                }}
              >
                {prop.label}
              </span>
            )}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

export const CartoonCastMember: React.FC<{
  role: FacetalkCharacterRole;
  expression: FacetalkCharacterExpression;
  pose?: FacetalkCharacterPose;
  facing?: 'left' | 'right';
  isSpeaking?: boolean;
  mouthOpen: number;
  blink: boolean;
  frame: number;
  scale: number;
  accentColor: string;
  name?: string;
}> = ({
  role,
  expression,
  pose = 'talking',
  facing = 'right',
  isSpeaking = true,
  mouthOpen,
  blink,
  frame,
  scale,
  accentColor,
  name,
}) => {
  const paletteMap: Record<
    FacetalkCharacterRole,
    { skin: string; shirt: string; pants: string; hair: string; accessory?: 'glasses' | 'beard' | 'bow' | 'cap' | 'antenna' }
  > = {
    boy: { skin: '#F6C9A5', shirt: '#3B82F6', pants: '#1E293B', hair: '#1E293B' },
    girl: { skin: '#F7CEB0', shirt: '#EC4899', pants: '#831843', hair: '#3B1D0E', accessory: 'bow' },
    founder: { skin: '#ECC19C', shirt: '#0F172A', pants: '#334155', hair: '#111827', accessory: 'glasses' },
    robot: { skin: '#CBD5E1', shirt: '#334155', pants: '#1E293B', hair: accentColor, accessory: 'antenna' },
    elder: { skin: '#E9BE9A', shirt: '#92400E', pants: '#451A03', hair: '#E2E8F0', accessory: 'beard' },
    teacher: { skin: '#F4C6A0', shirt: '#059669', pants: '#064E3B', hair: '#1E293B', accessory: 'glasses' },
    merchant: { skin: '#E7B992', shirt: '#D97706', pants: '#78350F', hair: '#1F2937', accessory: 'cap' },
    kid: { skin: '#FAD4B8', shirt: '#8B5CF6', pants: '#4C1D95', hair: '#292524', accessory: 'cap' },
  };

  const c = paletteMap[role] || paletteMap.boy;
  const activeMouth = isSpeaking ? mouthOpen : 0.1;
  const bobY =
    pose === 'walking'
      ? Math.abs(Math.sin(frame * 0.24)) * -8
      : pose === 'celebrating'
      ? Math.abs(Math.sin(frame * 0.28)) * -14
      : Math.sin(frame * 0.08) * 2.5;
  const legStride = pose === 'walking' ? Math.sin(frame * 0.24) * 22 : pose === 'celebrating' ? 10 : 0;
  const rightArmRot =
    pose === 'celebrating'
      ? -125 + Math.sin(frame * 0.3) * 14
      : pose === 'pointing'
      ? -72
      : pose === 'walking'
      ? Math.sin(frame * 0.24) * 20
      : isSpeaking
      ? -18 + Math.sin(frame * 0.22) * 14
      : 6;
  const leftArmRot =
    pose === 'celebrating'
      ? 125 - Math.sin(frame * 0.3) * 14
      : pose === 'walking'
      ? -Math.sin(frame * 0.24) * 20
      : pose === 'thinking'
      ? -110
      : 8;

  const browOffset = expression === 'angry' ? 4 : expression === 'surprised' || expression === 'excited' ? -4 : 0;
  const browTilt = expression === 'angry' ? 14 : expression === 'confused' ? -10 : 0;
  const mouthHeight = Math.max(3, activeMouth * 19);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        transform: `translateY(${bobY * scale}px)`,
      }}
    >
      <svg
        width={175 * scale}
        height={270 * scale}
        viewBox="0 0 220 340"
        style={{
          transform: facing === 'left' ? 'scaleX(-1)' : undefined,
          filter: 'drop-shadow(0 14px 24px rgba(0,0,0,0.42))',
        }}
      >
        {/* Ground Shadow */}
        <ellipse cx="110" cy="322" rx="44" ry="8" fill="rgba(0,0,0,0.28)" />

        {/* Left Leg & Shoe */}
        <g transform={`rotate(${legStride}, 94, 240)`}>
          <rect x="82" y="236" width="20" height="72" rx="9" fill={c.pants} />
          <path d="M78 304 L106 304 Q112 316 96 318 L78 318 Z" fill="#0F172A" />
        </g>

        {/* Right Leg & Shoe */}
        <g transform={`rotate(${-legStride}, 126, 240)`}>
          <rect x="118" y="236" width="20" height="72" rx="9" fill={c.pants} />
          <path d="M114 304 L144 304 Q150 316 134 318 L114 318 Z" fill="#0F172A" />
        </g>

        {/* Left Arm + Hand */}
        <g transform={`rotate(${leftArmRot}, 70, 166)`}>
          <rect x="52" y="160" width="18" height="66" rx="9" fill={c.shirt} />
          <circle cx="61" cy="228" r="9" fill={c.skin} />
        </g>

        {/* Torso / Outfit */}
        <rect x="68" y="152" width="84" height="94" rx="22" fill={c.shirt} />
        {/* Belt / Chest Detail */}
        <rect x="68" y="226" width="84" height="10" rx="3" fill="#0F172A" opacity="0.65" />
        {role === 'robot' && (
          <circle cx="110" cy="192" r="12" fill={accentColor} stroke="#FFFFFF" strokeWidth="3" />
        )}
        {role === 'founder' && (
          <polygon points="104,158 116,158 114,205 110,214 106,205" fill="#F59E0B" />
        )}

        {/* Right Arm + Hand */}
        <g transform={`rotate(${rightArmRot}, 150, 166)`}>
          <rect x="150" y="160" width="18" height="66" rx="9" fill={c.shirt} />
          <circle cx="159" cy="228" r="9" fill={c.skin} />
        </g>

        {/* Neck */}
        <rect x="97" y="134" width="26" height="24" rx="10" fill={c.skin} />

        {/* Head */}
        <rect
          x="62"
          y="40"
          width="96"
          height="104"
          rx={role === 'robot' ? 20 : 48}
          fill={c.skin}
        />

        {/* Hair / Accessories */}
        {c.accessory === 'antenna' ? (
          <g>
            <line x1="110" y1="40" x2="110" y2="14" stroke="#94A3B8" strokeWidth="5" />
            <circle cx="110" cy="12" r="8" fill={accentColor} />
          </g>
        ) : c.accessory === 'cap' ? (
          <g>
            <path d="M62 70 C62 32, 158 32, 158 70 Z" fill={accentColor} />
            <path d="M106 60 L172 66 L166 74 L106 70 Z" fill="#0F172A" />
          </g>
        ) : (
          <path d="M60 78 C62 30, 158 30, 160 78 C142 56, 78 56, 60 78 Z" fill={c.hair} />
        )}

        {c.accessory === 'bow' && (
          <g transform="translate(142, 46)">
            <circle cx="0" cy="0" r="8" fill="#F43F5E" />
            <circle cx="-10" cy="-4" r="6" fill="#FB7185" />
            <circle cx="10" cy="4" r="6" fill="#FB7185" />
          </g>
        )}

        {/* Eyebrows */}
        <line
          x1="79"
          y1={76 + browOffset}
          x2="97"
          y2={76 + browOffset}
          stroke="#1E293B"
          strokeWidth="4"
          strokeLinecap="round"
          transform={`rotate(${browTilt}, 88, ${76 + browOffset})`}
        />
        <line
          x1="123"
          y1={76 + browOffset}
          x2="141"
          y2={76 + browOffset}
          stroke="#1E293B"
          strokeWidth="4"
          strokeLinecap="round"
          transform={`rotate(${-browTilt}, 132, ${76 + browOffset})`}
        />

        {/* Eyes */}
        {blink ? (
          <>
            <path d="M78 90 Q88 96 98 90" stroke="#0F172A" strokeWidth="3.5" fill="none" strokeLinecap="round" />
            <path d="M122 90 Q132 96 142 90" stroke="#0F172A" strokeWidth="3.5" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <>
            <circle cx="88" cy="90" r="8" fill="#0F172A" />
            <circle cx="132" cy="90" r="8" fill="#0F172A" />
            <circle cx="90" cy="87" r="2.6" fill="#FFFFFF" />
            <circle cx="134" cy="87" r="2.6" fill="#FFFFFF" />
          </>
        )}

        {/* Glasses */}
        {c.accessory === 'glasses' && (
          <g stroke="#0F172A" strokeWidth="3" fill="rgba(255,255,255,0.16)">
            <rect x="74" y="78" width="28" height="22" rx="6" />
            <rect x="118" y="78" width="28" height="22" rx="6" />
            <line x1="102" y1="89" x2="118" y2="89" />
          </g>
        )}

        {/* Elder Beard */}
        {c.accessory === 'beard' && (
          <path d="M72 116 Q110 156 148 116 Q142 140 110 146 Q78 140 72 116 Z" fill="#E2E8F0" opacity="0.95" />
        )}

        {/* Lip-Synced Mouth */}
        {activeMouth > 0.16 ? (
          <ellipse cx="110" cy="120" rx={11 + activeMouth * 5} ry={mouthHeight / 2 + 2} fill="#7F1D1D" />
        ) : (
          <path
            d={expression === 'angry' || expression === 'confused' ? 'M98 123 Q110 117 122 123' : 'M96 119 Q110 129 124 119'}
            stroke="#7F1D1D"
            strokeWidth="3.5"
            fill="none"
            strokeLinecap="round"
          />
        )}
      </svg>

      {name && (
        <span
          style={{
            marginTop: -6 * scale,
            fontSize: Math.max(10, 12 * scale),
            fontWeight: 700,
            color: '#FFFFFF',
            background: 'rgba(15,23,42,0.78)',
            border: `1px solid ${accentColor}66`,
            padding: `${2 * scale}px ${10 * scale}px`,
            borderRadius: 999,
          }}
        >
          {name}
        </span>
      )}
    </div>
  );
};
