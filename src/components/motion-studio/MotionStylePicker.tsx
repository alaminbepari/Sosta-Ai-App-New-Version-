import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Palette } from 'lucide-react';
import type { ClaudeMotionStyle } from '../../../shared/claudeMotionArtifact';

export interface MotionStyleOption {
  value: ClaudeMotionStyle;
  label: string;
  description: string;
  dotClass: string;
}

export const MOTION_STYLE_OPTIONS: MotionStyleOption[] = [
  {
    value: 'auto',
    label: 'Auto',
    description: 'AI picks the best visual style',
    dotClass: 'bg-amber-500',
  },
  {
    value: 'kinetic-explainer',
    label: 'Kinetic / SaaS',
    description: 'Crisp typography & modern UI cards',
    dotClass: 'bg-emerald-500',
  },
  {
    value: 'infographic',
    label: 'Data & Charts',
    description: 'Animated stats, counters & graphs',
    dotClass: 'bg-sky-500',
  },
  {
    value: '3d-motion',
    label: '3D Glass UI',
    description: 'Layered depth, glow & glassmorphism',
    dotClass: 'bg-violet-500',
  },
  {
    value: 'storytelling',
    label: 'Storytelling',
    description: 'Cinematic pacing & narrative scenes',
    dotClass: 'bg-rose-500',
  },
  {
    value: '2d-cartoon',
    label: '2D Cartoon',
    description: 'Playful illustrated characters & motion',
    dotClass: 'bg-orange-500',
  },
  {
    value: 'neon-cyber',
    label: 'Neon Cyberpunk',
    description: 'Futuristic HUD glow & dark cyber grid',
    dotClass: 'bg-cyan-400',
  },
  {
    value: 'minimal-white',
    label: 'Apple Minimal',
    description: 'Crisp white editorial & bold type',
    dotClass: 'bg-neutral-900 dark:bg-white',
  },
  {
    value: 'whiteboard',
    label: 'Whiteboard Sketch',
    description: 'Animated hand-drawn SVG line art',
    dotClass: 'bg-teal-500',
  },
  {
    value: 'cinematic-doc',
    label: 'Dark Documentary',
    description: 'Moody spotlight & gold timeline visuals',
    dotClass: 'bg-yellow-500',
  },
  {
    value: 'retro-pop',
    label: 'Retro Comic Pop',
    description: 'Vibrant halftone & punchy pop-art',
    dotClass: 'bg-pink-500',
  },
  {
    value: 'islamic-gold',
    label: 'Islamic Geometric',
    description: 'Deep emerald & gold arabesque motifs',
    dotClass: 'bg-emerald-600',
  },
];

interface MotionStylePickerProps {
  value: ClaudeMotionStyle;
  onChange: (value: ClaudeMotionStyle) => void;
  direction?: 'up' | 'down';
  disabled?: boolean;
}

export const MotionStylePicker: React.FC<MotionStylePickerProps> = ({
  value,
  onChange,
  direction = 'up',
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const active =
    MOTION_STYLE_OPTIONS.find((opt) => opt.value === value) || MOTION_STYLE_OPTIONS[0];

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Motion Video Style"
        title="Choose Motion Graphics Visual Style"
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-45 border ${
          open
            ? 'bg-black/[0.07] dark:bg-white/[0.12] border-amber-500/50 text-[#0D0D0D] dark:text-white'
            : 'bg-black/[0.04] dark:bg-white/[0.06] border-transparent text-[#0D0D0D] dark:text-neutral-200 hover:bg-black/[0.08] dark:hover:bg-white/[0.1]'
        }`}
      >
        <Palette className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        <span>Style: {active.label}</span>
        <ChevronDown
          className={`w-3 h-3 text-[#8E8E93] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Motion Video Style Options"
          className={`absolute ${
            direction === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'
          } left-0 z-50 w-64 max-h-80 overflow-y-auto rounded-2xl bg-white dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] shadow-2xl p-1.5 space-y-0.5`}
        >
          <div className="px-2.5 py-1.5 border-b border-[#E5E5E5] dark:border-[#2e2e2e] mb-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6B6B6B] dark:text-neutral-400">
              Visual Style Preset
            </p>
          </div>
          {MOTION_STYLE_OPTIONS.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-left transition ${
                  isSelected
                    ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                    : 'hover:bg-[#F5F5F5] dark:hover:bg-[#2a2a2a] text-[#0D0D0D] dark:text-neutral-200'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${opt.dotClass}`}
                  />
                  <div className="min-w-0">
                    <p className={`text-xs truncate ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                      {opt.label}
                    </p>
                    <p className="text-[10px] text-[#6B6B6B] dark:text-neutral-400 truncate">
                      {opt.description}
                    </p>
                  </div>
                </div>
                {isSelected && <Check className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
