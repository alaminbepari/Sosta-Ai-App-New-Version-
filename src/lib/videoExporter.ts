import { getAuthToken } from './api';

export interface ExportVideoOptions {
  title: string;
  width: number;
  height: number;
  fps?: number;
  durationInSeconds: number;
  audioUrl?: string;
  /** Returns the root HTML element to rasterize at the current frame */
  getTargetElement: () => HTMLElement | null;
  /** Advances the player/renderer to the given time/frame */
  onSeek: (timeSec: number, frameIndex: number) => void | Promise<void>;
  /** Optional progress callback (0..100) */
  onProgress?: (percent: number) => void;
  /** Optional custom frame rasterizer (used by strictly sandboxed iframes without allow-same-origin) */
  captureFrameToCanvas?: (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    timeSec: number
  ) => Promise<boolean>;
}

export interface ExportVideoResult {
  filename: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
}

function pickSupportedRecorderMime(hasAudio: boolean): {
  mimeType: string;
  extension: 'mp4' | 'webm';
} {
  const candidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = hasAudio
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

  for (const c of candidates) {
    try {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mime)) {
        return { mimeType: c.mime, extension: c.ext };
      }
    } catch {
      // Ignore probe error
    }
  }
  return { mimeType: '', extension: 'webm' };
}

function createSafeMediaRecorder(
  stream: MediaStream,
  mimeType: string,
  videoBitsPerSecond: number
): MediaRecorder {
  const attempts: MediaRecorderOptions[] = [];
  if (mimeType) {
    attempts.push({ mimeType, videoBitsPerSecond });
    attempts.push({ mimeType });
  }
  attempts.push({ videoBitsPerSecond });
  attempts.push({});

  let lastErr: unknown;
  for (const opts of attempts) {
    try {
      return new MediaRecorder(stream, opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Unable to start browser video recorder.');
}

async function ensureMp4Blob(recorded: Blob): Promise<{
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
}> {
  const lowerMime = (recorded.type || '').toLowerCase();
  if (lowerMime.includes('mp4')) {
    return { blob: recorded, mimeType: 'video/mp4', extension: 'mp4' };
  }

  // Convert recorded WebM to true H.264/AAC MP4 via authenticated server ffmpeg endpoint
  try {
    const token = getAuthToken();
    const res = await fetch('/api/motion-video/remux-mp4', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': lowerMime.startsWith('video/') ? lowerMime.split(';')[0] : 'video/webm',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: recorded,
    });
    if (res.ok) {
      const mp4Blob = await res.blob();
      if (mp4Blob.size > 0) {
        return { blob: mp4Blob, mimeType: 'video/mp4', extension: 'mp4' };
      }
    }
  } catch {
    // Fall back gracefully if offline
  }

  return {
    blob: recorded,
    mimeType: recorded.type || 'video/webm',
    extension: lowerMime.includes('mp4') ? 'mp4' : 'webm',
  };
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const dlUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(dlUrl);
  }, 4000);
}

function inlineComputedStyles(source: HTMLElement, clone: HTMLElement): void {
  const view = source.ownerDocument?.defaultView || window;
  const queue: Array<[Element, Element]> = [[source, clone]];
  let visited = 0;
  while (queue.length > 0 && visited < 1500) {
    visited += 1;
    const [srcEl, dstEl] = queue.shift()!;
    if (srcEl.tagName === 'SCRIPT' || srcEl.tagName === 'LINK' || srcEl.tagName === 'STYLE') {
      continue;
    }
    if (srcEl instanceof view.HTMLElement || (srcEl as HTMLElement).style) {
      try {
        const cs = view.getComputedStyle(srcEl);
        if (cs.cssText) {
          (dstEl as HTMLElement).style.cssText = cs.cssText;
        } else {
          // Safari/some engines leave cs.cssText empty; copy essential visual properties
          const styleProps = [
            'position', 'top', 'left', 'right', 'bottom', 'width', 'height',
            'display', 'flex-direction', 'justify-content', 'align-items', 'gap',
            'padding', 'margin', 'box-sizing', 'overflow', 'opacity', 'transform',
            'background', 'background-color', 'background-image', 'color',
            'font-family', 'font-size', 'font-weight', 'line-height', 'text-align',
            'border', 'border-radius', 'box-shadow', 'z-index',
          ];
          for (const prop of styleProps) {
            const val = cs.getPropertyValue(prop);
            if (val) (dstEl as HTMLElement).style.setProperty(prop, val);
          }
        }
      } catch {
        // Ignore inaccessible element styles
      }
    }
    const srcChildren = srcEl.children;
    const dstChildren = dstEl.children;
    for (let i = 0; i < srcChildren.length && i < dstChildren.length; i++) {
      queue.push([srcChildren[i], dstChildren[i]]);
    }
  }
}

async function rasterizeElementToCanvas(
  el: HTMLElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): Promise<void> {
  // Fast path: if the motion artifact renders primarily to a full-stage <canvas>, copy directly (zero taint risk)
  const canvases = Array.from(el.querySelectorAll('canvas'));
  if (canvases.length === 1) {
    const primaryCanvas = canvases[0];
    const cRect = primaryCanvas.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const coversStage =
      primaryCanvas.width > 0 &&
      primaryCanvas.height > 0 &&
      cRect.width >= Math.max(100, elRect.width * 0.85) &&
      cRect.height >= Math.max(100, elRect.height * 0.85);
    const hasVisibleOverlayText = (el.innerText || '').trim().length > 0;
    if (coversStage && !hasVisibleOverlayText) {
      try {
        ctx.fillStyle = '#090D16';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(primaryCanvas, 0, 0, width, height);
        return;
      } catch {
        // Fall through to SVG serialization
      }
    }
  }

  const rect = el.getBoundingClientRect();
  const srcW = Math.max(1, Math.round(rect.width) || width);
  const srcH = Math.max(1, Math.round(rect.height) || height);

  const clone = el.cloneNode(true) as HTMLElement;
  inlineComputedStyles(el, clone);
  clone.style.width = `${srcW}px`;
  clone.style.height = `${srcH}px`;
  clone.style.margin = '0';

  // Strip scripts, external stylesheets, iframes & audio/video tags that taint foreignObject SVG
  clone.querySelectorAll('script, link, noscript, iframe, audio').forEach((n) => n.remove());

  // Replace cloned <canvas> elements with <img> snapshots so their pixels survive SVG serialization
  const origCanvases = el.querySelectorAll('canvas');
  const clonedCanvases = clone.querySelectorAll('canvas');
  origCanvases.forEach((origCanvas, idx) => {
    const clonedCanvas = clonedCanvases[idx];
    if (!clonedCanvas || !clonedCanvas.parentNode) return;
    try {
      const dataUrl = origCanvas.toDataURL('image/png');
      const img = el.ownerDocument.createElement('img');
      img.src = dataUrl;
      img.style.cssText = clonedCanvas.style.cssText;
      img.width = origCanvas.width;
      img.height = origCanvas.height;
      clonedCanvas.parentNode.replaceChild(img, clonedCanvas);
    } catch {
      // Ignore tainted canvas
    }
  });

  // Neutralize any external @import or url(http...) inside inline <style> blocks
  clone.querySelectorAll('style').forEach((styleEl) => {
    styleEl.textContent = (styleEl.textContent || '')
      .replace(/@import[^;]+;/gi, '')
      .replace(/url\(\s*['"]?https?:[^)]+\)/gi, 'none');
  });

  const serialized = new XMLSerializer().serializeToString(clone);
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${srcW}" height="${srcH}">
    <foreignObject width="100%" height="100%">
      <div xmlns="http://www.w3.org/1999/xhtml">${serialized}</div>
    </foreignObject>
  </svg>`;

  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

  await new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        ctx.fillStyle = '#090D16';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
      } catch {
        // Keep last frame safely
      }
      resolve();
    };
    img.onerror = () => {
      // If SVG image fails on a single frame, draw primary canvas fallback if available
      try {
        ctx.fillStyle = '#090D16';
        ctx.fillRect(0, 0, width, height);
        if (canvases[0] && canvases[0].width > 0) {
          ctx.drawImage(canvases[0], 0, 0, width, height);
        }
      } catch {
        // Keep clean dark frame
      }
      resolve();
    };
    img.src = dataUrl;
  });
}

export async function exportMotionVideoToFile(
  options: ExportVideoOptions
): Promise<ExportVideoResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const fps = Math.max(12, Math.min(60, options.fps || 60));
  const duration = Math.max(2, options.durationInSeconds);

  // Ensure web fonts (Bangla + Display) are ready before rasterizing frames
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  }

  const canvas = document.createElement('canvas');
  canvas.width = options.width;
  canvas.height = options.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize 2D export canvas.');
  }

  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;

  if (options.audioUrl) {
    try {
      const resp = await fetch(options.audioUrl);
      const arr = await resp.arrayBuffer();
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      const decoded = await audioCtx.decodeAudioData(arr);
      audioDest = audioCtx.createMediaStreamDestination();
      audioSource = audioCtx.createBufferSource();
      audioSource.buffer = decoded;
      audioSource.connect(audioDest);
    } catch {
      audioCtx = null;
      audioSource = null;
      audioDest = null;
    }
  }

  const hasAudio = Boolean(audioDest && audioSource);
  const { mimeType } = pickSupportedRecorderMime(hasAudio);

  // Paint initial frame before captureStream so MediaStream video track is active from frame 0
  ctx.fillStyle = '#090D16';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const canvasStream = canvas.captureStream(fps);
  const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  if (audioDest) {
    tracks.push(...audioDest.stream.getAudioTracks());
  }
  const combinedStream = new MediaStream(tracks);

  const recorder = createSafeMediaRecorder(combinedStream, mimeType, 12_000_000);

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      const finalType = mimeType || recorder.mimeType || 'video/webm';
      resolve(new Blob(chunks, { type: finalType }));
    };
    recorder.onerror = () => {
      reject(new Error('Browser video recorder encountered an error during export.'));
    };
  });

  if (audioSource && audioCtx) {
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
  }

  recorder.start(250);
  const exportStartMs = performance.now();
  if (audioSource) {
    audioSource.start(0);
  }

  const minFrameStepMs = Math.max(16, Math.round(1000 / Math.min(30, fps)));
  try {
    let frameIndex = 0;
    while (true) {
      const elapsedSec = (performance.now() - exportStartMs) / 1000;
      if (elapsedSec >= duration) break;

      await options.onSeek(elapsedSec, frameIndex++);
      let captured = false;
      if (options.captureFrameToCanvas) {
        captured = await options.captureFrameToCanvas(ctx, options.width, options.height, elapsedSec);
      }
      if (!captured) {
        const target = options.getTargetElement();
        if (target) {
          await rasterizeElementToCanvas(target, ctx, options.width, options.height);
        }
      }
      options.onProgress?.(Math.min(92, Math.round((elapsedSec / duration) * 92)));

      const afterRenderMs = performance.now() - exportStartMs;
      const targetNextMs = frameIndex * minFrameStepMs;
      const waitMs = Math.max(4, Math.min(32, targetNextMs - afterRenderMs));
      await new Promise((r) => setTimeout(r, waitMs));
    }
  } finally {
    try {
      audioSource?.stop();
    } catch {
      // Ignore already stopped
    }
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      // Ignore
    }
    combinedStream.getTracks().forEach((t) => t.stop());
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
    }
  }

  const recordedBlob = await stoppedPromise;
  if (!recordedBlob || recordedBlob.size === 0) {
    throw new Error('Recorded video was empty. Keep this tab open and active while exporting.');
  }
  options.onProgress?.(94);
  const finalized = await ensureMp4Blob(recordedBlob);
  const safeName = (options.title || 'motion-video')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const filename = `${safeName || 'motion-video'}.${finalized.extension}`;

  triggerBrowserDownload(finalized.blob, filename);
  options.onProgress?.(100);

  return { filename, mimeType: finalized.mimeType, extension: finalized.extension };
}

export interface ExportRawFootageFaceTalkOptions {
  videoUrl: string;
  plan: import('../../shared/facetalk').RawFootageFaceTalkPlan;
  width: number;
  height: number;
  onProgress?: (percent: number) => void;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export async function exportRawFootageFaceTalkToFile(
  options: ExportRawFootageFaceTalkOptions
): Promise<ExportVideoResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const { plan, width, height } = options;
  const isVertical = height > width;
  const themeColors: Record<
    import('../../shared/facetalk').RawFootageFaceTalkTheme,
    { accent: string; accentText: string; cardBg: string; border: string }
  > = {
    'studio-amber': {
      accent: '#F59E0B',
      accentText: '#111111',
      cardBg: 'rgba(13, 15, 22, 0.84)',
      border: 'rgba(245, 158, 11, 0.55)',
    },
    'clean-white': {
      accent: '#FFFFFF',
      accentText: '#0F172A',
      cardBg: 'rgba(15, 23, 42, 0.8)',
      border: 'rgba(255, 255, 255, 0.45)',
    },
    'editorial-indigo': {
      accent: '#6366F1',
      accentText: '#FFFFFF',
      cardBg: 'rgba(15, 18, 36, 0.85)',
      border: 'rgba(129, 140, 248, 0.55)',
    },
    'creator-emerald': {
      accent: '#10B981',
      accentText: '#052E16',
      cardBg: 'rgba(7, 24, 20, 0.84)',
      border: 'rgba(52, 211, 153, 0.55)',
    },
  };
  const pal = themeColors[plan.theme] || themeColors['studio-amber'];

  const video = document.createElement('video');
  video.src = options.videoUrl;
  video.crossOrigin = 'anonymous';
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Failed to load raw footage video for export.'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onErr);
    video.load();
  });

  const duration = Math.max(
    2,
    Math.min(
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : plan.durationInSeconds,
      plan.durationInSeconds || 15
    )
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize export canvas.');
  }

  // Capture raw video audio silently into MediaStreamAudioDestinationNode
  let audioCtx: AudioContext | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new AudioCtx();
    audioDest = audioCtx.createMediaStreamDestination();
    const mediaSrc = audioCtx.createMediaElementSource(video);
    mediaSrc.connect(audioDest);
  } catch {
    audioCtx = null;
    audioDest = null;
  }

  const hasAudio = Boolean(audioDest && audioDest.stream.getAudioTracks().length > 0);
  const { mimeType } = pickSupportedRecorderMime(hasAudio);
  const canvasStream = canvas.captureStream(30);
  const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  if (audioDest) {
    tracks.push(...audioDest.stream.getAudioTracks());
  }
  const combinedStream = new MediaStream(tracks);

  const recorder = createSafeMediaRecorder(combinedStream, mimeType, 5_000_000);

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      const finalType = mimeType || recorder.mimeType || 'video/webm';
      resolve(new Blob(chunks, { type: finalType }));
    };
    recorder.onerror = () => {
      reject(new Error('Browser video recorder encountered an error during export.'));
    };
  });

  const renderFrame = (timeSec: number) => {
    ctx.fillStyle = '#090D16';
    ctx.fillRect(0, 0, width, height);

    // 1) Draw raw footage with cover crop + dynamic zoom beat
    let scale = 1;
    let panX = 0;
    let panY = 0;
    if (plan.enableDynamicZoom && plan.zoomBeats?.length) {
      const beat =
        plan.zoomBeats.find((b) => timeSec >= b.startSec && timeSec <= b.endSec) ||
        plan.zoomBeats[plan.zoomBeats.length - 1];
      if (beat) {
        const span = Math.max(0.25, beat.endSec - beat.startSec);
        const t = Math.max(0, Math.min(1, (timeSec - beat.startSec) / span));
        const eased = -(Math.cos(Math.PI * t) - 1) / 2;
        scale = beat.scaleFrom + (beat.scaleTo - beat.scaleFrom) * eased;
        panX = ((beat.panX || 0) / 100) * width * eased;
        panY = ((beat.panY || 0) / 100) * height * eased;
      }
    }

    const vw = video.videoWidth || width;
    const vh = video.videoHeight || height;
    const coverScale = Math.max(width / vw, height / vh) * scale;
    const drawW = vw * coverScale;
    const drawH = vh * coverScale;
    const dx = (width - drawW) / 2 + panX;
    const dy = (height - drawH) / 2 + panY;
    ctx.drawImage(video, dx, dy, drawW, drawH);

    // Subtle bottom vignette
    const grad = ctx.createLinearGradient(0, height * 0.58, 0, height);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, height * 0.58, width, height * 0.42);

    // 2) Top progress bar
    if (plan.showProgressBar) {
      const barH = isVertical ? 8 : 6;
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(0, 0, width, barH);
      ctx.fillStyle = pal.accent;
      ctx.fillRect(0, 0, width * Math.max(0, Math.min(1, timeSec / duration)), barH);
    }

    // 3) Active callout card
    const callout = plan.callouts.find((c) => timeSec >= c.startSec && timeSec <= c.endSec);
    if (callout) {
      const cardW = Math.round(width * (isVertical ? 0.72 : 0.4));
      const cardH = callout.detail ? 116 : 86;
      const cardX =
        callout.position === 'top-left'
          ? 32
          : callout.position === 'center-top'
          ? Math.round((width - cardW) / 2)
          : width - cardW - 32;
      const cardY = isVertical ? 52 : 34;

      ctx.save();
      drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 18);
      ctx.fillStyle = pal.cardBg;
      ctx.fill();
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 2;
      ctx.stroke();

      let textY = cardY + 26;
      if (callout.badge) {
        ctx.font = '800 14px "Inter", "Noto Sans Bengali", sans-serif';
        const bw = ctx.measureText(callout.badge).width + 18;
        drawRoundedRectPath(ctx, cardX + 18, cardY + 14, bw, 24, 6);
        ctx.fillStyle = pal.accent;
        ctx.fill();
        ctx.fillStyle = pal.accentText;
        ctx.fillText(callout.badge, cardX + 27, cardY + 31);
        textY = cardY + 62;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 22px "Noto Sans Bengali", "Inter", sans-serif';
      ctx.fillText(callout.headline.slice(0, 34), cardX + 18, textY);
      if (callout.detail) {
        ctx.fillStyle = 'rgba(226,232,240,0.88)';
        ctx.font = '500 16px "Noto Sans Bengali", "Inter", sans-serif';
        ctx.fillText(callout.detail.slice(0, 46), cardX + 18, textY + 26);
      }
      ctx.restore();
    }

    // 4) Speaker lower-third
    if (plan.showLowerThird && timeSec >= 0.35 && timeSec <= 5.2 && (plan.speakerName || plan.speakerRole)) {
      const lx = isVertical ? 32 : 44;
      const ly = plan.showCaptions ? (isVertical ? height - 300 : height - 190) : height - 120;
      const lw = Math.min(width - 64, 340);
      const lh = 72;
      ctx.save();
      drawRoundedRectPath(ctx, lx, ly, lw, lh, 12);
      ctx.fillStyle = pal.cardBg;
      ctx.fill();
      ctx.fillStyle = pal.accent;
      ctx.fillRect(lx, ly, 6, lh);
      if (plan.speakerName) {
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 22px "Noto Sans Bengali", "Inter", sans-serif';
        ctx.fillText(plan.speakerName.slice(0, 26), lx + 20, ly + 31);
      }
      if (plan.speakerRole) {
        ctx.fillStyle = pal.accent;
        ctx.font = '600 16px "Noto Sans Bengali", "Inter", sans-serif';
        ctx.fillText(plan.speakerRole.slice(0, 32), lx + 20, ly + 56);
      }
      ctx.restore();
    }

    // 5) Kinetic word-highlighted captions
    if (plan.showCaptions) {
      const cap = plan.captions.find((c) => timeSec >= c.startSec && timeSec <= c.endSec);
      if (cap && cap.text.trim()) {
        const words = cap.text.trim().split(/\s+/);
        const activeIdx = Math.min(
          Math.max(0, words.length - 1),
          Math.floor(
            ((timeSec - cap.startSec) / Math.max(0.15, cap.endSec - cap.startSec)) * words.length
          )
        );
        const fontSize = isVertical ? 32 : 28;
        ctx.font = `800 ${fontSize}px "Noto Sans Bengali", "Hind Siliguri", "Inter", sans-serif`;
        const fullTextWidth = Math.min(width - 96, ctx.measureText(cap.text).width + 52);
        const boxW = Math.max(220, fullTextWidth);
        const boxH = isVertical ? 76 : 64;
        const boxX = Math.round((width - boxW) / 2);
        const boxY = height - (isVertical ? 156 : 96);

        ctx.save();
        drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 18);
        ctx.fillStyle = pal.cardBg;
        ctx.fill();
        ctx.strokeStyle = pal.border;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Measure total words row width so we center cleanly
        const spaceW = ctx.measureText(' ').width + 4;
        const wordWidths = words.map((w) => ctx.measureText(w).width);
        const totalRowW =
          wordWidths.reduce((a, b) => a + b, 0) + Math.max(0, words.length - 1) * spaceW;
        let curX = Math.max(boxX + 18, (width - totalRowW) / 2);
        const baselineY = boxY + Math.round(boxH * 0.64);

        words.forEach((w, idx) => {
          const ww = wordWidths[idx];
          if (idx === activeIdx) {
            drawRoundedRectPath(ctx, curX - 7, boxY + 12, ww + 14, boxH - 24, 9);
            ctx.fillStyle = pal.accent;
            ctx.fill();
            ctx.fillStyle = pal.accentText;
          } else {
            ctx.fillStyle = '#FFFFFF';
          }
          ctx.fillText(w, curX, baselineY);
          curX += ww + spaceW;
        });
        ctx.restore();
      }
    }
  };

  video.currentTime = 0;
  if (audioCtx && audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  recorder.start(250);
  await video.play();

  await new Promise<void>((resolve) => {
    let rafId = 0;
    const tick = () => {
      const t = video.currentTime;
      renderFrame(t);
      options.onProgress?.(Math.min(99, Math.round((t / duration) * 100)));
      if (video.ended || t >= duration - 0.04) {
        cancelAnimationFrame(rafId);
        resolve();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  });

  try {
    video.pause();
  } catch {
    // Ignore
  }
  try {
    recorder.stop();
  } catch {
    // Ignore
  }
  combinedStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
  }

  const recordedBlob = await stoppedPromise;
  if (!recordedBlob || recordedBlob.size === 0) {
    throw new Error('Recorded video was empty. Keep this tab open and active while exporting.');
  }
  options.onProgress?.(94);
  const finalized = await ensureMp4Blob(recordedBlob);
  const safeName = (plan.title || 'head-talk-video')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const filename = `${safeName || 'head-talk-video'}.${finalized.extension}`;

  triggerBrowserDownload(finalized.blob, filename);
  options.onProgress?.(100);

  return { filename, mimeType: finalized.mimeType, extension: finalized.extension };
}

