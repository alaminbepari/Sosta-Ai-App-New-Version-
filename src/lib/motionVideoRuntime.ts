import {
  filterValidMotionReferenceImages,
  getMotionCanvasDimensions,
  isValidMotionReferenceImageDataUrl,
  type MotionStoryboard,
} from '../../shared/motionVideo';

function escapeForInlineScript(value: string): string {
  return value
    .replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '<\\!--')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Builds a completely self-contained, CSP-locked HTML5 Canvas + Web Audio motion player
 * meant to run strictly inside <iframe sandbox="allow-scripts"> (opaque origin).
 * Supports multiple uploaded Reference Images, synchronized background voiceover playback,
 * and combined Audio + Video MP4/WebM recording via MediaRecorder.
 */
export function buildMotionPlayerSrcDoc(params: {
  storyboard: MotionStoryboard;
  renderCode: string;
  referenceImageDataUrl?: string;
  referenceImages?: string[];
  hasVideoFootage?: boolean;
}): string {
  const { width, height } = getMotionCanvasDimensions(params.storyboard.aspectRatio);
  const safeStoryboardJson = escapeForInlineScript(JSON.stringify(params.storyboard));
  const safeRenderCodeJson = escapeForInlineScript(JSON.stringify(params.renderCode || ''));

  const validRefList = filterValidMotionReferenceImages(params.referenceImages);
  if (validRefList.length === 0 && isValidMotionReferenceImageDataUrl(params.referenceImageDataUrl)) {
    validRefList.push(params.referenceImageDataUrl);
  }
  const safeRefImagesJson = escapeForInlineScript(JSON.stringify(validRefList));

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:;" />
  <title>AI Motion Video Preview</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #06070a;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    }
    canvas {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      display: block;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
    }
  </style>
</head>
<body>
  <canvas id="stage" width="${width}" height="${height}"></canvas>
  <video id="footage-source" muted playsinline loop preload="auto" style="display:none"></video>
  <script>
  (function () {
    const STORYBOARD = ${safeStoryboardJson};
    const GENERATED_CODE = ${safeRenderCodeJson};
    const REFERENCE_IMAGE_URLS = ${safeRefImagesJson};
    const EXPECTS_FOOTAGE = ${Boolean(params.hasVideoFootage || params.storyboard.hasVideoFootage)};
    const WIDTH = ${width};
    const HEIGHT = ${height};
    const TOTAL_DURATION = Math.max(3, Number(STORYBOARD.totalDurationSec) || 15);

    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d', { alpha: false });
    const footageVideo = document.getElementById('footage-source');

    let footageObjectUrl = null;
    let footageReady = false;
    let footageDuration = 0;
    let keepFootageAudio = true;
    let footageMediaSource = null;
    let footageGainNode = null;

    function hasLoadedFootage() {
      return Boolean(
        footageReady &&
        footageVideo &&
        footageVideo.readyState >= 2 &&
        footageVideo.videoWidth > 0 &&
        footageVideo.videoHeight > 0
      );
    }

    function getTargetFootageTime(timeSec) {
      if (!footageDuration || !Number.isFinite(footageDuration) || footageDuration <= 0.1) {
        return Math.max(0, timeSec);
      }
      return Math.max(0, timeSec % footageDuration);
    }

    // Load all optional user-uploaded reference images (up to 5)
    const loadedRefImages = [];
    if (Array.isArray(REFERENCE_IMAGE_URLS) && REFERENCE_IMAGE_URLS.length > 0) {
      REFERENCE_IMAGE_URLS.forEach(function (url, idx) {
        if (typeof url !== 'string' || !url) return;
        const img = new Image();
        img.onload = function () {
          loadedRefImages[idx] = img;
          drawAt(currentTime);
        };
        img.src = url;
      });
    }

    function getActiveRefImages() {
      return loadedRefImages.filter(function (img) {
        return Boolean(img && img.naturalWidth && img.naturalHeight);
      });
    }

    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const smoothstep = (edge0, edge1, x) => {
      const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const ease = {
      linear: (t) => clamp(t, 0, 1),
      power2Out: (t) => { const x = clamp(t, 0, 1); return 1 - Math.pow(1 - x, 2); },
      power3Out: (t) => { const x = clamp(t, 0, 1); return 1 - Math.pow(1 - x, 3); },
      power3InOut: (t) => {
        const x = clamp(t, 0, 1);
        return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
      },
      expoOut: (t) => {
        const x = clamp(t, 0, 1);
        return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
      },
      backOut: (t) => {
        const x = clamp(t, 0, 1);
        const c1 = 1.70158;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
      },
      elasticOut: (t) => {
        const x = clamp(t, 0, 1);
        if (x === 0 || x === 1) return x;
        return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
      },
    };

    function hexToRgba(hex, alpha) {
      if (typeof hex !== 'string') return 'rgba(99,102,241,' + alpha + ')';
      const cleaned = hex.replace('#', '').trim();
      const full = cleaned.length === 3
        ? cleaned.split('').map((c) => c + c).join('')
        : cleaned.slice(0, 6);
      if (!/^[0-9a-fA-F]{6}$/.test(full)) return 'rgba(99,102,241,' + alpha + ')';
      const n = parseInt(full, 16);
      const r = (n >> 16) & 255;
      const g = (n >> 8) & 255;
      const b = n & 255;
      return 'rgba(' + r + ',' + g + ',' + b + ',' + clamp(alpha, 0, 1) + ')';
    }

    function drawRoundedRect(c, x, y, w, h, r) {
      const radius = Math.min(r, w / 2, h / 2);
      c.beginPath();
      c.moveTo(x + radius, y);
      c.arcTo(x + w, y, x + w, y + h, radius);
      c.arcTo(x + w, y + h, x, y + h, radius);
      c.arcTo(x, y + h, x, y, radius);
      c.arcTo(x, y, x + w, y, radius);
      c.closePath();
    }

    let lastActiveSceneIdx = 0;
    function drawReferenceImage(c, x, y, w, h, radius, zoom, imageIndex) {
      const ready = getActiveRefImages();
      if (ready.length === 0) return false;
      const rawIdx = typeof imageIndex === 'number' && Number.isFinite(imageIndex)
        ? Math.abs(Math.floor(imageIndex))
        : lastActiveSceneIdx;
      const targetImg = ready[rawIdx % ready.length];
      if (!targetImg || !targetImg.naturalWidth || !targetImg.naturalHeight) {
        return false;
      }
      const z = Math.max(1, Number(zoom) || 1);
      const imgW = targetImg.naturalWidth;
      const imgH = targetImg.naturalHeight;
      const coverScale = Math.max(w / imgW, h / imgH) * z;
      const drawW = imgW * coverScale;
      const drawH = imgH * coverScale;
      const drawX = x + (w - drawW) / 2;
      const drawY = y + (h - drawH) / 2;

      c.save();
      drawRoundedRect(c, x, y, w, h, radius || 18);
      c.clip();
      c.drawImage(targetImg, drawX, drawY, drawW, drawH);
      c.restore();
      return true;
    }

    function drawFootage(c, x, y, w, h, radius, zoom, scrimAlpha) {
      if (!hasLoadedFootage()) return false;
      const vidW = footageVideo.videoWidth;
      const vidH = footageVideo.videoHeight;
      const z = Math.max(1, Number(zoom) || 1);
      const coverScale = Math.max(w / vidW, h / vidH) * z;
      const drawW = vidW * coverScale;
      const drawH = vidH * coverScale;
      const drawX = x + (w - drawW) / 2;
      const drawY = y + (h - drawH) / 2;

      c.save();
      if (radius && radius > 0) {
        drawRoundedRect(c, x, y, w, h, radius);
        c.clip();
      } else {
        c.beginPath();
        c.rect(x, y, w, h);
        c.clip();
      }
      c.drawImage(footageVideo, drawX, drawY, drawW, drawH);

      const scrim = typeof scrimAlpha === 'number' && Number.isFinite(scrimAlpha) ? clamp(scrimAlpha, 0, 0.85) : 0;
      if (scrim > 0) {
        const g = c.createLinearGradient(x, y, x, y + h);
        g.addColorStop(0, 'rgba(6, 9, 18, ' + (scrim * 0.45).toFixed(3) + ')');
        g.addColorStop(0.45, 'rgba(6, 9, 18, 0.04)');
        g.addColorStop(0.76, 'rgba(6, 9, 18, ' + (scrim * 0.72).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(6, 9, 18, ' + Math.min(0.88, scrim * 1.35).toFixed(3) + ')');
        c.fillStyle = g;
        c.fillRect(x, y, w, h);
      }
      c.restore();
      return true;
    }

    function wrapLines(c, text, maxWidth) {
      const words = String(text || '').trim().split(/\\s+/).filter(Boolean);
      if (!words.length) return [];
      const lines = [];
      let current = words[0];
      for (let i = 1; i < words.length; i++) {
        const test = current + ' ' + words[i];
        if (c.measureText(test).width <= maxWidth) {
          current = test;
        } else {
          lines.push(current);
          current = words[i];
        }
      }
      lines.push(current);
      return lines;
    }

    const helpers = {
      clamp,
      lerp,
      smoothstep,
      ease,
      hexToRgba,
      drawRoundedRect,
      drawFootage,
      drawReferenceImage,
      wrapLines,
    };

    // Build deterministic scene timeline
    const rawScenes = Array.isArray(STORYBOARD.scenes) && STORYBOARD.scenes.length > 0
      ? STORYBOARD.scenes
      : [{
          id: 's1',
          sceneNumber: 1,
          durationSec: TOTAL_DURATION,
          title: STORYBOARD.videoTitle || 'Motion Story',
          subtitle: STORYBOARD.conceptSummary || '',
          visualAnimation: 'Kinetic title reveal',
          accentColor: (STORYBOARD.colorTheme && STORYBOARD.colorTheme.accent) || '#38BDF8',
          layoutStyle: 'hero-kinetic',
        }];

    let cursor = 0;
    const timeline = rawScenes.map((scene, idx) => {
      const dur = Math.max(1, Number(scene.durationSec) || TOTAL_DURATION / rawScenes.length);
      const start = cursor;
      cursor += dur;
      return { ...scene, sceneNumber: idx + 1, startSec: start, endSec: cursor, durationSec: dur };
    });
    const actualTotal = Math.max(1, cursor);

    // =========================================================================
    // WEB AUDIO VOICEOVER ENGINE (Zero network fetch, pure base64 -> AudioBuffer)
    // =========================================================================
    const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
    let audioCtx = null;
    let isMuted = false;
    let activeSources = [];
    const decodedAudioBuffers = new Map();
    let audioDecodePromise = null;

    function base64DataUrlToArrayBuffer(dataUrl) {
      if (typeof dataUrl !== 'string') return null;
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) return null;
      const b64 = dataUrl.slice(commaIdx + 1);
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes.buffer;
    }

    function ensureAudioContext() {
      if (!AudioCtxClass) return null;
      if (!audioCtx) {
        audioCtx = new AudioCtxClass();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }

    function decodeAllSceneAudio() {
      if (audioDecodePromise) return audioDecodePromise;
      const hasAnyAudio = timeline.some((s) => typeof s.audioDataUrl === 'string' && s.audioDataUrl.startsWith('data:audio/'));
      if (!hasAnyAudio) {
        audioDecodePromise = Promise.resolve(0);
        return audioDecodePromise;
      }
      const ctxAudio = ensureAudioContext();
      if (!ctxAudio) {
        audioDecodePromise = Promise.resolve(0);
        return audioDecodePromise;
      }
      audioDecodePromise = Promise.all(
        timeline.map(async (scene) => {
          if (!scene.audioDataUrl || !scene.audioDataUrl.startsWith('data:audio/')) return;
          try {
            const ab = base64DataUrlToArrayBuffer(scene.audioDataUrl);
            if (!ab) return;
            const decoded = await ctxAudio.decodeAudioData(ab);
            decodedAudioBuffers.set(scene.id, decoded);
          } catch {
            // Gracefully ignore malformed clip so animation still plays
          }
        })
      ).then(() => decodedAudioBuffers.size);
      return audioDecodePromise;
    }

    function stopAllPreviewAudio() {
      for (let i = 0; i < activeSources.length; i++) {
        try {
          activeSources[i].stop();
          activeSources[i].disconnect();
        } catch {
          // Already stopped
        }
      }
      activeSources = [];
    }

    function scheduleAudioFromTime(startTimeSec, destinationNode) {
      const ctxAudio = ensureAudioContext();
      if (!ctxAudio || decodedAudioBuffers.size === 0) return [];
      const targetDest = destinationNode || ctxAudio.destination;
      const now = ctxAudio.currentTime;
      const nodes = [];

      for (let i = 0; i < timeline.length; i++) {
        const scene = timeline[i];
        const buf = decodedAudioBuffers.get(scene.id);
        if (!buf) continue;
        if (scene.endSec <= startTimeSec + 0.03) continue;

        const src = ctxAudio.createBufferSource();
        src.buffer = buf;
        src.connect(targetDest);

        if (startTimeSec <= scene.startSec) {
          const delay = Math.max(0, scene.startSec - startTimeSec);
          src.start(now + delay, 0);
        } else {
          const offsetIntoClip = startTimeSec - scene.startSec;
          if (offsetIntoClip < buf.duration - 0.04) {
            src.start(now, offsetIntoClip);
          } else {
            continue;
          }
        }
        nodes.push(src);
      }
      return nodes;
    }

    function hasAnyVoiceoverAudio() {
      return timeline.some((s) => typeof s.audioDataUrl === 'string' && s.audioDataUrl.startsWith('data:audio/'));
    }

    function ensureFootageAudioGraph() {
      if (!footageVideo || !hasLoadedFootage()) return null;
      const ctxAudio = ensureAudioContext();
      if (!ctxAudio) return null;
      if (!footageMediaSource) {
        try {
          footageMediaSource = ctxAudio.createMediaElementSource(footageVideo);
          footageGainNode = ctxAudio.createGain();
          footageMediaSource.connect(footageGainNode);
          footageGainNode.connect(ctxAudio.destination);
        } catch {
          return null;
        }
      }
      return footageGainNode;
    }

    function applyFootageAudioGain(forExport) {
      if (!footageVideo) return;
      const voicePresent = decodedAudioBuffers.size > 0 || hasAnyVoiceoverAudio();
      const targetVol = voicePresent ? 0.25 : 0.95;
      const shouldHear = forExport ? keepFootageAudio : (keepFootageAudio && !isMuted && isPlaying);
      if (footageGainNode) {
        footageVideo.muted = !shouldHear;
        footageGainNode.gain.value = shouldHear ? targetVol : 0;
      } else {
        footageVideo.muted = !shouldHear;
        footageVideo.volume = shouldHear ? targetVol : 0;
      }
    }

    async function syncPreviewAudio(fromTimeSec) {
      stopAllPreviewAudio();
      applyFootageAudioGain(false);
      if (!isPlaying || isMuted || isExporting) return;
      await decodeAllSceneAudio();
      if (!isPlaying || isMuted || isExporting) return;
      activeSources = scheduleAudioFromTime(fromTimeSec, null);
      applyFootageAudioGain(false);
    }

    function syncFootagePlayback(timeSec, forceSeek) {
      if (!hasLoadedFootage()) return;
      const target = getTargetFootageTime(timeSec);
      if (forceSeek || Math.abs((footageVideo.currentTime || 0) - target) > 0.45) {
        try {
          footageVideo.currentTime = target;
        } catch {
          // Ignore seek errors before ready
        }
      }
      if (isPlaying && !isExporting) {
        applyFootageAudioGain(false);
        if (footageVideo.paused) {
          footageVideo.play().catch(() => {});
        }
      } else if (!isExporting) {
        if (!footageVideo.paused) {
          footageVideo.pause();
        }
      }
    }

    function getSceneStateAt(timeSec) {
      const t = clamp(timeSec, 0, actualTotal);
      let activeIndex = timeline.length - 1;
      for (let i = 0; i < timeline.length; i++) {
        if (t >= timeline[i].startSec && t < timeline[i].endSec) {
          activeIndex = i;
          break;
        }
      }
      const scene = timeline[activeIndex];
      lastActiveSceneIdx = activeIndex;
      const localTime = clamp(t - scene.startSec, 0, scene.durationSec);
      const localProgress = clamp(localTime / (scene.durationSec || 1), 0, 1);
      const readyRefs = getActiveRefImages();
      return {
        time: t,
        duration: actualTotal,
        progress: clamp(t / actualTotal, 0, 1),
        width: WIDTH,
        height: HEIGHT,
        scene,
        sceneIndex: activeIndex,
        sceneCount: timeline.length,
        localTime,
        localProgress,
        storyboard: STORYBOARD,
        hasFootage: hasLoadedFootage() || EXPECTS_FOOTAGE,
        footageDuration,
        referenceImage: readyRefs.length > 0 ? readyRefs[activeIndex % readyRefs.length] : null,
        referenceImages: readyRefs,
        theme: STORYBOARD.colorTheme || {
          background: '#090D16',
          surface: '#131B2E',
          primary: '#38BDF8',
          accent: '#6366F1',
          text: '#F8FAFC',
          mutedText: '#94A3B8',
        },
        helpers,
      };
    }

    // Broadcast-grade transparent overlay renderer when user video footage is active
    function renderFootageOverlayFrame(c, state) {
      const { width: W, height: H, localProgress: p, scene, sceneIndex, sceneCount, theme } = state;
      const accent = scene.accentColor || theme.accent || '#38BDF8';
      const primary = theme.primary || '#F8FAFC';
      const style = STORYBOARD.visualStyle || 'Tech Explainer';
      const isPortrait = H > W;
      const scale = Math.min(W, H) / 720;
      const hasRef = Boolean(state.referenceImage);

      const enter = ease.expoOut(clamp(p / 0.22, 0, 1));
      const exit = 1 - ease.power2Out(clamp((p - 0.88) / 0.12, 0, 1));
      const alpha = clamp(enter * exit, 0, 1);

      const padX = W * (isPortrait ? 0.065 : 0.055);
      const padY = H * (isPortrait ? 0.055 : 0.065);

      c.save();
      c.globalAlpha = alpha;

      // Top-left frosted chapter/scene pill
      const pillLabel = String(sceneIndex + 1).padStart(2, '0') + ' / ' + String(sceneCount).padStart(2, '0') + '  ·  ' + style.toUpperCase();
      c.font = '700 ' + Math.round(14 * scale) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const pillTextW = c.measureText(pillLabel).width;
      const pillW = pillTextW + 44 * scale;
      const pillH = 34 * scale;
      const pillX = padX;
      const pillY = padY - (1 - enter) * 14 * scale;
      drawRoundedRect(c, pillX, pillY, pillW, pillH, 17 * scale);
      c.fillStyle = 'rgba(8, 11, 20, 0.66)';
      c.fill();
      c.strokeStyle = hexToRgba(accent, 0.55);
      c.lineWidth = 1.5 * scale;
      c.stroke();

      c.beginPath();
      c.arc(pillX + 18 * scale, pillY + pillH / 2, 4.5 * scale, 0, Math.PI * 2);
      c.fillStyle = accent;
      c.fill();

      c.fillStyle = '#F8FAFC';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(pillLabel, pillX + 31 * scale, pillY + pillH / 2 + 0.5 * scale);

      // Top-right floating KPI / Stat callout badge
      if (scene.metricHighlight) {
        const badgeProg = ease.backOut(clamp((p - 0.12) / 0.26, 0, 1));
        const metricText = String(scene.metricHighlight).slice(0, 16);
        c.font = '800 ' + Math.round(30 * scale) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        const mw = Math.max(132 * scale, c.measureText(metricText).width + 44 * scale);
        const mh = 66 * scale;
        const mx = W - padX - mw;
        const my = padY;
        c.save();
        c.globalAlpha = alpha * clamp(badgeProg, 0, 1);
        c.translate(mx + mw / 2, my + mh / 2);
        const sc = 0.9 + 0.1 * clamp(badgeProg, 0, 1);
        c.scale(sc, sc);
        c.translate(-mw / 2, -mh / 2);
        drawRoundedRect(c, 0, 0, mw, mh, 16 * scale);
        c.fillStyle = 'rgba(8, 12, 22, 0.76)';
        c.fill();
        c.strokeStyle = hexToRgba(accent, 0.72);
        c.lineWidth = 2 * scale;
        c.stroke();
        c.fillStyle = accent;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(metricText, mw / 2, mh / 2 + 1 * scale);
        c.restore();
      }

      // Picture-in-Picture Reference Image callout card (positioned cleanly off-center)
      if (hasRef) {
        const pipProg = ease.backOut(clamp((p - 0.16) / 0.26, 0, 1));
        const pipW = isPortrait ? W * 0.34 : W * 0.24;
        const pipH = isPortrait ? H * 0.19 : H * 0.34;
        const pipX = W - padX - pipW;
        const pipY = scene.metricHighlight ? padY + 84 * scale : padY;
        c.save();
        c.globalAlpha = alpha * clamp(pipProg, 0, 1);
        c.translate(pipX + pipW / 2, pipY + pipH / 2);
        const sc = 0.92 + 0.08 * clamp(pipProg, 0, 1);
        c.scale(sc, sc);
        c.translate(-pipW / 2, -pipH / 2);
        drawReferenceImage(c, 0, 0, pipW, pipH, 18 * scale, 1 + p * 0.06);
        drawRoundedRect(c, 0, 0, pipW, pipH, 18 * scale);
        c.strokeStyle = hexToRgba(accent, 0.85);
        c.lineWidth = 2.5 * scale;
        c.stroke();
        c.restore();
      }

      // Frosted Broadcast Lower-Third Title & Caption Card
      const cardMaxW = isPortrait ? W - padX * 2 : Math.min(W * 0.68, W - padX * 2);
      const titleFontSize = Math.round((isPortrait ? 34 : 40) * scale);
      const subFontSize = Math.round((isPortrait ? 19 : 21) * scale);
      const innerPadX = 26 * scale;
      const innerPadY = 20 * scale;
      const textMaxW = cardMaxW - innerPadX * 2 - 14 * scale;

      c.font = '800 ' + titleFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const titleLines = wrapLines(c, scene.title, textMaxW).slice(0, 2);
      c.font = '500 ' + subFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const subLines = wrapLines(c, scene.subtitle, textMaxW).slice(0, 2);

      const titleH = titleLines.length * (titleFontSize * 1.18);
      const subH = subLines.length > 0 ? subLines.length * (subFontSize * 1.32) + 8 * scale : 0;
      const boxH = innerPadY * 2 + titleH + subH;
      const boxY = H - 36 * scale - boxH + (1 - enter) * 28 * scale;
      const boxX = padX;

      drawRoundedRect(c, boxX, boxY, cardMaxW, boxH, 18 * scale);
      c.fillStyle = 'rgba(8, 11, 20, 0.74)';
      c.fill();
      c.strokeStyle = hexToRgba(primary, 0.18);
      c.lineWidth = 1.5 * scale;
      c.stroke();

      // Animated vertical accent bar inside lower-third
      const barH = (boxH - 28 * scale) * ease.power3Out(clamp(p / 0.25, 0, 1));
      drawRoundedRect(c, boxX + 12 * scale, boxY + 14 * scale, 5 * scale, Math.max(8, barH), 3 * scale);
      c.fillStyle = accent;
      c.fill();

      c.textAlign = 'left';
      c.textBaseline = 'top';
      c.font = '800 ' + titleFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      c.fillStyle = '#FFFFFF';
      titleLines.forEach((line, idx) => {
        const lp = ease.expoOut(clamp((p - idx * 0.05) / 0.2, 0, 1));
        c.save();
        c.globalAlpha = alpha * lp;
        c.fillText(line, boxX + innerPadX + 8 * scale, boxY + innerPadY + idx * (titleFontSize * 1.18) + (1 - lp) * 14 * scale);
        c.restore();
      });

      if (subLines.length > 0) {
        const subProg = ease.power3Out(clamp((p - 0.1) / 0.22, 0, 1));
        c.font = '500 ' + subFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        c.fillStyle = 'rgba(226, 232, 240, 0.92)';
        c.save();
        c.globalAlpha = alpha * subProg;
        subLines.forEach((line, idx) => {
          c.fillText(
            line,
            boxX + innerPadX + 8 * scale,
            boxY + innerPadY + titleH + 8 * scale + idx * (subFontSize * 1.32)
          );
        });
        c.restore();
      }

      c.restore();

      // Sleek bottom progress line
      const progY = H - 16 * scale;
      c.fillStyle = 'rgba(255, 255, 255, 0.22)';
      c.fillRect(padX, progY, W - padX * 2, 4 * scale);
      c.fillStyle = accent;
      c.fillRect(padX, progY, (W - padX * 2) * state.progress, 4 * scale);
    }

    // Broadcast-grade fallback renderer (supports optional Reference Image & Video Footage cleanly)
    function renderFallbackFrame(c, state) {
      if (hasLoadedFootage()) {
        renderFootageOverlayFrame(c, state);
        return;
      }
      const { width: W, height: H, time, localProgress: p, scene, sceneIndex, sceneCount, theme } = state;
      const accent = scene.accentColor || theme.accent || '#38BDF8';
      const primary = theme.primary || '#F8FAFC';
      const bg = theme.background || '#090D16';
      const surface = theme.surface || '#131B2E';
      const textCol = theme.text || '#FFFFFF';
      const mutedCol = theme.mutedText || '#94A3B8';
      const style = STORYBOARD.visualStyle || 'Tech Explainer';
      const isPortrait = H > W;
      const scale = Math.min(W, H) / 720;
      const hasRef = Boolean(state.referenceImage);

      c.fillStyle = bg;
      c.fillRect(0, 0, W, H);

      const orbX = W * (0.28 + 0.44 * Math.sin(time * 0.45 + sceneIndex * 1.3));
      const orbY = H * (0.3 + 0.32 * Math.cos(time * 0.38 + sceneIndex * 0.9));
      const grad = c.createRadialGradient(orbX, orbY, 20, orbX, orbY, Math.max(W, H) * 0.65);
      grad.addColorStop(0, hexToRgba(accent, style === 'Infographic' ? 0.14 : 0.28));
      grad.addColorStop(0.55, hexToRgba(primary, style === 'Infographic' ? 0.05 : 0.1));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = grad;
      c.fillRect(0, 0, W, H);

      if (style === 'Tech Explainer' || style === 'Dark Neon') {
        const gridStep = Math.round(56 * scale);
        const shiftX = (time * 18) % gridStep;
        c.save();
        c.strokeStyle = style === 'Dark Neon' ? hexToRgba(accent, 0.16) : hexToRgba(primary, 0.08);
        c.lineWidth = 1;
        for (let x = -gridStep + shiftX; x < W + gridStep; x += gridStep) {
          c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
        }
        for (let y = 0; y < H; y += gridStep) {
          c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
        }
        c.restore();
      } else if (style === 'Infographic') {
        c.save();
        c.fillStyle = hexToRgba(accent, 0.06);
        for (let i = 0; i < 6; i++) {
          const rx = W * (0.1 + i * 0.16);
          const ry = H * (0.18 + ((i % 2) * 0.56)) + Math.sin(time + i) * 14;
          c.beginPath();
          c.arc(rx, ry, 28 * scale, 0, Math.PI * 2);
          c.fill();
        }
        c.restore();
      } else {
        c.save();
        c.strokeStyle = hexToRgba(accent, 0.14);
        c.lineWidth = 2 * scale;
        const offset = (time * 32) % (180 * scale);
        for (let i = -2; i < 10; i++) {
          c.beginPath();
          c.moveTo(i * 180 * scale + offset, 0);
          c.lineTo(i * 180 * scale - 220 * scale + offset, H);
          c.stroke();
        }
        c.restore();
      }

      const enter = ease.expoOut(clamp(p / 0.24, 0, 1));
      const exit = 1 - ease.power2Out(clamp((p - 0.88) / 0.12, 0, 1));
      const alpha = clamp(enter * exit, 0, 1);

      const padX = W * (isPortrait ? 0.09 : 0.085);
      const padY = H * 0.09;

      c.save();
      c.globalAlpha = alpha;

      c.font = '600 ' + Math.round(18 * scale) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      c.fillStyle = accent;
      c.textAlign = 'left';
      c.textBaseline = 'top';
      const headerLabel = String(sceneIndex + 1).padStart(2, '0') + ' / ' + String(sceneCount).padStart(2, '0') + '  ·  ' + style;
      c.fillText(headerLabel, padX, padY + (1 - enter) * 16);

      const ruleW = Math.round(88 * scale * ease.power3Out(clamp(p / 0.28, 0, 1)));
      c.fillStyle = accent;
      c.fillRect(padX, padY + 34 * scale, ruleW, Math.max(3, 4 * scale));

      const reserveRight = !isPortrait && (hasRef || Boolean(scene.metricHighlight) || style === 'Infographic' || style === 'Tech Explainer');
      const titleFontSize = Math.round((isPortrait ? 48 : 62) * scale);
      c.font = '800 ' + titleFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const maxTitleW = W - padX * 2 - (reserveRight ? W * 0.36 : 0);
      const titleLines = wrapLines(c, scene.title, maxTitleW).slice(0, 4);

      const cursorY = isPortrait ? H * 0.21 : H * 0.27;
      titleLines.forEach((line, i) => {
        const lineProg = ease.expoOut(clamp((p - i * 0.05) / 0.22, 0, 1));
        const yPos = cursorY + i * (titleFontSize * 1.16) + (1 - lineProg) * (34 * scale);
        c.save();
        c.globalAlpha = alpha * lineProg;
        if (style === 'Dark Neon') {
          c.shadowColor = hexToRgba(accent, 0.55);
          c.shadowBlur = 22 * scale;
        }
        c.fillStyle = textCol;
        c.fillText(line, padX, yPos);
        c.restore();
      });

      const subY = cursorY + titleLines.length * (titleFontSize * 1.16) + 24 * scale;
      const subFontSize = Math.round((isPortrait ? 24 : 26) * scale);
      c.font = '500 ' + subFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const subLines = wrapLines(c, scene.subtitle, maxTitleW).slice(0, 4);
      const subProg = ease.power3Out(clamp((p - 0.14) / 0.25, 0, 1));
      c.save();
      c.globalAlpha = alpha * subProg;
      c.fillStyle = mutedCol;
      subLines.forEach((line, i) => {
        c.fillText(line, padX, subY + i * (subFontSize * 1.4) + (1 - subProg) * 18 * scale);
      });
      c.restore();

      // Showcase Reference Image OR Metric Card
      const cardProg = ease.backOut(clamp((p - 0.15) / 0.28, 0, 1));
      if (hasRef) {
        const cardW = isPortrait ? W - padX * 2 : W * 0.33;
        const cardH = isPortrait ? H * 0.32 : H * 0.52;
        const cardX = isPortrait ? padX : W - padX - cardW;
        const cardY = isPortrait ? H * 0.57 : H * 0.24;

        c.save();
        c.globalAlpha = alpha * clamp(cardProg, 0, 1);
        c.translate(cardX + cardW / 2, cardY + cardH / 2);
        const s = 0.93 + 0.07 * clamp(cardProg, 0, 1);
        c.scale(s, s);
        c.translate(-cardW / 2, -cardH / 2);

        drawReferenceImage(c, 0, 0, cardW, cardH, 24 * scale, 1 + p * 0.07);
        drawRoundedRect(c, 0, 0, cardW, cardH, 24 * scale);
        c.strokeStyle = hexToRgba(accent, 0.72);
        c.lineWidth = 2.5 * scale;
        c.stroke();

        if (scene.metricHighlight) {
          const pillW = Math.min(cardW - 32 * scale, 180 * scale);
          const pillH = 44 * scale;
          drawRoundedRect(c, 16 * scale, cardH - pillH - 16 * scale, pillW, pillH, 12 * scale);
          c.fillStyle = hexToRgba(bg, 0.86);
          c.fill();
          c.fillStyle = accent;
          c.font = '800 ' + Math.round(24 * scale) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          c.fillText(String(scene.metricHighlight).slice(0, 14), 28 * scale, cardH - pillH - 6 * scale);
        }
        c.restore();
      } else if (scene.metricHighlight || style === 'Infographic' || style === 'Tech Explainer') {
        const cardW = isPortrait ? W - padX * 2 : W * 0.29;
        const cardH = isPortrait ? 190 * scale : 250 * scale;
        const cardX = isPortrait ? padX : W - padX - cardW;
        const cardY = isPortrait ? H * 0.65 : H * 0.28;

        c.save();
        c.globalAlpha = alpha * clamp(cardProg, 0, 1);
        c.translate(cardX + cardW / 2, cardY + cardH / 2);
        const s = 0.92 + 0.08 * clamp(cardProg, 0, 1);
        c.scale(s, s);
        c.translate(-cardW / 2, -cardH / 2);

        drawRoundedRect(c, 0, 0, cardW, cardH, 24 * scale);
        c.fillStyle = style === 'Infographic' ? surface : hexToRgba(surface, 0.86);
        c.fill();
        c.strokeStyle = hexToRgba(accent, style === 'Dark Neon' ? 0.7 : 0.35);
        c.lineWidth = 2;
        c.stroke();

        const barCount = 5;
        const barAreaW = cardW - 56 * scale;
        const barW = (barAreaW - (barCount - 1) * 12 * scale) / barCount;
        for (let b = 0; b < barCount; b++) {
          const bhMax = (52 + ((b * 23 + sceneIndex * 17) % 58)) * scale;
          const bh = bhMax * ease.expoOut(clamp((p - 0.22 - b * 0.04) / 0.28, 0, 1));
          const bx = 28 * scale + b * (barW + 12 * scale);
          const by = cardH - 28 * scale - bh;
          drawRoundedRect(c, bx, by, barW, Math.max(6, bh), 6 * scale);
          c.fillStyle = b === barCount - 1 ? accent : hexToRgba(primary, 0.32);
          c.fill();
        }

        if (scene.metricHighlight) {
          c.fillStyle = accent;
          c.font = '800 ' + Math.round(42 * scale) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          c.fillText(String(scene.metricHighlight).slice(0, 16), 28 * scale, 28 * scale);
        }
        c.restore();
      }

      c.restore();

      const barY = H - 28 * scale;
      c.fillStyle = hexToRgba(mutedCol, 0.22);
      c.fillRect(padX, barY, W - padX * 2, 4 * scale);
      c.fillStyle = accent;
      c.fillRect(padX, barY, (W - padX * 2) * state.progress, 4 * scale);
    }

    // Compile Claude-generated renderFrame(ctx, state) safely inside opaque sandbox
    let customRenderFn = null;
    if (GENERATED_CODE && GENERATED_CODE.trim().length > 20) {
      try {
        const factory = new Function(
          'STORYBOARD',
          'helpers',
          '"use strict";\\n' +
            GENERATED_CODE +
            '\\nreturn (typeof renderFrame === "function" ? renderFrame : null);'
        );
        const fn = factory(STORYBOARD, helpers);
        if (typeof fn === 'function') {
          customRenderFn = fn;
        }
      } catch (err) {
        window.parent.postMessage(
          { type: 'MOTION_RUNTIME_FALLBACK', reason: String(err && err.message ? err.message : err) },
          '*'
        );
      }
    }

    let customFailed = false;
    function drawAt(timeSec) {
      const state = getSceneStateAt(timeSec);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.shadowColor = 'transparent';

      // When user video footage is attached, render the live cover-cropped footage frame + subtle cinematic scrim FIRST
      const footageActive = hasLoadedFootage();
      if (footageActive) {
        drawFootage(ctx, 0, 0, WIDTH, HEIGHT, 0, 1 + state.localProgress * 0.035, 0.34);
      }

      if (customRenderFn && !customFailed) {
        try {
          customRenderFn(ctx, state);
        } catch (err) {
          customFailed = true;
          ctx.restore();
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          if (footageActive) {
            drawFootage(ctx, 0, 0, WIDTH, HEIGHT, 0, 1 + state.localProgress * 0.035, 0.34);
          }
          renderFallbackFrame(ctx, state);
          window.parent.postMessage(
            { type: 'MOTION_RUNTIME_FALLBACK', reason: String(err && err.message ? err.message : err) },
            '*'
          );
        }
      } else {
        renderFallbackFrame(ctx, state);
      }
      ctx.restore();
    }

    // Start playing visually and sync audio cleanly
    let isPlaying = true;
    let isExporting = false;
    let currentTime = 0;
    let lastTs = 0;
    let lastPostedTs = 0;

    function postTime(force) {
      const now = performance.now();
      if (!force && now - lastPostedTs < 65) return;
      lastPostedTs = now;
      const st = getSceneStateAt(currentTime);
      window.parent.postMessage({
        type: 'MOTION_TIME_UPDATE',
        currentTime,
        duration: actualTotal,
        sceneIndex: st.sceneIndex,
        isPlaying,
        hasAudio: timeline.some((s) => Boolean(s.audioDataUrl)) || (hasLoadedFootage() && keepFootageAudio),
      }, '*');
    }

    function tick(ts) {
      if (!lastTs) lastTs = ts;
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;

      if (isPlaying && !isExporting) {
        currentTime += dt;
        if (currentTime >= actualTotal) {
          currentTime = 0;
          syncFootagePlayback(0, true);
          void syncPreviewAudio(0);
        } else {
          syncFootagePlayback(currentTime, false);
        }
        drawAt(currentTime);
        postTime(false);
      }
      requestAnimationFrame(tick);
    }

    async function exportVideo() {
      if (isExporting) return;
      if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
        window.parent.postMessage({
          type: 'MOTION_EXPORT_ERROR',
          error: 'Browser MediaRecorder is not available in this browser.',
        }, '*');
        return;
      }

      isExporting = true;
      const wasPlaying = isPlaying;
      isPlaying = false;
      stopAllPreviewAudio();
      currentTime = 0;
      drawAt(0);

      let exportStream = null;
      let exportAudioNodes = [];
      let audioDest = null;
      let routedFootageToExport = false;

      try {
        // Decode all Gemini WAV clips before starting MediaRecorder
        const decodedCount = await decodeAllSceneAudio();
        const footageWithAudio = hasLoadedFootage() && keepFootageAudio;
        const hasAudioTracks = (decodedCount > 0 || footageWithAudio) && Boolean(ensureAudioContext());

        if (hasLoadedFootage()) {
          try {
            footageVideo.pause();
            footageVideo.currentTime = 0;
            await new Promise((res) => {
              let settled = false;
              const done = () => {
                if (!settled) {
                  settled = true;
                  res();
                }
              };
              footageVideo.addEventListener('seeked', done, { once: true });
              setTimeout(done, 250);
            });
          } catch {
            // Ignore seek failure
          }
        }

        const candidates = hasAudioTracks
          ? [
              { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
              { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
              { mime: 'video/mp4', ext: 'mp4' },
              { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
              { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
              { mime: 'video/webm', ext: 'webm' },
            ]
          : [
              { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
              { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
              { mime: 'video/mp4', ext: 'mp4' },
              { mime: 'video/webm;codecs=vp9', ext: 'webm' },
              { mime: 'video/webm;codecs=vp8', ext: 'webm' },
              { mime: 'video/webm', ext: 'webm' },
            ];

        let chosen = null;
        for (const c of candidates) {
          if (MediaRecorder.isTypeSupported(c.mime)) {
            chosen = c;
            break;
          }
        }
        if (!chosen) {
          chosen = { mime: '', ext: 'webm' };
        }

        const fps = 30;
        const videoStream = canvas.captureStream(fps);
        const combinedTracks = [...videoStream.getVideoTracks()];

        if (hasAudioTracks && audioCtx && typeof audioCtx.createMediaStreamDestination === 'function') {
          audioDest = audioCtx.createMediaStreamDestination();
          audioDest.stream.getAudioTracks().forEach((t) => combinedTracks.push(t));
          if (footageWithAudio) {
            const fGain = ensureFootageAudioGraph();
            if (fGain) {
              try {
                fGain.disconnect();
                fGain.connect(audioDest);
                routedFootageToExport = true;
              } catch {
                // Ignore Web Audio graph routing issue
              }
            }
          }
        }

        exportStream = new MediaStream(combinedTracks);
        const recorderOptions = chosen.mime
          ? { mimeType: chosen.mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000 }
          : { videoBitsPerSecond: 6_000_000 };
        const recorder = new MediaRecorder(exportStream, recorderOptions);
        const chunks = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        const stoppedPromise = new Promise((resolve, reject) => {
          recorder.onstop = () => resolve();
          recorder.onerror = (ev) => reject(ev.error || new Error('Recording failed'));
        });

        recorder.start(200);
        // Start footage playback cleanly at t=0
        if (hasLoadedFootage()) {
          applyFootageAudioGain(true);
          await footageVideo.play().catch(() => {});
        }
        // Schedule all Gemini voiceover tracks into the MediaRecorder audio destination right at t=0
        if (audioDest && decodedCount > 0) {
          exportAudioNodes = scheduleAudioFromTime(0, audioDest);
        }
        const startPerf = performance.now();

        await new Promise((resolve) => {
          function stepExport(now) {
            const elapsedSec = (now - startPerf) / 1000;
            currentTime = Math.min(actualTotal, elapsedSec);
            drawAt(currentTime);
            const pct = clamp(Math.round((currentTime / actualTotal) * 100), 0, 99);
            window.parent.postMessage({
              type: 'MOTION_EXPORT_PROGRESS',
              progress: pct,
              currentTime,
              duration: actualTotal,
            }, '*');

            if (elapsedSec >= actualTotal) {
              resolve();
              return;
            }
            requestAnimationFrame(stepExport);
          }
          requestAnimationFrame(stepExport);
        });

        if (hasLoadedFootage()) {
          footageVideo.pause();
        }

        for (let i = 0; i < exportAudioNodes.length; i++) {
          try { exportAudioNodes[i].stop(); } catch {}
        }
        exportAudioNodes = [];

        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        await stoppedPromise;
        exportStream.getTracks().forEach((t) => t.stop());
        videoStream.getTracks().forEach((t) => t.stop());

        const finalMime = chosen.mime || recorder.mimeType || 'video/webm';
        const finalExt = finalMime.toLowerCase().includes('mp4') ? 'mp4' : chosen.ext;
        const blob = new Blob(chunks, { type: finalMime });
        const buffer = await blob.arrayBuffer();

        window.parent.postMessage(
          {
            type: 'MOTION_EXPORT_DONE',
            buffer,
            mimeType: finalMime,
            extension: finalExt,
            hasAudio: hasAudioTracks,
          },
          '*',
          [buffer]
        );
      } catch (err) {
        if (hasLoadedFootage()) {
          try { footageVideo.pause(); } catch {}
        }
        for (let i = 0; i < exportAudioNodes.length; i++) {
          try { exportAudioNodes[i].stop(); } catch {}
        }
        if (exportStream) {
          exportStream.getTracks().forEach((t) => t.stop());
        }
        window.parent.postMessage({
          type: 'MOTION_EXPORT_ERROR',
          error: String(err && err.message ? err.message : 'Unable to encode video.'),
        }, '*');
      } finally {
        if (routedFootageToExport && footageGainNode && audioCtx) {
          try {
            footageGainNode.disconnect();
            footageGainNode.connect(audioCtx.destination);
          } catch {}
        }
        isExporting = false;
        isPlaying = wasPlaying;
        lastTs = 0;
        syncFootagePlayback(currentTime, true);
        postTime(true);
      }
    }

    function loadFootageBlob(file, keepAudio) {
      if (typeof keepAudio === 'boolean') {
        keepFootageAudio = keepAudio;
      }
      if (!file || !(file instanceof Blob)) {
        if (footageVideo) {
          try { footageVideo.pause(); } catch {}
          footageVideo.removeAttribute('src');
          footageVideo.load();
        }
        if (footageObjectUrl) {
          URL.revokeObjectURL(footageObjectUrl);
          footageObjectUrl = null;
        }
        footageReady = false;
        footageDuration = 0;
        drawAt(currentTime);
        postTime(true);
        return;
      }

      if (footageObjectUrl) {
        URL.revokeObjectURL(footageObjectUrl);
      }
      footageReady = false;
      footageObjectUrl = URL.createObjectURL(file);
      footageVideo.src = footageObjectUrl;
      footageVideo.loop = true;
      footageVideo.muted = true;
      footageVideo.onloadeddata = function () {
        footageReady = true;
        footageDuration = Number.isFinite(footageVideo.duration) ? footageVideo.duration : 0;
        syncFootagePlayback(currentTime, true);
        drawAt(currentTime);
        window.parent.postMessage({
          type: 'MOTION_FOOTAGE_LOADED',
          duration: footageDuration,
          width: footageVideo.videoWidth,
          height: footageVideo.videoHeight,
        }, '*');
        postTime(true);
      };
      footageVideo.onseeked = function () {
        if (!isPlaying && !isExporting) {
          drawAt(currentTime);
        }
      };
      footageVideo.load();
    }

    window.addEventListener('message', (event) => {
      if (event.source !== window.parent) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'MOTION_SET_FOOTAGE') {
        loadFootageBlob(msg.file || null, msg.keepOriginalAudio);
      } else if (msg.type === 'MOTION_SET_FOOTAGE_AUDIO' && typeof msg.keepOriginalAudio === 'boolean') {
        keepFootageAudio = msg.keepOriginalAudio;
        applyFootageAudioGain(false);
        postTime(true);
      } else if (msg.type === 'MOTION_PLAY') {
        if (!isExporting) {
          isPlaying = true;
          lastTs = 0;
          syncFootagePlayback(currentTime, false);
          void syncPreviewAudio(currentTime);
          postTime(true);
        }
      } else if (msg.type === 'MOTION_PAUSE') {
        isPlaying = false;
        stopAllPreviewAudio();
        if (hasLoadedFootage()) footageVideo.pause();
        postTime(true);
      } else if (msg.type === 'MOTION_SEEK' && typeof msg.time === 'number' && Number.isFinite(msg.time)) {
        if (!isExporting) {
          currentTime = clamp(msg.time, 0, actualTotal);
          syncFootagePlayback(currentTime, true);
          drawAt(currentTime);
          if (isPlaying) {
            void syncPreviewAudio(currentTime);
          } else {
            stopAllPreviewAudio();
          }
          postTime(true);
        }
      } else if (msg.type === 'MOTION_RESTART') {
        if (!isExporting) {
          currentTime = 0;
          isPlaying = true;
          lastTs = 0;
          syncFootagePlayback(0, true);
          drawAt(0);
          void syncPreviewAudio(0);
          postTime(true);
        }
      } else if (msg.type === 'MOTION_SET_MUTED' && typeof msg.muted === 'boolean') {
        isMuted = msg.muted;
        if (isMuted) {
          stopAllPreviewAudio();
        } else if (isPlaying && !isExporting) {
          void syncPreviewAudio(currentTime);
        }
        applyFootageAudioGain(false);
      } else if (msg.type === 'MOTION_EXPORT') {
        void exportVideo();
      }
    });

    // Warm-decode audio in background if browser permits
    void decodeAllSceneAudio().then((count) => {
      if (count > 0 && isPlaying && !isMuted && !isExporting) {
        void syncPreviewAudio(currentTime);
      }
    });

    window.parent.postMessage({ type: 'MOTION_READY' }, '*');
    drawAt(0);
    postTime(true);
    requestAnimationFrame(tick);
  })();
  </script>
</body>
</html>`;
}
