import React, { useEffect, useState } from 'react';
import type { ImageAspectRatio } from '../../shared/types';

interface CreatingImageCardProps {
  aspectRatio?: ImageAspectRatio;
}

const ASPECT_CLASS_MAP: Record<ImageAspectRatio, string> = {
  '1:1': 'aspect-square max-w-[360px]',
  '16:9': 'aspect-video max-w-[440px]',
  '9:16': 'aspect-[9/16] max-w-[280px]',
  '4:3': 'aspect-[4/3] max-w-[420px]',
  '3:4': 'aspect-[3/4] max-w-[340px]',
  '1:4': 'aspect-[1/4] max-w-[220px]',
  '1:8': 'aspect-[1/8] max-w-[180px]',
  '4:1': 'aspect-[4/1] max-w-[440px]',
  '8:1': 'aspect-[8/1] max-w-[440px]',
};

/**
 * ChatGPT-style dotted blue-matrix image generation placeholder with live percentage pill.
 */
export function CreatingImageCard({ aspectRatio = '1:1' }: CreatingImageCardProps) {
  const [progress, setProgress] = useState(8);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setProgress((prev) => {
        if (prev >= 94) return 94;
        const step = prev < 35 ? 6 : prev < 70 ? 4 : 2;
        return Math.min(94, prev + step);
      });
    }, 550);
    return () => window.clearInterval(interval);
  }, []);

  const aspectClass = ASPECT_CLASS_MAP[aspectRatio] || ASPECT_CLASS_MAP['1:1'];

  return (
    <div className="space-y-2.5 select-none" aria-live="polite" aria-label="Creating image">
      <p className="text-[13.5px] font-medium text-[#6B7280] dark:text-[#9CA3AF]">
        Creating image
      </p>
      <div
        className={`relative w-full ${aspectClass} rounded-2xl overflow-hidden bg-white dark:bg-[#171920] border border-[#EEF0F4] dark:border-[#262934]`}
      >
        {/* Soft animated blue dotted matrix */}
        <div
          className="absolute inset-0 animate-pulse"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(37, 99, 235, 0.72) 1.5px, transparent 1.7px)',
            backgroundSize: '14px 14px',
            maskImage:
              'radial-gradient(ellipse 82% 82% at 50% 50%, rgba(0,0,0,0.95) 35%, rgba(0,0,0,0.25) 85%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 82% 82% at 50% 50%, rgba(0,0,0,0.95) 35%, rgba(0,0,0,0.25) 85%, transparent 100%)',
          }}
        />
        {/* Subtle diagonal light sweep */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 30% 30%, rgba(59,130,246,0.12), transparent 55%), radial-gradient(circle at 75% 75%, rgba(37,99,235,0.14), transparent 55%)',
          }}
        />
        {/* Bottom-right percentage pill */}
        <div className="absolute bottom-3 right-3 px-3 py-1 rounded-full bg-white/95 dark:bg-[#232630]/95 border border-[#E5E7EB] dark:border-[#323644] shadow-sm text-[13px] font-semibold tabular-nums text-[#0B66FF] dark:text-[#60A5FA]">
          {progress}%
        </div>
      </div>
    </div>
  );
}
