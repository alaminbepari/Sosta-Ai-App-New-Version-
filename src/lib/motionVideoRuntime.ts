import {
  getMotionCanvasDimensions,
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
 * Builds a completely self-contained, CSP-locked HTML5 Canvas motion player
 * meant to run strictly inside <iframe sandbox="allow-scripts"> (opaque origin).
 * Supports deterministic Play/Pause/Seek, GSAP-style easings, Claude-generated
 * renderFrame(ctx, state) code with automatic visual fallback, and real MP4/WebM
 * recording via browser MediaRecorder.
 */
export function buildMotionPlayerSrcDoc(params: {
  storyboard: MotionStoryboard;
  renderCode: string;
}): string {
  const { width, height } = getMotionCanvasDimensions(params.storyboard.aspectRatio);
  const safeStoryboardJson = escapeForInlineScript(JSON.stringify(params.storyboard));
  const safeRenderCodeJson = escapeForInlineScript(JSON.stringify(params.renderCode || ''));

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:;" />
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
  <script>
  (function () {
    const STORYBOARD = ${safeStoryboardJson};
    const GENERATED_CODE = ${safeRenderCodeJson};
    const WIDTH = ${width};
    const HEIGHT = ${height};
    const TOTAL_DURATION = Math.max(3, Number(STORYBOARD.totalDurationSec) || 15);

    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d', { alpha: false });

    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const smoothstep = (edge0, edge1, x) => {
      const t = clamp((x - edge0) / (edge1 - edge0 || 1), 0, 1);
      return t * t * (3 - 2 * t);
    };

    // GSAP-compatible easing helper kit exposed to generated animations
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
      const localTime = clamp(t - scene.startSec, 0, scene.durationSec);
      const localProgress = clamp(localTime / (scene.durationSec || 1), 0, 1);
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

    // Broadcast-grade fallback renderer (also used if Claude code throws on any frame)
    function renderFallbackFrame(c, state) {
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

      // 1. Background canvas
      c.fillStyle = bg;
      c.fillRect(0, 0, W, H);

      // Ambient kinetic radial glow
      const orbX = W * (0.28 + 0.44 * Math.sin(time * 0.45 + sceneIndex * 1.3));
      const orbY = H * (0.3 + 0.32 * Math.cos(time * 0.38 + sceneIndex * 0.9));
      const grad = c.createRadialGradient(orbX, orbY, 20, orbX, orbY, Math.max(W, H) * 0.65);
      grad.addColorStop(0, hexToRgba(accent, style === 'Infographic' ? 0.14 : 0.28));
      grad.addColorStop(0.55, hexToRgba(primary, style === 'Infographic' ? 0.05 : 0.1));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = grad;
      c.fillRect(0, 0, W, H);

      // Style-specific animated backdrop layer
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
        // Kinetic Typography architectural diagonal bars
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

      // Scene entrance & exit envelopes
      const enter = ease.expoOut(clamp(p / 0.24, 0, 1));
      const exit = 1 - ease.power2Out(clamp((p - 0.86) / 0.14, 0, 1));
      const alpha = clamp(enter * exit, 0, 1);

      const padX = W * (isPortrait ? 0.09 : 0.085);
      const padY = H * 0.09;

      c.save();
      c.globalAlpha = alpha;

      // Top minimal scene index indicator (unboxed clean editorial metadata)
      c.font = '600 ' + Math.round(18 * scale) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      c.fillStyle = accent;
      c.textAlign = 'left';
      c.textBaseline = 'top';
      const headerLabel = String(sceneIndex + 1).padStart(2, '0') + ' / ' + String(sceneCount).padStart(2, '0') + '  ·  ' + style;
      c.fillText(headerLabel, padX, padY + (1 - enter) * 16);

      // Animated accent rule
      const ruleW = Math.round(88 * scale * ease.power3Out(clamp(p / 0.28, 0, 1)));
      c.fillStyle = accent;
      c.fillRect(padX, padY + 34 * scale, ruleW, Math.max(3, 4 * scale));

      // Main kinetic title
      const titleFontSize = Math.round((isPortrait ? 52 : 66) * scale);
      c.font = '800 ' + titleFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const maxTitleW = W - padX * 2 - (scene.metricHighlight && !isPortrait ? W * 0.32 : 0);
      const titleLines = wrapLines(c, scene.title, maxTitleW).slice(0, 4);

      let cursorY = isPortrait ? H * 0.24 : H * 0.28;
      titleLines.forEach((line, i) => {
        const lineProg = ease.expoOut(clamp((p - i * 0.05) / 0.22, 0, 1));
        const yPos = cursorY + i * (titleFontSize * 1.16) + (1 - lineProg) * (36 * scale);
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

      // Subtitle
      const subY = cursorY + titleLines.length * (titleFontSize * 1.16) + 28 * scale;
      const subFontSize = Math.round((isPortrait ? 26 : 28) * scale);
      c.font = '500 ' + subFontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const subLines = wrapLines(c, scene.subtitle, maxTitleW).slice(0, 4);
      const subProg = ease.power3Out(clamp((p - 0.14) / 0.25, 0, 1));
      c.save();
      c.globalAlpha = alpha * subProg;
      c.fillStyle = mutedCol;
      subLines.forEach((line, i) => {
        c.fillText(line, padX, subY + i * (subFontSize * 1.4) + (1 - subProg) * 20 * scale);
      });
      c.restore();

      // Metric / Infographic or Visual Motion Element
      const cardProg = ease.backOut(clamp((p - 0.18) / 0.28, 0, 1));
      if (scene.metricHighlight || style === 'Infographic' || style === 'Tech Explainer') {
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

        // Animated mini bars inside card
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

      // Bottom smooth timeline bar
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
          '\"use strict\";\\n' +
            GENERATED_CODE +
            '\\nreturn (typeof renderFrame === \"function\" ? renderFrame : null);'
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

      if (customRenderFn && !customFailed) {
        try {
          customRenderFn(ctx, state);
        } catch (err) {
          customFailed = true;
          ctx.restore();
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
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

      const candidates = [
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

      isExporting = true;
      const wasPlaying = isPlaying;
      isPlaying = false;
      currentTime = 0;
      drawAt(0);

      try {
        const fps = 30;
        const stream = canvas.captureStream(fps);
        const recorderOptions = chosen.mime
          ? { mimeType: chosen.mime, videoBitsPerSecond: 6_000_000 }
          : { videoBitsPerSecond: 6_000_000 };
        const recorder = new MediaRecorder(stream, recorderOptions);
        const chunks = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        const stoppedPromise = new Promise((resolve, reject) => {
          recorder.onstop = () => resolve();
          recorder.onerror = (ev) => reject(ev.error || new Error('Recording failed'));
        });

        recorder.start(200);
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

        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        await stoppedPromise;
        stream.getTracks().forEach((t) => t.stop());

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
          },
          '*',
          [buffer]
        );
      } catch (err) {
        window.parent.postMessage({
          type: 'MOTION_EXPORT_ERROR',
          error: String(err && err.message ? err.message : 'Unable to encode video.'),
        }, '*');
      } finally {
        isExporting = false;
        isPlaying = wasPlaying;
        lastTs = 0;
        postTime(true);
      }
    }

    window.addEventListener('message', (event) => {
      if (event.source !== window.parent) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'MOTION_PLAY') {
        if (!isExporting) {
          isPlaying = true;
          lastTs = 0;
          postTime(true);
        }
      } else if (msg.type === 'MOTION_PAUSE') {
        isPlaying = false;
        postTime(true);
      } else if (msg.type === 'MOTION_SEEK' && typeof msg.time === 'number' && Number.isFinite(msg.time)) {
        if (!isExporting) {
          currentTime = clamp(msg.time, 0, actualTotal);
          drawAt(currentTime);
          postTime(true);
        }
      } else if (msg.type === 'MOTION_RESTART') {
        if (!isExporting) {
          currentTime = 0;
          isPlaying = true;
          lastTs = 0;
          drawAt(0);
          postTime(true);
        }
      } else if (msg.type === 'MOTION_EXPORT') {
        exportVideo();
      }
    });

    drawAt(0);
    postTime(true);
    requestAnimationFrame(tick);
  })();
  </script>
</body>
</html>`;
}
