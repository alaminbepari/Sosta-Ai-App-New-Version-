import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock,
  Code2,
  Copy,
  Download,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Mic,
  Palette,
  Pause,
  Play,
  Plus,
  Ratio,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
  Video,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { Player, type PlayerRef } from '@remotion/player';
import {
  MOTION_ASPECT_RATIOS,
  MOTION_CAMERA_OPTIONS,
  MOTION_DURATIONS,
  MOTION_LAYOUT_OPTIONS,
  MOTION_MAX_FOOTAGE_FILE_BYTES,
  MOTION_MAX_FOOTAGE_FRAMES,
  MOTION_MAX_REFERENCE_IMAGES,
  MOTION_TRANSITION_OPTIONS,
  MOTION_VISUAL_STYLES,
  MOTION_VOICE_OPTIONS,
  computeMotionTimelineFrames,
  getDefaultThemeForStyle,
  getMotionCanvasDimensions,
  type MotionAspectRatio,
  type MotionCameraStyle,
  type MotionDimensionMode,
  type MotionDurationSec,
  type MotionSceneLayout,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionTransitionStyle,
  type MotionVisualStyle,
  type MotionVoiceName,
} from '../../shared/motionVideo';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../lib/api';
import { NATIVE_SPRING } from '../lib/motionConfig';
import { buildMotionPlayerSrcDoc } from '../lib/motionVideoRuntime';
import { CustomSelectDropdown, type CustomSelectOption } from './CustomSelectDropdown';
import { RemotionMotionComposition } from './remotion/RemotionMotionComposition';

interface MotionVideoStudioProps {
  onBack?: () => void;
  onOpenUpgrade?: () => void;
  initialAllowed?: boolean;
}

type StudioStep = 1 | 2 | 3;

interface UploadedRefImage {
  id: string;
  dataUrl: string;
  name: string;
  sizeBytes: number;
}

interface UploadedVideoFootage {
  file: File;
  previewUrl: string;
  name: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
  sampleFrames: string[];
}

const VOICEOVER_EXAMPLES: ReadonlyArray<{ label: string; text: string; style: MotionVisualStyle }> = [
  {
    label: 'Product Launch',
    style: '2.5D Cinema',
    text: 'Meet the next generation of smart workspaces. Automate your daily workflow, connect every tool in one place, and launch projects three times faster.',
  },
  {
    label: 'Stats Explainer',
    style: 'SaaS 3D Showcase',
    text: 'In 2026, over 78 percent of creative teams ship faster with AI automation, cutting production time in half and saving eleven hours every week.',
  },
  {
    label: 'Bangla Promo',
    style: '2.5D Cinema',
    text: 'আধুনিক AI অটোমেশন দিয়ে মাত্র কয়েক মিনিটেই বানান প্রফেশনাল ২.৫ডি মোশন ভিডিও, ভয়েসওভার এবং কনটেন্ট — আপনার কাজ হবে তিন গুণ দ্রুত।',
  },
];

function formatTimeSec(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function readAndCompressReferenceImage(file: File): Promise<UploadedRefImage> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Only PNG, JPEG, or WebP images are supported.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error(`${file.name} exceeds the 10 MB limit.`);
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });

  const compressed = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1440;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      if (scale === 1 && rawDataUrl.length < 1_400_000) {
        resolve(rawDataUrl);
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const outUrl = canvas.toDataURL(outMime, 0.85);
      resolve(outUrl.length < rawDataUrl.length ? outUrl : rawDataUrl);
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });

  return {
    id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    dataUrl: compressed,
    name: file.name,
    sizeBytes: Math.round((compressed.length * 3) / 4),
  };
}

function detectAspectRatioFromDimensions(width: number, height: number): MotionAspectRatio {
  if (!width || !height) return '16:9';
  const ratio = width / height;
  if (ratio < 0.8) return '9:16';
  if (ratio <= 1.2) return '1:1';
  return '16:9';
}

function pickNearestDuration(sec: number, maxAllowed: MotionDurationSec): MotionDurationSec {
  const allowed = MOTION_DURATIONS.filter((d) => d <= maxAllowed);
  if (allowed.length === 0) return 15;
  let best = allowed[0];
  let bestDiff = Math.abs(sec - best);
  for (const d of allowed) {
    const diff = Math.abs(sec - d);
    if (diff < bestDiff) {
      best = d;
      bestDiff = diff;
    }
  }
  return best;
}

async function inspectAndSampleVideoFootage(file: File): Promise<UploadedVideoFootage> {
  const allowedMimes = ['video/mp4', 'video/webm', 'video/quicktime'];
  const lowerName = file.name.toLowerCase();
  const hasValidExt =
    lowerName.endsWith('.mp4') || lowerName.endsWith('.webm') || lowerName.endsWith('.mov');
  if (!allowedMimes.includes(file.type) && !hasValidExt) {
    throw new Error('Only MP4, WebM, or MOV video clips are supported.');
  }
  if (file.size > MOTION_MAX_FOOTAGE_FILE_BYTES) {
    throw new Error(`Video clip exceeds the ${formatBytes(MOTION_MAX_FOOTAGE_FILE_BYTES)} limit.`);
  }

  const previewUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = previewUrl;

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Timed out reading video metadata.')), 12000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Unable to decode this video file in your browser. Try an MP4 (H.264) clip.'));
      };
      video.load();
    });

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    // Extract up to 3 lightweight JPEG keyframes for AI vision context + thumbnail preview
    const sampleFractions = [0.12, 0.5, 0.82].slice(0, MOTION_MAX_FOOTAGE_FRAMES);
    const sampleFrames: string[] = [];
    const maxDim = 640;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');

    if (ctx) {
      for (const frac of sampleFractions) {
        const targetTime = Math.min(Math.max(0.1, durationSec * frac), Math.max(0.1, durationSec - 0.15));
        try {
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (!done) {
                done = true;
                resolve();
              }
            };
            video.onseeked = finish;
            window.setTimeout(finish, 1800);
            video.currentTime = targetTime;
          });
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          if (dataUrl.startsWith('data:image/jpeg;base64,')) {
            sampleFrames.push(dataUrl);
          }
        } catch {
          // Ignore individual frame capture error
        }
      }
    }

    return {
      file,
      previewUrl,
      name: file.name,
      sizeBytes: file.size,
      durationSec,
      width,
      height,
      thumbnailDataUrl: sampleFrames[0] || '',
      sampleFrames,
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}



export function MotionVideoStudio({
  onBack,
  onOpenUpgrade,
  initialAllowed = true,
}: MotionVideoStudioProps) {
  const [step, setStepState] = useState<StudioStep>(1);
  const [stepDirection, setStepDirection] = useState<1 | -1>(1);
  const [hasStepChanged, setHasStepChanged] = useState(false);
  const setStep = useCallback((next: StudioStep) => {
    setStepState((prev) => {
      if (prev !== next) {
        setStepDirection(next > prev ? 1 : -1);
        setHasStepChanged(true);
      }
      return next;
    });
  }, []);
  const [maxAllowedDuration, setMaxAllowedDuration] = useState<MotionDurationSec>(120);
  const [configLoading, setConfigLoading] = useState<boolean>(true);
  const [studioEnabled, setStudioEnabled] = useState<boolean>(true);
  const [planAllowed, setPlanAllowed] = useState<boolean>(initialAllowed);

  // Step 1: Direct Voiceover + 2D/2.5D Mode + Voice + Captions + Optional Footage & Images
  const [voiceoverText, setVoiceoverText] = useState('');
  const [motionDimension, setMotionDimension] = useState<MotionDimensionMode>('2.5D');
  const [visualStyle, setVisualStyle] = useState<MotionVisualStyle>('2.5D Cinema');
  const [aspectRatio, setAspectRatio] = useState<MotionAspectRatio>('16:9');
  const [durationSec, setDurationSec] = useState<MotionDurationSec>(15);
  const [voiceName, setVoiceName] = useState<MotionVoiceName>('Kore');
  const [includeVoiceover, setIncludeVoiceover] = useState<boolean>(true);
  const [showCaptions, setShowCaptions] = useState<boolean>(true);
  const [referenceImages, setReferenceImages] = useState<UploadedRefImage[]>([]);
  const [videoFootage, setVideoFootage] = useState<UploadedVideoFootage | null>(null);
  const [loadingFootage, setLoadingFootage] = useState(false);
  const [keepFootageAudio, setKeepFootageAudio] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const footageInputRef = useRef<HTMLInputElement | null>(null);
  const videoFootageRef = useRef<UploadedVideoFootage | null>(null);
  const keepFootageAudioRef = useRef<boolean>(true);
  videoFootageRef.current = videoFootage;
  keepFootageAudioRef.current = keepFootageAudio;

  // Step 2: Full Storyboard & Live Remotion Studio
  const [storyboard, setStoryboard] = useState<MotionStoryboard | null>(null);
  const [renderCode, setRenderCode] = useState<string>('');
  const [storyboardRevisionPrompt, setStoryboardRevisionPrompt] = useState('');
  const [voiceEngineBadge, setVoiceEngineBadge] = useState<string>('');
  const [browserVoicePreview, setBrowserVoicePreview] = useState<boolean>(false);

  // Step 3: Final Rendered MP4 Video inside Dashboard
  const [finalVideo, setFinalVideo] = useState<{
    url: string;
    mimeType: string;
    extension: 'mp4' | 'webm';
    sizeBytes: number;
    hasAudio: boolean;
    fileName: string;
  } | null>(null);
  const finalVideoUrlRef = useRef<string | null>(null);

  // Loading & feedback states
  const [draftingVoiceover, setDraftingVoiceover] = useState(false);
  const [producingVideo, setProducingVideo] = useState(false);
  const [revisingAnimation, setRevisingAnimation] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [showCodeDrawer, setShowCodeDrawer] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Remotion Live Preview Player & Sandboxed Exporter states
  const remotionPlayerRef = useRef<PlayerRef | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerReadyRef = useRef(false);
  const footageReadyRef = useRef(false);
  const pendingExportRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState<number>(15);
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setConfigLoading(true);
    api
      .getMotionVideoConfig()
      .then((cfg) => {
        if (cancelled) return;
        setStudioEnabled(cfg.enabled);
        setPlanAllowed(cfg.planAllowed !== false);
        setMaxAllowedDuration(cfg.maxDurationSec);
        setDurationSec((prev) => (prev > cfg.maxDurationSec ? cfg.maxDurationSec : prev));
      })
      .catch(() => {
        // Keep safe defaults / initialAllowed fallback
      })
      .finally(() => {
        if (!cancelled) setConfigLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (finalVideoUrlRef.current) {
        URL.revokeObjectURL(finalVideoUrlRef.current);
      }
      if (videoFootageRef.current?.previewUrl) {
        URL.revokeObjectURL(videoFootageRef.current.previewUrl);
      }
    };
  }, []);

  const clearFinalVideo = useCallback(() => {
    if (finalVideoUrlRef.current) {
      URL.revokeObjectURL(finalVideoUrlRef.current);
      finalVideoUrlRef.current = null;
    }
    setFinalVideo(null);
  }, []);

  const clearVideoFootage = useCallback(() => {
    setVideoFootage((prev) => {
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return null;
    });
  }, []);

  const referenceImageDataUrls = useMemo(
    () => referenceImages.map((img) => img.dataUrl),
    [referenceImages]
  );

  const hasPreviewReady = Boolean(storyboard);
  const hasVoiceoverAudio = Boolean(storyboard?.scenes.some((s) => Boolean(s.audioDataUrl)));
  const hasAnyPreviewAudio = hasVoiceoverAudio || Boolean(videoFootage && keepFootageAudio);

  const REMOTION_FPS = 30;
  const remotionTimeline = useMemo(
    () =>
      storyboard
        ? computeMotionTimelineFrames(storyboard, REMOTION_FPS)
        : { fps: REMOTION_FPS, totalDurationSec: 15, totalFrames: 450, segments: [] },
    [storyboard]
  );

  const compositionDims = useMemo(
    () => getMotionCanvasDimensions(storyboard?.aspectRatio || aspectRatio),
    [storyboard?.aspectRatio, aspectRatio]
  );

  const remotionInputProps = useMemo(
    () => ({
      storyboard: storyboard!,
      referenceImages: referenceImageDataUrls,
      footageUrl: videoFootage?.previewUrl ?? null,
      keepFootageAudio,
      muted: isMuted,
    }),
    [storyboard, referenceImageDataUrls, videoFootage?.previewUrl, keepFootageAudio, isMuted]
  );

  const playerSrcDoc = useMemo(() => {
    if (!storyboard || !exporting) return '';
    return buildMotionPlayerSrcDoc({
      storyboard,
      renderCode,
      referenceImages: referenceImageDataUrls,
      hasVideoFootage: Boolean(videoFootage || storyboard.hasVideoFootage),
    });
  }, [storyboard, exporting, renderCode, referenceImageDataUrls, videoFootage]);

  const sceneBoundaries = useMemo(() => {
    return remotionTimeline.segments.map((seg) => ({
      id: seg.scene.id,
      title: seg.scene.title,
      sceneNumber: seg.scene.sceneNumber,
      start: seg.startSec,
      end: seg.endSec,
      fromFrame: seg.fromFrame,
      durationInFrames: seg.durationInFrames,
      duration: seg.scene.durationSec,
      hasAudio: Boolean(seg.scene.audioDataUrl),
    }));
  }, [remotionTimeline]);

  useEffect(() => {
    if (storyboard) {
      setTotalDuration(remotionTimeline.totalDurationSec);
    }
  }, [storyboard, remotionTimeline.totalDurationSec]);

  const postToPlayer = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(message, '*');
  }, []);

  useEffect(() => {
    playerReadyRef.current = false;
    footageReadyRef.current = false;
  }, [playerSrcDoc, exporting]);

  // Sync Remotion <Player> frame, play/pause state & active scene index
  useEffect(() => {
    if (step !== 2 || !storyboard) return;
    const player = remotionPlayerRef.current;
    if (!player) return;

    const handleFrameUpdate = (e: { detail: { frame: number } }) => {
      const frame = Number(e?.detail?.frame ?? 0);
      const timeSec = frame / REMOTION_FPS;
      setCurrentTime(timeSec);
      const segIdx = remotionTimeline.segments.findIndex(
        (seg) => frame >= seg.fromFrame && frame < seg.fromFrame + seg.durationInFrames
      );
      if (segIdx >= 0) {
        setActiveSceneIndex(segIdx);
      }
    };
    const handlePlay = () => setIsPlaying(true);
    const handlePause = () => setIsPlaying(false);

    player.addEventListener('frameupdate', handleFrameUpdate);
    player.addEventListener('play', handlePlay);
    player.addEventListener('pause', handlePause);
    return () => {
      player.removeEventListener('frameupdate', handleFrameUpdate);
      player.removeEventListener('play', handlePlay);
      player.removeEventListener('pause', handlePause);
    };
  }, [step, storyboard, remotionTimeline]);

  // Optional Browser SpeechSynthesis live narration preview when no server TTS audio is attached
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    if (
      step !== 2 ||
      !storyboard ||
      hasVoiceoverAudio ||
      !browserVoicePreview ||
      !isPlaying ||
      isMuted ||
      exporting
    ) {
      synth.cancel();
      return;
    }
    const activeScene = storyboard.scenes[activeSceneIndex];
    const spoken = (activeScene?.voiceoverText || activeScene?.subtitle || '').trim();
    if (!spoken) return;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = /[\u0980-\u09FF]/.test(spoken) ? 'bn-BD' : 'en-US';
    utterance.rate = 1.02;
    synth.speak(utterance);
    return () => {
      synth.cancel();
    };
  }, [
    step,
    storyboard,
    hasVoiceoverAudio,
    browserVoicePreview,
    isPlaying,
    isMuted,
    exporting,
    activeSceneIndex,
  ]);

  // Strict message listener for sandboxed preview iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

      if (data.type === 'MOTION_READY') {
        playerReadyRef.current = true;
        if (videoFootageRef.current) {
          footageReadyRef.current = false;
          postToPlayer({
            type: 'MOTION_SET_FOOTAGE',
            file: videoFootageRef.current.file,
            keepOriginalAudio: keepFootageAudioRef.current,
          });
        } else {
          footageReadyRef.current = true;
          if (pendingExportRef.current) {
            pendingExportRef.current = false;
            postToPlayer({ type: 'MOTION_EXPORT' });
          }
        }
      } else if (data.type === 'MOTION_FOOTAGE_LOADED') {
        footageReadyRef.current = true;
        if (pendingExportRef.current) {
          pendingExportRef.current = false;
          postToPlayer({ type: 'MOTION_EXPORT' });
        }
      } else if (data.type === 'MOTION_TIME_UPDATE') {
        if (typeof data.currentTime === 'number' && Number.isFinite(data.currentTime)) {
          setCurrentTime(data.currentTime);
        }
        if (typeof data.duration === 'number' && Number.isFinite(data.duration) && data.duration > 0) {
          setTotalDuration(data.duration);
        }
        if (typeof data.sceneIndex === 'number' && Number.isFinite(data.sceneIndex)) {
          setActiveSceneIndex(data.sceneIndex);
        }
        if (typeof data.isPlaying === 'boolean') {
          setIsPlaying(data.isPlaying);
        }
      } else if (data.type === 'MOTION_EXPORT_PROGRESS') {
        if (typeof data.progress === 'number' && Number.isFinite(data.progress)) {
          setExportProgress(Math.max(0, Math.min(100, Math.round(data.progress))));
        }
      } else if (data.type === 'MOTION_EXPORT_DONE') {
        setExporting(false);
        setExportProgress(100);
        const buf = data.buffer;
        if (buf instanceof ArrayBuffer) {
          const mimeType =
            typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : 'video/mp4';
          const ext: 'mp4' | 'webm' =
            typeof data.extension === 'string' && data.extension === 'mp4' ? 'mp4' : 'webm';
          const hasAudio = Boolean(data.hasAudio);
          const blob = new Blob([buf], { type: mimeType });
          const url = URL.createObjectURL(blob);

          if (finalVideoUrlRef.current) {
            URL.revokeObjectURL(finalVideoUrlRef.current);
          }
          finalVideoUrlRef.current = url;

          const safeName =
            (storyboard?.videoTitle || 'ai-motion-video')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .slice(0, 48) || 'ai-motion-video';

          setFinalVideo({
            url,
            mimeType,
            extension: ext,
            sizeBytes: blob.size,
            hasAudio,
            fileName: `${safeName}.${ext}`,
          });
          setStep(3);
          setStatusNotice(
            `Final video rendered (${ext.toUpperCase()}). Watch it in the player or download below.`
          );
        }
      } else if (data.type === 'MOTION_EXPORT_ERROR') {
        pendingExportRef.current = false;
        setExporting(false);
        setExportProgress(0);
        setErrorMsg(
          typeof data.error === 'string' ? data.error : 'Video encoding failed in this browser.'
        );
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [storyboard, postToPlayer, setStep]);

  // Keep sandboxed player synced if user swaps or removes footage while preview is active
  useEffect(() => {
    if (!hasPreviewReady) return;
    postToPlayer({
      type: 'MOTION_SET_FOOTAGE',
      file: videoFootage?.file || null,
      keepOriginalAudio: keepFootageAudioRef.current,
    });
  }, [videoFootage, hasPreviewReady, postToPlayer]);

  // Keep sandboxed player synced if user toggles original footage audio live
  useEffect(() => {
    if (!hasPreviewReady || !videoFootage) return;
    postToPlayer({
      type: 'MOTION_SET_FOOTAGE_AUDIO',
      keepOriginalAudio: keepFootageAudio,
    });
  }, [keepFootageAudio, hasPreviewReady, videoFootage, postToPlayer]);

  // =========================================================================
  // HANDLERS: MULTIPLE IMAGES + DIRECT VOICEOVER -> STORYBOARD -> FINAL MP4
  // =========================================================================

  const handleReferenceImagesSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0) return;

    const remainingSlots = MOTION_MAX_REFERENCE_IMAGES - referenceImages.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`You can add up to ${MOTION_MAX_REFERENCE_IMAGES} images.`);
      return;
    }

    setErrorMsg(null);
    const filesToProcess = fileList.slice(0, remainingSlots);
    const added: UploadedRefImage[] = [];
    for (const file of filesToProcess) {
      try {
        const processed = await readAndCompressReferenceImage(file);
        added.push(processed);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load selected image.');
      }
    }
    if (added.length > 0) {
      setReferenceImages((prev) => [...prev, ...added].slice(0, MOTION_MAX_REFERENCE_IMAGES));
    }
  };

  const handleRemoveReferenceImage = (id: string) => {
    setReferenceImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleVideoFootageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setStatusNotice(null);
    setLoadingFootage(true);
    try {
      const inspected = await inspectAndSampleVideoFootage(file);
      setVideoFootage((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return inspected;
      });
      const detectedRatio = detectAspectRatioFromDimensions(inspected.width, inspected.height);
      const suggestedDuration = pickNearestDuration(inspected.durationSec, maxAllowedDuration);
      setAspectRatio(detectedRatio);
      setDurationSec(suggestedDuration);
      setStatusNotice(
        `Video footage attached (${Math.round(inspected.durationSec)}s · ${detectedRatio}). AI will add synced motion overlays directly over your footage.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load video footage.');
    } finally {
      setLoadingFootage(false);
    }
  };

  // Optional quick inline AI helper to expand/polish voiceover right inside the box
  const handleQuickWriteVoiceover = async () => {
    const cleanInput = voiceoverText.trim();
    if (cleanInput.length < 4) {
      setErrorMsg('Type a short topic or idea first, then click AI Write.');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setDraftingVoiceover(true);
    try {
      const res = await api.generateMotionVoiceoverScript({
        topic: cleanInput,
        visualStyle,
        aspectRatio,
        durationSec,
        voiceName: 'Kore',
        includeVoiceover: true,
        referenceImages: referenceImageDataUrls.length > 0 ? referenceImageDataUrls : undefined,
        hasVideoFootage: Boolean(videoFootage),
        footageDurationSec: videoFootage?.durationSec,
        footageFrames: videoFootage?.sampleFrames.length ? videoFootage.sampleFrames : undefined,
      });
      const combinedNarration = res.script.scenes.map((s) => s.voiceoverText).join(' ');
      if (combinedNarration) {
        setVoiceoverText(combinedNarration);
        setStatusNotice('Voiceover script drafted. Edit freely or click Generate Video.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to write voiceover script.');
    } finally {
      setDraftingVoiceover(false);
    }
  };

  // Step 1 -> Step 2: Direct fast production (2D / 2.5D Remotion Storyboard + Multi-Provider Voiceover)
  const handleDirectGenerateVideo = async () => {
    const cleanInput = voiceoverText.trim();
    if (cleanInput.length < 4) {
      setErrorMsg('Please write your voiceover script or video topic (at least 4 characters).');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setProducingVideo(true);
    try {
      const res = await api.directProduceMotionVideo({
        voiceoverInput: cleanInput,
        visualStyle,
        aspectRatio,
        durationSec,
        motionDimension,
        voiceName,
        includeVoiceover,
        showCaptions,
        referenceImages: referenceImageDataUrls.length > 0 ? referenceImageDataUrls : undefined,
        hasVideoFootage: Boolean(videoFootage),
        footageDurationSec: videoFootage?.durationSec,
        footageFrames: videoFootage?.sampleFrames.length ? videoFootage.sampleFrames : undefined,
      });
      setStoryboard(res.storyboard);
      setRenderCode(res.renderCode || '');
      setVoiceEngineBadge(res.modelsUsed?.voiceover || '');
      setTotalDuration(res.storyboard.totalDurationSec);
      setCurrentTime(0);
      setActiveSceneIndex(0);
      setIsPlaying(true);
      clearFinalVideo();
      setStep(2);
      setStatusNotice(
        videoFootage
          ? `Remotion ${res.storyboard.motionDimension || motionDimension} footage overlays ready. Edit any scene live or export MP4.`
          : `Remotion ${res.storyboard.motionDimension || motionDimension} studio ready. Edit scenes in real time or render your final MP4.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate motion video.');
    } finally {
      setProducingVideo(false);
    }
  };

  // Step 2: Revise Storyboard with AI (updates Remotion Player instantly)
  const handleReviseStoryboardAndAnimation = async () => {
    if (!storyboard) return;
    const prompt = storyboardRevisionPrompt.trim();
    if (prompt.length < 3) {
      setErrorMsg('Describe what changes you want in the storyboard or animation.');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setRevisingAnimation(true);
    try {
      const res = await api.reviseMotionStoryboardAndAnimation({
        storyboard,
        revisionPrompt: prompt,
        referenceImages: referenceImageDataUrls.length > 0 ? referenceImageDataUrls : undefined,
        hasVideoFootage: Boolean(videoFootage || storyboard.hasVideoFootage),
        footageFrames: videoFootage?.sampleFrames.length ? videoFootage.sampleFrames : undefined,
      });
      setStoryboard(res.storyboard);
      setRenderCode(res.renderCode || '');
      setStoryboardRevisionPrompt('');
      setTotalDuration(res.storyboard.totalDurationSec);
      setCurrentTime(0);
      setActiveSceneIndex(0);
      setIsPlaying(true);
      clearFinalVideo();
      setStatusNotice('Remotion storyboard updated live.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to revise storyboard.');
    } finally {
      setRevisingAnimation(false);
    }
  };

  // Step 2 -> Step 3: Approve & Render Combined Audio + Video MP4 inside Dashboard
  const handleApproveAndRenderFinalMp4 = () => {
    if (!storyboard || exporting) return;
    remotionPlayerRef.current?.pause();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsPlaying(false);
    setErrorMsg(null);
    setStatusNotice(null);
    setExporting(true);
    setExportProgress(1);
    pendingExportRef.current = true;
    setStep(3);
  };

  const handleDownloadFinalVideo = () => {
    if (!finalVideo) return;
    const anchor = document.createElement('a');
    anchor.href = finalVideo.url;
    anchor.download = finalVideo.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const updateStoryboardScene = (sceneId: string, patch: Partial<MotionStoryboardScene>) => {
    setStoryboard((prev) => {
      if (!prev) return prev;
      const nextScenes = prev.scenes.map((s) => (s.id === sceneId ? { ...s, ...patch } : s));
      const nextTotal = Number(
        nextScenes.reduce((sum, s) => sum + Math.max(1, Number(s.durationSec) || 4), 0).toFixed(2)
      );
      return {
        ...prev,
        totalDurationSec: nextTotal,
        scenes: nextScenes,
      };
    });
  };

  const handleAddScene = () => {
    setStoryboard((prev) => {
      if (!prev || prev.scenes.length >= 20) return prev;
      const idx = prev.scenes.length;
      const newScene: MotionStoryboardScene = {
        id: `scene-${Date.now().toString(36)}`,
        sceneNumber: idx + 1,
        durationSec: 4,
        title: `Scene ${idx + 1} Headline`,
        subtitle: 'Add your supporting motion line or key takeaway here.',
        voiceoverText: 'Add your spoken narration beat for this scene.',
        visualAnimation: 'Smooth 2.5D kinetic card entrance.',
        accentColor: idx % 2 === 0 ? prev.colorTheme.accent : prev.colorTheme.primary,
        layoutStyle: 'feature-grid',
        cameraMotion: prev.motionDimension === '2D' ? 'zoom-in' : 'orbit-tilt',
        transitionStyle: prev.motionDimension === '2D' ? 'slide' : 'zoom-blur',
      };
      const nextScenes = [...prev.scenes, newScene];
      return {
        ...prev,
        totalDurationSec: Number(
          nextScenes.reduce((sum, s) => sum + s.durationSec, 0).toFixed(2)
        ),
        scenes: nextScenes,
      };
    });
  };

  const handleDeleteScene = (sceneId: string) => {
    setStoryboard((prev) => {
      if (!prev || prev.scenes.length <= 1) return prev;
      const nextScenes = prev.scenes
        .filter((s) => s.id !== sceneId)
        .map((s, i) => ({ ...s, sceneNumber: i + 1 }));
      return {
        ...prev,
        totalDurationSec: Number(
          nextScenes.reduce((sum, s) => sum + s.durationSec, 0).toFixed(2)
        ),
        scenes: nextScenes,
      };
    });
  };

  const handleStoryboardSettingChange = (
    patch: Partial<Pick<MotionStoryboard, 'motionDimension' | 'depthIntensity' | 'showCaptions'>>
  ) => {
    setStoryboard((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const handleThemeColorChange = (key: 'background' | 'primary' | 'accent', value: string) => {
    setStoryboard((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        colorTheme: {
          ...prev.colorTheme,
          [key]: value,
        },
      };
    });
  };

  // Remotion Live Preview controls
  const handleTogglePlay = () => {
    if (!hasPreviewReady || exporting) return;
    const player = remotionPlayerRef.current;
    if (!player) return;
    if (isPlaying) {
      player.pause();
      setIsPlaying(false);
    } else {
      player.play();
      setIsPlaying(true);
    }
  };

  const handleToggleMute = () => {
    setIsMuted((prev) => !prev);
  };

  const handleSeek = (timeSec: number) => {
    if (!hasPreviewReady || exporting) return;
    const clampedSec = Math.max(0, Math.min(totalDuration, timeSec));
    const targetFrame = Math.min(
      Math.max(0, remotionTimeline.totalFrames - 1),
      Math.round(clampedSec * REMOTION_FPS)
    );
    setCurrentTime(clampedSec);
    remotionPlayerRef.current?.seekTo(targetFrame);
    const segIdx = remotionTimeline.segments.findIndex(
      (seg) => targetFrame >= seg.fromFrame && targetFrame < seg.fromFrame + seg.durationInFrames
    );
    if (segIdx >= 0) {
      setActiveSceneIndex(segIdx);
    }
  };

  const handleRestart = () => {
    if (!hasPreviewReady || exporting) return;
    setCurrentTime(0);
    setActiveSceneIndex(0);
    remotionPlayerRef.current?.seekTo(0);
    remotionPlayerRef.current?.play();
    setIsPlaying(true);
  };

  const handleCopyCode = async () => {
    if (!renderCode) return;
    try {
      await navigator.clipboard.writeText(renderCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleStartNewVideo = () => {
    pendingExportRef.current = false;
    setExporting(false);
    setExportProgress(0);
    setStep(1);
    setStoryboard(null);
    setRenderCode('');
    setBrowserVoicePreview(false);
    clearFinalVideo();
    clearVideoFootage();
    setErrorMsg(null);
    setStatusNotice(null);
  };

  const activeRatio = storyboard?.aspectRatio || aspectRatio;
  const previewStageAspectClass =
    activeRatio === '9:16'
      ? 'w-full max-w-[230px] sm:max-w-[280px] aspect-[9/16] mx-auto'
      : activeRatio === '1:1'
      ? 'w-full max-w-[320px] sm:max-w-[420px] aspect-square mx-auto'
      : 'w-full max-w-[760px] aspect-video mx-auto';

  const previewTheme = storyboard?.colorTheme || getDefaultThemeForStyle(visualStyle);

  const visualStyleOptions = useMemo<CustomSelectOption[]>(
    () =>
      MOTION_VISUAL_STYLES.map((item) => ({
        value: item.id,
        label: item.id,
        triggerLabel: item.id,
        description: item.tagline,
      })),
    []
  );

  const aspectRatioOptions = useMemo<CustomSelectOption[]>(
    () =>
      MOTION_ASPECT_RATIOS.map((ar) => ({
        value: ar.id,
        label: ar.label,
        triggerLabel: ar.id,
        description: `${ar.width}×${ar.height}`,
      })),
    []
  );

  const durationOptions = useMemo<CustomSelectOption[]>(
    () =>
      MOTION_DURATIONS.map((dur) => ({
        value: String(dur),
        label: `${dur} seconds`,
        triggerLabel: `${dur}s`,
        description:
          dur > maxAllowedDuration ? 'Locked on your current plan' : 'Synced Remotion + voiceover',
        disabled: dur > maxAllowedDuration,
      })),
    [maxAllowedDuration]
  );

  const voiceOptions = useMemo<CustomSelectOption[]>(
    () => [
      ...MOTION_VOICE_OPTIONS.map((v) => ({
        value: v.id,
        label: `${v.label} — ${v.tone}`,
        triggerLabel: v.label,
        description: v.tone,
      })),
      {
        value: 'off',
        label: 'No Voiceover (Visual Only)',
        triggerLabel: 'Muted',
        description: 'Pure 2D/2.5D motion without narration',
      },
    ],
    []
  );

  if (configLoading && !initialAllowed) {
    return (
      <div className="h-full flex items-center justify-center bg-white dark:bg-[#212121] text-[#6B6B6B] dark:text-[#A1A1AA] text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Checking AI Motion Video access...</span>
      </div>
    );
  }

  if (!studioEnabled || !planAllowed) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-white dark:bg-[#212121]">
        <div className="max-w-md w-full rounded-3xl border border-[#E5E5E5] dark:border-[#2E2E2E] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#4F6BFF]/10 text-[#4F6BFF] mx-auto flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-[#0D0D0D] dark:text-white">
              {!studioEnabled
                ? 'AI Motion Video Studio is Disabled'
                : 'Upgrade to Unlock AI Motion Video'}
            </h2>
            <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
              {!studioEnabled
                ? 'An administrator has temporarily turned off AI Motion Video Studio for this workspace.'
                : 'AI Motion Video Studio is not available on your current plan. Free and Starter plans do not include AI Motion by default — upgrade to Pro, Business, or Agency (or ask an admin to enable it for your package).'}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            {studioEnabled && onOpenUpgrade && (
              <button
                type="button"
                onClick={onOpenUpgrade}
                className="flex-1 h-10 px-4 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                View Plans &amp; Upgrade
              </button>
            )}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="flex-1 h-10 px-4 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
              >
                Back to Chat
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain [-webkit-overflow-scrolling:touch] px-3.5 sm:px-6 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:py-6 bg-white dark:bg-[#212121] text-[#0D0D0D] dark:text-[#ECECEC]">
      <div className="max-w-4xl mx-auto min-w-0">
        {/* Compact Studio Header matching VideoStudio */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 pb-3.5 sm:pb-4 border-b border-[#EBEBEB] dark:border-[#2E2E2E]">
          <div className="min-w-0">
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#0D0D0D] dark:text-white">
              AI Motion Video Studio
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
              Remotion 2D &amp; 2.5D animation studio with live scene editor, voiceover &amp; MP4 export.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Motion video workflow steps"
            className="inline-flex items-center gap-1 p-1 rounded-xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] self-start sm:self-auto shrink-0"
          >
            {(
              [
                { id: 1, label: '01. Script' },
                { id: 2, label: '02. Remotion Studio' },
                { id: 3, label: '03. Final MP4' },
              ] as const
            ).map((item) => {
              const disabled =
                (item.id === 2 && !storyboard) || (item.id === 3 && !finalVideo && !exporting);
              const active = step === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={disabled}
                  onClick={() => !disabled && setStep(item.id)}
                  className={`relative z-10 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'text-[#0D0D0D] dark:text-white'
                      : disabled
                      ? 'text-[#A1A1AA] dark:text-[#55555C] cursor-not-allowed'
                      : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="motion-studio-step-pill"
                      transition={NATIVE_SPRING}
                      className="absolute inset-0 -z-10 rounded-lg bg-white dark:bg-[#2D2D30] shadow-xs"
                    />
                  )}
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Always-present hidden file inputs */}
        <input
          ref={footageInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
          onChange={handleVideoFootageSelect}
          className="hidden"
          aria-label="Upload optional video clip"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          onChange={handleReferenceImagesSelect}
          className="hidden"
          aria-label="Upload reference images"
        />

        {/* Exporter iframe mounts visibly inside Step 3 live render monitor during active export */}

        <motion.div
          key={`motion-step-${step}`}
          initial={hasStepChanged ? { opacity: 0, y: stepDirection * 8 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {/* ================================================================= */}
          {/* STEP 1: COMPACT COMPOSER CARD + COMPACT STAGE PREVIEW              */}
          {/* ================================================================= */}
          {step === 1 && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleDirectGenerateVideo();
                }}
                className="mt-4 rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-3.5 sm:p-4 space-y-3.5"
              >
                {/* Row 1 & 2: Compact Studio Grid (Engine 2D/2.5D, Style, Ratio, Duration, Voice, Captions) */}
                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 sm:gap-2.5">
                  <div className="col-span-2 sm:col-span-4">
                    <span className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1">
                      Motion Engine
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 min-h-[42px] rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626]">
                      {(['2.5D', '2D'] as const).map((mode) => {
                        const active = motionDimension === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setMotionDimension(mode)}
                            className={`rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                                : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                            }`}
                          >
                            <Layers className="w-3.5 h-3.5" />
                            <span>{mode}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="col-span-2 sm:col-span-4">
                    <label
                      htmlFor="motion-style-select"
                      className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
                    >
                      Visual Style
                    </label>
                    <CustomSelectDropdown
                      id="motion-style-select"
                      variant="studio"
                      value={visualStyle}
                      options={visualStyleOptions}
                      onChange={(val) => setVisualStyle(val as MotionVisualStyle)}
                      ariaLabel="Motion visual style"
                      leadingIcon={<Palette className="w-3.5 h-3.5" />}
                      minMenuWidth={250}
                    />
                  </div>

                  <div className="col-span-1 sm:col-span-2">
                    <label
                      htmlFor="motion-ratio-select"
                      className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
                    >
                      Ratio
                    </label>
                    <CustomSelectDropdown
                      id="motion-ratio-select"
                      variant="studio"
                      value={aspectRatio}
                      options={aspectRatioOptions}
                      onChange={(val) => setAspectRatio(val as MotionAspectRatio)}
                      ariaLabel="Motion video aspect ratio"
                      leadingIcon={<Ratio className="w-3.5 h-3.5" />}
                      minMenuWidth={195}
                    />
                  </div>

                  <div className="col-span-1 sm:col-span-2">
                    <label
                      htmlFor="motion-duration-select"
                      className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
                    >
                      Duration
                    </label>
                    <CustomSelectDropdown
                      id="motion-duration-select"
                      variant="studio"
                      value={String(durationSec)}
                      options={durationOptions}
                      onChange={(val) => setDurationSec(Number(val) as MotionDurationSec)}
                      ariaLabel="Motion video duration"
                      leadingIcon={<Clock className="w-3.5 h-3.5" />}
                      minMenuWidth={205}
                    />
                  </div>

                  <div className="col-span-1 sm:col-span-6">
                    <label
                      htmlFor="motion-voice-select"
                      className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
                    >
                      AI Voiceover
                    </label>
                    <CustomSelectDropdown
                      id="motion-voice-select"
                      variant="studio"
                      value={includeVoiceover ? voiceName : 'off'}
                      options={voiceOptions}
                      onChange={(val) => {
                        if (val === 'off') {
                          setIncludeVoiceover(false);
                        } else {
                          setIncludeVoiceover(true);
                          setVoiceName(val as MotionVoiceName);
                        }
                      }}
                      ariaLabel="Motion video voiceover speaker"
                      leadingIcon={<Mic className="w-3.5 h-3.5" />}
                      minMenuWidth={240}
                    />
                  </div>

                  <div className="col-span-1 sm:col-span-6">
                    <span className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1">
                      Kinetic Captions
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCaptions((prev) => !prev)}
                      className={`w-full min-h-[42px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                        showCaptions
                          ? 'border-[#0D0D0D] dark:border-white bg-white dark:bg-[#262626] text-[#0D0D0D] dark:text-white'
                          : 'border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] text-[#6B6B6B] dark:text-[#A1A1AA]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <Subtitles className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {showCaptions ? 'Word-Sync Subtitles: On' : 'Subtitles: Off'}
                        </span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums shrink-0">
                        {showCaptions ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  </div>

                  {/* Video Clip Field */}
                  <div className={videoFootage ? 'col-span-2 sm:col-span-6' : 'col-span-1 sm:col-span-6'}>
                    <span className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1">
                      Video Clip (Optional)
                    </span>
                    {videoFootage ? (
                      <div className="w-full min-h-[42px] flex items-center justify-between gap-2 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-2.5 py-1.5">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          {videoFootage.thumbnailDataUrl ? (
                            <img
                              src={videoFootage.thumbnailDataUrl}
                              alt={videoFootage.name}
                              className="w-7 h-7 rounded-lg object-cover shrink-0"
                            />
                          ) : (
                            <Video className="w-4 h-4 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0" />
                          )}
                          <span className="text-[13px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] truncate">
                            {videoFootage.name}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-[#71717A] shrink-0">
                            {Math.round(videoFootage.durationSec)}s
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setKeepFootageAudio((prev) => !prev)}
                            title={
                              keepFootageAudio
                                ? 'Clip audio: Ducked (tap to mute)'
                                : 'Clip audio: Muted (tap to enable)'
                            }
                            aria-label={keepFootageAudio ? 'Mute clip audio' : 'Unmute clip audio'}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#F2F5FF] dark:bg-[#1E2440] text-[11px] font-medium text-[#2E4CE6] dark:text-[#9CB2FF] hover:opacity-85 whitespace-nowrap"
                          >
                            {keepFootageAudio ? (
                              <Volume2 className="w-3 h-3" />
                            ) : (
                              <VolumeX className="w-3 h-3" />
                            )}
                            <span>{keepFootageAudio ? 'Ducked' : 'Muted'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={clearVideoFootage}
                            aria-label="Remove video footage"
                            className="p-1 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        id="motion-clip-upload-btn"
                        disabled={loadingFootage}
                        onClick={() => footageInputRef.current?.click()}
                        className="w-full min-h-[42px] flex items-center justify-between gap-2 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2 text-[13px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] hover:border-[#BDBDBD] dark:hover:border-[#525252] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D]/15 dark:focus:ring-white/20 disabled:opacity-50 transition-all duration-150 cursor-pointer text-left"
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0 flex-1">
                          <span className="inline-flex items-center justify-center shrink-0 text-[#6B6B6B] dark:text-[#A1A1AA]">
                            {loadingFootage ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Video className="w-3.5 h-3.5" />
                            )}
                          </span>
                          <span className="truncate">
                            {loadingFootage ? 'Loading clip...' : 'Upload Clip'}
                          </span>
                        </span>
                        <Upload className="w-3.5 h-3.5 shrink-0 text-[#737373] dark:text-[#A1A1AA]" />
                      </button>
                    )}
                  </div>

                  {/* Reference Images Field */}
                  <div
                    className={
                      referenceImages.length > 0 ? 'col-span-2 sm:col-span-6' : 'col-span-1 sm:col-span-6'
                    }
                  >
                    <span className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1">
                      Reference Images (Optional)
                    </span>
                    {referenceImages.length > 0 ? (
                      <div className="w-full min-h-[42px] flex items-center justify-between gap-2 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-2.5 py-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <ImagePlus className="w-3.5 h-3.5 text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0 mr-0.5" />
                          <div className="flex items-center gap-1 overflow-x-auto">
                            {referenceImages.map((img, idx) => (
                              <div
                                key={img.id}
                                className="relative w-7 h-7 rounded-lg overflow-hidden border border-black/10 dark:border-white/15 shrink-0 group"
                              >
                                <img
                                  src={img.dataUrl}
                                  alt={`Reference ${idx + 1}`}
                                  className="w-full h-full object-cover"
                                />
                                <button
                                  type="button"
                                  aria-label={`Remove image ${idx + 1}`}
                                  onClick={() => handleRemoveReferenceImage(img.id)}
                                  className="absolute inset-0 bg-black/65 text-white opacity-0 group-hover:opacity-100 focus:opacity-100 flex items-center justify-center transition-opacity"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                          {referenceImages.length < MOTION_MAX_REFERENCE_IMAGES && (
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              aria-label="Add more images"
                              title="Add more images"
                              className="w-7 h-7 rounded-lg border border-dashed border-[#C7C7CC] dark:border-[#4A4A52] hover:border-[#0D0D0D] dark:hover:border-white flex items-center justify-center text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white transition-colors shrink-0"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] font-mono tabular-nums text-[#5C5C5C] dark:text-[#A1A1AA]">
                            {referenceImages.length}/{MOTION_MAX_REFERENCE_IMAGES}
                          </span>
                          <button
                            type="button"
                            onClick={() => setReferenceImages([])}
                            aria-label="Clear all reference images"
                            title="Clear images"
                            className="p-1 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        id="motion-images-upload-btn"
                        onClick={() => fileInputRef.current?.click()}
                        className="w-full min-h-[42px] flex items-center justify-between gap-2 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2 text-[13px] font-medium text-[#0D0D0D] dark:text-[#ECECEC] hover:border-[#BDBDBD] dark:hover:border-[#525252] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D]/15 dark:focus:ring-white/20 transition-all duration-150 cursor-pointer text-left"
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0 flex-1">
                          <span className="inline-flex items-center justify-center shrink-0 text-[#6B6B6B] dark:text-[#A1A1AA]">
                            <ImagePlus className="w-3.5 h-3.5" />
                          </span>
                          <span className="truncate">
                            Add Images (0/{MOTION_MAX_REFERENCE_IMAGES})
                          </span>
                        </span>
                        <Upload className="w-3.5 h-3.5 shrink-0 text-[#737373] dark:text-[#A1A1AA]" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Row 3: Voiceover Script Prompt + Inline Examples + AI Write */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="motion-voiceover-input"
                      className="text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA]"
                    >
                      Voiceover Script
                    </label>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="hidden sm:flex items-center gap-1 mr-1">
                        {VOICEOVER_EXAMPLES.map((ex) => (
                          <button
                            key={ex.label}
                            type="button"
                            onClick={() => {
                              setVoiceoverText(ex.text);
                              setVisualStyle(ex.style);
                            }}
                            className="px-2 py-1 rounded-lg text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#EFEFEF] dark:hover:bg-[#2A2A2A] transition-colors whitespace-nowrap"
                          >
                            {ex.label}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={draftingVoiceover || producingVideo || voiceoverText.trim().length < 4}
                        onClick={() => void handleQuickWriteVoiceover()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D4DCFF] dark:border-[#3A467A] bg-[#F2F5FF] dark:bg-[#1E2440] text-[11.5px] font-semibold text-[#2E4CE6] dark:text-[#9CB2FF] hover:bg-[#E7EDFF] dark:hover:bg-[#262F54] disabled:opacity-45 transition-colors whitespace-nowrap"
                      >
                        {draftingVoiceover ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        <span>{draftingVoiceover ? 'Writing...' : 'AI Write'}</span>
                      </button>

                      <span className="text-[11px] font-mono tabular-nums text-[#71717A] dark:text-[#A1A1AA]">
                        {voiceoverText.length}/3000
                      </span>
                    </div>
                  </div>

                  <textarea
                    id="motion-voiceover-input"
                    rows={3}
                    maxLength={3000}
                    value={voiceoverText}
                    onChange={(e) => setVoiceoverText(e.target.value)}
                    placeholder="Write your voiceover script or topic in English, Bangla, or Banglish — or tap AI Write..."
                    className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3.5 py-2.5 text-[16px] sm:text-sm text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white resize-none"
                  />

                  {/* Mobile quick examples strip */}
                  <div className="mt-1.5 flex sm:hidden flex-wrap items-center gap-1">
                    <span className="text-[11px] text-[#71717A]">Examples:</span>
                    {VOICEOVER_EXAMPLES.map((ex) => (
                      <button
                        key={ex.label}
                        type="button"
                        onClick={() => {
                          setVoiceoverText(ex.text);
                          setVisualStyle(ex.style);
                        }}
                        className="px-2 py-0.5 rounded-lg text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#EFEFEF] dark:hover:bg-[#2A2A2A] whitespace-nowrap"
                      >
                        {ex.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Generation Progress Indicator */}
                <AnimatePresence>
                  {producingVideo && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      className="rounded-xl border border-[#DCDCDC] dark:border-[#383838] bg-white dark:bg-[#242424] px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="w-4 h-4 animate-spin text-[#4F6BFF] shrink-0" />
                        <span className="text-xs font-medium text-[#0D0D0D] dark:text-white truncate">
                          Generating synced storyboard, voiceover &amp; canvas animation...
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-[#6B6B6B] dark:text-[#A1A1AA] whitespace-nowrap shrink-0">
                        {durationSec}s · {aspectRatio}
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>

                {statusNotice && !errorMsg && (
                  <div className="rounded-xl border border-[#D4DCFF] dark:border-[#2E3861] bg-[#F5F7FF] dark:bg-[#1A2038] px-3.5 py-2 text-xs text-[#2B46C8] dark:text-[#A5B8FF] flex items-center justify-between gap-3">
                    <span>{statusNotice}</span>
                    <button
                      type="button"
                      onClick={() => setStatusNotice(null)}
                      aria-label="Dismiss notice"
                      className="p-0.5 opacity-70 hover:opacity-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Bottom Action Row: Clean Spec Summary + Generate Video CTA */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA] min-w-0">
                    <Clapperboard className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      Remotion {motionDimension} · {visualStyle} · {aspectRatio} · {durationSec}s
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={producingVideo || draftingVoiceover}
                    className="min-h-[42px] ml-auto inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                  >
                    {producingVideo ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Wand2 className="w-4 h-4 shrink-0" />
                    )}
                    <span>{producingVideo ? 'Creating...' : 'Generate Video'}</span>
                  </button>
                </div>
              </form>

              {/* Compact Live Stage Card below Composer */}
              <div className="mt-6">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
                    Motion Stage Preview
                  </h2>
                  {storyboard && (
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#0D0D0D] dark:text-white transition-colors whitespace-nowrap"
                    >
                      <Clapperboard className="w-3.5 h-3.5" />
                      <span>Open Current Storyboard</span>
                    </button>
                  )}
                </div>

                <div className="rounded-2xl border border-[#EBEBEB] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-4 sm:p-5">
                  <div
                    className={`${previewStageAspectClass} rounded-xl border border-[#E5E5E8] dark:border-[#2C2C32] shadow-sm overflow-hidden flex flex-col justify-between p-5 sm:p-6 relative`}
                    style={{
                      backgroundColor: videoFootage ? '#090D16' : previewTheme.background,
                      color: videoFootage ? '#FFFFFF' : previewTheme.text,
                    }}
                  >
                    {videoFootage?.thumbnailDataUrl && (
                      <>
                        <img
                          src={videoFootage.thumbnailDataUrl}
                          alt="Uploaded footage preview"
                          className="absolute inset-0 w-full h-full object-cover"
                        />
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-black/45"
                        />
                      </>
                    )}

                    <div className="relative z-10 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums opacity-85">
                      <span>
                        {visualStyle} · {activeRatio} · {durationSec}s
                      </span>
                      <span>{videoFootage ? 'FOOTAGE + OVERLAY' : '30 FPS HD'}</span>
                    </div>

                    <div className="relative z-10 my-auto py-3 space-y-2.5">
                      {referenceImages.length > 0 && (
                        <div className="flex items-center gap-2">
                          {referenceImages.slice(0, 4).map((img) => (
                            <div
                              key={img.id}
                              className="w-11 h-11 rounded-lg overflow-hidden border border-white/25 shadow-sm shrink-0"
                            >
                              <img
                                src={img.dataUrl}
                                alt="Uploaded reference"
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ))}
                          {referenceImages.length > 4 && (
                            <span className="text-xs font-semibold opacity-80">
                              +{referenceImages.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                      <div
                        className="w-10 h-1 rounded-full"
                        style={{ backgroundColor: previewTheme.accent }}
                      />
                      <h3 className="font-display text-base sm:text-xl font-bold tracking-tight leading-snug line-clamp-2">
                        {voiceoverText.trim().slice(0, 72) ||
                          (videoFootage ? 'Broadcast Motion Overlays Ready' : 'Motion Video Preview Stage')}
                      </h3>
                      <p
                        className="text-xs leading-relaxed max-w-md"
                        style={{ color: videoFootage ? 'rgba(226,232,240,0.9)' : previewTheme.mutedText }}
                      >
                        {videoFootage
                          ? 'Footage loaded. AI choreographs synced lower-thirds, kinetic captions, and callouts directly over your clip.'
                          : 'Pick a visual style, attach an optional clip or reference images, write your script above, and generate MP4.'}
                      </p>
                    </div>

                    <div className="relative z-10 flex items-center justify-between text-[11px] opacity-75">
                      <span>
                        {videoFootage
                          ? `Clip: ${Math.round(videoFootage.durationSec)}s${
                              referenceImages.length > 0 ? ` · ${referenceImages.length} image(s)` : ''
                            }`
                          : referenceImages.length > 0
                          ? `${referenceImages.length} reference image${referenceImages.length > 1 ? 's' : ''} attached`
                          : 'Voiceover synced automatically'}
                      </span>
                      <span>MP4 Export</span>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ================================================================= */}
          {/* STEP 2: REMOTION LIVE STUDIO + REAL-TIME 2D/2.5D SCENE EDITOR     */}
          {/* ================================================================= */}
          {step === 2 && storyboard && (
            <div className="mt-4 space-y-4">
              {statusNotice && !errorMsg && (
                <div className="rounded-xl border border-[#D4DCFF] dark:border-[#2E3861] bg-[#F5F7FF] dark:bg-[#1A2038] px-3.5 py-2 text-xs text-[#2B46C8] dark:text-[#A5B8FF] flex items-center justify-between gap-3">
                  <span>{statusNotice}</span>
                  <button
                    type="button"
                    onClick={() => setStatusNotice(null)}
                    aria-label="Dismiss notice"
                    className="p-0.5 opacity-70 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Remotion Live Player + Transport + Top Action Strip Card */}
              <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-3.5 sm:p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white truncate">
                      {storyboard.videoTitle || 'Remotion Live Studio'}
                    </h2>
                    <p className="text-xs font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA]">
                      Remotion {storyboard.motionDimension || '2.5D'} · {storyboard.visualStyle} ·{' '}
                      {storyboard.aspectRatio} · {remotionTimeline.totalDurationSec.toFixed(1)}s ·{' '}
                      {storyboard.scenes.length} scenes
                      {voiceEngineBadge ? ` · ${voiceEngineBadge}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {videoFootage && (
                      <button
                        type="button"
                        onClick={() => setKeepFootageAudio((prev) => !prev)}
                        className="h-9 px-3 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#262626] dark:text-[#E5E5E5] inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {keepFootageAudio ? (
                          <Volume2 className="w-3.5 h-3.5 text-[#2E4CE6] dark:text-[#9CB2FF]" />
                        ) : (
                          <VolumeX className="w-3.5 h-3.5" />
                        )}
                        <span>{keepFootageAudio ? 'Clip Audio: On' : 'Clip Audio: Muted'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="h-9 px-3 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#262626] dark:text-[#E5E5E5] whitespace-nowrap"
                    >
                      Edit Script
                    </button>

                    <button
                      type="button"
                      disabled={exporting || revisingAnimation}
                      onClick={handleApproveAndRenderFinalMp4}
                      className="h-9 px-4 rounded-xl bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Approve &amp; Render MP4</span>
                    </button>
                  </div>
                </div>

                {/* Live @remotion/player HD Stage */}
                <div className="rounded-xl overflow-hidden bg-[#111216] border border-black/15 dark:border-white/10 p-3 sm:p-4">
                  <div
                    data-testid="remotion-live-stage"
                    className={`relative ${previewStageAspectClass} rounded-xl overflow-hidden bg-black border border-white/10 shadow-lg`}
                  >
                    <Player
                      ref={remotionPlayerRef}
                      component={RemotionMotionComposition}
                      inputProps={remotionInputProps}
                      durationInFrames={remotionTimeline.totalFrames}
                      compositionWidth={compositionDims.width}
                      compositionHeight={compositionDims.height}
                      fps={REMOTION_FPS}
                      loop
                      autoPlay
                      controls={false}
                      clickToPlay
                      style={{ width: '100%', height: '100%' }}
                    />
                  </div>
                </div>

                {/* Compact Remotion Transport Scrubber Bar */}
                <div className="flex items-center gap-2 sm:gap-2.5 pt-0.5">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    disabled={exporting}
                    aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                    className="w-9 h-9 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] flex items-center justify-center shrink-0 hover:opacity-90 disabled:opacity-50"
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={handleRestart}
                    disabled={exporting}
                    aria-label="Restart preview"
                    className="w-9 h-9 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] text-[#0D0D0D] dark:text-white flex items-center justify-center shrink-0 hover:bg-[#F3F3F3] dark:hover:bg-[#303030] disabled:opacity-50"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  {hasAnyPreviewAudio ? (
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      disabled={exporting}
                      aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                      className="w-9 h-9 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] text-[#0D0D0D] dark:text-white flex items-center justify-center shrink-0 hover:bg-[#F3F3F3] dark:hover:bg-[#303030] disabled:opacity-50"
                    >
                      {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBrowserVoicePreview((prev) => !prev)}
                      disabled={exporting}
                      title="Toggle live browser voiceover read-aloud during preview"
                      className={`h-9 px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap ${
                        browserVoicePreview
                          ? 'border-[#0D0D0D] dark:border-white bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                          : 'border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#303030]'
                      }`}
                    >
                      {browserVoicePreview ? (
                        <Volume2 className="w-3.5 h-3.5" />
                      ) : (
                        <Mic className="w-3.5 h-3.5" />
                      )}
                      <span className="hidden sm:inline">
                        {browserVoicePreview ? 'Voice: On' : 'Read Aloud'}
                      </span>
                    </button>
                  )}

                  <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <input
                      type="range"
                      aria-label="Video timeline scrubber"
                      min={0}
                      max={Math.max(1, totalDuration)}
                      step={0.05}
                      value={Math.min(currentTime, totalDuration)}
                      disabled={exporting}
                      onChange={(e) => handleSeek(Number(e.target.value))}
                      className="w-full accent-[#0D0D0D] dark:accent-white cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA]">
                      <span>
                        {formatTimeSec(currentTime)} / {formatTimeSec(totalDuration)}
                      </span>
                      <span className="truncate ml-2">
                        Scene {activeSceneIndex + 1} / {storyboard.scenes.length}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Quick Scene Timeline Jump Strip */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {sceneBoundaries.map((b, idx) => {
                    const isCurrent = idx === activeSceneIndex;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => handleSeek(b.start + 0.04)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors border tabular-nums ${
                          isCurrent
                            ? 'border-[#0D0D0D] dark:border-white bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                            : 'border-[#E0E0E0] dark:border-[#343434] bg-white dark:bg-[#242424] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                        }`}
                      >
                        {String(idx + 1).padStart(2, '0')} · {b.duration.toFixed(1)}s
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Instant Live Engine Controls (2D/2.5D, Depth, Captions, Palette) + AI Revision */}
              <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center p-0.5 rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626]">
                      {(['2.5D', '2D'] as const).map((mode) => {
                        const active = (storyboard.motionDimension || '2.5D') === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() =>
                              handleStoryboardSettingChange({
                                motionDimension: mode,
                                depthIntensity: mode === '2.5D' ? storyboard.depthIntensity || 0.85 : 0,
                              })
                            }
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                                : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                            }`}
                          >
                            {mode}
                          </button>
                        );
                      })}
                    </div>

                    {(storyboard.motionDimension || '2.5D') === '2.5D' && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA]">
                        <span>Depth</span>
                        <input
                          type="range"
                          min={20}
                          max={100}
                          step={5}
                          value={Math.round((storyboard.depthIntensity ?? 0.85) * 100)}
                          onChange={(e) =>
                            handleStoryboardSettingChange({
                              depthIntensity: Number(e.target.value) / 100,
                            })
                          }
                          className="w-20 accent-[#0D0D0D] dark:accent-white cursor-pointer"
                        />
                        <span className="font-mono tabular-nums w-8">
                          {Math.round((storyboard.depthIntensity ?? 0.85) * 100)}%
                        </span>
                      </label>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        handleStoryboardSettingChange({
                          showCaptions: storyboard.showCaptions === false ? true : false,
                        })
                      }
                      className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        storyboard.showCaptions !== false
                          ? 'border-[#0D0D0D] dark:border-white bg-white dark:bg-[#262626] text-[#0D0D0D] dark:text-white'
                          : 'border-[#DCDCDC] dark:border-[#3A3A3A] bg-transparent text-[#6B6B6B] dark:text-[#A1A1AA]'
                      }`}
                    >
                      <Subtitles className="w-3 h-3" />
                      <span>Captions: {storyboard.showCaptions !== false ? 'On' : 'Off'}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-3">
                    {(
                      [
                        { key: 'background', label: 'BG' },
                        { key: 'primary', label: 'Primary' },
                        { key: 'accent', label: 'Accent' },
                      ] as const
                    ).map((swatch) => (
                      <label
                        key={swatch.key}
                        className="inline-flex items-center gap-1.5 text-[11px] text-[#5C5C5C] dark:text-[#A1A1AA] cursor-pointer"
                      >
                        <span>{swatch.label}</span>
                        <input
                          type="color"
                          value={storyboard.colorTheme[swatch.key]}
                          onChange={(e) => handleThemeColorChange(swatch.key, e.target.value)}
                          className="w-5 h-5 rounded cursor-pointer border border-black/15 bg-transparent p-0"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    id="motion-storyboard-revision-input"
                    type="text"
                    value={storyboardRevisionPrompt}
                    onChange={(e) => setStoryboardRevisionPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !revisingAnimation) {
                        e.preventDefault();
                        void handleReviseStoryboardAndAnimation();
                      }
                    }}
                    placeholder="Ask AI to revise style, colors, camera, or pacing (e.g. Make Scene 2 a timeline, warmer neon palette)..."
                    className="flex-1 min-w-0 h-10 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3.5 text-[16px] sm:text-xs text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-[#8E8E93] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
                  />
                  <button
                    type="button"
                    disabled={revisingAnimation || !storyboardRevisionPrompt.trim()}
                    onClick={() => void handleReviseStoryboardAndAnimation()}
                    className="h-10 px-4 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-semibold text-[#0D0D0D] dark:text-white inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-45 whitespace-nowrap"
                  >
                    {revisingAnimation ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>AI Revise</span>
                  </button>
                </div>
              </div>

              {/* Compact 2-Column Real-Time Remotion Scene Editors Grid */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h3 className="font-display text-sm font-semibold text-[#0D0D0D] dark:text-white">
                    Scenes ({storyboard.scenes.length}) · Edits update live
                  </h3>
                  {storyboard.scenes.length < 20 && (
                    <button
                      type="button"
                      onClick={handleAddScene}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#0D0D0D] dark:text-white whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Scene</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {storyboard.scenes.map((scene, idx) => {
                    const bound = sceneBoundaries[idx];
                    const isCurrent = idx === activeSceneIndex;
                    return (
                      <div
                        key={scene.id}
                        className={`rounded-2xl border p-3.5 space-y-2.5 transition-colors ${
                          isCurrent
                            ? 'border-[#0D0D0D] dark:border-white bg-[#FAFAFA] dark:bg-[#222226]'
                            : 'border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#1B1B1B]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => bound && handleSeek(bound.start + 0.04)}
                            className="text-xs font-semibold text-[#0D0D0D] dark:text-white hover:underline inline-flex items-center gap-1.5 tabular-nums"
                          >
                            <span>Scene {String(idx + 1).padStart(2, '0')}</span>
                            {bound && (
                              <span className="font-mono text-[10.5px] font-normal text-[#71717A]">
                                {formatTimeSec(bound.start)} – {formatTimeSec(bound.end)}
                              </span>
                            )}
                          </button>

                          <div className="flex items-center gap-2">
                            {scene.audioDataUrl && (
                              <span className="text-[10.5px] font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                                <Volume2 className="w-3 h-3" />
                              </span>
                            )}
                            <label className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA]">
                              <input
                                type="number"
                                min={1.5}
                                max={30}
                                step={0.5}
                                aria-label={`Scene ${idx + 1} duration seconds`}
                                value={scene.durationSec}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  if (Number.isFinite(val) && val >= 1.5 && val <= 30) {
                                    updateStoryboardScene(scene.id, { durationSec: val });
                                  }
                                }}
                                className="w-12 rounded-md border border-[#DCDCDC] dark:border-[#3A3A3A] bg-transparent px-1.5 py-0.5 text-[11px] text-[#0D0D0D] dark:text-white text-right"
                              />
                              <span>s</span>
                            </label>
                            <input
                              type="color"
                              aria-label={`Scene ${idx + 1} accent color`}
                              value={scene.accentColor}
                              onChange={(e) =>
                                updateStoryboardScene(scene.id, { accentColor: e.target.value })
                              }
                              className="w-5 h-5 rounded cursor-pointer border border-black/15 bg-transparent p-0"
                            />
                            {storyboard.scenes.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteScene(scene.id)}
                                aria-label={`Delete scene ${idx + 1}`}
                                className="p-1 text-[#71717A] hover:text-red-500 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <input
                          type="text"
                          value={scene.title}
                          onChange={(e) =>
                            updateStoryboardScene(scene.id, { title: e.target.value })
                          }
                          placeholder="On-screen headline"
                          className="w-full rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-2.5 py-1.5 text-[13px] font-semibold text-[#0D0D0D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
                        />

                        <textarea
                          rows={2}
                          value={scene.subtitle}
                          onChange={(e) =>
                            updateStoryboardScene(scene.id, { subtitle: e.target.value })
                          }
                          placeholder="On-screen subtitle"
                          className="w-full rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-2.5 py-1.5 text-xs text-[#3F3F46] dark:text-[#D4D4D8] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white resize-none"
                        />

                        <div className="grid grid-cols-3 gap-1.5">
                          <select
                            aria-label={`Scene ${idx + 1} layout`}
                            value={scene.layoutStyle}
                            onChange={(e) =>
                              updateStoryboardScene(scene.id, {
                                layoutStyle: e.target.value as MotionSceneLayout,
                              })
                            }
                            className="rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-2 py-1 text-[11px] text-[#0D0D0D] dark:text-[#E5E5E5] focus:outline-none"
                          >
                            {MOTION_LAYOUT_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label={`Scene ${idx + 1} camera motion`}
                            value={scene.cameraMotion || 'orbit-tilt'}
                            onChange={(e) =>
                              updateStoryboardScene(scene.id, {
                                cameraMotion: e.target.value as MotionCameraStyle,
                              })
                            }
                            className="rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-2 py-1 text-[11px] text-[#0D0D0D] dark:text-[#E5E5E5] focus:outline-none"
                          >
                            {MOTION_CAMERA_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          <select
                            aria-label={`Scene ${idx + 1} transition`}
                            value={scene.transitionStyle || 'zoom-blur'}
                            onChange={(e) =>
                              updateStoryboardScene(scene.id, {
                                transitionStyle: e.target.value as MotionTransitionStyle,
                              })
                            }
                            className="rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-2 py-1 text-[11px] text-[#0D0D0D] dark:text-[#E5E5E5] focus:outline-none"
                          >
                            {MOTION_TRANSITION_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_105px] gap-2">
                          <input
                            type="text"
                            value={scene.voiceoverText || ''}
                            onChange={(e) =>
                              updateStoryboardScene(scene.id, { voiceoverText: e.target.value })
                            }
                            placeholder="Voiceover / kinetic caption line"
                            className="w-full rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-transparent px-2.5 py-1.5 text-[11.5px] text-[#5C5C5C] dark:text-[#A1A1AA] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                          />
                          <input
                            type="text"
                            value={scene.metricHighlight || ''}
                            onChange={(e) =>
                              updateStoryboardScene(scene.id, {
                                metricHighlight: e.target.value.trim() ? e.target.value : undefined,
                              })
                            }
                            placeholder="Stat (e.g. 3x)"
                            className="w-full rounded-lg border border-[#DCDCDC] dark:border-[#3A3A3A] bg-transparent px-2.5 py-1.5 text-[11.5px] font-mono text-[#5C5C5C] dark:text-[#A1A1AA] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* STEP 3: FINAL RENDERED MP4 PLAYER & COMPACT EXPORT ACTIONS        */}
          {/* ================================================================= */}
          {step === 3 && storyboard && (
            <div className="mt-4 space-y-4">
              {statusNotice && !errorMsg && (
                <div className="rounded-xl border border-[#D4DCFF] dark:border-[#2E3861] bg-[#F5F7FF] dark:bg-[#1A2038] px-3.5 py-2 text-xs text-[#2B46C8] dark:text-[#A5B8FF] flex items-center justify-between gap-3">
                  <span>{statusNotice}</span>
                  <button
                    type="button"
                    onClick={() => setStatusNotice(null)}
                    aria-label="Dismiss notice"
                    className="p-0.5 opacity-70 hover:opacity-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
                      {exporting ? 'Rendering Final Video...' : 'Final Video Ready'}
                    </h2>
                    <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                      {exporting
                        ? 'Combining canvas animation and audio track into your downloadable video...'
                        : `${storyboard.videoTitle} · ${storyboard.aspectRatio} · ${storyboard.totalDurationSec.toFixed(1)}s`}
                    </p>
                  </div>
                </div>

                {exporting ? (
                  <div className="space-y-3">
                    {playerSrcDoc && (
                      <div className="rounded-xl overflow-hidden bg-[#111216] border border-black/15 dark:border-white/10 p-2.5 sm:p-3">
                        <div className={`${previewStageAspectClass} rounded-lg overflow-hidden bg-black border border-white/10`}>
                          <iframe
                            ref={iframeRef}
                            title="AI Motion Video MP4 Exporter"
                            srcDoc={playerSrcDoc}
                            sandbox="allow-scripts"
                            className="w-full h-full border-0 block pointer-events-none"
                          />
                        </div>
                      </div>
                    )}
                    <div className="rounded-xl border border-[#DCDCDC] dark:border-[#383838] bg-white dark:bg-[#242424] p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <span className="inline-flex items-center gap-2 text-xs font-medium text-[#0D0D0D] dark:text-white">
                          <Loader2 className="w-4 h-4 animate-spin text-[#4F6BFF]" />
                          <span>Encoding {storyboard.aspectRatio} {storyboard.motionDimension || '2.5D'} video...</span>
                        </span>
                        <span className="text-xs font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA]">
                          {exportProgress}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#ECECEC] dark:bg-[#333333] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#4F6BFF] transition-all duration-150"
                          style={{ width: `${exportProgress}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Live render preview active — encoding your {storyboard.totalDurationSec.toFixed(0)}s video into downloadable MP4/WebM.
                      </p>
                    </div>
                  </div>
                ) : finalVideo ? (
                  <>
                    <div className="rounded-xl overflow-hidden bg-black border border-black/15 dark:border-white/10 p-2 sm:p-3">
                      <div className={`${previewStageAspectClass} rounded-lg overflow-hidden bg-black flex items-center justify-center`}>
                        <video
                          key={finalVideo.url}
                          src={finalVideo.url}
                          controls
                          playsInline
                          className="w-full h-full object-contain bg-black"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#262626] p-3 text-xs">
                      <div>
                        <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">Format</p>
                        <p className="font-semibold text-[#0D0D0D] dark:text-white uppercase mt-0.5">
                          {finalVideo.extension}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">File Size</p>
                        <p className="font-semibold font-mono tabular-nums text-[#0D0D0D] dark:text-white mt-0.5">
                          {formatBytes(finalVideo.sizeBytes)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">Audio Track</p>
                        <p className="font-semibold text-[#0D0D0D] dark:text-white mt-0.5">
                          {finalVideo.hasAudio ? 'Voiceover Included' : 'Visual Only'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">Duration</p>
                        <p className="font-semibold font-mono tabular-nums text-[#0D0D0D] dark:text-white mt-0.5">
                          {storyboard.totalDurationSec.toFixed(1)}s
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setStep(2)}
                          className="h-10 px-3.5 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#0D0D0D] dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <span>Edit Storyboard</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleApproveAndRenderFinalMp4}
                          className="h-10 px-3.5 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#0D0D0D] dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Re-render</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleStartNewVideo}
                          className="h-10 px-3.5 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>New Video</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleDownloadFinalVideo}
                        className="min-h-[42px] ml-auto px-5 py-2 rounded-xl bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Download className="w-4 h-4" />
                        <span>Download {finalVideo.extension.toUpperCase()}</span>
                      </button>
                    </div>
                  </>
                ) : null}

                {/* Collapsible Generated Animation Code Inspector */}
                {renderCode && (
                  <div className="border border-[#E5E5E5] dark:border-[#323232] rounded-xl overflow-hidden bg-white dark:bg-[#262626]">
                    <button
                      type="button"
                      onClick={() => setShowCodeDrawer((prev) => !prev)}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-[#3F3F46] dark:text-[#D4D4D8] hover:bg-[#F4F4F5] dark:hover:bg-[#303034]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Code2 className="w-3.5 h-3.5" />
                        <span>Animation Code</span>
                      </span>
                      {showCodeDrawer ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                    {showCodeDrawer && (
                      <div className="border-t border-[#EBEBEB] dark:border-[#2C2C30] bg-[#111216] text-[#E4E4E7] p-3">
                        <div className="flex justify-end mb-2">
                          <button
                            type="button"
                            onClick={handleCopyCode}
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#A1A1AA] hover:text-white"
                          >
                            {copiedCode ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy JS</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="text-[11px] font-mono leading-relaxed overflow-x-auto max-h-56 whitespace-pre-wrap">
                          {renderCode}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
