import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Mic,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type { ClaudeMotionArtifact } from '../../../shared/claudeMotionArtifact';
import { useAppVoiceEngine } from '../../hooks/useAppVoiceEngine';
import { api } from '../../lib/api';
import { mixMotionAudioTracksToWavUrl, scheduleMotionSfxCue } from '../../lib/motionAudioMixer';
import { notifyUser } from '../NotificationCenter';
import { exportMotionVideoToFile } from '../../lib/videoExporter';
import { loadMotionAudio, saveMotionAudio } from '../../lib/motionAudioCache';

export interface ClaudeMotionPlayerProps {
  artifact: ClaudeMotionArtifact;
  audioUrl?: string;
  selectedModelId?: string;
  onUpdateArtifact?: (updated: ClaudeMotionArtifact) => void;
  onUpdateAudio?: (audioUrl: string, waveformPeaks: number[]) => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const ClaudeMotionPlayer: React.FC<ClaudeMotionPlayerProps> = ({
  artifact: initialArtifact,
  audioUrl,
  selectedModelId,
  onUpdateArtifact,
  onUpdateAudio,
}) => {
  const { generateVoice, isGenerating: restoringVoice } = useAppVoiceEngine();
  const [artifact, setArtifact] = useState<ClaudeMotionArtifact>(initialArtifact);
  const [playing, setPlaying] = useState(false);
  const [showKaraokeCaptions, setShowKaraokeCaptions] = useState(true);
  const [captionStyleMode, setCaptionStyleMode] = useState<'auto' | 0 | 1 | 2 | 3>('auto');
  const [captionStyleOpen, setCaptionStyleOpen] = useState(false);
  const [sceneMenuOpen, setSceneMenuOpen] = useState(false);
  const captionMenuRef = useRef<HTMLDivElement | null>(null);
  const sceneMenuRef = useRef<HTMLDivElement | null>(null);
  const sfxCtxRef = useRef<AudioContext | null>(null);
  const lastSfxSceneIdxRef = useRef<number>(-1);
  const [currentTime, setCurrentTime] = useState(0);

  const activeKaraokeWords = useMemo(() => {
    if (!showKaraokeCaptions || !artifact.subtitles?.length) return null;
    const cue = artifact.subtitles.find(
      (s) => currentTime >= s.startSec && currentTime <= s.endSec
    );
    if (!cue || !cue.text.trim()) return null;
    const words = cue.text.trim().split(/\s+/);
    const span = Math.max(0.2, cue.endSec - cue.startSec);
    const progress = Math.max(0, Math.min(0.999, (currentTime - cue.startSec) / span));
    const fullActiveIdx = Math.floor(progress * words.length);
    const chunkStart = Math.floor(fullActiveIdx / 4) * 4;
    const visibleWords = words.slice(chunkStart, chunkStart + 4);
    const cueIdx = artifact.subtitles.indexOf(cue);
    return {
      words: visibleWords,
      activeWordIdx: fullActiveIdx - chunkStart,
      chunkKey: `${cue.id}-${chunkStart}`,
      cueIdx: cueIdx >= 0 ? cueIdx : 0,
    };
  }, [showKaraokeCaptions, artifact.subtitles, currentTime]);
  const [muted, setMuted] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);
  const [showSceneEditor, setShowSceneEditor] = useState(false);
  const [sceneEditPrompt, setSceneEditPrompt] = useState('');
  const [scriptDraft, setScriptDraft] = useState(initialArtifact.script || '');
  const [exportingMp4, setExportingMp4] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const autoRestoredRef = useRef(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const [liveBgmUrl, setLiveBgmUrl] = useState<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef<number | null>(null);

  useEffect(() => {
    if (!captionStyleOpen && !sceneMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        captionStyleOpen &&
        captionMenuRef.current &&
        !captionMenuRef.current.contains(e.target as Node)
      ) {
        setCaptionStyleOpen(false);
      }
      if (
        sceneMenuOpen &&
        sceneMenuRef.current &&
        !sceneMenuRef.current.contains(e.target as Node)
      ) {
        setSceneMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [captionStyleOpen, sceneMenuOpen]);

  const activeSceneIdx = useMemo(() => {
    if (!artifact.scenes.length) return 0;
    const found = artifact.scenes.findIndex(
      (sc) => currentTime >= sc.startSec && currentTime <= sc.endSec
    );
    return found >= 0 ? found : Math.min(selectedSceneIdx, artifact.scenes.length - 1);
  }, [artifact.scenes, currentTime, selectedSceneIdx]);

  const activeScene = artifact.scenes[activeSceneIdx];

  const unlockSfxContext = () => {
    try {
      if (!sfxCtxRef.current) {
        sfxCtxRef.current = new AudioContext();
      }
      if (sfxCtxRef.current.state === 'suspended') {
        void sfxCtxRef.current.resume();
      }
    } catch {
      // Ignore AudioContext restriction errors
    }
  };

  useEffect(() => {
    setArtifact(initialArtifact);
    setScriptDraft(initialArtifact.script || '');
    setCurrentTime(0);
    setPlaying(false);
  }, [initialArtifact]);

  // Cache existing voiceover in IndexedDB & restore from IndexedDB if stripped from localStorage (zero API cost).
  // Never auto-call paid TTS API on history load; user can explicitly click "Add Voice" if needed.
  useEffect(() => {
    if (audioUrl && audioUrl.startsWith('data:audio/') && artifact.id) {
      void saveMotionAudio(artifact.id, audioUrl);
      return;
    }
    if (audioUrl || autoRestoredRef.current || !artifact.id) return;
    autoRestoredRef.current = true;
    void loadMotionAudio(artifact.id).then((cachedUrl) => {
      if (cachedUrl) {
        onUpdateAudio?.(cachedUrl, []);
      }
    });
  }, [audioUrl, artifact.id, onUpdateAudio]);

  const duration = Math.max(2, Number(artifact.durationInSeconds) || 10);

  // Synthesize lightweight live BGM track matching artifact.bgmMood for preview playback
  useEffect(() => {
    let active = true;
    let revokeUrl: (() => void) | null = null;
    void mixMotionAudioTracksToWavUrl({
      durationSec: duration,
      bgmMood: artifact.bgmMood,
      sfxEvents: [],
    })
      .then((res) => {
        if (!active) {
          res.revoke();
          return;
        }
        revokeUrl = res.revoke;
        setLiveBgmUrl(res.audioUrl);
      })
      .catch(() => {
        if (active) setLiveBgmUrl(null);
      });
    return () => {
      active = false;
      revokeUrl?.();
      setLiveBgmUrl(null);
    };
  }, [artifact.id, artifact.bgmMood, duration]);

  const nativeWidth = Math.max(
    320,
    Number(artifact.width) ||
      (artifact.aspectRatio === '9:16' ? 720 : artifact.aspectRatio === '1:1' ? 1080 : 1280)
  );
  const nativeHeight = Math.max(
    320,
    Number(artifact.height) ||
      (artifact.aspectRatio === '9:16' ? 1280 : artifact.aspectRatio === '1:1' ? 1080 : 720)
  );

  const sandboxedSrcDoc = useMemo(() => {
    const viewportMeta = `<meta name="viewport" content="width=${nativeWidth}, initial-scale=1.0">`;
    const baseRaw = artifact.htmlCode || '';
    const raw = /<meta\b[^>]*name=["']viewport["'][^>]*>/i.test(baseRaw)
      ? baseRaw.replace(/<meta\b[^>]*name=["']viewport["'][^>]*>/gi, viewportMeta)
      : /<head[^>]*>/i.test(baseRaw)
        ? baseRaw.replace(/<head[^>]*>/i, (m) => `${m}${viewportMeta}`)
        : `${viewportMeta}${baseRaw}`;
    const stageLockStyle = `<style id="sosta-stage-lock">
      html, body {
        width: ${nativeWidth}px !important;
        min-width: ${nativeWidth}px !important;
        max-width: none !important;
        height: ${nativeHeight}px !important;
        min-height: ${nativeHeight}px !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: hidden !important;
      }
    </style>`;
    const injectSnippet = `${stageLockStyle}<style id="sosta-hide-inner-subtitles">
      .subtitle-bar, #subtitle-pill,
      [id*="sub" i]:not(svg):not(g),
      [class*="sub" i]:not(svg):not(g),
      [id*="caption" i]:not(svg):not(g),
      [class*="caption" i]:not(svg):not(g) {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    </style>
    <script>
      (function () {
        var NATIVE_W = ${nativeWidth};
        var NATIVE_H = ${nativeHeight};
        function fitUndersizedRootStage() {
          try {
            var root =
              document.querySelector('#stage, .stage, #scene, #app, main') ||
              Array.prototype.find.call(document.body ? document.body.children : [], function (el) {
                var tag = (el.tagName || '').toUpperCase();
                if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'AUDIO' || tag === 'NOSCRIPT') return false;
                var r = el.getBoundingClientRect();
                return r.width >= 90 && r.height >= NATIVE_H * 0.4;
              });
            if (!root) return;
            var r = root.getBoundingClientRect();
            if (r.width >= 90 && r.width < NATIVE_W * 0.86) {
              var tag = (root.tagName || '').toUpperCase();
              if (document.body && getComputedStyle(document.body).display.indexOf('flex') !== -1) {
                document.body.style.display = 'block';
              }
              root.style.margin = '0';
              if (tag === 'SVG' && root.hasAttribute('viewBox')) {
                root.style.width = '100%';
                root.style.height = '100%';
                root.style.maxWidth = 'none';
                root.style.display = 'block';
              } else if (r.height >= NATIVE_H * 0.88) {
                root.style.width = NATIVE_W + 'px';
                root.style.maxWidth = 'none';
                var innerSvg = root.querySelector('svg[viewBox]');
                if (innerSvg) {
                  var sr = innerSvg.getBoundingClientRect();
                  if (sr.width >= 90 && sr.width < NATIVE_W * 0.86) {
                    innerSvg.style.width = '100%';
                    innerSvg.style.height = '100%';
                    innerSvg.style.maxWidth = 'none';
                    innerSvg.style.display = 'block';
                  }
                }
              } else {
                var sx = NATIVE_W / r.width;
                var sy = NATIVE_H / r.height;
                root.style.transformOrigin = 'top left';
                root.style.maxWidth = 'none';
                root.style.transform = 'scale(' + sx.toFixed(4) + ', ' + sy.toFixed(4) + ')';
              }
            }
          } catch (_) {}
        }
        window.addEventListener('DOMContentLoaded', fitUndersizedRootStage);
        window.addEventListener('load', fitUndersizedRootStage);
        function captureFrame(width, height, timeSec) {
          fitUndersizedRootStage();
          try {
            if (typeof window.__motionRender === 'function') {
              window.__motionRender(timeSec);
            }
          } catch (_) {}
          try {
            var c = document.querySelector('canvas');
            if (c && c.width > 0 && c.height > 0) {
              return c.toDataURL('image/png');
            }
          } catch (_) {}
          try {
            var body = document.body;
            if (!body) return '';
            var clone = body.cloneNode(true);
            clone.querySelectorAll('script, link, noscript, iframe, audio').forEach(function (n) { n.remove(); });
            clone.querySelectorAll('style').forEach(function (s) {
              s.textContent = (s.textContent || '')
                .replace(/@import[^;]+;/gi, '')
                .replace(/url\\(\\s*['"]?https?:[^)]+\\)/gi, 'none');
            });
            var xml = new XMLSerializer().serializeToString(clone);
            var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '">' +
              '<foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:' + width + 'px;height:' + height + 'px;overflow:hidden;margin:0">' +
              xml + '</div></foreignObject></svg>';
            return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
          } catch (_) {
            return '';
          }
        }
        window.addEventListener('message', function (e) {
          if (!e || !e.data || e.data.type !== 'motion-capture-frame') return;
          var reqId = e.data.requestId;
          var w = Math.max(320, Number(e.data.width) || NATIVE_W);
          var h = Math.max(320, Number(e.data.height) || NATIVE_H);
          var t = Number(e.data.timeSec) || 0;
          var dataUrl = captureFrame(w, h, t);
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'motion-frame-data', requestId: reqId, dataUrl: dataUrl }, '*');
          }
        });
      })();
    </script>`;
    if (/<\/body>/i.test(raw)) {
      return raw.replace(/<\/body>/i, `${injectSnippet}</body>`);
    }
    return raw + injectSnippet;
  }, [artifact.htmlCode, nativeWidth, nativeHeight]);

  const frameCaptureSeqRef = useRef(0);
  const requestSandboxedFrame = (width: number, height: number, timeSec: number): Promise<string> => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return Promise.resolve('');
    const requestId = ++frameCaptureSeqRef.current;
    return new Promise((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', onMsg);
        resolve('');
      }, 800);
      const onMsg = (ev: MessageEvent) => {
        if (ev.source !== win) return;
        const data = ev.data as { type?: string; requestId?: number; dataUrl?: string } | null;
        if (!data || data.type !== 'motion-frame-data' || data.requestId !== requestId) return;
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        const url = typeof data.dataUrl === 'string' ? data.dataUrl : '';
        if (url.startsWith('data:image/png;base64,') || url.startsWith('data:image/svg+xml;charset=utf-8,')) {
          resolve(url);
        } else {
          resolve('');
        }
      };
      window.addEventListener('message', onMsg);
      win.postMessage({ type: 'motion-capture-frame', requestId, width, height, timeSec }, '*');
    });
  };

  const postSeekToIframe = (timeSec: number, isPlaying: boolean) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'motion-seek', timeSec, playing: isPlaying },
        '*'
      );
    } catch {
      // Ignore cross-origin/unmounted iframe errors
    }
  };

  // Drive synchronized playback clock (audio master when available, rAF fallback otherwise)
  useEffect(() => {
    if (!playing) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      lastTickRef.current = null;
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
      if (bgmAudioRef.current && !bgmAudioRef.current.paused) {
        bgmAudioRef.current.pause();
      }
      postSeekToIframe(currentTime, false);
      return;
    }

    if (audioUrl && audioRef.current) {
      audioRef.current.muted = muted;
      if (Math.abs(audioRef.current.currentTime - currentTime) > 0.25) {
        audioRef.current.currentTime = Math.min(duration, Math.max(0, currentTime));
      }
      void audioRef.current.play().catch(() => {});
    }
    if (liveBgmUrl && bgmAudioRef.current) {
      bgmAudioRef.current.muted = muted;
      bgmAudioRef.current.volume = 0.22;
      if (Math.abs(bgmAudioRef.current.currentTime - currentTime) > 0.35) {
        bgmAudioRef.current.currentTime = Math.min(duration, Math.max(0, currentTime));
      }
      void bgmAudioRef.current.play().catch(() => {});
    }

    postSeekToIframe(currentTime, false);

    const step = (ts: number) => {
      if (lastTickRef.current === null) lastTickRef.current = ts;
      const dt = (ts - lastTickRef.current) / 1000;
      lastTickRef.current = ts;

      setCurrentTime((prev) => {
        const next =
          audioUrl && audioRef.current && !audioRef.current.paused
            ? audioRef.current.currentTime
            : prev + dt;
        if (next >= duration) {
          setPlaying(false);
          lastSfxSceneIdxRef.current = -1;
          if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.currentTime = 0;
          }
          if (bgmAudioRef.current) {
            bgmAudioRef.current.pause();
            bgmAudioRef.current.currentTime = 0;
          }
          postSeekToIframe(0, false);
          return 0;
        }
        // Frame-accurate sync: drive iframe animation directly from the audio master clock
        postSeekToIframe(next, false);
        if (!muted && artifact.scenes.length > 0) {
          const activeIdx = artifact.scenes.findIndex(
            (s) => next >= s.startSec && next < s.endSec
          );
          if (activeIdx !== -1 && activeIdx !== lastSfxSceneIdxRef.current) {
            lastSfxSceneIdxRef.current = activeIdx;
            const cue = artifact.scenes[activeIdx]?.sfxCue;
            if (cue && cue !== 'none') {
              try {
                unlockSfxContext();
                if (sfxCtxRef.current) {
                  scheduleMotionSfxCue(
                    sfxCtxRef.current,
                    sfxCtxRef.current.destination,
                    cue,
                    sfxCtxRef.current.currentTime,
                    0.42
                  );
                }
              } catch {
                // Ignore WebAudio autoplay restrictions
              }
            }
          }
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, audioUrl, duration, muted]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
    if (bgmAudioRef.current) {
      bgmAudioRef.current.muted = muted;
    }
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: 'motion-mute', muted }, '*');
    } catch {
      // Ignore cross-origin iframe errors
    }
  }, [muted]);

  const handleSeek = (nextSec: number) => {
    const clamped = Math.max(0, Math.min(duration, nextSec));
    setCurrentTime(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
    if (bgmAudioRef.current) {
      bgmAudioRef.current.currentTime = clamped;
    }
    postSeekToIframe(clamped, false);
  };

  const handleTogglePlay = () => {
    setPlaying((p) => {
      const next = !p;
      if (next) {
        unlockSfxContext();
        if (audioUrl && audioRef.current) {
          audioRef.current.muted = muted;
          void audioRef.current.play().catch(() => {});
        }
        if (liveBgmUrl && bgmAudioRef.current) {
          bgmAudioRef.current.muted = muted;
          bgmAudioRef.current.volume = 0.22;
          void bgmAudioRef.current.play().catch(() => {});
        }
      }
      return next;
    });
  };

  const handleRestart = () => {
    unlockSfxContext();
    lastSfxSceneIdxRef.current = -1;
    setCurrentTime(0);
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.muted = muted;
      void audioRef.current.play().catch(() => {});
    }
    if (bgmAudioRef.current) {
      bgmAudioRef.current.currentTime = 0;
      bgmAudioRef.current.muted = muted;
      bgmAudioRef.current.volume = 0.22;
      void bgmAudioRef.current.play().catch(() => {});
    }
    setPlaying(true);
    postSeekToIframe(0, false);
  };

  const handleEditWithClaude = async (opts?: {
    customInstruction?: string;
    nextScript?: string;
  }) => {
    const instr = (opts?.customInstruction ?? editPrompt).trim();
    const candidateScript = (opts?.nextScript ?? artifact.script ?? '').trim();
    const prevScript = (artifact.script || '').trim();
    const scriptChanged = Boolean(candidateScript && candidateScript !== prevScript);

    if ((!instr && !scriptChanged) || editing) return;
    setEditing(true);
    setEditError(null);
    setEditNotice(null);

    try {
      let updatedDuration = duration;
      let voiceRegenerated = false;

      if (scriptChanged) {
        try {
          const voiceRes = await generateVoice(candidateScript, 'Kore');
          onUpdateAudio?.(voiceRes.audioUrl, voiceRes.waveformPeaks);
          if (Number.isFinite(voiceRes.durationInSeconds) && voiceRes.durationInSeconds >= 3) {
            updatedDuration = voiceRes.durationInSeconds;
          }
          voiceRegenerated = true;
        } catch {
          // Proceed with design & subtitle update even if TTS is temporarily unavailable
        }
      }

      const res = await api.editClaudeMotionArtifact({
        currentArtifact: artifact,
        editInstruction:
          instr || 'Update subtitles, scene pacing, and visuals to match the updated voiceover script.',
        updatedScript: scriptChanged ? candidateScript : undefined,
        updatedDurationInSeconds: scriptChanged ? updatedDuration : undefined,
        modelId: selectedModelId,
      });

      setArtifact(res.artifact);
      setScriptDraft(res.artifact.script || candidateScript);
      onUpdateArtifact?.(res.artifact);

      if (opts?.customInstruction !== undefined || opts?.nextScript !== undefined) {
        setSceneEditPrompt('');
      } else {
        setEditPrompt('');
      }
      setCurrentTime(0);
      setPlaying(false);
      setEditNotice(
        voiceRegenerated
          ? 'Design & voiceover updated!'
          : scriptChanged
          ? 'Design & voiceover script updated!'
          : 'Design updated!'
      );
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update motion design.');
    } finally {
      setEditing(false);
    }
  };

  const handleEditSelectedScene = async () => {
    const instr = sceneEditPrompt.trim();
    const trimmedScript = scriptDraft.trim();
    const scriptChanged = Boolean(trimmedScript && trimmedScript !== (artifact.script || '').trim());
    if (!instr && !scriptChanged) return;

    const targetScene = artifact.scenes[selectedSceneIdx];
    const scopedInstruction = instr
      ? targetScene
        ? `Modify Scene ${selectedSceneIdx + 1} ("${targetScene.title}", from ${targetScene.startSec}s to ${targetScene.endSec}s) and apply requested design/animation edits: ${instr}.`
        : instr
      : 'Update on-screen subtitles and timing to match the updated voiceover script.';

    await handleEditWithClaude({
      customInstruction: scopedInstruction,
      nextScript: trimmedScript || artifact.script,
    });
  };

  const handleRestoreVoice = async () => {
    if (!artifact.script || restoringVoice) return;
    setEditError(null);
    setEditNotice(null);
    try {
      const res = await generateVoice(artifact.script, 'Kore');
      onUpdateAudio?.(res.audioUrl, res.waveformPeaks);
      setEditNotice('Voiceover ready! Use the audio icon to mute or unmute.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to generate voiceover.');
    }
  };

  const handleExportMp4 = async () => {
    if (exportingMp4) return;
    setExportingMp4(true);
    setExportProgress(0);
    setEditError(null);
    setEditNotice(null);
    setPlaying(false);
    let revokeMixedAudio: (() => void) | null = null;
    try {
      let exportAudioUrl = muted ? undefined : audioUrl;
      if (!muted) {
        try {
          const mixed = await mixMotionAudioTracksToWavUrl({
            durationSec: duration,
            voiceoverAudioUrl: audioUrl,
            bgmMood: artifact.bgmMood,
            sfxEvents: artifact.scenes.map((s) => ({
              timeSec: s.startSec,
              cue: s.sfxCue || 'whoosh',
            })),
          });
          exportAudioUrl = mixed.audioUrl;
          revokeMixedAudio = mixed.revoke;
        } catch {
          // Fall back to raw voiceover audioUrl if OfflineAudioContext fails
        }
      }
      const res = await exportMotionVideoToFile({
        title: artifact.title || 'motion-video',
        width: artifact.width || 1080,
        height: artifact.height || 1920,
        fps: 30,
        durationInSeconds: duration,
        audioUrl: exportAudioUrl,
        getTargetElement: () => null,
        captureFrameToCanvas: async (ctx, w, h, timeSec) => {
          const dataUrl = await requestSandboxedFrame(w, h, timeSec);
          if (!dataUrl) {
            // Paint clean fallback frame if iframe frame capture timed out
            ctx.fillStyle = '#090D16';
            ctx.fillRect(0, 0, w, h);
            return true;
          }
          return new Promise<boolean>((resolve) => {
            const img = new Image();
            img.onload = () => {
              try {
                ctx.fillStyle = '#090D16';
                ctx.fillRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);
                resolve(true);
              } catch {
                resolve(false);
              }
            };
            img.onerror = () => resolve(false);
            img.src = dataUrl;
          });
        },
        onSeek: (timeSec) => {
          postSeekToIframe(timeSec, false);
        },
        onProgress: (pct) => setExportProgress(pct),
      });
      setEditNotice(`Downloaded ${res.filename}`);
      notifyUser({
        title: 'Motion Video Exported',
        message: `${res.filename} is ready with synced voiceover & SFX.`,
        type: 'success',
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
      revokeMixedAudio?.();
      setExportingMp4(false);
      setExportProgress(0);
    }
  };

  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const [stageScale, setStageScale] = useState(1);

  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const updateScale = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageScale(Math.min(rect.width / nativeWidth, rect.height / nativeHeight));
      }
    };
    updateScale();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateScale);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [nativeWidth, nativeHeight]);

  const aspectBoxClass = useMemo(() => {
    if (artifact.aspectRatio === '9:16') return 'aspect-[9/16] w-full max-w-[292px] sm:max-w-[300px] mx-auto';
    if (artifact.aspectRatio === '1:1') return 'aspect-square w-full max-w-[440px] mx-auto';
    return 'aspect-video w-full';
  }, [artifact.aspectRatio]);

  return (
    <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#1e1e1e] overflow-hidden shadow-sm">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" className="hidden" />}
      {liveBgmUrl && <audio ref={bgmAudioRef} src={liveBgmUrl} preload="auto" loop className="hidden" />}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
            <h3 className="text-xs font-semibold text-[#0D0D0D] dark:text-neutral-100 truncate">
              {artifact.title}
            </h3>
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-semibold">
              {artifact.aspectRatio}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-[#6B6B6B] dark:text-neutral-400">
            <span className="px-1.5 py-0.5 rounded bg-[#F3F3F3] dark:bg-[#2a2a2a] font-medium text-[#0D0D0D] dark:text-neutral-200">
              Duo AI
            </span>
            <span>·</span>
            <span>{Math.round(duration)}s</span>
            {typeof artifact.totalTokens === 'number' && artifact.totalTokens > 0 && (
              <>
                <span>·</span>
                <span className="font-mono tabular-nums">
                  {artifact.totalTokens.toLocaleString()} tokens
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="motion-download-mp4-btn"
            onClick={() => void handleExportMp4()}
            disabled={exportingMp4}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold disabled:opacity-50 transition"
            title="Download MP4 Video"
          >
            {exportingMp4 ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{exportingMp4 ? `Exporting ${exportProgress}%` : 'Download MP4'}</span>
          </button>
        </div>
      </div>

      {/* Video Stage */}
      <div className="p-4 bg-[#0B0F19]">
        <div
          ref={stageBoxRef}
          className={`relative rounded-xl overflow-hidden bg-black border border-white/10 shadow-2xl ${aspectBoxClass}`}
        >
          <iframe
            ref={iframeRef}
            title={artifact.title}
            srcDoc={sandboxedSrcDoc}
            sandbox="allow-scripts"
            width={nativeWidth}
            height={nativeHeight}
            onLoad={() => {
              postSeekToIframe(currentTime, playing);
            }}
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: `${nativeWidth}px`,
              minWidth: `${nativeWidth}px`,
              maxWidth: 'none',
              height: `${nativeHeight}px`,
              minHeight: `${nativeHeight}px`,
              maxHeight: 'none',
              transform: `translate(-50%, -50%) scale(${stageScale})`,
              transformOrigin: 'center center',
            }}
            className="border-0 block"
          />
          {activeKaraokeWords && (() => {
            const styleSeed = (artifact.id || artifact.title || '')
              .split('')
              .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
            const captionVariant =
              captionStyleMode === 'auto'
                ? (styleSeed + activeKaraokeWords.cueIdx) % 4
                : captionStyleMode;
            const containerCls =
              captionVariant === 0
                ? 'px-3 py-1 text-center text-sm sm:text-base font-extrabold tracking-tight leading-snug drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]'
                : captionVariant === 1
                  ? 'px-3.5 py-1.5 rounded-2xl bg-slate-900/55 backdrop-blur-md border border-white/15 text-center text-sm sm:text-base font-bold tracking-tight leading-snug shadow-xl'
                  : captionVariant === 2
                    ? 'px-3.5 py-1.5 rounded-xl bg-neutral-950/60 backdrop-blur-sm border border-emerald-400/30 text-center text-sm sm:text-base font-extrabold tracking-tight leading-snug shadow-xl'
                    : 'px-3.5 py-1.5 rounded-xl bg-black/75 backdrop-blur-md border border-amber-400/35 text-center text-sm sm:text-base font-extrabold tracking-tight leading-snug shadow-xl';

            return (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
                <div
                  key={activeKaraokeWords.chunkKey}
                  style={{ fontFamily: "'Hind Siliguri', 'Noto Sans Bengali', 'Plus Jakarta Sans', system-ui, sans-serif" }}
                  className={`${containerCls} animate-[fadeIn_0.15s_ease-out]`}
                >
                  {activeKaraokeWords.words.map((w, idx) => {
                    const isActive = idx === activeKaraokeWords.activeWordIdx;
                    const isSpoken = idx < activeKaraokeWords.activeWordIdx;
                    const activeCls =
                      captionVariant === 0
                        ? 'text-cyan-300 underline decoration-2 underline-offset-4 scale-105'
                        : captionVariant === 1
                          ? 'bg-sky-400 text-slate-950 scale-105 -translate-y-0.5 shadow-md'
                          : captionVariant === 2
                            ? 'text-emerald-300 scale-110 -translate-y-0.5'
                            : 'bg-amber-400 text-neutral-950 scale-110 -translate-y-0.5 shadow-md';

                    return (
                      <span
                        key={`${idx}-${w}`}
                        className={`inline-block mx-0.5 px-1.5 py-0.5 rounded-md transition-all duration-100 ${
                          isActive
                            ? activeCls
                            : isSpoken
                              ? 'text-white'
                              : 'text-white/55'
                        }`}
                      >
                        {w}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Transport Controls */}
        <div className="mt-3 flex flex-wrap items-center gap-2.5 text-white">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="w-8 h-8 rounded-full bg-amber-500 hover:bg-amber-400 text-neutral-950 flex items-center justify-center transition shrink-0"
            title={playing ? 'Pause' : 'Play'}
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={handleRestart}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-neutral-200 transition"
            title="Restart"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <input
            type="range"
            min={0}
            max={duration}
            step={0.05}
            value={currentTime}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="flex-1 accent-amber-500 h-1.5 cursor-pointer"
          />

          <span className="text-[11px] font-mono text-neutral-300 tabular-nums">
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>

          {/* Always-visible Audio Mute / Unmute Control */}
          <button
            type="button"
            onClick={() => setShowKaraokeCaptions((c) => !c)}
            className={`px-2 py-1.5 rounded-lg text-[10px] font-medium transition ${
              showKaraokeCaptions
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-white/10 text-neutral-300'
            }`}
            title="Toggle word-highlight subtitles"
          >
            CC
          </button>
          {showKaraokeCaptions && (
            <div ref={captionMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setCaptionStyleOpen((o) => !o)}
                aria-expanded={captionStyleOpen}
                className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-neutral-200 text-[10px] font-medium transition"
                title="Choose subtitle style"
              >
                {captionStyleMode === 'auto'
                  ? 'Style: Auto'
                  : captionStyleMode === 0
                    ? 'Style: Minimal'
                    : captionStyleMode === 1
                      ? 'Style: Glass'
                      : captionStyleMode === 2
                        ? 'Style: Emerald'
                        : 'Style: Amber'}
              </button>
              {captionStyleOpen && (
                <div className="absolute bottom-full mb-2 right-0 z-50 w-44 rounded-xl bg-neutral-900 border border-white/15 shadow-2xl p-1 space-y-0.5">
                  {(
                    [
                      { key: 'auto', label: 'Auto (Per Scene)' },
                      { key: 0, label: 'Minimal' },
                      { key: 1, label: 'Glass Pill' },
                      { key: 2, label: 'Emerald Accent' },
                      { key: 3, label: 'Amber Highlight' },
                    ] as const
                  ).map((item) => {
                    const isActive = captionStyleMode === item.key;
                    return (
                      <button
                        key={String(item.key)}
                        type="button"
                        onClick={() => {
                          setCaptionStyleMode(item.key);
                          setCaptionStyleOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] text-left transition ${
                          isActive
                            ? 'bg-amber-500/20 text-amber-300 font-semibold'
                            : 'text-neutral-200 hover:bg-white/10'
                        }`}
                      >
                        <span>{item.label}</span>
                        {isActive && <Check className="w-3 h-3 text-amber-400" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            data-testid="motion-player-mute-btn"
            onClick={() => setMuted((m) => !m)}
            aria-pressed={muted}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10px] font-medium transition ${
              muted
                ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                : 'bg-white/10 hover:bg-white/20 text-neutral-200'
            }`}
            title={muted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{muted ? 'Muted' : 'Audio'}</span>
          </button>

          {!audioUrl && (
            <button
              type="button"
              onClick={() => void handleRestoreVoice()}
              disabled={restoringVoice}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[10px] font-medium transition"
              title="Generate Voiceover Audio"
            >
              {restoringVoice ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Mic className="w-3 h-3" />
              )}
              <span>Add Voice</span>
            </button>
          )}
        </div>

        {/* Compact Scene Stepper & Edit Scene Panel */}
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            {artifact.scenes.length > 0 && (
              <div ref={sceneMenuRef} className="relative flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const prevIdx = Math.max(0, activeSceneIdx - 1);
                    setSelectedSceneIdx(prevIdx);
                    handleSeek(artifact.scenes[prevIdx].startSec + 0.05);
                  }}
                  disabled={activeSceneIdx <= 0}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-200 disabled:opacity-35 transition"
                  title="Previous Scene"
                  aria-label="Previous Scene"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setSceneMenuOpen((o) => !o)}
                  aria-expanded={sceneMenuOpen}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-medium text-neutral-200 transition max-w-[220px]"
                  title="Click to jump to any scene"
                >
                  <span className="text-amber-400 font-semibold tabular-nums shrink-0">
                    Scene {activeSceneIdx + 1} / {artifact.scenes.length}
                  </span>
                  {activeScene?.title && (
                    <span className="text-neutral-400 truncate hidden sm:inline">
                      · {activeScene.title}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = Math.min(artifact.scenes.length - 1, activeSceneIdx + 1);
                    setSelectedSceneIdx(nextIdx);
                    handleSeek(artifact.scenes[nextIdx].startSec + 0.05);
                  }}
                  disabled={activeSceneIdx >= artifact.scenes.length - 1}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-200 disabled:opacity-35 transition"
                  title="Next Scene"
                  aria-label="Next Scene"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>

                {sceneMenuOpen && (
                  <div className="absolute bottom-full mb-2 left-0 z-50 w-64 max-h-60 overflow-y-auto rounded-xl bg-neutral-900 border border-white/15 shadow-2xl p-1.5 space-y-0.5">
                    {artifact.scenes.map((sc, idx) => {
                      const isCurrent = idx === activeSceneIdx;
                      return (
                        <button
                          key={sc.id || idx}
                          type="button"
                          onClick={() => {
                            setSelectedSceneIdx(idx);
                            handleSeek(sc.startSec + 0.05);
                            setSceneMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] text-left transition ${
                            isCurrent
                              ? 'bg-amber-500/20 text-amber-300 font-semibold'
                              : 'text-neutral-200 hover:bg-white/10'
                          }`}
                        >
                          <span className="truncate">
                            {idx + 1}. {sc.title}
                          </span>
                          <span className="text-[10px] text-neutral-400 font-mono tabular-nums shrink-0">
                            {sc.startSec.toFixed(0)}s
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              data-testid="motion-edit-scene-btn"
              onClick={() => {
                setSelectedSceneIdx(activeSceneIdx);
                setShowSceneEditor((s) => !s);
              }}
              className={`ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition ${
                showSceneEditor
                  ? 'bg-amber-500 text-neutral-950'
                  : 'bg-white/10 hover:bg-white/20 text-amber-300'
              }`}
            >
              {showSceneEditor ? <X className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
              <span>{showSceneEditor ? 'Close Editor' : 'Edit Scene'}</span>
            </button>
          </div>

          {showSceneEditor && (
            <div
              data-testid="motion-scene-editor-panel"
              className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-3"
            >
              <div className="flex items-center justify-between text-[11px] text-amber-300 font-medium">
                <span>
                  {artifact.scenes[selectedSceneIdx]
                    ? `Editing Scene ${selectedSceneIdx + 1}: ${artifact.scenes[selectedSceneIdx].title}`
                    : 'Editing Video Scene & Voiceover'}
                </span>
                {artifact.scenes[selectedSceneIdx] && (
                  <span className="text-[10px] text-neutral-400 font-mono tabular-nums">
                    {artifact.scenes[selectedSceneIdx].startSec.toFixed(1)}s –{' '}
                    {artifact.scenes[selectedSceneIdx].endSec.toFixed(1)}s
                  </span>
                )}
              </div>

              {/* Voiceover Script Editor */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor={`vo-script-${artifact.id}`}
                    className="text-[11px] font-medium text-neutral-200 flex items-center gap-1.5"
                  >
                    <Mic className="w-3 h-3 text-amber-400" />
                    <span>Voiceover Script</span>
                  </label>
                  {scriptDraft.trim() !== (artifact.script || '').trim() && (
                    <span className="text-[10px] text-amber-300">
                      Voiceover will regenerate on update
                    </span>
                  )}
                </div>
                <textarea
                  id={`vo-script-${artifact.id}`}
                  data-testid="motion-edit-script-input"
                  rows={3}
                  value={scriptDraft}
                  onChange={(e) => setScriptDraft(e.target.value)}
                  placeholder="Edit voiceover script in Bengali or English..."
                  className="w-full rounded-lg bg-black/45 border border-white/15 px-2.5 py-2 text-xs text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60 resize-y"
                />
              </div>

              {/* Background / Design / Visual Edit Prompt */}
              <div className="space-y-1">
                <label
                  htmlFor={`scene-design-${artifact.id}`}
                  className="text-[11px] font-medium text-neutral-200 block"
                >
                  Background, Design &amp; Scene Changes
                </label>
                <textarea
                  id={`scene-design-${artifact.id}`}
                  data-testid="motion-edit-design-input"
                  rows={2}
                  value={sceneEditPrompt}
                  onChange={(e) => setSceneEditPrompt(e.target.value)}
                  placeholder="Change background color, lighting, animations, text style, or anything..."
                  className="w-full rounded-lg bg-black/45 border border-white/15 px-2.5 py-2 text-xs text-white placeholder:text-neutral-500 outline-none focus:border-amber-500/60 resize-y"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSceneEditor(false)}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-neutral-200 text-[11px] font-medium transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="motion-scene-update-btn"
                  onClick={() => void handleEditSelectedScene()}
                  disabled={
                    (!sceneEditPrompt.trim() &&
                      scriptDraft.trim() === (artifact.script || '').trim()) ||
                    editing
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold disabled:opacity-45 transition"
                >
                  {editing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                  <span>{editing ? 'Updating...' : 'Update Design'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Prompt-based Full Video Design Editor */}
      <div className="p-3 border-t border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121] space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <input
            type="text"
            value={editPrompt}
            onChange={(e) => setEditPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleEditWithClaude({
                  customInstruction: editPrompt,
                  nextScript: scriptDraft,
                });
              }
            }}
            placeholder="Change video background, design, or style by prompt..."
            className="w-full min-w-0 sm:flex-1 rounded-xl bg-[#FAFAFA] dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-3 py-2 text-xs text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] outline-none focus:border-amber-500/60"
          />
          <button
            type="button"
            data-testid="motion-update-design-btn"
            onClick={() =>
              void handleEditWithClaude({
                customInstruction: editPrompt,
                nextScript: scriptDraft,
              })
            }
            disabled={
              (!editPrompt.trim() &&
                scriptDraft.trim() === (artifact.script || '').trim()) ||
              editing
            }
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition shrink-0"
          >
            {editing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>{editing ? 'Updating...' : 'Update Design'}</span>
          </button>
        </div>
        {editNotice && (
          <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
            {editNotice}
          </div>
        )}
        {editError && (
          <div className="text-[11px] text-rose-500">{editError}</div>
        )}
        <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#2e2e2e] flex items-center justify-between text-[11px] text-[#6B6B6B] dark:text-neutral-400">
          <span>Motion Video Generation</span>
          <span className="font-mono tabular-nums">
            {typeof artifact.totalTokens === 'number' && artifact.totalTokens > 0
              ? `${artifact.totalTokens.toLocaleString()} tokens`
              : `${Math.max(1500, Math.round(duration * 120)).toLocaleString()} tokens`}
          </span>
        </div>
      </div>
    </div>
  );
};
