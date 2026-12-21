import React, { useMemo } from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Loop,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {
  FacetalkAnimationPlan,
  FacetalkCharacterExpression,
  FacetalkSceneItem,
  FacetalkVfxOverlay,
} from '../../../shared/facetalk';
import { generateEditorialSfxDataUrl, generateStoryBgmDataUrl } from '../../lib/audioWaveform';
import {
  CartoonCastMember,
  CartoonEnvironmentLayer,
  CartoonPropsLayer,
} from './CartoonWorld';
import { Hybrid3DStage } from './Hybrid3DStage';

export interface FacetalkCompositionProps {
  plan: FacetalkAnimationPlan;
  audioUrl?: string;
  waveformPeaks?: number[];
  muted?: boolean;
  enableSfx?: boolean;
}

const THEME_PALETTES: Record<
  FacetalkSceneItem['bgTheme'],
  { bg1: string; bg2: string; accent: string; cardBg: string }
> = {
  'warm-amber': {
    bg1: '#1A1410',
    bg2: '#2B1D12',
    accent: '#F59E0B',
    cardBg: 'rgba(33, 33, 33, 0.85)',
  },
  'midnight-slate': {
    bg1: '#121318',
    bg2: '#1E2230',
    accent: '#FB923C',
    cardBg: 'rgba(28, 30, 38, 0.88)',
  },
  'emerald-studio': {
    bg1: '#0D1915',
    bg2: '#152A22',
    accent: '#34D399',
    cardBg: 'rgba(20, 34, 28, 0.86)',
  },
  'crimson-promo': {
    bg1: '#1C0E12',
    bg2: '#2D141B',
    accent: '#F43F5E',
    cardBg: 'rgba(38, 20, 26, 0.88)',
  },
};

const FacetalkCharacterSvg: React.FC<{
  characterStyle: FacetalkAnimationPlan['characterStyle'];
  expression: FacetalkCharacterExpression;
  mouthLevel: number; // 0..1 audio amplitude
  frame: number;
  accent: string;
  size: number;
}> = ({ characterStyle, expression, mouthLevel, frame, accent, size }) => {
  const blink = frame % 76 >= 72;
  const headTilt =
    expression === 'confused'
      ? 8 + Math.sin(frame * 0.08) * 3
      : expression === 'angry'
      ? Math.sin(frame * 0.7) * 1.4
      : Math.sin(frame * 0.07) * 2.5;
  const bobY = Math.sin(frame * 0.09) * 5;
  const mouthOpen = 2 + mouthLevel * 14;

  const skin =
    characterStyle === 'robot'
      ? '#CBD5E1'
      : characterStyle === 'girl'
      ? '#FDE0C8'
      : '#F5CBA7';
  const shirt =
    characterStyle === 'robot'
      ? '#334155'
      : characterStyle === 'girl'
      ? '#EA580C'
      : characterStyle === 'founder'
      ? '#262626'
      : '#D97706';
  const hair = characterStyle === 'robot' ? accent : '#171717';

  return (
    <div
      style={{
        width: size,
        height: size,
        transform: `translateY(${bobY}px)`,
        position: 'relative',
      }}
    >
      <svg viewBox="0 0 220 240" width="100%" height="100%">
        <ellipse cx="110" cy="222" rx="54" ry="11" fill="rgba(0,0,0,0.35)" />

        {/* Body & Shoulders */}
        <rect x="68" y="136" width="84" height="80" rx="28" fill={shirt} />
        <path
          d="M 88 136 L 132 136 L 122 158 L 98 158 Z"
          fill="#FAF9F6"
          opacity="0.9"
        />

        {/* Head */}
        <g transform={`translate(110, 86) rotate(${headTilt})`}>
          {characterStyle === 'robot' ? (
            <>
              <line x1="0" y1="-48" x2="0" y2="-66" stroke={accent} strokeWidth="5" />
              <circle cx="0" cy="-69" r="7" fill={accent} />
            </>
          ) : (
            <path
              d={
                characterStyle === 'girl'
                  ? 'M -50 -6 C -52 -58, 52 -58, 50 -6 L 52 28 L -52 28 Z'
                  : 'M -46 -12 C -46 -56, 46 -56, 46 -12 C 34 -28, -34 -28, -46 -12 Z'
              }
              fill={hair}
            />
          )}

          <rect x="-44" y="-38" width="88" height="82" rx="38" fill={skin} />

          {/* Eyebrows */}
          {expression === 'angry' ? (
            <>
              <line x1="-28" y1="-16" x2="-8" y2="-7" stroke="#171717" strokeWidth="4.5" strokeLinecap="round" />
              <line x1="28" y1="-16" x2="8" y2="-7" stroke="#171717" strokeWidth="4.5" strokeLinecap="round" />
            </>
          ) : expression === 'confused' ? (
            <>
              <path d="M -28 -14 Q -18 -24 -8 -14" fill="none" stroke="#171717" strokeWidth="4" strokeLinecap="round" />
              <line x1="8" y1="-11" x2="28" y2="-11" stroke="#171717" strokeWidth="4" strokeLinecap="round" />
            </>
          ) : (
            <>
              <path d="M -28 -14 Q -18 -21 -8 -14" fill="none" stroke="#171717" strokeWidth="3.5" strokeLinecap="round" />
              <path d="M 8 -14 Q 18 -21 28 -14" fill="none" stroke="#171717" strokeWidth="3.5" strokeLinecap="round" />
            </>
          )}

          {/* Eyes */}
          {blink ? (
            <>
              <line x1="-24" y1="-1" x2="-10" y2="-1" stroke="#171717" strokeWidth="3.5" strokeLinecap="round" />
              <line x1="10" y1="-1" x2="24" y2="-1" stroke="#171717" strokeWidth="3.5" strokeLinecap="round" />
            </>
          ) : (
            <>
              <circle cx="-17" cy="-1" r="6.5" fill="#171717" />
              <circle cx="-15" cy="-3.5" r="2.2" fill="#FFFFFF" />
              <circle cx="17" cy="-1" r="6.5" fill="#171717" />
              <circle cx="19" cy="-3.5" r="2.2" fill="#FFFFFF" />
            </>
          )}

          {/* Audio-Reactive Lip-Sync Mouth */}
          {expression === 'angry' ? (
            <rect
              x="-14"
              y="16"
              width="28"
              height={Math.max(5, mouthOpen * 0.9)}
              rx="4"
              fill="#7F1D1D"
              stroke="#171717"
              strokeWidth="2.5"
            />
          ) : expression === 'confused' || expression === 'surprised' ? (
            <ellipse
              cx="0"
              cy="22"
              rx="8"
              ry={Math.max(4, mouthOpen * 0.65)}
              fill="#7F1D1D"
              stroke="#171717"
              strokeWidth="2.5"
            />
          ) : (
            <path
              d={`M -16 17 Q 0 ${22 + mouthOpen} 16 17 Z`}
              fill="#7F1D1D"
              stroke="#171717"
              strokeWidth="2.5"
            />
          )}
        </g>
      </svg>
    </div>
  );
};

export const FacetalkComposition: React.FC<FacetalkCompositionProps> = ({
  plan,
  audioUrl,
  waveformPeaks,
  muted = false,
  enableSfx = true,
}) => {
  const sfxUrls = useMemo(
    () => ({
      soft_whoosh: generateEditorialSfxDataUrl('soft_whoosh'),
      gentle_pop: generateEditorialSfxDataUrl('gentle_pop'),
      forest_chime: generateEditorialSfxDataUrl('forest_chime'),
      impact_boom: generateEditorialSfxDataUrl('impact_boom'),
      sparkle_rise: generateEditorialSfxDataUrl('sparkle_rise'),
      warm_pad: generateEditorialSfxDataUrl('warm_pad'),
    }),
    []
  );
  const storyBgmUrl = useMemo(
    () => generateStoryBgmDataUrl(plan.bgmMood || 'upbeat-cartoon'),
    [plan.bgmMood]
  );
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const currentSec = frame / Math.max(1, fps);
  const isPortrait = height > width;
  const scale = Math.min(width, height) / 720;

  const activeScene =
    plan.scenes.find((s) => currentSec >= s.startSec && currentSec < s.endSec) ||
    plan.scenes[plan.scenes.length - 1] ||
    plan.scenes[0];

  const activeSceneIndex = Math.max(
    0,
    plan.scenes.findIndex((s) => s.id === activeScene?.id)
  );

  const palette = THEME_PALETTES[activeScene?.bgTheme || 'warm-amber'];

  const sceneDurSec = Math.max(0.5, (activeScene?.endSec || 4) - (activeScene?.startSec || 0));
  const sceneProgress = Math.max(
    0,
    Math.min(1, (currentSec - (activeScene?.startSec || 0)) / sceneDurSec)
  );

  const camScale =
    activeScene?.cameraMove === 'zoom-in'
      ? interpolate(sceneProgress, [0, 1], [1, 1.08], { easing: Easing.inOut(Easing.cubic) })
      : activeScene?.cameraMove === 'zoom-out'
      ? interpolate(sceneProgress, [0, 1], [1.08, 1], { easing: Easing.inOut(Easing.cubic) })
      : 1;
  const camX =
    activeScene?.cameraMove === 'pan-left'
      ? interpolate(sceneProgress, [0, 1], [20, -20])
      : activeScene?.cameraMove === 'pan-right'
      ? interpolate(sceneProgress, [0, 1], [-20, 20])
      : 0;

  // Audio amplitude lookup from waveformPeaks for real-time lip-sync
  const progressRatio = Math.max(0, Math.min(0.999, currentSec / Math.max(1, plan.durationInSeconds)));
  let mouthLevel = 0;
  if (waveformPeaks && waveformPeaks.length > 0) {
    const idx = Math.floor(progressRatio * waveformPeaks.length);
    mouthLevel = Math.max(0, Math.min(1, waveformPeaks[idx] ?? 0.2));
  } else if (audioUrl) {
    mouthLevel = 0.25 + 0.55 * Math.abs(Math.sin(frame * 0.42));
  }

  const activeSubtitle = plan.subtitles.find(
    (sub) => currentSec >= sub.startSec && currentSec <= sub.endSec
  );

  const enterSpring = spring({
    frame: Math.max(0, Math.round((currentSec - (activeScene?.startSec || 0)) * fps)),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  const sceneFadeIn = interpolate(sceneProgress, [0, 0.08], [0, 1], { extrapolateRight: 'clamp' });
  const sceneFadeOut = interpolate(sceneProgress, [0.92, 1], [1, 0.15], { extrapolateLeft: 'clamp' });
  const sceneOpacity = Math.min(sceneFadeIn, sceneFadeOut);

  const transType = activeScene?.transitionStyle || 'fade';
  const transOffsetY =
    transType === 'slide-up' ? (1 - enterSpring) * 48 * scale : 0;
  const transScale =
    transType === 'zoom-reveal' ? 0.88 + enterSpring * 0.12 : 1;
  const transClip =
    transType === 'wipe-left'
      ? `inset(0 ${Math.round((1 - Math.min(1, sceneProgress * 5)) * 100)}% 0 0)`
      : undefined;

  const sceneFontFamily = useMemo(() => {
    if (
      plan.fontStyle === 'cartoon-playful' ||
      activeScene?.sceneType === 'cartoon-story' ||
      activeScene?.sceneType === 'cartoon-facetalk'
    ) {
      return '"Fredoka", "Baloo Da 2", "Hind Siliguri", system-ui, sans-serif';
    }
    if (plan.fontStyle === 'editorial-serif') {
      return '"Instrument Serif", "Tiro Bangla", "Noto Sans Bengali", Georgia, serif';
    }
    if (plan.fontStyle === 'modern-tech' || activeScene?.sceneType === '3d-stage') {
      return '"Space Grotesk", "Anek Bangla", "Noto Sans Bengali", "Inter", system-ui, sans-serif';
    }
    return '"Plus Jakarta Sans", "Hind Siliguri", "Noto Sans Bengali", "Inter", system-ui, sans-serif';
  }, [plan.fontStyle, activeScene?.sceneType]);

  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at 50% 30%, ${palette.bg2} 0%, ${palette.bg1} 100%)`,
        fontFamily: sceneFontFamily,
        overflow: 'hidden',
      }}
    >
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Anek+Bangla:wght@500;700;800&family=Baloo+Da+2:wght@500;700;800&family=Fredoka:wght@500;600;700&family=Hind+Siliguri:wght@400;600;700&family=Instrument+Serif:ital@0;1&family=Noto+Sans+Bengali:wght@400;600;700;800;900&family=Plus+Jakarta+Sans:wght@600;700;800&family=Space+Grotesk:wght@600;700&family=Tiro+Bangla&display=swap');`}</style>
      {/* 2D Cartoon Environment Layer (for Storytelling & Cartoon Scenes, never cluttering 3D Stage) */}
      {activeScene?.sceneType !== '3d-stage' &&
        activeScene?.environment &&
        activeScene.environment !== 'none' && (
          <CartoonEnvironmentLayer
            environment={activeScene.environment}
            frame={frame}
            scale={scale}
            accentColor={palette.accent}
          />
        )}

      {/* AI-Illustrated Pixar / Storybook Full-Bleed Frame (when mediaUrl is provided in cartoon-story) */}
      {activeScene?.mediaUrl && activeScene.sceneType === 'cartoon-story' && (
        <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
          <img
            src={activeScene.mediaUrl}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              transform: `scale(${1.03 + sceneProgress * 0.08}) translateX(${
                activeScene.cameraMove === 'pan-left'
                  ? -sceneProgress * 2.5
                  : activeScene.cameraMove === 'pan-right'
                    ? sceneProgress * 2.5
                    : 0
              }%)`,
              filter: 'saturate(1.12) contrast(1.04)',
            }}
          />
          <AbsoluteFill
            style={{
              background: 'linear-gradient(180deg, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.05) 55%, rgba(0,0,0,0.62) 100%)',
            }}
          />
        </AbsoluteFill>
      )}

      {/* Public Media Asset Backdrop (Ken Burns + Dark Scrim) */}
      {activeScene?.mediaUrl && activeScene.sceneType !== 'cartoon-story' && (!activeScene?.environment || activeScene.environment === 'none') && (
        <AbsoluteFill style={{ opacity: 0.34, pointerEvents: 'none', overflow: 'hidden' }}>
          <img
            src={activeScene.mediaUrl}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              transform: `scale(${1.02 + sceneProgress * 0.09})`,
              filter: 'saturate(1.08) contrast(1.05)',
            }}
          />
          <AbsoluteFill
            style={{
              background: `linear-gradient(180deg, ${palette.bg1}CC 0%, ${palette.bg1}66 48%, ${palette.bg1}E6 100%)`,
            }}
          />
        </AbsoluteFill>
      )}

      {/* Subtle Animated Grid & Ambient Glow */}
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${palette.accent}12 1px, transparent 1px), linear-gradient(90deg, ${palette.accent}12 1px, transparent 1px)`,
          backgroundSize: `${Math.round(52 * scale)}px ${Math.round(52 * scale)}px`,
          backgroundPosition: `${Math.round(frame * 0.6)}px ${Math.round(frame * 0.3)}px`,
          opacity: 0.45,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'absolute',
          top: '15%',
          left: '50%',
          width: 420 * scale,
          height: 420 * scale,
          transform: 'translateX(-50%)',
          borderRadius: '50%',
          background: `radial-gradient(circle, ${palette.accent}28 0%, transparent 70%)`,
          filter: `blur(${32 * scale}px)`,
        }}
      />

      {/* Dynamic VFX Overlay Layer */}
      <VfxOverlayLayer
        effect={activeScene?.vfxOverlay}
        frame={frame}
        accentColor={palette.accent}
        scale={scale}
      />

      {/* Animated 2D Props & Equipment Layer (for 2D Cartoon/Story Scenes, never cluttering 3D Stage) */}
      {activeScene?.sceneType !== '3d-stage' &&
        activeScene?.props &&
        activeScene.props.length > 0 && (
          <CartoonPropsLayer
            propsList={activeScene.props}
            frame={frame}
            scale={scale}
            accentColor={palette.accent}
          />
        )}

      {/* Camera Stage */}
      <AbsoluteFill
        style={{
          opacity: sceneOpacity,
          clipPath: transClip,
          transform: `translate3d(${camX * scale}px, ${transOffsetY}px, 0) scale(${camScale * transScale})`,
          display: 'flex',
          flexDirection: isPortrait ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          padding: `${48 * scale}px ${44 * scale}px ${(isPortrait ? 195 : 155) * scale}px`,
          gap: 24 * scale,
        }}
      >
        {activeScene?.sceneType === '3d-stage' ? (
          <Hybrid3DStage
            frame={frame}
            fps={fps}
            progress={sceneProgress}
            enterSpring={enterSpring}
            accentColor={palette.accent}
            headline={activeScene.headline || plan.title}
            subline={activeScene.subline}
            metricBadge={activeScene.metricBadge}
            threeShape={activeScene.threeShape}
            chartData={activeScene.chartData}
            bulletPoints={activeScene.bulletPoints}
            fontFamily={sceneFontFamily}
            isPortrait={isPortrait}
            scale={scale}
            width={width}
            height={height}
          />
        ) : activeScene?.sceneType === 'cartoon-story' ? (
          <div
            style={{
              width: '100%',
              height: '100%',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              transform: `scale(${(0.95 + enterSpring * 0.05) * camScale}) translateX(${camX * 0.45 * scale}px)`,
              opacity: enterSpring,
            }}
          >
            {/* Top Story Headline */}
            <div
              style={{
                position: 'absolute',
                top: 8 * scale,
                left: 16 * scale,
                right: 16 * scale,
                textAlign: 'center',
                zIndex: 5,
              }}
            >
              {activeScene.subline && (activeScene.mediaUrl || activeSceneIndex % 2 === 0) && (
                <div
                  style={{
                    display: 'inline-block',
                    marginBottom: 6 * scale,
                    padding: `${4 * scale}px ${14 * scale}px`,
                    borderRadius: 99,
                    backgroundColor: 'rgba(15,23,42,0.78)',
                    border: `1px solid ${palette.accent}77`,
                    color: palette.accent,
                    fontSize: Math.round(13 * scale),
                    fontWeight: 700,
                  }}
                >
                  {activeScene.subline}
                </div>
              )}
              <div
                style={{
                  fontSize: Math.round((isPortrait ? 32 : 40) * scale),
                  fontWeight: 900,
                  color: '#FFFFFF',
                  lineHeight: 1.15,
                  textShadow: `0 ${6 * scale}px ${22 * scale}px rgba(0,0,0,0.78)`,
                }}
              >
                {activeScene.headline}
              </div>
              {activeScene.subline && !activeScene.mediaUrl && activeSceneIndex % 2 === 1 && (
                <div
                  style={{
                    position: 'relative',
                    display: 'inline-block',
                    marginTop: 10 * scale,
                    maxWidth: '86%',
                    padding: `${8 * scale}px ${16 * scale}px`,
                    borderRadius: 18 * scale,
                    backgroundColor: '#FFFFFF',
                    border: `2.5px solid #0F172A`,
                    color: '#0F172A',
                    fontSize: Math.round(13.5 * scale),
                    fontWeight: 800,
                    lineHeight: 1.35,
                    boxShadow: `0 ${8 * scale}px ${20 * scale}px rgba(0,0,0,0.35)`,
                  }}
                >
                  {activeScene.subline}
                  <div
                    style={{
                      position: 'absolute',
                      bottom: -8 * scale,
                      left: '50%',
                      transform: 'translateX(-50%) rotate(45deg)',
                      width: 12 * scale,
                      height: 12 * scale,
                      backgroundColor: '#FFFFFF',
                      borderRight: '2.5px solid #0F172A',
                      borderBottom: '2.5px solid #0F172A',
                    }}
                  />
                </div>
              )}
            </div>

            {/* Center Full-Screen (~80% Stage) 2D Characters (hidden when AI Pixar frame is active) */}
            {!activeScene.mediaUrl && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: 54 * scale,
                gap: (isPortrait ? 6 : 28) * scale,
                flexWrap: 'nowrap',
              }}
            >
              {(activeScene.characters && activeScene.characters.length > 0
                ? activeScene.characters.slice(0, 3)
                : [
                    {
                      id: 'lead',
                      role: plan.characterStyle,
                      expression: activeScene.expression || 'happy',
                      pose: 'talking' as const,
                      position: 'center' as const,
                      isSpeaking: true,
                    },
                  ]
              ).map((ch, idx) => {
                const castCount = activeScene.characters?.length || 1;
                const charScale =
                  castCount >= 3
                    ? isPortrait
                      ? 1.32
                      : 1.25
                    : castCount === 2
                    ? isPortrait
                      ? 1.85
                      : 1.55
                    : isPortrait
                    ? 2.55
                    : 1.78;
                return (
                  <CartoonCastMember
                    key={ch.id || idx}
                    role={ch.role}
                    expression={ch.expression || activeScene.expression}
                    pose={ch.pose}
                    facing={ch.facing}
                    isSpeaking={ch.isSpeaking ?? idx === 0}
                    mouthOpen={mouthLevel}
                    blink={(frame + idx * 17) % 95 > 91}
                    frame={frame + idx * 11}
                    scale={charScale * scale}
                    accentColor={palette.accent}
                    name={ch.name}
                  />
                );
              })}
            </div>
            )}
          </div>
        ) : activeScene?.sceneType === 'intro-kinetic' ? (
          <div
            style={{
              textAlign: 'center',
              maxWidth: (isPortrait ? 600 : 860) * scale,
              transform: `scale(${0.92 + enterSpring * 0.08})`,
              opacity: enterSpring,
            }}
          >
            <div
              style={{
                display: 'inline-block',
                marginBottom: 14 * scale,
                padding: `${6 * scale}px ${16 * scale}px`,
                borderRadius: 99,
                backgroundColor: `${palette.accent}26`,
                border: `1px solid ${palette.accent}66`,
                color: palette.accent,
                fontSize: Math.round(14 * scale),
                fontWeight: 700,
                letterSpacing: '0.1em',
              }}
            >
              {activeScene.subline || 'STORY INTRO'}
            </div>
            <div
              style={{
                fontSize: Math.round((isPortrait ? 46 : 60) * scale),
                fontWeight: 900,
                color: '#FFFFFF',
                lineHeight: 1.15,
                textShadow: `0 ${10 * scale}px ${30 * scale}px rgba(0,0,0,0.55)`,
              }}
            >
              {activeScene.headline || plan.title}
            </div>
          </div>
        ) : activeScene?.sceneType === 'feature-cards' ? (
          <div
            style={{
              width: '100%',
              maxWidth: (isPortrait ? 580 : 880) * scale,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 18 * scale,
            }}
          >
            <div
              style={{
                fontSize: Math.round((isPortrait ? 30 : 38) * scale),
                fontWeight: 800,
                color: '#FFFFFF',
                textAlign: 'center',
                opacity: enterSpring,
              }}
            >
              {activeScene.headline}
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: isPortrait ? '1fr' : 'repeat(3, 1fr)',
                gap: 14 * scale,
                width: '100%',
              }}
            >
              {(activeScene.bulletPoints && activeScene.bulletPoints.length > 0
                ? activeScene.bulletPoints
                : ['Expressive Motion', 'Voice Synced', 'Studio Quality']
              )
                .slice(0, 3)
                .map((pt, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: `${18 * scale}px ${20 * scale}px`,
                      borderRadius: 18 * scale,
                      backgroundColor: palette.cardBg,
                      border: `1.5px solid ${palette.accent}55`,
                      transform: `translateY(${(1 - enterSpring) * (18 + idx * 10) * scale}px)`,
                      opacity: enterSpring,
                    }}
                  >
                    <div
                      style={{
                        fontSize: Math.round(12 * scale),
                        fontWeight: 800,
                        color: palette.accent,
                        marginBottom: 6 * scale,
                      }}
                    >
                      0{idx + 1}
                    </div>
                    <div
                      style={{
                        fontSize: Math.round(20 * scale),
                        fontWeight: 700,
                        color: '#FAFAFA',
                        lineHeight: 1.3,
                      }}
                    >
                      {pt}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        ) : activeScene?.sceneType === 'split-stat' || activeScene?.sceneType === 'outro-cta' ? (
          <div
            style={{
              textAlign: 'center',
              maxWidth: (isPortrait ? 580 : 760) * scale,
              padding: `${32 * scale}px ${36 * scale}px`,
              borderRadius: 28 * scale,
              backgroundColor: palette.cardBg,
              border: `2px solid ${palette.accent}`,
              boxShadow: `0 0 ${48 * scale}px ${palette.accent}33`,
              transform: `scale(${0.92 + enterSpring * 0.08})`,
              opacity: enterSpring,
            }}
          >
            <div
              style={{
                fontSize: Math.round((isPortrait ? 44 : 56) * scale),
                fontWeight: 900,
                color: palette.accent,
                lineHeight: 1.05,
                marginBottom: 12 * scale,
              }}
            >
              {activeScene.metricBadge || (activeScene.sceneType === 'outro-cta' ? '★' : '3x')}
            </div>
            <div
              style={{
                fontSize: Math.round((isPortrait ? 32 : 40) * scale),
                fontWeight: 800,
                color: '#FFFFFF',
                lineHeight: 1.2,
              }}
            >
              {activeScene.headline}
            </div>

            {activeScene.sceneType === 'split-stat' &&
              Array.isArray(activeScene.chartData) &&
              activeScene.chartData.length > 0 && (
                <div
                  style={{
                    marginTop: 22 * scale,
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                    gap: 14 * scale,
                    height: 110 * scale,
                  }}
                >
                  {activeScene.chartData.slice(0, 5).map((pt, ci) => {
                    const barPct = Math.max(12, Math.min(100, Number(pt.value) || 50));
                    const barH = Math.round((barPct / 100) * 84 * scale * enterSpring);
                    return (
                      <div
                        key={ci}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 6 * scale,
                        }}
                      >
                        <div
                          style={{
                            width: 34 * scale,
                            height: barH,
                            borderRadius: 8 * scale,
                            background: `linear-gradient(180deg, ${palette.accent} 0%, ${palette.accent}66 100%)`,
                          }}
                        />
                        <span
                          style={{
                            fontSize: Math.round(11 * scale),
                            fontWeight: 600,
                            color: '#D4D4D4',
                          }}
                        >
                          {pt.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
          </div>
        ) : (
          <>
            <div style={{ transform: `scale(${enterSpring})`, flexShrink: 0 }}>
              <FacetalkCharacterSvg
                characterStyle={plan.characterStyle || 'boy'}
                expression={activeScene?.expression || 'happy'}
                mouthLevel={mouthLevel}
                frame={frame}
                accent={palette.accent}
                size={Math.round((isPortrait ? 310 : 280) * scale)}
              />
            </div>

            <div
              style={{
                maxWidth: (isPortrait ? 580 : 540) * scale,
                padding: `${24 * scale}px ${28 * scale}px`,
                borderRadius: 24 * scale,
                backgroundColor: palette.cardBg,
                border: `1.5px solid ${palette.accent}55`,
                boxShadow: `0 ${18 * scale}px ${42 * scale}px rgba(0,0,0,0.45)`,
                textAlign: isPortrait ? 'center' : 'left',
                transform: `translateY(${(1 - enterSpring) * 18 * scale}px)`,
                opacity: enterSpring,
              }}
            >
              {activeScene?.subline && (
                <div
                  style={{
                    display: 'inline-block',
                    marginBottom: 10 * scale,
                    padding: `${4 * scale}px ${12 * scale}px`,
                    borderRadius: 99,
                    backgroundColor: `${palette.accent}22`,
                    color: palette.accent,
                    fontSize: Math.round(13 * scale),
                    fontWeight: 700,
                    letterSpacing: '0.06em',
                  }}
                >
                  {activeScene.subline}
                </div>
              )}
              <div
                style={{
                  fontSize: Math.round((isPortrait ? 34 : 40) * scale),
                  fontWeight: 800,
                  color: '#FAFAFA',
                  lineHeight: 1.2,
                }}
              >
                {activeScene?.headline || plan.title}
              </div>
            </div>
          </>
        )}
      </AbsoluteFill>

      {/* Audio-Reactive Voice Equalizer Pill */}
      <div
        style={{
          position: 'absolute',
          top: 24 * scale,
          right: 24 * scale,
          display: 'flex',
          alignItems: 'center',
          gap: 3 * scale,
          padding: `${6 * scale}px ${10 * scale}px`,
          borderRadius: 999,
          background: 'rgba(0,0,0,0.42)',
          border: `1px solid ${palette.accent}55`,
        }}
      >
        {[0, 1, 2, 3, 4].map((barIdx) => {
          const wave = 0.25 + 0.75 * Math.abs(Math.sin(frame * 0.22 + barIdx * 1.1));
          const h = (6 + wave * (8 + mouthLevel * 14)) * scale;
          return (
            <div
              key={barIdx}
              style={{
                width: 3 * scale,
                height: h,
                borderRadius: 99,
                background: palette.accent,
              }}
            />
          );
        })}
      </div>

      {/* Timed Bengali/English Word-by-Word Kinetic Subtitles (CapCut / Hormozi Pop) */}
      {activeSubtitle && (() => {
        const subWords = activeSubtitle.text.split(/\s+/).filter(Boolean);
        const subDur = Math.max(0.2, activeSubtitle.endSec - activeSubtitle.startSec);
        const subProg = Math.max(0, Math.min(0.999, (currentSec - activeSubtitle.startSec) / subDur));
        const activeWordIdx = Math.floor(subProg * subWords.length);
        const chunkStart = Math.floor(activeWordIdx / 4) * 4;
        const visibleWords = subWords.slice(chunkStart, chunkStart + 4);
        const localActiveIdx = activeWordIdx - chunkStart;
        const cueLocalFrame = Math.max(0, Math.round((currentSec - activeSubtitle.startSec) * fps));
        const cueSpring = spring({
          frame: cueLocalFrame,
          fps,
          config: { damping: 13, stiffness: 220, mass: 0.7 },
        });
        const slideY = interpolate(cueSpring, [0, 1], [14 * scale, 0]);
        const popScale = interpolate(cueSpring, [0, 1], [0.9, 1]);

        return (
          <div
            style={{
              position: 'absolute',
              left: 28 * scale,
              right: 28 * scale,
              bottom: (isPortrait ? 190 : 130) * scale,
              display: 'flex',
              justifyContent: 'center',
              pointerEvents: 'none',
              transform: `translateY(${slideY}px) scale(${popScale})`,
              opacity: cueSpring,
            }}
          >
            <div
              style={{
                padding: `${10 * scale}px ${18 * scale}px`,
                borderRadius: 16 * scale,
                backgroundColor: 'rgba(12, 14, 20, 0.86)',
                backdropFilter: 'blur(8px)',
                border: `1.5px solid ${palette.accent}66`,
                fontFamily: "'Hind Siliguri', 'Noto Sans Bengali', 'Plus Jakarta Sans', system-ui, sans-serif",
                fontSize: Math.round(24 * scale),
                fontWeight: 800,
                letterSpacing: '-0.01em',
                textAlign: 'center',
                boxShadow: `0 10px 28px rgba(0,0,0,0.55), 0 0 18px ${palette.accent}22`,
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                alignItems: 'center',
                gap: 8 * scale,
              }}
            >
              {visibleWords.map((w, wi) => {
                const isActive = wi === localActiveIdx;
                const isSpoken = wi < localActiveIdx;
                return (
                  <span
                    key={`${chunkStart}-${wi}`}
                    style={{
                      display: 'inline-block',
                      padding: isActive ? `${2 * scale}px ${8 * scale}px` : `${2 * scale}px ${3 * scale}px`,
                      borderRadius: 8 * scale,
                      backgroundColor: isActive ? palette.accent : 'transparent',
                      color: isActive ? '#090D16' : isSpoken ? '#FFFFFF' : 'rgba(255,255,255,0.5)',
                      transform: isActive ? `scale(1.12) translateY(${-2 * scale}px)` : 'scale(1)',
                      textShadow: isActive ? 'none' : '0 2px 6px rgba(0,0,0,0.65)',
                      transition: 'transform 0.1s cubic-bezier(0.22, 1.4, 0.36, 1), background-color 0.1s ease',
                    }}
                  >
                    {w}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Synced Voice Audio */}
      {!muted &&
        audioUrl &&
        (audioUrl.startsWith('data:audio/') ||
          audioUrl.startsWith('blob:') ||
          audioUrl.startsWith('http') ||
          audioUrl.startsWith('/')) && <Audio src={audioUrl} volume={1} />}

      {/* Scene Transition Sound Effects (SFX) */}
      {!muted &&
        enableSfx &&
        plan.scenes.map((sc, idx) => {
          const fromFrame = Math.max(0, Math.round((sc.startSec || 0) * fps));
          const fallbackSfx =
            sc.sceneType === 'outro-cta'
              ? 'sparkle_rise'
              : idx === 0
              ? 'impact_boom'
              : idx % 2 === 1
              ? 'soft_whoosh'
              : 'gentle_pop';
          const sfxKey = sc.sfxType || fallbackSfx;
          const sfxSrc = sfxUrls[sfxKey] || sfxUrls.soft_whoosh;
          return (
            <Sequence key={`sfx-${sc.id}`} from={fromFrame} durationInFrames={Math.max(20, fps)}>
              <Audio src={sfxSrc} volume={0.36} />
            </Sequence>
          );
        })}

      {/* Story-Matched Background Music Track (8s seamless Remotion Loop) */}
      {!muted && enableSfx && (
        <Loop durationInFrames={Math.max(30, Math.round(8 * fps))}>
          <Audio src={storyBgmUrl} volume={audioUrl ? 0.18 : 0.28} />
        </Loop>
      )}
    </AbsoluteFill>
  );
};

const VfxOverlayLayer: React.FC<{
  effect?: FacetalkVfxOverlay;
  frame: number;
  accentColor: string;
  scale: number;
}> = ({ effect, frame, accentColor, scale }) => {
  if (!effect || effect === 'none') return null;

  if (effect === 'spotlight') {
    const beamX = 50 + Math.sin(frame * 0.03) * 18;
    return (
      <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(circle at ${beamX}% 22%, ${accentColor}30 0%, transparent 56%)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (effect === 'light-sweep') {
    const sweepPct = ((frame * 1.8) % 220) - 60;
    return (
      <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
        <div
          style={{
            position: 'absolute',
            top: '-25%',
            bottom: '-25%',
            left: `${sweepPct}%`,
            width: `${160 * scale}px`,
            transform: 'rotate(22deg)',
            background: `linear-gradient(90deg, transparent, ${accentColor}26, rgba(255,255,255,0.14), transparent)`,
            filter: `blur(${10 * scale}px)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (effect === 'hud-rings') {
    const rot1 = frame * 0.45;
    const rot2 = -frame * 0.65;
    return (
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: 0.28,
        }}
      >
        <div
          style={{
            position: 'absolute',
            width: 540 * scale,
            height: 540 * scale,
            borderRadius: '50%',
            border: `${1.5 * scale}px dashed ${accentColor}`,
            transform: `rotate(${rot1}deg)`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            width: 390 * scale,
            height: 390 * scale,
            borderRadius: '50%',
            border: `${1.5 * scale}px solid ${accentColor}88`,
            borderTopColor: 'transparent',
            borderBottomColor: 'transparent',
            transform: `rotate(${rot2}deg)`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (effect === 'confetti') {
    const colors = [accentColor, '#38BDF8', '#F472B6', '#34D399', '#FBBF24'];
    return (
      <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
        {Array.from({ length: 18 }).map((_, i) => {
          const left = ((i * 53 + 17) % 94) + 3;
          const speed = 1.4 + (i % 5) * 0.45;
          const top = ((frame * speed + i * 37) % 120) - 10;
          const rot = frame * (3 + (i % 4)) + i * 25;
          return (
            <div
              key={i}
              style={{
                position: 'absolute',
                left: `${left}%`,
                top: `${top}%`,
                width: (7 + (i % 4) * 2) * scale,
                height: (12 + (i % 3) * 3) * scale,
                borderRadius: 2 * scale,
                background: colors[i % colors.length],
                opacity: 0.72,
                transform: `rotate(${rot}deg)`,
              }}
            />
          );
        })}
      </AbsoluteFill>
    );
  }

  // Default: 'bokeh-particles'
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      {Array.from({ length: 14 }).map((_, i) => {
        const left = ((i * 61 + 11) % 92) + 4;
        const baseTop = ((i * 47 + 19) % 86) + 7;
        const driftY = Math.sin(frame * 0.04 + i) * 18 * scale;
        const size = (16 + (i % 4) * 14) * scale;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: `${left}%`,
              top: `${baseTop}%`,
              width: size,
              height: size,
              borderRadius: '50%',
              background: `radial-gradient(circle, ${accentColor}44 0%, transparent 72%)`,
              transform: `translateY(${driftY}px)`,
              opacity: 0.55,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};
