import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Camera,
  Check,
  Clapperboard,
  Clock,
  Copy,
  Download,
  Film,
  Gauge,
  Layers,
  Loader2,
  Maximize2,
  Palette,
  Ratio,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type { AIModelRecord, MediaGalleryItem, UserProfile } from '../../shared/types';
import type { UserQuotaStatus } from '../../shared/quotaPolicy';
import { api } from '../lib/api';
import { auth } from '../lib/firebase';
import {
  deleteFirestoreVideoRecord,
  saveFirestoreUsageLog,
  saveFirestoreVideoRecord,
} from '../lib/firestoreSync';
import { modalBackdropVariants, modalDialogVariants } from '../lib/motionConfig';
import {
  VIDEO_CAMERA_PRESETS,
  VIDEO_MOTION_LEVELS,
  VIDEO_STYLE_PRESETS,
  composeVideoPrompt,
  formatElapsedTimer,
  getVideoRenderStage,
  normalizeVideoDurationForFrames,
  type VideoDuration,
  type VideoMotionIntensity,
} from '../lib/videoStudioUtils';
import { CustomSelectDropdown, type CustomSelectOption } from './CustomSelectDropdown';
import { ModelSelectorDropdown } from './ModelSelectorDropdown';

export interface PendingVideoStartFrame {
  id: number;
  name: string;
  dataBase64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  previewUrl: string;
  prompt?: string;
}

interface VideoStudioProps {
  user: UserProfile | null;
  models: AIModelRecord[];
  onCreditsUpdated: (newBalance: number, quotaStatus?: UserQuotaStatus) => void;
  onOpenUpgrade: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
  pendingStartFrame?: PendingVideoStartFrame | null;
  onPendingStartFrameConsumed?: () => void;
}

interface GeneratedVideoItem {
  id: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
  resolution: string;
  modelId: string;
  modelName: string;
  videoDataUrl: string;
  interactionId: string;
  creditsUsed: number;
  createdAt: string;
}

interface FrameImageState {
  name: string;
  dataBase64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  previewUrl: string;
}

const ASPECT_RATIOS = [
  { id: '16:9', label: '16:9 Landscape' },
  { id: '9:16', label: '9:16 Vertical' },
] as const;

const DURATIONS: readonly VideoDuration[] = ['5s', '8s', '10s', '15s'] as const;
const RESOLUTIONS = ['360p', '720p', '1080p'] as const;

function mapGalleryItemToVideo(item: MediaGalleryItem): GeneratedVideoItem {
  return {
    id: item.id,
    prompt: item.prompt,
    aspectRatio: item.aspectRatio === '9:16' ? '9:16' : '16:9',
    duration: item.duration || '5s',
    resolution: item.resolution || '720p',
    modelId: item.modelId,
    modelName: item.modelName,
    videoDataUrl: item.mediaDataUrl,
    interactionId: item.interactionId || '',
    creditsUsed: item.creditsUsed,
    createdAt: item.createdAt,
  };
}

export function VideoStudio({
  user,
  models,
  onCreditsUpdated,
  onOpenUpgrade,
  onOpenAuth,
  pendingStartFrame = null,
  onPendingStartFrameConsumed,
}: VideoStudioProps) {
  const videoModels = useMemo(
    () =>
      models
        .filter((m) => m.capabilities.includes('video'))
        .sort((a, b) => {
          if (a.minPlanTier !== b.minPlanTier) return a.minPlanTier - b.minPlanTier;
          if (a.creditCostBase !== b.creditCostBase) return a.creditCostBase - b.creditCostBase;
          return a.displayName.localeCompare(b.displayName);
        }),
    [models]
  );
  const [selectedModelId, setSelectedModelId] = useState(videoModels[0]?.id || '');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState<VideoDuration>('5s');
  const [resolution, setResolution] = useState<(typeof RESOLUTIONS)[number]>('720p');
  const [stylePreset, setStylePreset] = useState<string | null>(null);
  const [cameraPreset, setCameraPreset] = useState<string | null>(null);
  const [motionIntensity, setMotionIntensity] = useState<VideoMotionIntensity>('normal');

  const [referenceImage, setReferenceImage] = useState<FrameImageState | null>(null);
  const [endFrameImage, setEndFrameImage] = useState<FrameImageState | null>(null);
  const [extendingClip, setExtendingClip] = useState<GeneratedVideoItem | null>(null);

  const [loading, setLoading] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [gallery, setGallery] = useState<GeneratedVideoItem[]>([]);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [fullscreenItem, setFullscreenItem] = useState<GeneratedVideoItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const startFileInputRef = useRef<HTMLInputElement | null>(null);
  const endFileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const activeModel = useMemo(
    () => videoModels.find((m) => m.id === selectedModelId) || videoModels[0] || null,
    [videoModels, selectedModelId]
  );
  const hasStartFrame = Boolean(referenceImage);
  const hasEndFrame = Boolean(endFrameImage);
  const hasBothFrames = hasStartFrame && hasEndFrame;

  useEffect(() => {
    if (videoModels.length > 0 && !videoModels.some((m) => m.id === selectedModelId)) {
      setSelectedModelId(videoModels[0].id);
    }
  }, [videoModels, selectedModelId]);

  useEffect(() => {
    if (!pendingStartFrame) return;
    setReferenceImage({
      name: pendingStartFrame.name,
      dataBase64: pendingStartFrame.dataBase64,
      mimeType: pendingStartFrame.mimeType,
      previewUrl: pendingStartFrame.previewUrl,
    });
    if (!prompt.trim() && pendingStartFrame.prompt) {
      setPrompt(pendingStartFrame.prompt);
    }
    setStatusNotice('Loaded image from Media Studio as your Start Frame.');
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    onPendingStartFrameConsumed?.();
  }, [pendingStartFrame, prompt, onPendingStartFrameConsumed]);

  // Clamp 15s -> 10s when both start & end frames are selected
  useEffect(() => {
    const normalized = normalizeVideoDurationForFrames(duration, hasStartFrame, hasEndFrame);
    if (normalized.clamped) {
      setDuration(normalized.duration);
    }
  }, [duration, hasStartFrame, hasEndFrame]);

  // Load persistent video gallery when user logs in
  useEffect(() => {
    if (!user?.id) {
      setGallery([]);
      return;
    }
    let active = true;
    setLoadingGallery(true);
    api
      .getMediaGallery('video')
      .then((res) => {
        if (active) {
          setGallery(res.items.map(mapGalleryItemToVideo));
        }
      })
      .catch(() => {
        // Keep silent if offline or warming up
      })
      .finally(() => {
        if (active) setLoadingGallery(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  // Elapsed timer during active video render
  useEffect(() => {
    if (!loading) {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  // Close fullscreen modal on Escape
  useEffect(() => {
    if (!fullscreenItem) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setFullscreenItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenItem]);

  // Abort any in-flight generation on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const compressFrameIfNeeded = async (
    dataUrl: string,
    mimeType: 'image/png' | 'image/jpeg' | 'image/webp',
    originalBytes: number
  ): Promise<{ dataUrl: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' }> => {
    if (originalBytes <= 1.5 * 1024 * 1024 || typeof document === 'undefined') {
      return { dataUrl, mimeType };
    }
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = dataUrl;
      });
      const maxDim = 1920;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { dataUrl, mimeType };
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime: 'image/jpeg' | 'image/webp' = mimeType === 'image/webp' ? 'image/webp' : 'image/jpeg';
      const compressed = canvas.toDataURL(outMime, 0.88);
      if (compressed.length < dataUrl.length) {
        return { dataUrl: compressed, mimeType: outMime };
      }
    } catch {
      // Fallback to original dataUrl if canvas compression is unavailable
    }
    return { dataUrl, mimeType };
  };

  const readFrameFile = async (file: File): Promise<FrameImageState | null> => {
    const allowed: Array<'image/png' | 'image/jpeg' | 'image/webp'> = [
      'image/png',
      'image/jpeg',
      'image/webp',
    ];
    if (!allowed.includes(file.type as 'image/png' | 'image/jpeg' | 'image/webp')) {
      setError('Upload a PNG, JPEG, or WebP frame image.');
      return null;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('Frame image must be 8 MB or smaller.');
      return null;
    }
    const rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read frame image.'));
      reader.readAsDataURL(file);
    });
    const optimized = await compressFrameIfNeeded(
      rawDataUrl,
      file.type as 'image/png' | 'image/jpeg' | 'image/webp',
      file.size
    );
    const base64 = optimized.dataUrl.includes(',')
      ? optimized.dataUrl.split(',')[1]
      : optimized.dataUrl;
    return {
      name: file.name,
      dataBase64: base64,
      mimeType: optimized.mimeType,
      previewUrl: optimized.dataUrl,
    };
  };

  const handleFramePick =
    (slot: 'start' | 'end') => async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setError(null);
      try {
        const frame = await readFrameFile(file);
        if (!frame) return;
        if (slot === 'start') {
          setReferenceImage(frame);
        } else {
          setEndFrameImage(frame);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to read image.');
      }
    };

  const handleEnhancePrompt = async () => {
    if (!prompt.trim() || enhancing || loading) return;
    if (!user) {
      onOpenAuth('register', 'Sign up for free or log in to use AI Prompt Enhancer in Video Studio.');
      return;
    }
    setError(null);
    setStatusNotice(null);
    setEnhancing(true);
    try {
      const activeStyle = VIDEO_STYLE_PRESETS.find((s) => s.id === stylePreset)?.label;
      const activeCamera = VIDEO_CAMERA_PRESETS.find((c) => c.id === cameraPreset)?.label;
      const res = await api.enhanceVideoPrompt({
        prompt: prompt.trim(),
        style: activeStyle,
        camera: activeCamera,
        motionIntensity,
        aspectRatio,
      });
      setPrompt(res.enhancedPrompt);
      setStatusNotice('Prompt enhanced with cinematic lighting, camera motion & atmosphere.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not enhance prompt right now.');
    } finally {
      setEnhancing(false);
    }
  };

  const handleCancelGeneration = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
    setStatusNotice('Video rendering canceled.');
  };

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;
    if (!user) {
      onOpenAuth('register', 'Sign up for free or log in to generate videos in Video Studio.');
      return;
    }
    if (!activeModel) return;

    setError(null);
    setStatusNotice(null);
    setLoading(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const finalPrompt = composeVideoPrompt({
      basePrompt: prompt.trim(),
      styleId: stylePreset,
      cameraId: cameraPreset,
      motionIntensity,
      negativePrompt,
      hasStartFrame: Boolean(referenceImage),
      hasEndFrame: Boolean(endFrameImage),
    });
    const normalizedDuration = normalizeVideoDurationForFrames(
      duration,
      Boolean(referenceImage),
      Boolean(endFrameImage)
    ).duration;

    try {
      const res = await api.generateVideo(
        {
          prompt: finalPrompt,
          modelId: activeModel.id,
          aspectRatio,
          duration: normalizedDuration,
          resolution,
          referenceImage: referenceImage
            ? { dataBase64: referenceImage.dataBase64, mimeType: referenceImage.mimeType }
            : undefined,
          endFrameImage: endFrameImage
            ? { dataBase64: endFrameImage.dataBase64, mimeType: endFrameImage.mimeType }
            : undefined,
          previousInteractionId: extendingClip?.interactionId || undefined,
          idempotencyKey: 'vid-' + crypto.randomUUID(),
        },
        { signal: controller.signal }
      );

      const itemId = res.id || 'vid-' + crypto.randomUUID();
      const createdItem: GeneratedVideoItem = {
        id: itemId,
        prompt: finalPrompt,
        aspectRatio,
        duration: res.duration || normalizedDuration,
        resolution,
        modelId: activeModel.id,
        modelName: res.modelName || activeModel.displayName,
        videoDataUrl: res.videoDataUrl,
        interactionId: res.interactionId,
        creditsUsed: res.creditsUsed,
        createdAt: res.createdAt || new Date().toISOString(),
      };

      setGallery((prev) => [createdItem, ...prev]);

      if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
        void saveFirestoreVideoRecord(auth.currentUser.uid, {
          id: itemId,
          prompt: finalPrompt,
          modelId: activeModel.id,
          aspectRatio,
          duration: createdItem.duration,
          resolution,
          interactionId: res.interactionId,
          creditsUsed: res.creditsUsed,
        }).catch(() => {});
        void saveFirestoreUsageLog(auth.currentUser.uid, {
          id: res.usageLogId || `usg-${itemId}`,
          modelId: activeModel.id,
          providerSlug: res.providerSlug,
          mode: 'video',
          inputTokens: res.inputTokens || Math.max(1, Math.ceil(finalPrompt.length / 4)),
          outputTokens: 0,
          creditsCharged: res.creditsUsed,
          estimatedCostUsd: res.estimatedCostUsd,
          latencyMs: res.latencyMs,
          status: 'success',
        }).catch(() => {});
      }

      onCreditsUpdated(res.creditsBalance, res.quotaStatus);
      setExtendingClip(null);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        setStatusNotice('Video rendering canceled.');
      } else {
        setError(err instanceof Error ? err.message : 'Video generation failed.');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoading(false);
    }
  };

  const handleCopyPrompt = async (item: GeneratedVideoItem) => {
    try {
      await navigator.clipboard.writeText(item.prompt);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === item.id ? null : curr)), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleRemix = (item: GeneratedVideoItem) => {
    setPrompt(item.prompt);
    setAspectRatio(item.aspectRatio);
    if (DURATIONS.includes(item.duration as VideoDuration)) {
      setDuration(item.duration as VideoDuration);
    }
    if ((RESOLUTIONS as readonly string[]).includes(item.resolution)) {
      setResolution(item.resolution as (typeof RESOLUTIONS)[number]);
    }
    if (videoModels.some((m) => m.id === item.modelId)) {
      setSelectedModelId(item.modelId);
    }
    setExtendingClip(null);
    setStatusNotice('Loaded clip settings into composer for remixing.');
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleShare = async (item: GeneratedVideoItem) => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: 'SostaAI Video',
          text: item.prompt,
        });
      } else {
        await navigator.clipboard.writeText(item.prompt);
      }
      setSharedId(item.id);
      window.setTimeout(() => setSharedId((curr) => (curr === item.id ? null : curr)), 1800);
    } catch {
      // User dismissed share sheet
    }
  };

  const handleDelete = async (item: GeneratedVideoItem) => {
    setDeletingId(item.id);
    try {
      await api.deleteMediaGalleryItem(item.id);
      setGallery((prev) => prev.filter((g) => g.id !== item.id));
      if (fullscreenItem?.id === item.id) {
        setFullscreenItem(null);
      }
      if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
        void deleteFirestoreVideoRecord(auth.currentUser.uid, item.id).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete video.');
    } finally {
      setDeletingId(null);
    }
  };

  const renderStage = getVideoRenderStage(elapsedSeconds, Boolean(extendingClip));

  const aspectRatioOptions = useMemo<CustomSelectOption[]>(
    () =>
      ASPECT_RATIOS.map((ratio) => ({
        value: ratio.id,
        label: ratio.label,
        triggerLabel: ratio.id,
        description: ratio.id === '16:9' ? 'Widescreen YouTube & Web' : 'Reels, TikTok & Shorts',
      })),
    []
  );

  const durationOptions = useMemo<CustomSelectOption[]>(
    () =>
      DURATIONS.map((d) => {
        const disabledForDualFrames = hasBothFrames && d === '15s';
        return {
          value: d,
          label: `${d} seconds`,
          triggerLabel: d,
          description: disabledForDualFrames
            ? 'Start + End frames max 10s'
            : d === '5s'
            ? 'Quick scene clip'
            : d === '8s'
            ? 'Balanced shot'
            : d === '10s'
            ? 'Extended motion'
            : 'Full cinematic take',
          disabled: disabledForDualFrames,
        };
      }),
    [hasBothFrames]
  );

  const resolutionOptions = useMemo<CustomSelectOption[]>(
    () =>
      RESOLUTIONS.map((r) => ({
        value: r,
        label: r,
        triggerLabel: r,
        description:
          r === '360p' ? 'Fast preview draft' : r === '720p' ? 'Balanced HD' : 'Crisp Full HD',
      })),
    []
  );

  const motionPaceOptions = useMemo<CustomSelectOption[]>(
    () =>
      VIDEO_MOTION_LEVELS.map((level) => ({
        value: level.id,
        label: level.label,
        triggerLabel: level.label,
        description: level.promptFragment,
      })),
    []
  );

  const visualStyleOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: '', label: 'Default', triggerLabel: 'Default', description: 'Follow prompt style' },
      ...VIDEO_STYLE_PRESETS.map((preset) => ({
        value: preset.id,
        label: preset.label,
        triggerLabel: preset.label,
        description: preset.promptFragment,
      })),
    ],
    []
  );

  const cameraMotionOptions = useMemo<CustomSelectOption[]>(
    () => [
      { value: '', label: 'Auto', triggerLabel: 'Auto', description: 'Let AI choose camera work' },
      ...VIDEO_CAMERA_PRESETS.map((preset) => ({
        value: preset.id,
        label: preset.label,
        triggerLabel: preset.label,
        description: preset.promptFragment,
      })),
    ],
    []
  );

  return (
    <div
      ref={scrollContainerRef}
      className="h-full min-h-0 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain [-webkit-overflow-scrolling:touch] px-3.5 sm:px-6 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:py-6 bg-white dark:bg-[#212121]"
    >
      <div className="max-w-4xl mx-auto min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-3.5 sm:pb-4 border-b border-[#EBEBEB] dark:border-[#2E2E2E]">
          <div>
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#0D0D0D] dark:text-white">
              Video Generation Studio
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
              Direct cinematic clips with style, camera motion, AI prompt enhance &amp; keyframe transitions.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-[#5C5C5C] dark:text-[#A1A1AA] whitespace-nowrap shrink-0">
            {user
              ? user.quotaStatus
                ? user.quotaStatus.monthlyVideosLimit > 0
                  ? `Videos: ${user.quotaStatus.monthlyVideosRemaining}/${user.quotaStatus.monthlyVideosLimit} mo · ${user.quotaStatus.weeklyVideosRemaining}/${user.quotaStatus.weeklyVideosLimit} wk`
                  : 'Upgrade for Video Studio'
                : `${user.planName} Plan`
              : 'Sign in to generate'}
          </div>
        </div>

        <form
          onSubmit={handleGenerate}
          className="mt-4 rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-3.5 sm:p-4 space-y-3.5"
        >
          {extendingClip && (
            <div className="rounded-xl border border-[#D4D4D8] dark:border-[#3F3F46] bg-white dark:bg-[#262626] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 shrink-0 text-[#4F6BFF]" />
                <span className="truncate text-[#262626] dark:text-[#E5E5E5]">
                  Continuing clip: <strong>{extendingClip.prompt}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setExtendingClip(null)}
                aria-label="Cancel video continuation"
                className="p-1 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Compact All-Dropdown Controls Grid: 2 rows on desktop, 4 tight pairs on mobile */}
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 sm:gap-2.5">
            <div className="col-span-2 sm:col-span-6">
              <span className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1">
                Video Model
              </span>
              <ModelSelectorDropdown
                models={videoModels}
                selectedModelId={activeModel?.id || ''}
                onSelectModel={setSelectedModelId}
                onLockedModelSelect={(lockedModel) => {
                  if (!user) {
                    onOpenAuth(
                      'login',
                      `Log in or upgrade your plan to unlock ${lockedModel.displayName}.`
                    );
                  } else {
                    onOpenUpgrade();
                  }
                }}
                isGuest={!user}
                variant="field"
                label="Select Video Model"
                emptyText="No video models active"
              />
            </div>

            <div className="col-span-1 sm:col-span-2">
              <label
                htmlFor="vid-ratio-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Aspect Ratio
              </label>
              <CustomSelectDropdown
                id="vid-ratio-select"
                variant="studio"
                value={aspectRatio}
                options={aspectRatioOptions}
                onChange={(val) => setAspectRatio(val as '16:9' | '9:16')}
                ariaLabel="Video aspect ratio"
                leadingIcon={<Ratio className="w-3.5 h-3.5" />}
                minMenuWidth={200}
              />
            </div>

            <div className="col-span-1 sm:col-span-2">
              <label
                htmlFor="vid-duration-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Duration
              </label>
              <CustomSelectDropdown
                id="vid-duration-select"
                variant="studio"
                value={duration}
                options={durationOptions}
                onChange={(val) => setDuration(val as VideoDuration)}
                ariaLabel="Video duration"
                leadingIcon={<Clock className="w-3.5 h-3.5" />}
                minMenuWidth={195}
              />
            </div>

            <div className="col-span-1 sm:col-span-2">
              <label
                htmlFor="vid-resolution-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Quality
              </label>
              <CustomSelectDropdown
                id="vid-resolution-select"
                variant="studio"
                value={resolution}
                options={resolutionOptions}
                onChange={(val) => setResolution(val as (typeof RESOLUTIONS)[number])}
                ariaLabel="Video resolution"
                leadingIcon={<Layers className="w-3.5 h-3.5" />}
                minMenuWidth={185}
              />
            </div>

            <div className="col-span-1 sm:col-span-4">
              <label
                htmlFor="vid-motion-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Motion Pace
              </label>
              <CustomSelectDropdown
                id="vid-motion-select"
                variant="studio"
                value={motionIntensity}
                options={motionPaceOptions}
                onChange={(val) => setMotionIntensity(val as VideoMotionIntensity)}
                ariaLabel="Motion pace"
                leadingIcon={<Gauge className="w-3.5 h-3.5" />}
                minMenuWidth={210}
              />
            </div>

            <div className="col-span-1 sm:col-span-4">
              <label
                htmlFor="vid-style-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Visual Style
              </label>
              <CustomSelectDropdown
                id="vid-style-select"
                variant="studio"
                value={stylePreset ?? ''}
                options={visualStyleOptions}
                onChange={(val) => setStylePreset(val || null)}
                ariaLabel="Video visual style"
                leadingIcon={<Palette className="w-3.5 h-3.5" />}
                minMenuWidth={230}
              />
            </div>

            <div className="col-span-1 sm:col-span-4">
              <label
                htmlFor="vid-camera-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Camera Motion
              </label>
              <CustomSelectDropdown
                id="vid-camera-select"
                variant="studio"
                value={cameraPreset ?? ''}
                options={cameraMotionOptions}
                onChange={(val) => setCameraPreset(val || null)}
                ariaLabel="Camera motion"
                leadingIcon={<Camera className="w-3.5 h-3.5" />}
                minMenuWidth={230}
              />
            </div>
          </div>

          {/* Prompt + Magic Enhance Button */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label
                htmlFor="vid-prompt"
                className="text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA]"
              >
                {extendingClip ? 'Continuation / Edit Instruction' : 'Video Prompt'}
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    showAdvanced || negativePrompt.trim()
                      ? 'bg-[#EAEAEA] dark:bg-[#323236] text-[#0D0D0D] dark:text-white'
                      : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#EFEFEF] dark:hover:bg-[#2A2A2A]'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>{showAdvanced ? 'Hide Negative' : 'Negative'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleEnhancePrompt()}
                  disabled={enhancing || loading || prompt.trim().length < 2}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#D4DCFF] dark:border-[#3A467A] bg-[#F2F5FF] dark:bg-[#1E2440] text-[11.5px] font-semibold text-[#2E4CE6] dark:text-[#9CB2FF] hover:bg-[#E7EDFF] dark:hover:bg-[#262F54] disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  {enhancing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Wand2 className="w-3 h-3" />
                  )}
                  <span>{enhancing ? 'Enhancing...' : 'Enhance'}</span>
                </button>
              </div>
            </div>

            <textarea
              id="vid-prompt"
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                extendingClip
                  ? 'Describe how the camera or subject should continue or change...'
                  : 'Write your idea in Bangla, Banglish, or English — or tap Enhance for cinematic polish...'
              }
              className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3.5 py-2.5 text-[16px] sm:text-sm text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white resize-none"
            />

            <AnimatePresence initial={false}>
              {showAdvanced && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18 }}
                  className="overflow-hidden"
                >
                  <div className="pt-2.5">
                    <label
                      htmlFor="vid-negative-prompt"
                      className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
                    >
                      Negative Prompt (What to avoid)
                    </label>
                    <input
                      id="vid-negative-prompt"
                      type="text"
                      value={negativePrompt}
                      onChange={(e) => setNegativePrompt(e.target.value)}
                      placeholder="e.g. blurry frames, watermarks, text overlays, jittery motion"
                      className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3 py-2 text-[16px] sm:text-xs text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white"
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Live Render Progress Bar & Cancel Control */}
          <AnimatePresence>
            {loading && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="rounded-xl border border-[#DCDCDC] dark:border-[#383838] bg-white dark:bg-[#242424] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 animate-spin text-[#4F6BFF] shrink-0" />
                    <span className="text-xs font-medium text-[#0D0D0D] dark:text-white truncate">
                      {renderStage.label}
                    </span>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0">
                    {formatElapsedTimer(elapsedSeconds)} · {renderStage.progressPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#ECECEC] dark:bg-[#333333] overflow-hidden">
                  <motion.div
                    className="h-full rounded-full bg-[#4F6BFF]"
                    initial={{ width: '8%' }}
                    animate={{ width: `${renderStage.progressPct}%` }}
                    transition={{ duration: 0.6, ease: 'easeOut' }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                  <span>HD video rendering typically takes 25–60 seconds.</span>
                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-[#DCDCDC] dark:border-[#3E3E3E] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#303030] transition-colors shrink-0"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Cancel</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {statusNotice && !error && (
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

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {error.toLowerCase().includes('upgrade') && (
                <button
                  type="button"
                  onClick={onOpenUpgrade}
                  className="underline font-medium whitespace-nowrap shrink-0"
                >
                  Upgrade Plan
                </button>
              )}
            </div>
          )}

          {/* Unified Compact Bottom Action Row: Start/End Keyframes + Generate Video CTA */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <input
                ref={startFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFramePick('start')}
                className="hidden"
                aria-label="Upload starting frame image"
              />
              <input
                ref={endFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFramePick('end')}
                className="hidden"
                aria-label="Upload ending frame image"
              />

              {referenceImage ? (
                <div className="inline-flex items-center gap-1.5 pl-1.5 pr-2 h-10 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626]">
                  <img
                    src={referenceImage.previewUrl}
                    alt={referenceImage.name}
                    className="w-6 h-6 rounded-lg object-cover shrink-0"
                  />
                  <span className="text-xs font-medium text-[#262626] dark:text-[#E5E5E5] whitespace-nowrap">
                    Start
                  </span>
                  <button
                    type="button"
                    onClick={() => setReferenceImage(null)}
                    aria-label="Remove starting frame"
                    className="p-0.5 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => startFileInputRef.current?.click()}
                  className="h-10 inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#262626] dark:text-[#E5E5E5] transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>Start Frame</span>
                </button>
              )}

              {endFrameImage ? (
                <div className="inline-flex items-center gap-1.5 pl-1.5 pr-2 h-10 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626]">
                  <img
                    src={endFrameImage.previewUrl}
                    alt={endFrameImage.name}
                    className="w-6 h-6 rounded-lg object-cover shrink-0"
                  />
                  <span className="text-xs font-medium text-[#262626] dark:text-[#E5E5E5] whitespace-nowrap">
                    End
                  </span>
                  <button
                    type="button"
                    onClick={() => setEndFrameImage(null)}
                    aria-label="Remove ending frame"
                    className="p-0.5 text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => endFileInputRef.current?.click()}
                  className="h-10 inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#262626] dark:text-[#E5E5E5] transition-colors whitespace-nowrap shrink-0"
                >
                  <Film className="w-3.5 h-3.5 shrink-0" />
                  <span>End Frame</span>
                </button>
              )}

              {hasBothFrames && (
                <span className="text-[11px] text-[#4F6BFF] dark:text-[#8DA2FF] whitespace-nowrap">
                  Max 10s
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={loading || !prompt.trim() || (!activeModel && Boolean(user))}
              className="min-h-[42px] ml-auto inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Clapperboard className="w-4 h-4" />
              )}
              <span>
                {loading
                  ? 'Rendering...'
                  : extendingClip
                  ? 'Extend Video'
                  : 'Generate Video'}
              </span>
            </button>
          </div>
        </form>

        {/* Persistent Video Library */}
        <div className="mt-8">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
              Your Video Library {gallery.length > 0 ? `(${gallery.length})` : ''}
            </h2>
            {loadingGallery && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Syncing saved clips...</span>
              </span>
            )}
          </div>

          {gallery.length === 0 ? (
            <div className="rounded-3xl border border-[#EBEBEB] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-10 sm:p-12 text-center">
              <Clapperboard className="w-8 h-8 mx-auto text-[#8E8E93]" />
              <p className="mt-3 text-sm font-medium text-[#262626] dark:text-[#E5E5E5]">
                No saved videos yet
              </p>
              <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] max-w-md mx-auto">
                Pick a visual style, enhance your idea, or upload start &amp; end frames above. Every generated clip is automatically saved here across sessions.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {gallery.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl overflow-hidden border border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#1B1B1B] flex flex-col"
                >
                  <div className="relative bg-black group">
                    <video
                      src={item.videoDataUrl}
                      controls
                      playsInline
                      loop
                      className="w-full aspect-video object-cover bg-black"
                    />
                    <button
                      type="button"
                      onClick={() => setFullscreenItem(item)}
                      aria-label="Open fullscreen video preview"
                      title="Fullscreen preview"
                      className="absolute top-2.5 right-2.5 w-9 h-9 rounded-xl bg-black/65 hover:bg-black/85 text-white inline-flex items-center justify-center backdrop-blur-sm transition-colors"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <p className="text-sm text-[#0D0D0D] dark:text-[#ECECEC] line-clamp-2">
                        {item.prompt}
                      </p>
                      <p className="mt-1.5 text-xs font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA]">
                        {item.aspectRatio} · {item.duration} · {item.resolution}
                      </p>
                    </div>

                    <div className="pt-2.5 border-t border-[#EFEFEF] dark:border-[#2C2C2C] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyPrompt(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === item.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        {item.creditsUsed > 0 && (
                          <span
                            data-testid="video-usage-meta"
                            title={`Credits used: ${item.creditsUsed.toLocaleString()} cr`}
                            className="inline-flex items-center px-1.5 text-[11.5px] font-mono tabular-nums text-[#8E8E93] dark:text-[#8E8E93] select-none"
                          >
                            {item.creditsUsed.toLocaleString()} cr
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemix(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Remix</span>
                        </button>
                        {item.interactionId && (
                          <button
                            type="button"
                            onClick={() => {
                              setExtendingClip(item);
                              setPrompt('Continue the scene smoothly: ');
                              scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Extend</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleShare(item)}
                          aria-label="Share video prompt"
                          title="Share"
                          className="p-2 rounded-lg text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
                        >
                          {sharedId === item.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Share2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <a
                          href={item.videoDataUrl}
                          download={`sostaai-video-${item.id.slice(0, 8)}.mp4`}
                          aria-label="Download MP4 video"
                          title="Download MP4"
                          className="p-2 rounded-lg text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDelete(item)}
                          disabled={deletingId === item.id}
                          aria-label="Delete saved video"
                          title="Delete"
                          className="p-2 rounded-lg text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-45 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Fullscreen Video Preview Modal */}
      <AnimatePresence>
        {fullscreenItem && (
          <motion.div
            key="video-fullscreen-backdrop"
            variants={modalBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            onClick={() => setFullscreenItem(null)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm p-4 sm:p-6 flex items-center justify-center"
          >
            <motion.div
              key="video-fullscreen-dialog"
              variants={modalDialogVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Fullscreen video preview"
              className="w-full max-w-4xl rounded-2xl overflow-hidden bg-[#141416] border border-white/10 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
                <p className="text-xs font-mono text-white/75 truncate">
                  {fullscreenItem.modelName} · {fullscreenItem.aspectRatio} · {fullscreenItem.duration} ·{' '}
                  {fullscreenItem.resolution}
                </p>
                <button
                  type="button"
                  onClick={() => setFullscreenItem(null)}
                  aria-label="Close fullscreen preview"
                  className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <video
                src={fullscreenItem.videoDataUrl}
                controls
                autoPlay
                playsInline
                loop
                className="w-full max-h-[70vh] bg-black object-contain"
              />
              <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-white/85 leading-relaxed line-clamp-3">
                  {fullscreenItem.prompt}
                </p>
                <a
                  href={fullscreenItem.videoDataUrl}
                  download={`sostaai-video-${fullscreenItem.id.slice(0, 8)}.mp4`}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-white text-[#0D0D0D] text-xs font-semibold hover:bg-white/90 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download MP4</span>
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
