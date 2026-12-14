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
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mime)) {
      return { mimeType: c.mime, extension: c.ext };
    }
  }
  return { mimeType: '', extension: 'webm' };
}

function inlineComputedStyles(source: HTMLElement, clone: HTMLElement): void {
  const queue: Array<[Element, Element]> = [[source, clone]];
  while (queue.length > 0) {
    const [srcEl, dstEl] = queue.shift()!;
    if (srcEl instanceof HTMLElement && dstEl instanceof HTMLElement) {
      const cs = window.getComputedStyle(srcEl);
      // Copy key visual layout/typography/transform properties cleanly
      dstEl.style.cssText = cs.cssText;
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
  const rect = el.getBoundingClientRect();
  const srcW = Math.max(1, Math.round(rect.width) || width);
  const srcH = Math.max(1, Math.round(rect.height) || height);

  const clone = el.cloneNode(true) as HTMLElement;
  inlineComputedStyles(el, clone);
  clone.style.width = `${srcW}px`;
  clone.style.height = `${srcH}px`;
  clone.style.margin = '0';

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

  const serialized = new XMLSerializer().serializeToString(clone);
  const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${srcW}" height="${srcH}">
    <foreignObject width="100%" height="100%">
      <div xmlns="http://www.w3.org/1999/xhtml">${serialized}</div>
    </foreignObject>
  </svg>`;

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        ctx.fillStyle = '#090D16';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve();
      };
      img.onerror = () => {
        ctx.fillStyle = '#090D16';
        ctx.fillRect(0, 0, width, height);
        resolve();
      };
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportMotionVideoToFile(
  options: ExportVideoOptions
): Promise<ExportVideoResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const fps = Math.max(12, Math.min(30, options.fps || 24));
  const duration = Math.max(2, options.durationInSeconds);
  const totalFrames = Math.max(2, Math.round(duration * fps));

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
  const { mimeType, extension } = pickSupportedRecorderMime(hasAudio);

  const canvasStream = canvas.captureStream(fps);
  const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  if (audioDest) {
    tracks.push(...audioDest.stream.getAudioTracks());
  }
  const combinedStream = new MediaStream(tracks);

  const recorder = mimeType
    ? new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: 4_500_000 })
    : new MediaRecorder(combinedStream, { videoBitsPerSecond: 4_500_000 });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      const finalType = mimeType || recorder.mimeType || 'video/webm';
      resolve(new Blob(chunks, { type: finalType }));
    };
  });

  recorder.start(250);
  if (audioSource && audioCtx) {
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    audioSource.start(0);
  }

  const frameDelayMs = Math.round(1000 / fps);
  try {
    for (let f = 0; f < totalFrames; f++) {
      const t = (f / totalFrames) * duration;
      await options.onSeek(t, f);
      await new Promise((r) => setTimeout(r, Math.max(16, Math.floor(frameDelayMs * 0.6))));
      const target = options.getTargetElement();
      if (target) {
        await rasterizeElementToCanvas(target, ctx, options.width, options.height);
      }
      options.onProgress?.(Math.min(99, Math.round(((f + 1) / totalFrames) * 100)));
    }
  } finally {
    try {
      audioSource?.stop();
    } catch {
      // Ignore already stopped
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
  }

  const blob = await stoppedPromise;
  const finalMime = blob.type || mimeType || 'video/webm';
  const finalExt: 'mp4' | 'webm' = finalMime.toLowerCase().includes('mp4') ? 'mp4' : extension;
  const safeName = (options.title || 'motion-video')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const filename = `${safeName || 'motion-video'}.${finalExt}`;

  const dlUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(dlUrl), 3000);
  options.onProgress?.(100);

  return { filename, mimeType: finalMime, extension: finalExt };
}
