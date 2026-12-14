import React, { useEffect, useMemo, useRef } from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  computeMotionTimelineFrames,
  type MotionCameraStyle,
  type MotionCartoonAction,
  type MotionCartoonCharacter,
  type MotionChartPoint,
  type MotionColorTheme,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionTransitionStyle,
  type MotionVisualEffect,
  type MotionVoiceEmotion,
} from '../../../shared/motionVideo';
import { generateSynthSfxDataUrl } from '../../lib/motionPresets';

export interface RemotionMotionCompositionProps {
  storyboard: MotionStoryboard;
  referenceImages?: string[];
  footageUrl?: string | null;
  keepFootageAudio?: boolean;
  muted?: boolean;
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = String(hex || '#38BDF8')
    .replace('#', '')
    .trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(56, 189, 248, ${Math.max(0, Math.min(1, alpha))})`;
  }
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function isLightHex(hex: string): boolean {
  const cleaned = String(hex || '#090D16').replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false;
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma > 165;
}

function deriveBulletPoints(scene: MotionStoryboardScene): string[] {
  if (Array.isArray(scene.bulletPoints) && scene.bulletPoints.length > 0) {
    return scene.bulletPoints.slice(0, 4);
  }
  const source = `${scene.subtitle || ''} ${scene.voiceoverText || ''}`.trim();
  const parts = source
    .split(/[,;।•|]+|\s+and\s+|\s+এবং\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
  if (parts.length >= 2) {
    return parts.slice(0, 3).map((p) => p.slice(0, 56));
  }
  return [
    scene.title.slice(0, 46),
    (scene.subtitle || 'Studio-grade motion precision').slice(0, 56),
    scene.metricHighlight ? `Key Impact: ${scene.metricHighlight}` : 'Fast, Seamless Delivery',
  ];
}

function deriveChartPoints(scene: MotionStoryboardScene, sceneIndex: number): MotionChartPoint[] {
  if (Array.isArray(scene.chartValues) && scene.chartValues.length >= 2) {
    return scene.chartValues.slice(0, 6);
  }
  const baseSeed = (sceneIndex + 1) * 13;
  return [
    { label: 'Q1', value: 34 + (baseSeed % 18) },
    { label: 'Q2', value: 52 + ((baseSeed * 2) % 16) },
    { label: 'Q3', value: 68 + ((baseSeed * 3) % 14) },
    { label: 'Q4', value: 92 },
  ];
}

function formatAnimatedMetric(metric: string, progress: number): string {
  const match = metric.match(/^([^0-9.-]*)(-?\d+(?:\.\d+)?)(.*)$/);
  if (!match) return metric;
  const [, prefix, numStr, suffix] = match;
  const target = Number(numStr);
  if (!Number.isFinite(target)) return metric;
  const decimals = numStr.includes('.') ? numStr.split('.')[1].length : 0;
  const val = target * Math.max(0, Math.min(1, progress));
  return `${prefix}${val.toFixed(decimals)}${suffix}`;
}

interface FootageBackgroundProps {
  footageUrl: string;
  frame: number;
  fps: number;
  muted: boolean;
  keepFootageAudio: boolean;
}

const SyncedFootageLayer: React.FC<FootageBackgroundProps> = ({
  footageUrl,
  frame,
  fps,
  muted,
  keepFootageAudio,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const targetSec = frame / Math.max(1, fps);
    const dur = Number.isFinite(vid.duration) && vid.duration > 0.2 ? vid.duration : 0;
    const looped = dur > 0 ? targetSec % dur : targetSec;
    if (Math.abs((vid.currentTime || 0) - looped) > 0.16) {
      try {
        vid.currentTime = looped;
      } catch {
        // Ignore seek errors before metadata loads
      }
    }
    vid.muted = muted || !keepFootageAudio;
  }, [frame, fps, muted, keepFootageAudio]);

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: '#05070d' }}>
      <video
        ref={videoRef}
        src={footageUrl}
        playsInline
        loop
        muted={muted || !keepFootageAudio}
        preload="auto"
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: `scale(${1 + ((frame % 300) / 300) * 0.04})`,
        }}
      />
      <AbsoluteFill
        style={{
          background:
            'linear-gradient(180deg, rgba(6,9,18,0.34) 0%, rgba(6,9,18,0.06) 44%, rgba(6,9,18,0.68) 82%, rgba(6,9,18,0.88) 100%)',
        }}
      />
    </AbsoluteFill>
  );
};

interface SceneLayerProps {
  storyboard: MotionStoryboard;
  scene: MotionStoryboardScene;
  sceneIndex: number;
  sceneCount: number;
  durationInFrames: number;
  globalProgress: number;
  referenceImage?: string;
  hasFootage: boolean;
}

const MotionSceneCard: React.FC<SceneLayerProps> = ({
  storyboard,
  scene,
  sceneIndex,
  sceneCount,
  durationInFrames,
  globalProgress,
  referenceImage,
  hasFootage,
}) => {
  const localFrame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();

  const isPortrait = height > width;
  const isSquare = Math.abs(width - height) < 40;
  const scale = Math.min(width, height) / 720;
  const theme: MotionColorTheme = storyboard.colorTheme;
  const accent = scene.accentColor || theme.accent || '#38BDF8';
  const primary = theme.primary || '#60A5FA';
  const bg = theme.background || '#080B14';
  const surface = theme.surface || '#11182A';
  const textColor = theme.text || '#F8FAFC';
  const mutedText = theme.mutedText || '#94A3B8';
  const lightTheme = isLightHex(bg);

  const is25D = (storyboard.motionDimension ?? '2.5D') === '2.5D';
  const rawDepth =
    typeof scene.depthIntensity === 'number'
      ? scene.depthIntensity
      : typeof storyboard.depthIntensity === 'number'
      ? storyboard.depthIntensity
      : 0.85;
  const depth = is25D ? Math.max(0.15, Math.min(1, rawDepth)) : 0;

  const progress = Math.max(0, Math.min(1, localFrame / Math.max(1, durationInFrames - 1)));

  // Spring-driven physics
  const enterSpring = spring({
    frame: localFrame,
    fps,
    config: { damping: 16, stiffness: 120, mass: 0.85 },
  });

  const cardSpring = spring({
    frame: Math.max(0, localFrame - 6),
    fps,
    config: { damping: 15, stiffness: 110, mass: 0.9 },
  });

  const exitFrames = Math.min(12, Math.max(6, Math.floor(durationInFrames * 0.14)));
  const exitOpacity = interpolate(
    localFrame,
    [Math.max(0, durationInFrames - exitFrames), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  // Scene Transition Transform
  const transition: MotionTransitionStyle =
    scene.transitionStyle || (is25D ? 'zoom-blur' : 'slide');
  const enterT = interpolate(localFrame, [0, 14], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  let transitionTransform = '';
  let transitionClipPath: string | undefined;
  let transitionOpacity = enterT * exitOpacity;

  if (transition === 'slide') {
    const tx = interpolate(enterT, [0, 1], [68 * scale, 0]);
    transitionTransform = `translate3d(${tx}px, 0, 0)`;
  } else if (transition === 'zoom-blur') {
    const sc = interpolate(enterT, [0, 1], [1.08, 1]);
    transitionTransform = `scale(${sc})`;
  } else if (transition === 'flip-3d') {
    const ry = interpolate(enterT, [0, 1], [is25D ? -22 : -8, 0]);
    const tz = interpolate(enterT, [0, 1], [-120 * depth, 0]);
    transitionTransform = `perspective(1350px) rotateY(${ry}deg) translateZ(${tz}px)`;
  } else if (transition === 'wipe') {
    const insetRight = interpolate(enterT, [0, 1], [100, 0]);
    transitionClipPath = `inset(0 ${insetRight}% 0 0)`;
    transitionOpacity = exitOpacity;
  }

  // Per-Scene Camera Motion
  const cameraMotion: MotionCameraStyle =
    scene.cameraMotion ||
    (is25D
      ? sceneIndex % 2 === 0
        ? 'orbit-tilt'
        : 'zoom-in'
      : 'zoom-in');

  const camZoom =
    cameraMotion === 'zoom-in'
      ? interpolate(progress, [0, 1], [1.0, 1.06])
      : cameraMotion === 'zoom-out'
      ? interpolate(progress, [0, 1], [1.07, 1.0])
      : cameraMotion === 'orbit-tilt'
      ? interpolate(progress, [0, 1], [1.0, 1.035])
      : 1.0;

  const camPanX =
    cameraMotion === 'pan-left'
      ? interpolate(progress, [0, 1], [18 * scale, -18 * scale])
      : cameraMotion === 'pan-right'
      ? interpolate(progress, [0, 1], [-18 * scale, 18 * scale])
      : 0;

  const camRotateY =
    is25D && cameraMotion === 'orbit-tilt'
      ? interpolate(progress, [0, 1], [-5.5 * depth, 5.5 * depth])
      : is25D
      ? Math.sin(progress * Math.PI) * 3.2 * depth * (sceneIndex % 2 === 0 ? 1 : -1)
      : 0;

  const camRotateX = is25D
    ? interpolate(progress, [0, 1], [2.4 * depth, -1.6 * depth])
    : 0;

  const stageTransform = `${transitionTransform} perspective(1350px) translate3d(${camPanX}px, 0, 0) scale(${camZoom}) rotateX(${camRotateX}deg) rotateY(${camRotateY}deg)`;

  const padX = Math.round(width * (isPortrait ? 0.075 : 0.068));
  const padY = Math.round(height * (isPortrait ? 0.055 : 0.072));
  const badgeText =
    scene.badgeLabel ||
    `${String(sceneIndex + 1).padStart(2, '0')} / ${String(sceneCount).padStart(2, '0')} · ${storyboard.visualStyle.toUpperCase()}`;

  const titleWords = useMemo(
    () =>
      String(scene.title || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean),
    [scene.title]
  );

  const captionWords = useMemo(() => {
    const raw = (scene.voiceoverText || scene.subtitle || '').trim();
    return raw.split(/\s+/).filter(Boolean).slice(0, 26);
  }, [scene.voiceoverText, scene.subtitle]);

  const activeCaptionIndex =
    captionWords.length > 0
      ? Math.min(captionWords.length - 1, Math.floor(progress * captionWords.length * 1.08))
      : -1;

  const showCaptions = storyboard.showCaptions !== false && captionWords.length > 0;
  const bullets = useMemo(() => deriveBulletPoints(scene), [scene]);
  const chartPoints = useMemo(() => deriveChartPoints(scene, sceneIndex), [scene, sceneIndex]);
  const maxChartVal = Math.max(1, ...chartPoints.map((pt) => pt.value));

  // Footage Overlay Mode (transparent broadcast 2.5D HUD over user video clip)
  if (hasFootage) {
    return (
      <AbsoluteFill
        style={{
          opacity: transitionOpacity,
          clipPath: transitionClipPath,
          fontFamily:
            '"Plus Jakarta Sans", "Hind Siliguri", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        }}
      >
        {/* Top bar */}
        <div
          style={{
            position: 'absolute',
            top: padY,
            left: padX,
            right: padX,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 16 * scale,
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10 * scale,
              padding: `${8 * scale}px ${16 * scale}px`,
              borderRadius: 12 * scale,
              backgroundColor: 'rgba(8, 12, 22, 0.72)',
              border: `1.5px solid ${hexToRgba(accent, 0.55)}`,
              backdropFilter: 'blur(10px)',
              transform: `translateY(${(1 - enterSpring) * -18 * scale}px)`,
            }}
          >
            <span
              style={{
                width: 8 * scale,
                height: 8 * scale,
                borderRadius: 999,
                backgroundColor: accent,
                boxShadow: `0 0 12px ${accent}`,
              }}
            />
            <span
              style={{
                color: '#F8FAFC',
                fontSize: Math.round(13 * scale),
                fontWeight: 700,
                letterSpacing: '0.06em',
              }}
            >
              {badgeText}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 12 * scale }}>
            {scene.metricHighlight && (
              <div
                style={{
                  padding: `${12 * scale}px ${22 * scale}px`,
                  borderRadius: 16 * scale,
                  backgroundColor: 'rgba(8, 12, 22, 0.8)',
                  border: `1.5px solid ${hexToRgba(accent, 0.75)}`,
                  boxShadow: is25D ? `0 ${18 * scale}px ${40 * scale}px rgba(0,0,0,0.45)` : undefined,
                  transform: `perspective(900px) rotateY(${is25D ? -8 * depth : 0}deg) scale(${0.86 + 0.14 * cardSpring})`,
                }}
              >
                <div
                  style={{
                    color: accent,
                    fontSize: Math.round(30 * scale),
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                    lineHeight: 1.05,
                  }}
                >
                  {formatAnimatedMetric(scene.metricHighlight, Math.min(1, progress * 2.2))}
                </div>
              </div>
            )}

            {referenceImage && (
              <div
                style={{
                  width: Math.round((isPortrait ? width * 0.34 : width * 0.22)),
                  height: Math.round((isPortrait ? height * 0.18 : height * 0.3)),
                  borderRadius: 16 * scale,
                  overflow: 'hidden',
                  border: `2px solid ${hexToRgba(accent, 0.8)}`,
                  boxShadow: `0 ${20 * scale}px ${42 * scale}px rgba(0,0,0,0.52)`,
                  transform: `perspective(1000px) rotateY(${is25D ? -10 * depth : 0}deg) scale(${0.9 + 0.1 * cardSpring})`,
                }}
              >
                <img
                  src={referenceImage}
                  alt=""
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    transform: `scale(${1 + progress * 0.08})`,
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {/* Lower-third frosted broadcast card */}
        <div
          style={{
            position: 'absolute',
            left: padX,
            right: isPortrait ? padX : Math.round(width * 0.28),
            bottom: Math.round((showCaptions ? 84 : 34) * scale),
            padding: `${18 * scale}px ${22 * scale}px ${18 * scale}px ${26 * scale}px`,
            borderRadius: 18 * scale,
            backgroundColor: 'rgba(8, 11, 20, 0.78)',
            border: `1px solid ${hexToRgba('#FFFFFF', 0.16)}`,
            backdropFilter: 'blur(12px)',
            boxShadow: `0 ${20 * scale}px ${48 * scale}px rgba(0,0,0,0.45)`,
            transform: `perspective(1100px) rotateX(${is25D ? 4 * depth : 0}deg) translateY(${(1 - enterSpring) * 28 * scale}px)`,
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 10 * scale,
              top: 14 * scale,
              bottom: 14 * scale,
              width: 5 * scale,
              borderRadius: 4 * scale,
              backgroundColor: accent,
            }}
          />
          <div
            style={{
              color: '#FFFFFF',
              fontSize: Math.round((isPortrait ? 30 : 36) * scale),
              fontWeight: 800,
              lineHeight: 1.15,
            }}
          >
            {scene.title}
          </div>
          {scene.subtitle && (
            <div
              style={{
                marginTop: 8 * scale,
                color: 'rgba(226, 232, 240, 0.92)',
                fontSize: Math.round((isPortrait ? 17 : 19) * scale),
                fontWeight: 500,
                lineHeight: 1.35,
              }}
            >
              {scene.subtitle}
            </div>
          )}
        </div>

        {showCaptions && (
          <KineticCaptionBar
            words={captionWords}
            activeIndex={activeCaptionIndex}
            accent={accent}
            scale={scale}
            padX={padX}
            lightTheme={false}
          />
        )}

        <BottomProgressRail padX={padX} scale={scale} accent={accent} progress={globalProgress} lightTheme={false} />
      </AbsoluteFill>
    );
  }

  // Pure 2D / 2.5D Motion Graphics Mode
  const orbX = 50 + 26 * Math.sin(progress * Math.PI * 1.4 + sceneIndex * 1.2);
  const orbY = 34 + 22 * Math.cos(progress * Math.PI * 1.1 + sceneIndex * 0.9);
  const gridScroll = (localFrame * 1.4) % 56;

  const fontScale = Math.max(0.65, Math.min(1.5, Number(scene.fontScale) || 1));
  const titleFontSize = Math.round(
    (scene.layoutStyle === 'callout-finale'
      ? isPortrait
        ? 52
        : 66
      : isPortrait
      ? 44
      : isSquare
      ? 52
      : 58) *
      scale *
      fontScale
  );
  const subFontSize = Math.round((isPortrait ? 21 : 23) * scale * fontScale);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: bg,
        overflow: 'hidden',
        fontFamily:
          '"Plus Jakarta Sans", "Hind Siliguri", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      {/* Layer 0: Atmospheric Gradient & 2.5D Perspective Floor Grid */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at ${orbX}% ${orbY}%, ${hexToRgba(
            accent,
            lightTheme ? 0.14 : 0.28
          )} 0%, ${hexToRgba(primary, lightTheme ? 0.06 : 0.1)} 42%, transparent 74%)`,
        }}
      />

      {is25D ? (
        <div
          style={{
            position: 'absolute',
            left: '-20%',
            right: '-20%',
            bottom: '-24%',
            height: '62%',
            transform: `perspective(820px) rotateX(${62 + depth * 10}deg) translateY(${gridScroll}px)`,
            backgroundImage: `linear-gradient(${hexToRgba(
              primary,
              lightTheme ? 0.14 : 0.16
            )} 1px, transparent 1px), linear-gradient(90deg, ${hexToRgba(
              accent,
              lightTheme ? 0.12 : 0.14
            )} 1px, transparent 1px)`,
            backgroundSize: `${Math.round(56 * scale)}px ${Math.round(56 * scale)}px`,
            maskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.8) 55%, rgba(0,0,0,0.15) 100%)',
            WebkitMaskImage:
              'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.8) 55%, rgba(0,0,0,0.15) 100%)',
            opacity: 0.85,
          }}
        />
      ) : (
        <AbsoluteFill
          style={{
            backgroundImage: `linear-gradient(${hexToRgba(
              primary,
              lightTheme ? 0.08 : 0.07
            )} 1px, transparent 1px), linear-gradient(90deg, ${hexToRgba(
              primary,
              lightTheme ? 0.08 : 0.07
            )} 1px, transparent 1px)`,
            backgroundSize: `${Math.round(64 * scale)}px ${Math.round(64 * scale)}px`,
            backgroundPosition: `${Math.round(localFrame * 0.6)}px 0px`,
          }}
        />
      )}

      {/* Ambient Depth Orbs */}
      <div
        style={{
          position: 'absolute',
          top: `${16 + Math.sin(progress * Math.PI + sceneIndex) * 8}%`,
          right: `${10 + Math.cos(progress * Math.PI) * 5}%`,
          width: 240 * scale,
          height: 240 * scale,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${hexToRgba(primary, lightTheme ? 0.14 : 0.22)} 0%, transparent 70%)`,
          filter: `blur(${24 * scale}px)`,
        }}
      />

      {/* Layer 0.5: Dynamic Visual Effects (Spotlight / Particles / Light Sweep / HUD / Glitch / Confetti) */}
      <SceneVisualEffectLayer
        effect={scene.visualEffect || (sceneIndex === 0 ? 'spotlight' : 'particles')}
        progress={progress}
        localFrame={localFrame}
        primary={primary}
        accent={accent}
        scale={scale}
      />

      {/* Layer 1: Camera & 2.5D Perspective Stage */}
      <AbsoluteFill
        style={{
          opacity: transitionOpacity,
          clipPath: transitionClipPath,
          transform: stageTransform,
          transformStyle: 'preserve-3d',
          padding: `${padY}px ${padX}px ${Math.round((showCaptions ? 104 : 52) * scale)}px`,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        {/* Top Eyebrow Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12 * scale,
            transform: `translateY(${(1 - enterSpring) * -14 * scale}px)`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 * scale }}>
            <div
              style={{
                width: Math.round(40 * scale * Math.min(1, enterSpring)),
                height: Math.max(3, Math.round(4 * scale)),
                borderRadius: 99,
                backgroundColor: accent,
              }}
            />
            <span
              style={{
                color: accent,
                fontSize: Math.round(14 * scale),
                fontWeight: 700,
                letterSpacing: '0.09em',
              }}
            >
              {badgeText}
            </span>
          </div>

          <span
            style={{
              color: mutedText,
              fontSize: Math.round(12 * scale),
              fontWeight: 600,
              letterSpacing: '0.06em',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {is25D ? '2.5D DEPTH' : '2D VECTOR'}
          </span>
        </div>

        {/* Main Scene Body by Layout Style */}
        {scene.layoutStyle === 'cartoon-story' ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: isPortrait ? 'column' : 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: (isPortrait ? 18 : 34) * scale,
              position: 'relative',
            }}
          >
            <div style={{ flexShrink: 0, transform: `scale(${enterSpring})` }}>
              <CartoonCharacterRig
                character={
                  scene.cartoonCharacter && scene.cartoonCharacter !== 'none'
                    ? scene.cartoonCharacter
                    : 'boy'
                }
                emotion={scene.voiceEmotion || 'happy'}
                action={scene.cartoonAction || 'talking'}
                localFrame={localFrame}
                accent={accent}
                primary={primary}
                scale={scale * (isPortrait ? 0.95 : 1.05)}
                isSpeaking={Boolean(scene.voiceoverText?.trim())}
              />
            </div>

            <div
              style={{
                maxWidth: (isPortrait ? 600 : 540) * scale,
                textAlign: isPortrait ? 'center' : 'left',
                display: 'flex',
                flexDirection: 'column',
                alignItems: isPortrait ? 'center' : 'flex-start',
                gap: 12 * scale,
              }}
            >
              <div
                style={{
                  padding: `${16 * scale}px ${22 * scale}px`,
                  borderRadius: 22 * scale,
                  backgroundColor: surface,
                  border: `2px solid ${hexToRgba(accent, 0.55)}`,
                  boxShadow: `0 ${14 * scale}px ${34 * scale}px rgba(0,0,0,0.38)`,
                }}
              >
                <div
                  style={{
                    fontSize: Math.round(titleFontSize * 0.85),
                    fontWeight: 800,
                    color: textColor,
                    lineHeight: 1.2,
                  }}
                >
                  {scene.title}
                </div>
                {scene.subtitle && (
                  <div
                    style={{
                      marginTop: 8 * scale,
                      fontSize: Math.round(subFontSize * 0.95),
                      color: mutedText,
                      lineHeight: 1.45,
                    }}
                  >
                    {scene.subtitle}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : scene.layoutStyle === 'callout-finale' ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              position: 'relative',
              gap: 20 * scale,
            }}
          >
            {/* Expanding Studio Rings */}
            {[1, 2, 3].map((ring) => {
              const rSize = (220 + ring * 110 + progress * 48) * scale;
              return (
                <div
                  key={ring}
                  style={{
                    position: 'absolute',
                    width: rSize,
                    height: rSize,
                    borderRadius: '50%',
                    border: `1.5px solid ${hexToRgba(accent, Math.max(0.05, 0.32 - ring * 0.08))}`,
                    transform: is25D ? `rotateX(${52 * depth}deg)` : undefined,
                    pointerEvents: 'none',
                  }}
                />
              );
            })}

            {scene.metricHighlight && (
              <div
                style={{
                  padding: `${8 * scale}px ${20 * scale}px`,
                  borderRadius: 12 * scale,
                  backgroundColor: hexToRgba(accent, lightTheme ? 0.14 : 0.2),
                  border: `1px solid ${hexToRgba(accent, 0.55)}`,
                  color: accent,
                  fontSize: Math.round(22 * scale),
                  fontWeight: 800,
                  fontVariantNumeric: 'tabular-nums',
                  transform: `scale(${0.88 + 0.12 * cardSpring})`,
                }}
              >
                {formatAnimatedMetric(scene.metricHighlight, Math.min(1, progress * 2.2))}
              </div>
            )}

            <KineticHeadline
              words={titleWords}
              localFrame={localFrame}
              fps={fps}
              fontSize={titleFontSize}
              color={textColor}
              accent={accent}
              align="center"
              glow={storyboard.visualStyle === 'Dark Neon'}
            />

            <p
              style={{
                maxWidth: isPortrait ? '92%' : '70%',
                color: mutedText,
                fontSize: subFontSize,
                fontWeight: 500,
                lineHeight: 1.4,
                opacity: interpolate(localFrame, [8, 22], [0, 1], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                }),
                transform: `translateY(${interpolate(localFrame, [8, 22], [16 * scale, 0], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                })}px)`,
              }}
            >
              {scene.subtitle}
            </p>
          </div>
        ) : scene.layoutStyle === 'timeline-flow' ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: 24 * scale,
            }}
          >
            <div style={{ maxWidth: isPortrait ? '100%' : '82%' }}>
              <KineticHeadline
                words={titleWords}
                localFrame={localFrame}
                fps={fps}
                fontSize={Math.round(titleFontSize * 0.88)}
                color={textColor}
                accent={accent}
                align="left"
                glow={storyboard.visualStyle === 'Dark Neon'}
              />
              <p
                style={{
                  marginTop: 10 * scale,
                  color: mutedText,
                  fontSize: subFontSize,
                  lineHeight: 1.38,
                  opacity: interpolate(localFrame, [6, 18], [0, 1], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  }),
                }}
              >
                {scene.subtitle}
              </p>
            </div>

            {/* Animated 2.5D Timeline Steps */}
            <div
              style={{
                position: 'relative',
                display: 'grid',
                gridTemplateColumns: isPortrait
                  ? '1fr'
                  : `repeat(${Math.max(2, Math.min(3, bullets.length))}, minmax(0, 1fr))`,
                gap: 16 * scale,
                marginTop: 6 * scale,
              }}
            >
              {!isPortrait && (
                <div
                  style={{
                    position: 'absolute',
                    top: 24 * scale,
                    left: 24 * scale,
                    right: 24 * scale,
                    height: 3 * scale,
                    backgroundColor: hexToRgba(mutedText, 0.2),
                    borderRadius: 4,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(100, progress * 145)}%`,
                      height: '100%',
                      backgroundColor: accent,
                      boxShadow: `0 0 12px ${accent}`,
                    }}
                  />
                </div>
              )}

              {bullets.slice(0, 3).map((stepLabel, idx) => {
                const stSpring = spring({
                  frame: Math.max(0, localFrame - (8 + idx * 6)),
                  fps,
                  config: { damping: 16, stiffness: 120 },
                });
                const isLit = progress >= idx * 0.24;
                return (
                  <div
                    key={idx}
                    style={{
                      position: 'relative',
                      padding: `${18 * scale}px ${18 * scale}px`,
                      borderRadius: 18 * scale,
                      backgroundColor: lightTheme ? surface : hexToRgba(surface, 0.86),
                      border: `1.5px solid ${hexToRgba(isLit ? accent : primary, isLit ? 0.65 : 0.22)}`,
                      boxShadow: is25D
                        ? `0 ${22 * scale}px ${44 * scale}px rgba(0,0,0,${lightTheme ? 0.12 : 0.42})`
                        : undefined,
                      transform: `perspective(1000px) rotateX(${is25D ? 6 * depth : 0}deg) rotateY(${
                        is25D ? (idx - 1) * -6 * depth : 0
                      }deg) translateY(${(1 - stSpring) * 28 * scale}px)`,
                      opacity: stSpring,
                    }}
                  >
                    <div
                      style={{
                        width: 34 * scale,
                        height: 34 * scale,
                        borderRadius: 10 * scale,
                        backgroundColor: isLit ? accent : hexToRgba(primary, 0.2),
                        color: isLit ? '#090D16' : textColor,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: Math.round(14 * scale),
                        fontWeight: 800,
                        fontVariantNumeric: 'tabular-nums',
                        marginBottom: 12 * scale,
                      }}
                    >
                      0{idx + 1}
                    </div>
                    <div
                      style={{
                        color: textColor,
                        fontSize: Math.round((isPortrait ? 18 : 19) * scale),
                        fontWeight: 700,
                        lineHeight: 1.32,
                      }}
                    >
                      {stepLabel}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : scene.layoutStyle === 'feature-grid' ? (
          <div
            style={{
              flex: 1,
              display: 'grid',
              gridTemplateColumns: isPortrait ? '1fr' : '1.05fr 0.95fr',
              alignItems: 'center',
              gap: 28 * scale,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 * scale }}>
              <KineticHeadline
                words={titleWords}
                localFrame={localFrame}
                fps={fps}
                fontSize={Math.round(titleFontSize * 0.92)}
                color={textColor}
                accent={accent}
                align="left"
                glow={storyboard.visualStyle === 'Dark Neon'}
              />
              <p
                style={{
                  color: mutedText,
                  fontSize: subFontSize,
                  lineHeight: 1.4,
                  opacity: interpolate(localFrame, [6, 20], [0, 1], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  }),
                }}
              >
                {scene.subtitle}
              </p>
              {scene.metricHighlight && (
                <div
                  style={{
                    alignSelf: 'flex-start',
                    padding: `${10 * scale}px ${18 * scale}px`,
                    borderRadius: 14 * scale,
                    backgroundColor: hexToRgba(accent, lightTheme ? 0.12 : 0.18),
                    border: `1px solid ${hexToRgba(accent, 0.5)}`,
                    color: accent,
                    fontSize: Math.round(24 * scale),
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {formatAnimatedMetric(scene.metricHighlight, Math.min(1, progress * 2.1))}
                </div>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 14 * scale,
                transform: is25D
                  ? `perspective(1100px) rotateY(${-11 * depth}deg) rotateX(${4 * depth}deg)`
                  : undefined,
              }}
            >
              {bullets.slice(0, 3).map((item, idx) => {
                const cSpring = spring({
                  frame: Math.max(0, localFrame - (6 + idx * 5)),
                  fps,
                  config: { damping: 16, stiffness: 125 },
                });
                return (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14 * scale,
                      padding: `${16 * scale}px ${20 * scale}px`,
                      borderRadius: 16 * scale,
                      backgroundColor: lightTheme ? surface : hexToRgba(surface, 0.88),
                      border: `1.5px solid ${hexToRgba(idx === 0 ? accent : primary, idx === 0 ? 0.6 : 0.28)}`,
                      boxShadow: is25D
                        ? `${-10 * scale}px ${18 * scale}px ${36 * scale}px rgba(0,0,0,${
                            lightTheme ? 0.1 : 0.42
                          })`
                        : undefined,
                      transform: `translateX(${(1 - cSpring) * 44 * scale}px)`,
                      opacity: cSpring,
                    }}
                  >
                    <div
                      style={{
                        width: 10 * scale,
                        height: 10 * scale,
                        borderRadius: 99,
                        backgroundColor: idx === 0 ? accent : primary,
                        boxShadow: `0 0 12px ${idx === 0 ? accent : primary}`,
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{
                        color: textColor,
                        fontSize: Math.round((isPortrait ? 18 : 20) * scale),
                        fontWeight: 600,
                        lineHeight: 1.3,
                      }}
                    >
                      {item}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* hero-kinetic & split-stat: 2.5D Editorial Split with Floating Visual/Chart/Reference Card */
          <div
            style={{
              flex: 1,
              display: 'grid',
              gridTemplateColumns: isPortrait ? '1fr' : '1.12fr 0.88fr',
              alignItems: 'center',
              gap: 28 * scale,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 * scale }}>
              <KineticHeadline
                words={titleWords}
                localFrame={localFrame}
                fps={fps}
                fontSize={titleFontSize}
                color={textColor}
                accent={accent}
                align="left"
                glow={storyboard.visualStyle === 'Dark Neon'}
              />
              <p
                style={{
                  color: mutedText,
                  fontSize: subFontSize,
                  fontWeight: 500,
                  lineHeight: 1.42,
                  opacity: interpolate(localFrame, [8, 22], [0, 1], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  }),
                  transform: `translateY(${interpolate(localFrame, [8, 22], [18 * scale, 0], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  })}px)`,
                }}
              >
                {scene.subtitle}
              </p>
            </div>

            {/* Right / Lower 2.5D Floating Visual Card */}
            <div
              style={{
                transform: `perspective(1150px) rotateY(${
                  is25D ? (-12 + progress * 6) * depth : 0
                }deg) rotateX(${is25D ? 6 * depth : 0}deg) scale(${0.9 + 0.1 * cardSpring})`,
                opacity: cardSpring,
              }}
            >
              {referenceImage ? (
                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: Math.round((isPortrait ? height * 0.3 : height * 0.5)),
                    borderRadius: 24 * scale,
                    overflow: 'hidden',
                    border: `2px solid ${hexToRgba(accent, 0.72)}`,
                    boxShadow: is25D
                      ? `${-18 * scale}px ${28 * scale}px ${56 * scale}px rgba(0,0,0,0.55)`
                      : `0 ${14 * scale}px ${32 * scale}px rgba(0,0,0,0.35)`,
                  }}
                >
                  <img
                    src={referenceImage}
                    alt=""
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      transform: `scale(${1 + progress * 0.09})`,
                    }}
                  />
                  {scene.metricHighlight && (
                    <div
                      style={{
                        position: 'absolute',
                        left: 16 * scale,
                        bottom: 16 * scale,
                        padding: `${8 * scale}px ${16 * scale}px`,
                        borderRadius: 12 * scale,
                        backgroundColor: 'rgba(8, 12, 22, 0.84)',
                        border: `1px solid ${hexToRgba(accent, 0.65)}`,
                        color: accent,
                        fontSize: Math.round(22 * scale),
                        fontWeight: 800,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatAnimatedMetric(scene.metricHighlight, Math.min(1, progress * 2.2))}
                    </div>
                  )}
                </div>
              ) : (
                <div
                  style={{
                    borderRadius: 24 * scale,
                    padding: `${24 * scale}px`,
                    backgroundColor: lightTheme ? surface : hexToRgba(surface, 0.88),
                    border: `1.5px solid ${hexToRgba(accent, 0.45)}`,
                    boxShadow: is25D
                      ? `${-16 * scale}px ${28 * scale}px ${58 * scale}px rgba(0,0,0,${
                          lightTheme ? 0.14 : 0.5
                        })`
                      : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 18 * scale,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
                    <div>
                      <div
                        style={{
                          fontSize: Math.round(12 * scale),
                          fontWeight: 700,
                          letterSpacing: '0.08em',
                          color: mutedText,
                          textTransform: 'uppercase',
                        }}
                      >
                        {scene.layoutStyle === 'split-stat' ? 'LIVE METRIC' : 'MOTION INSIGHT'}
                      </div>
                      <div
                        style={{
                          marginTop: 4 * scale,
                          fontSize: Math.round((isPortrait ? 38 : 46) * scale),
                          fontWeight: 800,
                          color: accent,
                          fontVariantNumeric: 'tabular-nums',
                          lineHeight: 1.05,
                        }}
                      >
                        {scene.metricHighlight
                          ? formatAnimatedMetric(scene.metricHighlight, Math.min(1, progress * 2.1))
                          : `${Math.round(78 + progress * 20)}%`}
                      </div>
                    </div>

                    <div
                      style={{
                        width: 46 * scale,
                        height: 46 * scale,
                        borderRadius: 14 * scale,
                        backgroundColor: hexToRgba(accent, 0.16),
                        border: `1px solid ${hexToRgba(accent, 0.45)}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: accent,
                        fontSize: Math.round(16 * scale),
                        fontWeight: 800,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      0{sceneIndex + 1}
                    </div>
                  </div>

                  {/* Animated 2.5D Bar Chart */}
                  <div
                    style={{
                      height: Math.round((isPortrait ? 132 : 172) * scale),
                      display: 'flex',
                      alignItems: 'flex-end',
                      gap: 12 * scale,
                      paddingTop: 12 * scale,
                    }}
                  >
                    {chartPoints.map((pt, bIdx) => {
                      const barSpring = spring({
                        frame: Math.max(0, localFrame - (8 + bIdx * 4)),
                        fps,
                        config: { damping: 16, stiffness: 110 },
                      });
                      const heightPct = Math.max(14, (pt.value / maxChartVal) * 100) * barSpring;
                      const isPeak = bIdx === chartPoints.length - 1;
                      return (
                        <div
                          key={bIdx}
                          style={{
                            flex: 1,
                            height: '100%',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'flex-end',
                            alignItems: 'center',
                            gap: 8 * scale,
                          }}
                        >
                          <div
                            style={{
                              width: '100%',
                              height: `${heightPct}%`,
                              borderRadius: `${8 * scale}px ${8 * scale}px ${4 * scale}px ${4 * scale}px`,
                              background: isPeak
                                ? `linear-gradient(180deg, ${accent} 0%, ${hexToRgba(primary, 0.9)} 100%)`
                                : hexToRgba(primary, lightTheme ? 0.25 : 0.34),
                              boxShadow: isPeak ? `0 0 22px ${hexToRgba(accent, 0.45)}` : undefined,
                            }}
                          />
                          <span
                            style={{
                              fontSize: Math.round(11 * scale),
                              fontWeight: 600,
                              color: mutedText,
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {pt.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </AbsoluteFill>

      {/* Word-by-word Kinetic Captions */}
      {showCaptions && (
        <KineticCaptionBar
          words={captionWords}
          activeIndex={activeCaptionIndex}
          accent={accent}
          scale={scale}
          padX={padX}
          lightTheme={lightTheme}
        />
      )}

      {/* Bottom Timeline Progress Rail */}
      <BottomProgressRail
        padX={padX}
        scale={scale}
        accent={accent}
        progress={globalProgress}
        lightTheme={lightTheme}
      />
    </AbsoluteFill>
  );
};

interface KineticHeadlineProps {
  words: string[];
  localFrame: number;
  fps: number;
  fontSize: number;
  color: string;
  accent: string;
  align: 'left' | 'center';
  glow: boolean;
}

const KineticHeadline: React.FC<KineticHeadlineProps> = ({
  words,
  localFrame,
  fps,
  fontSize,
  color,
  accent,
  align,
  glow,
}) => {
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        gap: `${Math.round(fontSize * 0.16)}px ${Math.round(fontSize * 0.28)}px`,
        lineHeight: 1.12,
      }}
    >
      {words.map((word, idx) => {
        const wSpring = spring({
          frame: Math.max(0, localFrame - idx * 2),
          fps,
          config: { damping: 16, stiffness: 150, mass: 0.75 },
        });
        const isHighlightWord = idx === words.length - 1 && words.length > 2;
        return (
          <span
            key={`${word}-${idx}`}
            style={{
              display: 'inline-block',
              fontSize,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: isHighlightWord ? accent : color,
              opacity: wSpring,
              transform: `translateY(${(1 - wSpring) * 26}px) scale(${0.94 + 0.06 * wSpring})`,
              textShadow: glow ? `0 0 24px ${hexToRgba(accent, 0.55)}` : undefined,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

interface KineticCaptionBarProps {
  words: string[];
  activeIndex: number;
  accent: string;
  scale: number;
  padX: number;
  lightTheme: boolean;
}

const KineticCaptionBar: React.FC<KineticCaptionBarProps> = ({
  words,
  activeIndex,
  accent,
  scale,
  padX,
  lightTheme,
}) => {
  const windowSize = 9;
  const chunkStart = Math.max(0, Math.floor(Math.max(0, activeIndex) / windowSize) * windowSize);
  const visibleWords = words.slice(chunkStart, chunkStart + windowSize);

  return (
    <div
      style={{
        position: 'absolute',
        left: padX,
        right: padX,
        bottom: Math.round(28 * scale),
        display: 'flex',
        justifyContent: 'center',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          display: 'inline-flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: `${4 * scale}px ${8 * scale}px`,
          padding: `${9 * scale}px ${18 * scale}px`,
          borderRadius: 14 * scale,
          backgroundColor: lightTheme ? 'rgba(15, 23, 42, 0.88)' : 'rgba(6, 9, 18, 0.78)',
          border: `1px solid ${hexToRgba(accent, 0.35)}`,
          backdropFilter: 'blur(8px)',
          maxWidth: '94%',
        }}
      >
        {visibleWords.map((word, idx) => {
          const absIdx = chunkStart + idx;
          const isCurrent = absIdx === activeIndex;
          const isSpoken = absIdx <= activeIndex;
          return (
            <span
              key={`${absIdx}-${word}`}
              style={{
                fontSize: Math.round(18 * scale),
                fontWeight: isCurrent ? 800 : 600,
                color: isCurrent ? accent : isSpoken ? '#FFFFFF' : 'rgba(226, 232, 240, 0.58)',
                transform: isCurrent ? 'scale(1.06)' : 'scale(1)',
                transition: 'color 90ms linear',
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    </div>
  );
};

interface BottomProgressRailProps {
  padX: number;
  scale: number;
  accent: string;
  progress: number;
  lightTheme: boolean;
}

const BottomProgressRail: React.FC<BottomProgressRailProps> = ({
  padX,
  scale,
  accent,
  progress,
  lightTheme,
}) => (
  <div
    style={{
      position: 'absolute',
      left: padX,
      right: padX,
      bottom: Math.round(12 * scale),
      height: Math.max(3, Math.round(4 * scale)),
      borderRadius: 99,
      backgroundColor: lightTheme ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.16)',
      overflow: 'hidden',
    }}
  >
    <div
      style={{
        width: `${Math.max(0, Math.min(100, progress * 100))}%`,
        height: '100%',
        backgroundColor: accent,
        borderRadius: 99,
      }}
    />
  </div>
);

const CartoonCharacterRig: React.FC<{
  character: MotionCartoonCharacter;
  emotion: MotionVoiceEmotion;
  action: MotionCartoonAction;
  localFrame: number;
  accent: string;
  primary: string;
  scale: number;
  isSpeaking: boolean;
}> = ({ character, emotion, action, localFrame, accent, primary, scale, isSpeaking }) => {
  const effectiveEmotion = emotion === 'auto' ? 'happy' : emotion;
  const bob =
    action === 'celebrating'
      ? Math.abs(Math.sin(localFrame * 0.22)) * -14
      : action === 'walking'
      ? Math.abs(Math.sin(localFrame * 0.25)) * -8
      : Math.sin(localFrame * 0.1) * 4;
  const walkX = action === 'walking' ? Math.sin(localFrame * 0.08) * 18 : 0;
  const headTilt =
    effectiveEmotion === 'confused'
      ? 9 + Math.sin(localFrame * 0.08) * 3
      : effectiveEmotion === 'angry'
      ? Math.sin(localFrame * 0.9) * 1.5
      : Math.sin(localFrame * 0.07) * 2;
  const blink = localFrame % 72 >= 68;
  const mouthOpen = isSpeaking ? 3 + Math.abs(Math.sin(localFrame * 0.45)) * 9 : 2;

  const skin =
    character === 'robot'
      ? '#CBD5E1'
      : character === 'girl'
      ? '#FDE0C8'
      : character === 'founder'
      ? '#F3C6A5'
      : '#F5CBA7';
  const shirt =
    character === 'robot'
      ? '#334155'
      : character === 'girl'
      ? '#EC4899'
      : character === 'founder'
      ? '#1E293B'
      : primary;
  const hair =
    character === 'robot'
      ? accent
      : character === 'girl'
      ? '#1E1B4B'
      : '#0F172A';

  const size = Math.round(230 * scale);
  const leftArmRot =
    action === 'celebrating'
      ? -135 + Math.sin(localFrame * 0.3) * 12
      : action === 'thinking'
      ? -95
      : Math.sin(localFrame * 0.15) * 10;
  const rightArmRot =
    action === 'celebrating'
      ? 135 - Math.sin(localFrame * 0.3) * 12
      : action === 'pointing'
      ? -75 + Math.sin(localFrame * 0.2) * 6
      : -Math.sin(localFrame * 0.15) * 10;

  return (
    <div
      style={{
        width: size,
        height: size,
        transform: `translate(${walkX * scale}px, ${bob * scale}px)`,
        position: 'relative',
      }}
    >
      {/* Floating emotion badge */}
      {effectiveEmotion === 'confused' && (
        <div
          style={{
            position: 'absolute',
            top: 4 * scale,
            right: 18 * scale,
            fontSize: 28 * scale,
            fontWeight: 900,
            color: '#FBBF24',
            transform: `rotate(${Math.sin(localFrame * 0.15) * 10}deg)`,
          }}
        >
          ?
        </div>
      )}
      {effectiveEmotion === 'angry' && (
        <div
          style={{
            position: 'absolute',
            top: 6 * scale,
            right: 20 * scale,
            fontSize: 24 * scale,
            fontWeight: 900,
            color: '#F43F5E',
          }}
        >
          💢
        </div>
      )}

      <svg viewBox="0 0 200 220" width="100%" height="100%">
        {/* Shadow */}
        <ellipse cx="100" cy="206" rx="48" ry="10" fill="rgba(0,0,0,0.35)" />

        {/* Torso */}
        <rect x="64" y="122" width="72" height="72" rx="22" fill={shirt} />

        {/* Left Arm */}
        <g transform={`translate(64, 134) rotate(${leftArmRot})`}>
          <rect x="-14" y="0" width="16" height="52" rx="8" fill={shirt} />
          <circle cx="-6" cy="54" r="9" fill={skin} />
        </g>

        {/* Right Arm */}
        <g transform={`translate(136, 134) rotate(${rightArmRot})`}>
          <rect x="-2" y="0" width="16" height="52" rx="8" fill={shirt} />
          <circle cx="6" cy="54" r="9" fill={skin} />
        </g>

        {/* Head */}
        <g transform={`translate(100, 76) rotate(${headTilt})`}>
          {/* Hair / Antenna */}
          {character === 'robot' ? (
            <>
              <line x1="0" y1="-44" x2="0" y2="-62" stroke={accent} strokeWidth="5" />
              <circle cx="0" cy="-65" r="7" fill={accent} />
            </>
          ) : (
            <path
              d={
                character === 'girl'
                  ? 'M -46 -6 C -48 -54, 48 -54, 46 -6 L 48 26 L -48 26 Z'
                  : 'M -42 -12 C -42 -52, 42 -52, 42 -12 C 32 -28, -32 -28, -42 -12 Z'
              }
              fill={hair}
            />
          )}

          {/* Face */}
          <rect x="-40" y="-36" width="80" height="76" rx="34" fill={skin} />

          {/* Eyebrows */}
          {effectiveEmotion === 'angry' ? (
            <>
              <line x1="-26" y1="-16" x2="-8" y2="-8" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />
              <line x1="26" y1="-16" x2="8" y2="-8" stroke="#1E293B" strokeWidth="4.5" strokeLinecap="round" />
            </>
          ) : effectiveEmotion === 'confused' ? (
            <>
              <path d="M -26 -14 Q -16 -24 -6 -14" fill="none" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
              <line x1="8" y1="-12" x2="26" y2="-12" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
            </>
          ) : effectiveEmotion === 'sad' ? (
            <>
              <line x1="-26" y1="-10" x2="-8" y2="-16" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
              <line x1="26" y1="-10" x2="8" y2="-16" stroke="#1E293B" strokeWidth="4" strokeLinecap="round" />
            </>
          ) : (
            <>
              <path d="M -26 -14 Q -17 -20 -8 -14" fill="none" stroke="#1E293B" strokeWidth="3.5" strokeLinecap="round" />
              <path d="M 8 -14 Q 17 -20 26 -14" fill="none" stroke="#1E293B" strokeWidth="3.5" strokeLinecap="round" />
            </>
          )}

          {/* Eyes */}
          {blink ? (
            <>
              <line x1="-22" y1="-2" x2="-10" y2="-2" stroke="#0F172A" strokeWidth="3.5" strokeLinecap="round" />
              <line x1="10" y1="-2" x2="22" y2="-2" stroke="#0F172A" strokeWidth="3.5" strokeLinecap="round" />
            </>
          ) : (
            <>
              <circle cx="-16" cy="-2" r="6" fill="#0F172A" />
              <circle cx="-14" cy="-4" r="2" fill="#FFFFFF" />
              <circle cx="16" cy="-2" r="6" fill="#0F172A" />
              <circle cx="18" cy="-4" r="2" fill="#FFFFFF" />
            </>
          )}

          {/* Mouth (lip-sync + emotion) */}
          {effectiveEmotion === 'angry' || effectiveEmotion === 'sad' ? (
            <path
              d={`M -14 22 Q 0 ${14 - mouthOpen * 0.4} 14 22`}
              fill="none"
              stroke="#0F172A"
              strokeWidth="4"
              strokeLinecap="round"
            />
          ) : effectiveEmotion === 'confused' ? (
            <ellipse cx="4" cy="20" rx="6" ry={Math.max(3, mouthOpen * 0.55)} fill="#0F172A" />
          ) : (
            <path
              d={`M -15 16 Q 0 ${22 + mouthOpen} 15 16 Z`}
              fill="#7F1D1D"
              stroke="#0F172A"
              strokeWidth="2.5"
            />
          )}
        </g>
      </svg>
    </div>
  );
};

const SceneVisualEffectLayer: React.FC<{
  effect: MotionVisualEffect;
  progress: number;
  localFrame: number;
  primary: string;
  accent: string;
  scale: number;
}> = ({ effect, progress, localFrame, primary, accent, scale }) => {
  if (!effect || effect === 'none') return null;

  if (effect === 'spotlight') {
    const sway = Math.sin(progress * Math.PI * 2) * 4;
    return (
      <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute',
            top: '-10%',
            left: '50%',
            width: '78%',
            height: '115%',
            transform: `translateX(-50%) skewX(${sway}deg)`,
            background: `linear-gradient(180deg, ${hexToRgba(primary, 0.28)} 0%, ${hexToRgba(
              accent,
              0.08
            )} 55%, transparent 92%)`,
            clipPath: 'polygon(36% 0%, 64% 0%, 100% 100%, 0% 100%)',
            filter: `blur(${16 * scale}px)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (effect === 'light-sweep') {
    const sweepX = -45 + progress * 190;
    return (
      <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute',
            top: '-25%',
            left: `${sweepX}%`,
            width: '28%',
            height: '150%',
            transform: 'rotate(22deg)',
            background: `linear-gradient(90deg, transparent 0%, ${hexToRgba(
              '#FFFFFF',
              0.16
            )} 50%, transparent 100%)`,
            filter: `blur(${10 * scale}px)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (effect === 'grid-pulse') {
    const pulseRadius = 120 + ((localFrame * 5) % 420);
    const pulseOpacity = Math.max(0, 1 - pulseRadius / 540) * 0.4;
    return (
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: pulseRadius * scale,
            height: pulseRadius * scale,
            borderRadius: '50%',
            border: `2px solid ${hexToRgba(accent, pulseOpacity)}`,
            boxShadow: `0 0 ${18 * scale}px ${hexToRgba(primary, pulseOpacity * 0.7)}`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (effect === 'glitch-rgb') {
    const burst = localFrame % 28 < 4;
    if (!burst) return null;
    const offset = ((localFrame % 3) - 1) * 8 * scale;
    return (
      <AbsoluteFill style={{ pointerEvents: 'none' }}>
        <div
          style={{
            position: 'absolute',
            top: `${22 + (localFrame * 13) % 55}%`,
            left: 0,
            right: 0,
            height: 6 * scale,
            backgroundColor: hexToRgba(accent, 0.35),
            transform: `translateX(${offset}px)`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            top: `${48 + (localFrame * 7) % 35}%`,
            left: 0,
            right: 0,
            height: 3 * scale,
            backgroundColor: hexToRgba(primary, 0.4),
            transform: `translateX(${-offset}px)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (effect === 'confetti') {
    return (
      <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
        {Array.from({ length: 14 }).map((_, idx) => {
          const x = (idx * 7.3 + 5) % 94;
          const y = ((idx * 17 + localFrame * (1.2 + (idx % 3) * 0.5)) % 110) - 10;
          const rot = localFrame * (idx % 2 === 0 ? 4 : -4) + idx * 25;
          const color = idx % 2 === 0 ? accent : primary;
          return (
            <div
              key={idx}
              style={{
                position: 'absolute',
                left: `${x}%`,
                top: `${y}%`,
                width: (idx % 3 === 0 ? 10 : 7) * scale,
                height: (idx % 2 === 0 ? 10 : 5) * scale,
                borderRadius: idx % 3 === 0 ? '50%' : 2,
                backgroundColor: hexToRgba(color, 0.65),
                transform: `rotate(${rot}deg)`,
              }}
            />
          );
        })}
      </AbsoluteFill>
    );
  }

  // Default: 'particles'
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      {Array.from({ length: 12 }).map((_, idx) => {
        const x = (idx * 8.7 + Math.sin(progress * Math.PI + idx) * 4) % 96;
        const y = (idx * 13.1 - progress * 22 + 100) % 96;
        const size = (4 + (idx % 4) * 3) * scale;
        return (
          <div
            key={idx}
            style={{
              position: 'absolute',
              left: `${x}%`,
              top: `${y}%`,
              width: size,
              height: size,
              borderRadius: '50%',
              backgroundColor: hexToRgba(idx % 2 === 0 ? primary : accent, 0.42),
              boxShadow: `0 0 ${size * 1.6}px ${hexToRgba(primary, 0.35)}`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

export const RemotionMotionComposition: React.FC<RemotionMotionCompositionProps> = ({
  storyboard,
  referenceImages = [],
  footageUrl = null,
  keepFootageAudio = true,
  muted = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const timeline = useMemo(
    () => computeMotionTimelineFrames(storyboard, fps),
    [storyboard, fps]
  );

  const globalProgress = Math.max(0, Math.min(1, frame / Math.max(1, timeline.totalFrames - 1)));
  const hasFootage = Boolean(footageUrl);

  return (
    <AbsoluteFill style={{ backgroundColor: storyboard.colorTheme?.background || '#080B14' }}>
      {footageUrl && (
        <SyncedFootageLayer
          footageUrl={footageUrl}
          frame={frame}
          fps={fps}
          muted={muted}
          keepFootageAudio={keepFootageAudio}
        />
      )}

      {timeline.segments.map((seg) => {
        const refImg =
          referenceImages.length > 0
            ? referenceImages[seg.index % referenceImages.length]
            : undefined;
        return (
          <Sequence
            key={seg.scene.id}
            from={seg.fromFrame}
            durationInFrames={seg.durationInFrames}
            name={seg.scene.title || `Scene ${seg.index + 1}`}
          >
            <MotionSceneCard
              storyboard={storyboard}
              scene={seg.scene}
              sceneIndex={seg.index}
              sceneCount={timeline.segments.length}
              durationInFrames={seg.durationInFrames}
              globalProgress={globalProgress}
              referenceImage={refImg}
              hasFootage={hasFootage}
            />
            {!muted &&
              typeof seg.scene.audioDataUrl === 'string' &&
              seg.scene.audioDataUrl.startsWith('data:audio/') && (
                <Audio src={seg.scene.audioDataUrl} />
              )}
            {!muted &&
              (() => {
                const sfx = seg.scene.sfxStyle ?? (seg.index === 0 ? 'impact' : 'whoosh');
                const sfxUrl = generateSynthSfxDataUrl(sfx);
                return sfxUrl ? <Audio src={sfxUrl} volume={0.4} /> : null;
              })()}
          </Sequence>
        );
      })}
      {/* Global Background Music */}
      {!muted &&
        typeof storyboard.bgMusicDataUrl === 'string' &&
        storyboard.bgMusicDataUrl.startsWith('data:audio/') && (
          <Audio
            src={storyboard.bgMusicDataUrl}
            loop
            volume={Math.max(0, Math.min(1, Number(storyboard.bgMusicVolume ?? 0.22)))}
          />
        )}

      {/* Global Brand Logo Watermark */}
      {typeof storyboard.brandLogoUrl === 'string' && storyboard.brandLogoUrl.trim() && (
        <div
          style={{
            position: 'absolute',
            zIndex: 40,
            ...(storyboard.brandLogoPosition === 'top-right'
              ? { top: 28, right: 32 }
              : storyboard.brandLogoPosition === 'bottom-left'
              ? { bottom: 28, left: 32 }
              : storyboard.brandLogoPosition === 'bottom-right'
              ? { bottom: 28, right: 32 }
              : { top: 28, left: 32 }),
            pointerEvents: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 10px',
            borderRadius: 12,
            backgroundColor: 'rgba(0,0,0,0.28)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255,255,255,0.14)',
          }}
        >
          <img
            src={storyboard.brandLogoUrl}
            alt="Brand logo"
            style={{
              maxHeight: 36,
              maxWidth: 120,
              objectFit: 'contain',
              borderRadius: 6,
            }}
          />
        </div>
      )}
    </AbsoluteFill>
  );
};
