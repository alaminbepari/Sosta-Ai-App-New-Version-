import React from 'react';
import {
  AbsoluteFill,
  Video,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {
  RawFootageFaceTalkPlan,
  RawFootageFaceTalkTheme,
} from '../../../shared/facetalk';

export interface RawFootageFaceTalkCompositionProps {
  plan: RawFootageFaceTalkPlan;
  footageUrl?: string;
  muted?: boolean;
}

const THEME_STYLES: Record<
  RawFootageFaceTalkTheme,
  {
    accent: string;
    accentBg: string;
    accentText: string;
    cardBg: string;
    cardBorder: string;
    captionBg: string;
    captionText: string;
  }
> = {
  'studio-amber': {
    accent: '#F59E0B',
    accentBg: '#F59E0B',
    accentText: '#111111',
    cardBg: 'rgba(13, 15, 22, 0.82)',
    cardBorder: 'rgba(245, 158, 11, 0.45)',
    captionBg: 'rgba(10, 12, 18, 0.78)',
    captionText: '#FFFFFF',
  },
  'clean-white': {
    accent: '#FFFFFF',
    accentBg: '#FFFFFF',
    accentText: '#0F172A',
    cardBg: 'rgba(15, 23, 42, 0.78)',
    cardBorder: 'rgba(255, 255, 255, 0.35)',
    captionBg: 'rgba(15, 23, 42, 0.76)',
    captionText: '#FFFFFF',
  },
  'editorial-indigo': {
    accent: '#6366F1',
    accentBg: '#6366F1',
    accentText: '#FFFFFF',
    cardBg: 'rgba(15, 18, 36, 0.84)',
    cardBorder: 'rgba(129, 140, 248, 0.5)',
    captionBg: 'rgba(15, 18, 36, 0.8)',
    captionText: '#FFFFFF',
  },
  'creator-emerald': {
    accent: '#10B981',
    accentBg: '#10B981',
    accentText: '#052E16',
    cardBg: 'rgba(7, 24, 20, 0.82)',
    cardBorder: 'rgba(52, 211, 153, 0.45)',
    captionBg: 'rgba(7, 24, 20, 0.78)',
    captionText: '#FFFFFF',
  },
};

export function computeZoomTransformAtTime(
  plan: RawFootageFaceTalkPlan,
  timeSec: number
): { scale: number; panX: number; panY: number } {
  if (!plan.enableDynamicZoom || !plan.zoomBeats?.length) {
    return { scale: 1, panX: 0, panY: 0 };
  }
  const activeBeat =
    plan.zoomBeats.find((b) => timeSec >= b.startSec && timeSec <= b.endSec) ||
    plan.zoomBeats[plan.zoomBeats.length - 1];
  if (!activeBeat) return { scale: 1, panX: 0, panY: 0 };
  const span = Math.max(0.25, activeBeat.endSec - activeBeat.startSec);
  const t = Math.max(0, Math.min(1, (timeSec - activeBeat.startSec) / span));
  // Smooth easeInOutSine
  const eased = -(Math.cos(Math.PI * t) - 1) / 2;
  const scale = activeBeat.scaleFrom + (activeBeat.scaleTo - activeBeat.scaleFrom) * eased;
  const panX = (activeBeat.panX || 0) * eased;
  const panY = (activeBeat.panY || 0) * eased;
  return { scale, panX, panY };
}

export const RawFootageFaceTalkComposition: React.FC<RawFootageFaceTalkCompositionProps> = ({
  plan,
  footageUrl,
  muted = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const timeSec = frame / Math.max(1, fps);
  const progressRatio = Math.max(0, Math.min(1, frame / Math.max(1, durationInFrames - 1)));
  const theme = THEME_STYLES[plan.theme] || THEME_STYLES['studio-amber'];
  const isVertical = height > width;

  const { scale, panX, panY } = computeZoomTransformAtTime(plan, timeSec);

  const activeCaption = plan.showCaptions
    ? plan.captions.find((c) => timeSec >= c.startSec && timeSec <= c.endSec)
    : undefined;

  const activeCallout = plan.callouts.find((c) => timeSec >= c.startSec && timeSec <= c.endSec);

  // Lower third shows smoothly from 0.4s to 4.8s
  const lowerThirdVisible = plan.showLowerThird && timeSec >= 0.35 && timeSec <= 5.2;
  const lowerThirdSpring = spring({
    frame: Math.max(0, frame - Math.round(0.35 * fps)),
    fps,
    config: { damping: 16, stiffness: 140 },
  });
  const lowerThirdExit = interpolate(timeSec, [4.6, 5.2], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const lowerThirdOpacity = lowerThirdVisible ? lowerThirdSpring * lowerThirdExit : 0;

  // Callout entrance spring
  const calloutFrameOffset = activeCallout
    ? Math.max(0, frame - Math.round(activeCallout.startSec * fps))
    : 0;
  const calloutSpring = activeCallout
    ? spring({
        frame: calloutFrameOffset,
        fps,
        config: { damping: 15, stiffness: 160 },
      })
    : 0;

  // Word-by-word active highlight inside current caption
  const captionWords = activeCaption ? activeCaption.text.split(/\s+/).filter(Boolean) : [];
  const activeWordIdx = activeCaption
    ? Math.min(
        Math.max(0, captionWords.length - 1),
        Math.floor(
          ((timeSec - activeCaption.startSec) /
            Math.max(0.15, activeCaption.endSec - activeCaption.startSec)) *
            captionWords.length
        )
      )
    : -1;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#0A0D14',
        fontFamily:
          '"Noto Sans Bengali", "Hind Siliguri", "Inter", system-ui, -apple-system, sans-serif',
        overflow: 'hidden',
      }}
    >
      {/* Raw Talking-Head Footage Layer with Dynamic Zoom/Pan */}
      <AbsoluteFill
        style={{
          transform: `scale(${scale.toFixed(4)}) translate(${panX.toFixed(2)}%, ${panY.toFixed(2)}%)`,
          transformOrigin: 'center center',
        }}
      >
        {footageUrl ? (
          <Video
            src={footageUrl}
            muted={muted}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              background: 'linear-gradient(135deg, #111827 0%, #1E293B 55%, #0F172A 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#94A3B8',
              fontSize: isVertical ? 26 : 30,
              fontWeight: 600,
              textAlign: 'center',
              padding: 40,
            }}
          >
            Re-attach your raw footage video to preview
          </div>
        )}
      </AbsoluteFill>

      {/* Subtle Bottom Cinematic Vignette for Crisp Caption Readability */}
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          background:
            'linear-gradient(to bottom, rgba(0,0,0,0.34) 0%, rgba(0,0,0,0) 24%, rgba(0,0,0,0) 64%, rgba(0,0,0,0.68) 100%)',
        }}
      />

      {/* Top Reading Progress Bar */}
      {plan.showProgressBar && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: isVertical ? 8 : 6,
            backgroundColor: 'rgba(255,255,255,0.18)',
          }}
        >
          <div
            style={{
              width: `${(progressRatio * 100).toFixed(2)}%`,
              height: '100%',
              backgroundColor: theme.accent,
              boxShadow: `0 0 14px ${theme.accent}`,
            }}
          />
        </div>
      )}

      {/* Animated Claude-Directed B-Roll / Key Point Callout Card */}
      {activeCallout && (
        <div
          style={{
            position: 'absolute',
            top: isVertical ? 54 : 36,
            left:
              activeCallout.position === 'top-left'
                ? isVertical
                  ? 32
                  : 42
                : activeCallout.position === 'center-top'
                ? '50%'
                : undefined,
            right: activeCallout.position === 'top-right' ? (isVertical ? 32 : 42) : undefined,
            transform: `${
              activeCallout.position === 'center-top' ? 'translateX(-50%) ' : ''
            }translateY(${(1 - calloutSpring) * -20}px) scale(${0.92 + calloutSpring * 0.08})`,
            opacity: calloutSpring,
            maxWidth: isVertical ? '76%' : '42%',
            backgroundColor: theme.cardBg,
            border: `2px solid ${theme.cardBorder}`,
            borderRadius: 20,
            padding: isVertical ? '16px 22px' : '14px 20px',
            boxShadow: '0 16px 40px rgba(0,0,0,0.42)',
            backdropFilter: 'blur(12px)',
          }}
        >
          {activeCallout.badge && (
            <div
              style={{
                display: 'inline-block',
                padding: '4px 10px',
                borderRadius: 8,
                backgroundColor: theme.accentBg,
                color: theme.accentText,
                fontSize: isVertical ? 16 : 14,
                fontWeight: 800,
                letterSpacing: '0.06em',
                marginBottom: 8,
              }}
            >
              {activeCallout.badge}
            </div>
          )}
          <div
            style={{
              color: '#FFFFFF',
              fontSize: isVertical ? 26 : 24,
              fontWeight: 800,
              lineHeight: 1.25,
            }}
          >
            {activeCallout.headline}
          </div>
          {activeCallout.detail && (
            <div
              style={{
                marginTop: 6,
                color: 'rgba(226, 232, 240, 0.88)',
                fontSize: isVertical ? 18 : 16,
                fontWeight: 500,
                lineHeight: 1.35,
              }}
            >
              {activeCallout.detail}
            </div>
          )}
        </div>
      )}

      {/* Speaker Lower-Third Card */}
      {lowerThirdOpacity > 0.02 && (plan.speakerName || plan.speakerRole) && (
        <div
          style={{
            position: 'absolute',
            left: isVertical ? 32 : 46,
            bottom: plan.showCaptions ? (isVertical ? 245 : 145) : isVertical ? 96 : 56,
            opacity: lowerThirdOpacity,
            transform: `translateX(${(1 - lowerThirdSpring) * -36}px)`,
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            backgroundColor: theme.cardBg,
            borderLeft: `6px solid ${theme.accent}`,
            borderRadius: '6px 16px 16px 6px',
            padding: isVertical ? '14px 22px' : '12px 20px',
            boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
          }}
        >
          <div>
            {plan.speakerName && (
              <div
                style={{
                  color: '#FFFFFF',
                  fontSize: isVertical ? 26 : 24,
                  fontWeight: 800,
                  lineHeight: 1.2,
                }}
              >
                {plan.speakerName}
              </div>
            )}
            {plan.speakerRole && (
              <div
                style={{
                  color: theme.accent,
                  fontSize: isVertical ? 18 : 16,
                  fontWeight: 600,
                  marginTop: 2,
                }}
              >
                {plan.speakerRole}
              </div>
            )}
          </div>
        </div>
      )}

      {/* High-Contrast Kinetic Word-Highlighted Captions */}
      {activeCaption && captionWords.length > 0 && (
        <div
          style={{
            position: 'absolute',
            left: isVertical ? 32 : 80,
            right: isVertical ? 32 : 80,
            bottom: isVertical ? 88 : 42,
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              backgroundColor: theme.captionBg,
              border: `1.5px solid ${theme.cardBorder}`,
              borderRadius: 20,
              padding: isVertical ? '16px 24px' : '12px 24px',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              alignItems: 'center',
              gap: isVertical ? '8px 10px' : '6px 10px',
              boxShadow: '0 14px 36px rgba(0,0,0,0.52)',
              maxWidth: '96%',
            }}
          >
            {captionWords.map((word, idx) => {
              const isHighlighted = idx === activeWordIdx;
              return (
                <span
                  key={`${activeCaption.id}-${idx}`}
                  style={{
                    fontSize: isVertical ? 34 : 30,
                    fontWeight: 800,
                    lineHeight: 1.25,
                    padding: isHighlighted ? '2px 10px' : '2px 2px',
                    borderRadius: 10,
                    backgroundColor: isHighlighted ? theme.accentBg : 'transparent',
                    color: isHighlighted ? theme.accentText : theme.captionText,
                    transform: isHighlighted ? 'scale(1.06)' : 'scale(1)',
                    transition: 'transform 80ms ease-out',
                  }}
                >
                  {word}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
};
