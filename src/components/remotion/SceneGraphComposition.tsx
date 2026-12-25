import React, { useMemo } from 'react';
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
  STYLE_PRESET_TOKENS,
  computeSceneGraphTimeline,
  type SceneGraph,
  type SceneGraphLayer,
  type SceneGraphScene,
} from '../../../shared/sceneGraph';
import { generateEditorialSfxDataUrl } from '../../lib/audioWaveform';
import { sanitizeSvgMarkup } from '../../../shared/svgSanitizer';

export interface SceneGraphCompositionProps {
  sceneGraph: SceneGraph;
  muted?: boolean;
  trackMuted?: {
    voiceover?: boolean;
    musicSfx?: boolean;
  };
  trackHidden?: {
    motionLayers?: boolean;
  };
}

function getEasingFn(easingName: SceneGraphScene['cameraMove']['easing']) {
  if (easingName === 'Cinematic Linear') return Easing.linear;
  if (easingName === 'Playful Spring') return Easing.out(Easing.back(1.25));
  return Easing.inOut(Easing.cubic);
}

const AtmosphereFireflies: React.FC<{
  localFrame: number;
  accent: string;
  secondary: string;
}> = ({ localFrame, accent, secondary }) => {
  return (
    <AbsoluteFill style={{ pointerEvents: 'none', overflow: 'hidden' }}>
      {Array.from({ length: 16 }).map((_, i) => {
        const baseX = (i * 11.7 + 7) % 94;
        const baseY = (i * 17.3 + 12) % 86;
        const driftX = Math.sin(localFrame * 0.035 + i * 1.4) * 2.5;
        const driftY = Math.cos(localFrame * 0.028 + i * 1.1) * 3.0;
        const pulse = 0.35 + 0.55 * Math.abs(Math.sin(localFrame * 0.07 + i));
        const size = 6 + (i % 4) * 3;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: `${baseX + driftX}%`,
              top: `${baseY + driftY}%`,
              width: size,
              height: size,
              borderRadius: '50%',
              backgroundColor: i % 3 === 0 ? secondary : accent,
              opacity: pulse,
              boxShadow: `0 0 ${size * 2.5}px ${accent}`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

const RiggedSvgLayer: React.FC<{
  layer: SceneGraphLayer;
  localFrame: number;
  fps: number;
  isSpeaking: boolean;
  windSway: boolean;
  is25D: boolean;
  parallaxFactor: number;
  progress: number;
  cameraPanX: number;
  cameraPanY: number;
}> = ({
  layer,
  localFrame,
  fps,
  isSpeaking,
  windSway,
  is25D,
  parallaxFactor,
  progress,
  cameraPanX,
  cameraPanY,
}) => {
  const enter = spring({
    frame: localFrame,
    fps,
    config: { damping: 16, stiffness: 110, mass: 0.9 },
  });

  // 2.5D depth-proportional parallax translation
  const depthWeight = is25D ? layer.zDepth * parallaxFactor : 0;
  const parallaxX = interpolate(progress, [0, 1], [-cameraPanX * depthWeight * 0.6, cameraPanX * depthWeight * 0.9]);
  const parallaxY = interpolate(progress, [0, 1], [-cameraPanY * depthWeight * 0.5, cameraPanY * depthWeight * 0.8]);
  const depthScale = is25D ? 1 + layer.zDepth * 0.04 * parallaxFactor : 1;

  // Ambient animation
  const swayDeg =
    windSway && (layer.animationType === 'sway' || layer.role === 'foreground')
      ? Math.sin(localFrame * 0.055 + layer.zDepth * 4) * 2.2
      : 0;
  const floatY =
    layer.animationType === 'float' ? Math.sin(localFrame * 0.06) * 10 : 0;
  const slideOffset =
    !is25D || layer.animationType === 'slide-in' ? (1 - enter) * 32 : 0;

  // Rigged SVG sub-group animation via scoped CSS variables / dynamic style tag
  const isCharacter = layer.animationType === 'character-rig';
  const blink = isCharacter && localFrame % 74 >= 70;
  const headNod = isCharacter ? Math.sin(localFrame * 0.08) * 2.4 : 0;
  const breatheScaleY = isCharacter ? 1 + Math.sin(localFrame * 0.09) * 0.015 : 1;
  const mouthScaleY =
    isCharacter && isSpeaking
      ? 0.45 + Math.abs(Math.sin(localFrame * 0.45)) * 0.95
      : 0.55;
  const scopeClass = `sg-layer-${layer.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <AbsoluteFill
      className={scopeClass}
      style={{
        pointerEvents: 'none',
        transform: `translate3d(${layer.initialPos.x + parallaxX}px, ${
          layer.initialPos.y + parallaxY + floatY + slideOffset
        }px, 0) scale(${layer.initialPos.scale * depthScale * (is25D ? 1 : 0.94 + enter * 0.06)}) rotate(${swayDeg}deg)`,
        transformOrigin: 'center bottom',
      }}
    >
      {isCharacter && (
        <style>{`
          .${scopeClass} #head {
            transform-box: fill-box;
            transform-origin: center bottom;
            transform: rotate(${headNod.toFixed(2)}deg);
          }
          .${scopeClass} #body {
            transform-box: fill-box;
            transform-origin: center bottom;
            transform: scaleY(${breatheScaleY.toFixed(4)});
          }
          .${scopeClass} #eyes {
            transform-box: fill-box;
            transform-origin: center center;
            transform: scaleY(${blink ? '0.12' : '1'});
          }
          .${scopeClass} #mouth {
            transform-box: fill-box;
            transform-origin: center top;
            transform: scaleY(${mouthScaleY.toFixed(3)});
          }
        `}</style>
      )}
      {layer.svgContent ? (
        <div
          style={{ width: '100%', height: '100%' }}
          dangerouslySetInnerHTML={{ __html: sanitizeSvgMarkup(layer.svgContent) }}
        />
      ) : null}
    </AbsoluteFill>
  );
};

const SceneGraphSceneRenderer: React.FC<{
  scene: SceneGraphScene;
  sceneGraph: SceneGraph;
  durationInFrames: number;
  hideLayers?: boolean;
}> = ({ scene, sceneGraph, durationInFrames, hideLayers }) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const presetTokens = STYLE_PRESET_TOKENS[sceneGraph.projectMeta.stylePreset];
  const palette = sceneGraph.projectMeta.colorPalette;

  const is25D = scene.mode === '2.5d';
  const parallaxFactor = Math.max(0, Math.min(1, (scene.parallaxDepth ?? 65) / 100));
  const progress = interpolate(
    localFrame,
    [0, Math.max(1, durationInFrames - 1)],
    [0, 1],
    {
      easing: getEasingFn(scene.cameraMove.easing),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }
  );

  const camZoom = interpolate(
    progress,
    [0, 1],
    [scene.cameraMove.zoomStart, scene.cameraMove.zoomEnd]
  );
  const camX = interpolate(progress, [0, 1], [0, scene.cameraMove.panX]);
  const camY = interpolate(progress, [0, 1], [0, scene.cameraMove.panY]);

  const fadeIn = interpolate(localFrame, [0, 10], [0, 1], { extrapolateRight: 'clamp' });
  const fadeOut = interpolate(
    localFrame,
    [Math.max(0, durationInFrames - 8), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp' }
  );

  const sortedLayers = useMemo(
    () =>
      [...scene.layers]
        .filter((l) => !l.hidden)
        .sort((a, b) => a.zDepth - b.zDepth),
    [scene.layers]
  );

  const titleEnter = spring({
    frame: localFrame,
    fps,
    config: { damping: 18, stiffness: 120 },
  });

  const isSpeaking = Boolean(scene.narrationScript?.trim() || scene.audioDataUrl);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: palette.background || presetTokens.background,
        filter: presetTokens.filterCss,
        opacity: Math.min(fadeIn, fadeOut),
        overflow: 'hidden',
      }}
    >
      {/* Camera Transform Container */}
      <AbsoluteFill
        style={{
          transform: `translate3d(${camX}px, ${camY}px, 0) scale(${camZoom})`,
          transformOrigin: 'center center',
        }}
      >
        {!hideLayers &&
          sortedLayers.map((layer) => {
            if (layer.role === 'atmosphere' || layer.animationType === 'particles') {
              return (
                <AtmosphereFireflies
                  key={layer.id}
                  localFrame={localFrame}
                  accent={palette.accent || presetTokens.accent}
                  secondary={palette.secondary || presetTokens.secondary}
                />
              );
            }
            return (
              <RiggedSvgLayer
                key={layer.id}
                layer={layer}
                localFrame={localFrame}
                fps={fps}
                isSpeaking={isSpeaking}
                windSway={scene.windSway}
                is25D={is25D}
                parallaxFactor={parallaxFactor}
                progress={progress}
                cameraPanX={scene.cameraMove.panX || 45}
                cameraPanY={scene.cameraMove.panY || 20}
              />
            );
          })}
      </AbsoluteFill>

      {/* Editorial Paper Texture Grain Overlay */}
      {scene.paperTexture && (
        <AbsoluteFill
          style={{
            pointerEvents: 'none',
            opacity: Math.max(0, Math.min(0.6, scene.paperTextureOpacity ?? 0.25)),
            backgroundImage:
              'radial-gradient(rgba(25,25,25,0.18) 1px, transparent 0), radial-gradient(rgba(217,119,87,0.12) 1px, transparent 0)',
            backgroundSize: '24px 24px',
            backgroundPosition: '0 0, 12px 12px',
            mixBlendMode: 'multiply',
          }}
        />
      )}

      {/* Editorial Lower-Third Scene Title & Narration Caption */}
      <div
        style={{
          position: 'absolute',
          left: 72,
          right: 72,
          bottom: 58,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: 10,
          transform: `translateY(${(1 - titleEnter) * 18}px)`,
          opacity: titleEnter,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            padding: '14px 22px',
            borderRadius: 16,
            backgroundColor: 'rgba(250, 249, 246, 0.88)',
            backdropFilter: 'blur(10px)',
            border: '1px solid #E5E1D8',
            boxShadow: '0 10px 30px rgba(25,25,25,0.08)',
            maxWidth: 960,
          }}
        >
          <div
            style={{
              fontFamily: '"Newsreader", "Instrument Serif", Georgia, serif',
              fontSize: 36,
              fontWeight: 600,
              color: '#191919',
              lineHeight: 1.15,
            }}
          >
            {scene.title}
          </div>
          {scene.narrationScript && (
            <div
              style={{
                marginTop: 6,
                fontFamily: '"Inter", system-ui, sans-serif',
                fontSize: 21,
                color: '#4A4742',
                lineHeight: 1.4,
              }}
            >
              {scene.narrationScript}
            </div>
          )}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const SceneGraphComposition: React.FC<SceneGraphCompositionProps> = ({
  sceneGraph,
  muted = false,
  trackMuted,
  trackHidden,
}) => {
  const timeline = useMemo(() => computeSceneGraphTimeline(sceneGraph), [sceneGraph]);
  const ambientPadUrl = useMemo(() => generateEditorialSfxDataUrl('warm_pad'), []);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: sceneGraph.projectMeta.colorPalette?.background || '#FAF9F6',
      }}
    >
      {timeline.segments.map((seg) => (
        <Sequence
          key={seg.scene.id}
          from={seg.fromFrame}
          durationInFrames={seg.durationInFrames}
          name={seg.scene.title}
        >
          <SceneGraphSceneRenderer
            scene={seg.scene}
            sceneGraph={sceneGraph}
            durationInFrames={seg.durationInFrames}
            hideLayers={trackHidden?.motionLayers}
          />

          {/* Scene Voiceover Audio */}
          {!muted &&
            !trackMuted?.voiceover &&
            typeof seg.scene.audioDataUrl === 'string' &&
            seg.scene.audioDataUrl.startsWith('data:audio/') && (
              <Audio src={seg.scene.audioDataUrl} />
            )}

          {/* Scene SFX Cues */}
          {!muted &&
            !trackMuted?.musicSfx &&
            seg.scene.sfxCues.map((cue) => (
              <Sequence
                key={cue.id}
                from={Math.max(0, Math.min(seg.durationInFrames - 6, cue.startFrame))}
                durationInFrames={Math.max(12, seg.durationInFrames - cue.startFrame)}
              >
                <Audio src={generateEditorialSfxDataUrl(cue.type)} volume={cue.volume ?? 0.4} />
              </Sequence>
            ))}
        </Sequence>
      ))}

      {/* Ambient Background Pad */}
      {!muted && !trackMuted?.musicSfx && sceneGraph.projectMeta.ambientMusicEnabled && (
        <Audio
          src={ambientPadUrl}
          loop
          volume={Math.max(0, Math.min(1, sceneGraph.projectMeta.ambientMusicVolume ?? 0.16))}
        />
      )}
    </AbsoluteFill>
  );
};
