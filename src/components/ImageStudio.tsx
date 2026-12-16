import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Palette,
  Ratio,
  RotateCcw,
  Share2,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AIModelRecord,
  ImageAspectRatio,
  ImageResolution,
  MediaGalleryItem,
  UserProfile,
} from '../../shared/types';
import type { UserQuotaStatus } from '../../shared/quotaPolicy';
import {
  getImageModelCapabilities,
  normalizeImageGenerationParams,
} from '../../shared/billingLogic';
import { api } from '../lib/api';
import { auth } from '../lib/firebase';
import {
  deleteFirestoreImageRecord,
  saveFirestoreImageRecord,
  saveFirestoreUsageLog,
} from '../lib/firestoreSync';
import { modalBackdropVariants, modalDialogVariants } from '../lib/motionConfig';
import { formatElapsedTimer, getImageRenderStage } from '../lib/videoStudioUtils';
import { CustomSelectDropdown, type CustomSelectOption } from './CustomSelectDropdown';
import { ModelSelectorDropdown } from './ModelSelectorDropdown';

const IMAGE_STYLE_PRESETS = [
  { id: '', label: 'Default', description: 'Follow prompt naturally', fragment: '' },
  {
    id: 'photorealistic',
    label: 'Photorealistic',
    description: 'Studio lighting, sharp lens detail',
    fragment: 'photorealistic studio photography, crisp lens detail, natural lighting',
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    description: '35mm film color grade & depth',
    fragment: 'cinematic 35mm film aesthetic, dramatic lighting, shallow depth of field',
  },
  {
    id: '3d-render',
    label: '3D Render',
    description: 'Clean PBR textures & global light',
    fragment: 'high-end 3D CGI render, physically based materials, soft studio rim light',
  },
  {
    id: 'illustration',
    label: 'Illustration',
    description: 'Editorial digital art & clean lines',
    fragment: 'refined editorial digital illustration, crisp brushwork, cohesive palette',
  },
  {
    id: 'anime',
    label: 'Anime',
    description: 'Japanese film art & cel shading',
    fragment: 'detailed Japanese anime film style, expressive lighting, clean linework',
  },
  {
    id: 'minimalist',
    label: 'Minimalist',
    description: 'Clean composition & soft neutral tones',
    fragment: 'minimalist clean aesthetic, uncluttered composition, soft balanced light',
  },
] as const;

const IMAGE_RATIO_DESCRIPTIONS: Record<string, string> = {
  '1:1': 'Square · Profile & Post',
  '16:9': 'Landscape · Widescreen',
  '9:16': 'Vertical · Reels & Story',
  '4:3': 'Classic · Presentation',
  '3:4': 'Portrait · Poster',
  '3:2': 'Photo · DSLR Frame',
  '2:3': 'Vertical · Editorial',
  '4:5': 'Social · Feed Portrait',
  '5:4': 'Print · Medium Format',
  '21:9': 'Ultrawide · Cinema',
};

const IMAGE_SIZE_DESCRIPTIONS: Record<string, string> = {
  '1K': 'Fast · Standard HD',
  '2K': 'Crisp · High Definition',
  '4K': 'Ultra HD · Print Ready',
};

interface ImageStudioProps {
  user: UserProfile | null;
  models: AIModelRecord[];
  onCreditsUpdated: (newBalance: number, quotaStatus?: UserQuotaStatus) => void;
  onOpenUpgrade: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
  onAnimateInVideo?: (item: { imageDataUrl: string; prompt: string }) => void;
}

interface GeneratedImageItem {
  id: string;
  prompt: string;
  aspectRatio: string;
  imageSize?: string;
  modelId: string;
  modelName: string;
  imageDataUrl: string;
  revisedPrompt?: string;
  creditsUsed: number;
  createdAt: string;
}

interface ReferenceImageState {
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  dataBase64: string;
  previewUrl: string;
}

function mapGalleryItemToImage(item: MediaGalleryItem): GeneratedImageItem {
  return {
    id: item.id,
    prompt: item.prompt,
    aspectRatio: item.aspectRatio,
    imageSize: item.resolution || undefined,
    modelId: item.modelId,
    modelName: item.modelName,
    imageDataUrl: item.mediaDataUrl,
    revisedPrompt: item.revisedPrompt || undefined,
    creditsUsed: item.creditsUsed,
    createdAt: item.createdAt,
  };
}

export function ImageStudio({
  user,
  models,
  onCreditsUpdated,
  onOpenUpgrade,
  onOpenAuth,
  onAnimateInVideo,
}: ImageStudioProps) {
  const imageModels = useMemo(
    () =>
      models
        .filter((m) => m.capabilities.includes('image'))
        .sort((a, b) => {
          if (a.minPlanTier !== b.minPlanTier) return a.minPlanTier - b.minPlanTier;
          if (a.creditCostBase !== b.creditCostBase) return a.creditCostBase - b.creditCostBase;
          return a.displayName.localeCompare(b.displayName);
        }),
    [models]
  );
  const [selectedModelId, setSelectedModelId] = useState(imageModels[0]?.id || '');
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>('16:9');
  const [imageSize, setImageSize] = useState<ImageResolution>('1K');
  const [visualStyle, setVisualStyle] = useState<string>('');
  const [useGoogleSearch, setUseGoogleSearch] = useState(false);
  const [referenceImage, setReferenceImage] = useState<ReferenceImageState | null>(null);
  const [loading, setLoading] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [fullscreenItem, setFullscreenItem] = useState<GeneratedImageItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const activeModel = useMemo(
    () => imageModels.find((m) => m.id === selectedModelId) || imageModels[0] || null,
    [imageModels, selectedModelId]
  );
  const activeModelKey = activeModel?.modelKey || 'gemini-3.1-flash-lite-image';
  const capabilities = useMemo(
    () => getImageModelCapabilities(activeModelKey),
    [activeModelKey]
  );

  useEffect(() => {
    if (imageModels.length > 0 && !imageModels.some((m) => m.id === selectedModelId)) {
      setSelectedModelId(imageModels[0].id);
    }
  }, [imageModels, selectedModelId]);

  useEffect(() => {
    if (!activeModel) return;
    const normalized = normalizeImageGenerationParams(activeModelKey, aspectRatio, imageSize);
    if (normalized.aspectRatio !== aspectRatio) {
      setAspectRatio(normalized.aspectRatio);
    }
    if (!capabilities.supportsGoogleSearch && useGoogleSearch) {
      setUseGoogleSearch(false);
    }
  }, [activeModel, activeModelKey, aspectRatio, imageSize, capabilities.supportsGoogleSearch, useGoogleSearch]);

  // Load persistent image gallery when authenticated
  useEffect(() => {
    if (!user?.id) {
      setGallery([]);
      return;
    }
    let active = true;
    setLoadingGallery(true);
    api
      .getMediaGallery('image')
      .then((res) => {
        if (active) {
          setGallery(res.items.map(mapGalleryItemToImage));
        }
      })
      .catch(() => {
        // Keep silent if offline
      })
      .finally(() => {
        if (active) setLoadingGallery(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  // Elapsed timer during active generation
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

  // Close fullscreen lightbox on Escape
  useEffect(() => {
    if (!fullscreenItem) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setFullscreenItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenItem]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleReferenceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowed: Array<'image/png' | 'image/jpeg' | 'image/webp'> = [
      'image/png',
      'image/jpeg',
      'image/webp',
    ];
    if (!allowed.includes(file.type as 'image/png' | 'image/jpeg' | 'image/webp')) {
      setError('Upload a PNG, JPEG, or WebP image for image editing.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setError('Reference image must be 6 MB or smaller.');
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!base64) return;
      setReferenceImage({
        name: file.name,
        mimeType: file.type as 'image/png' | 'image/jpeg' | 'image/webp',
        dataBase64: base64,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleCancelGeneration = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
    setStatusNotice('Image generation canceled.');
  };

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;
    if (!user) {
      onOpenAuth('register', 'Sign up for free or log in to generate images in Image Studio.');
      return;
    }
    if (!activeModel) return;
    setError(null);
    setStatusNotice(null);
    setLoading(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const normalized = normalizeImageGenerationParams(activeModel.modelKey, aspectRatio, imageSize);
      const selectedStylePreset = IMAGE_STYLE_PRESETS.find((s) => s.id === visualStyle);
      const basePrompt = prompt.trim();
      const finalPrompt =
        selectedStylePreset && selectedStylePreset.fragment
          ? `${basePrompt}. Style: ${selectedStylePreset.fragment}.`
          : basePrompt;
      const res = await api.generateImage(
        {
          prompt: finalPrompt,
          modelId: activeModel.id,
          aspectRatio: normalized.aspectRatio,
          imageSize: capabilities.supportsImageSize ? normalized.imageSize : undefined,
          referenceImage: referenceImage
            ? {
                dataBase64: referenceImage.dataBase64,
                mimeType: referenceImage.mimeType,
              }
            : undefined,
          useGoogleSearch: capabilities.supportsGoogleSearch ? useGoogleSearch : undefined,
          idempotencyKey: 'img-' + crypto.randomUUID(),
        },
        { signal: controller.signal }
      );
      const itemId = res.id || 'img-' + crypto.randomUUID();
      setGallery((prev) => [
        {
          id: itemId,
          prompt: prompt.trim(),
          aspectRatio: normalized.aspectRatio,
          imageSize: capabilities.supportsImageSize ? normalized.imageSize : undefined,
          modelId: activeModel.id,
          modelName: res.modelName || activeModel.displayName,
          imageDataUrl: res.imageDataUrl,
          revisedPrompt: res.revisedPrompt,
          creditsUsed: res.creditsUsed,
          createdAt: res.createdAt || new Date().toISOString(),
        },
        ...prev,
      ]);
      if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
        void saveFirestoreImageRecord(auth.currentUser.uid, {
          id: itemId,
          prompt: prompt.trim(),
          revisedPrompt: res.revisedPrompt,
          modelId: activeModel.id,
          aspectRatio: normalized.aspectRatio,
          imageSize: capabilities.supportsImageSize ? normalized.imageSize : '1K',
          creditsUsed: res.creditsUsed,
        }).catch(() => {});
        void saveFirestoreUsageLog(auth.currentUser.uid, {
          id: res.usageLogId || `usg-${itemId}`,
          modelId: activeModel.id,
          providerSlug: res.providerSlug,
          mode: 'image',
          inputTokens: res.inputTokens || Math.max(1, Math.ceil(finalPrompt.length / 4)),
          outputTokens: 0,
          creditsCharged: res.creditsUsed,
          estimatedCostUsd: res.estimatedCostUsd,
          latencyMs: res.latencyMs,
          status: 'success',
        }).catch(() => {});
      }
      onCreditsUpdated(res.creditsBalance, res.quotaStatus);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        setStatusNotice('Image generation canceled.');
      } else {
        setError(err instanceof Error ? err.message : 'Image generation failed.');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoading(false);
    }
  };

  const handleCopyPrompt = async (item: GeneratedImageItem) => {
    try {
      await navigator.clipboard.writeText(item.prompt);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === item.id ? null : curr)), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleRemix = (item: GeneratedImageItem) => {
    setPrompt(item.prompt);
    if (imageModels.some((m) => m.id === item.modelId)) {
      setSelectedModelId(item.modelId);
    }
    setAspectRatio(item.aspectRatio as ImageAspectRatio);
    if (item.imageSize === '1K' || item.imageSize === '2K' || item.imageSize === '4K') {
      setImageSize(item.imageSize);
    }
    setStatusNotice('Loaded image prompt and settings into composer.');
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleShare = async (item: GeneratedImageItem) => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: 'SostaAI Image',
          text: item.prompt,
        });
      } else {
        await navigator.clipboard.writeText(item.prompt);
      }
      setSharedId(item.id);
      window.setTimeout(() => setSharedId((curr) => (curr === item.id ? null : curr)), 1800);
    } catch {
      // User dismissed share
    }
  };

  const handleDelete = async (item: GeneratedImageItem) => {
    setDeletingId(item.id);
    try {
      await api.deleteMediaGalleryItem(item.id);
      setGallery((prev) => prev.filter((g) => g.id !== item.id));
      if (fullscreenItem?.id === item.id) {
        setFullscreenItem(null);
      }
      if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
        void deleteFirestoreImageRecord(auth.currentUser.uid, item.id).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete image.');
    } finally {
      setDeletingId(null);
    }
  };

  const renderStage = getImageRenderStage(elapsedSeconds, Boolean(referenceImage));

  const aspectRatioOptions = useMemo<CustomSelectOption[]>(
    () =>
      capabilities.aspectRatios.map((ratio) => ({
        value: ratio,
        label: ratio,
        triggerLabel: ratio,
        description: IMAGE_RATIO_DESCRIPTIONS[ratio] || 'Custom framing',
      })),
    [capabilities.aspectRatios]
  );

  const resolutionOptions = useMemo<CustomSelectOption[]>(
    () =>
      capabilities.resolutions.map((size) => ({
        value: size,
        label: size,
        triggerLabel: size,
        description: IMAGE_SIZE_DESCRIPTIONS[size] || 'Output quality',
      })),
    [capabilities.resolutions]
  );

  const visualStyleOptions = useMemo<CustomSelectOption[]>(
    () =>
      IMAGE_STYLE_PRESETS.map((preset) => ({
        value: preset.id,
        label: preset.label,
        triggerLabel: preset.label,
        description: preset.description,
      })),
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
              Image Generation Studio
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
              Generate and edit studio visuals from fast drafts to 4K resolution.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-[#5C5C5C] dark:text-[#A1A1AA] whitespace-nowrap shrink-0">
            {user
              ? user.quotaStatus
                ? `Images: ${user.quotaStatus.monthlyImagesRemaining}/${user.quotaStatus.monthlyImagesLimit} mo · ${user.quotaStatus.dailyImagesRemaining}/${user.quotaStatus.dailyImagesLimit} today`
                : `${user.planName} Plan`
              : 'Sign in to generate'}
          </div>
        </div>

        <form
          onSubmit={handleGenerate}
          className="mt-4 rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-3.5 sm:p-4 space-y-3.5"
        >
          {/* Compact Dropdown Controls Bar: Image Model · Resolution · Aspect Ratio · Visual Style */}
          <div className="grid grid-cols-12 gap-2 sm:gap-2.5">
            <div
              className={
                capabilities.supportsImageSize
                  ? 'col-span-8 md:col-span-5'
                  : 'col-span-12 md:col-span-6'
              }
            >
              <span className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1">
                Image Model
              </span>
              <ModelSelectorDropdown
                models={imageModels}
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
                label="Select Image Model"
                emptyText="No image models active"
              />
            </div>

            {capabilities.supportsImageSize && (
              <div className="col-span-4 md:col-span-2">
                <label
                  htmlFor="img-resolution-select"
                  className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
                >
                  Quality
                </label>
                <CustomSelectDropdown
                  id="img-resolution-select"
                  variant="studio"
                  value={imageSize}
                  options={resolutionOptions}
                  onChange={(val) => setImageSize(val as ImageResolution)}
                  ariaLabel="Image quality"
                  leadingIcon={<Layers className="w-3.5 h-3.5" />}
                  minMenuWidth={185}
                />
              </div>
            )}

            <div
              className={
                capabilities.supportsImageSize
                  ? 'col-span-6 md:col-span-2'
                  : 'col-span-6 md:col-span-3'
              }
            >
              <label
                htmlFor="img-ratio-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Aspect Ratio
              </label>
              <CustomSelectDropdown
                id="img-ratio-select"
                variant="studio"
                value={aspectRatio}
                options={aspectRatioOptions}
                onChange={(val) => setAspectRatio(val as ImageAspectRatio)}
                ariaLabel="Image aspect ratio"
                leadingIcon={<Ratio className="w-3.5 h-3.5" />}
                minMenuWidth={205}
              />
            </div>

            <div className="col-span-6 md:col-span-3">
              <label
                htmlFor="img-style-select"
                className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
              >
                Visual Style
              </label>
              <CustomSelectDropdown
                id="img-style-select"
                variant="studio"
                value={visualStyle}
                options={visualStyleOptions}
                onChange={setVisualStyle}
                ariaLabel="Image visual style"
                leadingIcon={<Palette className="w-3.5 h-3.5" />}
                minMenuWidth={220}
              />
            </div>
          </div>

          {/* Visual Prompt */}
          <div>
            <label
              htmlFor="img-prompt"
              className="block text-[11px] font-medium text-[#5C5C5C] dark:text-[#A1A1AA] mb-1"
            >
              {referenceImage ? 'Edit Instructions' : 'Visual Prompt'}
            </label>
            <textarea
              id="img-prompt"
              rows={3}
              required
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                referenceImage
                  ? 'Describe what to add, change, restyle, or remove in the uploaded image...'
                  : 'Describe subject, lighting, mood, and details...'
              }
              className="w-full rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] px-3.5 py-2.5 text-[16px] sm:text-sm text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:ring-2 focus:ring-[#0D0D0D] dark:focus:ring-white resize-none"
            />
          </div>

          {/* Live Image Generation Progress & Cancel */}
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
                    initial={{ width: '15%' }}
                    animate={{ width: `${renderStage.progressPct}%` }}
                    transition={{ duration: 0.45, ease: 'easeOut' }}
                  />
                </div>
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-[#DCDCDC] dark:border-[#3E3E3E] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#303030] transition-colors"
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
              className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-3 leading-relaxed"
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

          {/* Unified Compact Bottom Action Row: Reference Image + Search Grounding + Generate CTA */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleReferenceFile}
                className="hidden"
                aria-label="Upload reference image for editing"
              />
              {referenceImage ? (
                <div className="inline-flex items-center gap-2 pl-1.5 pr-2.5 h-10 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626]">
                  <img
                    src={referenceImage.previewUrl}
                    alt={referenceImage.name}
                    className="w-6 h-6 rounded-lg object-cover shrink-0"
                  />
                  <span className="text-xs text-[#262626] dark:text-[#E5E5E5] max-w-[120px] truncate">
                    {referenceImage.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReferenceImage(null)}
                    aria-label="Remove reference image"
                    className="p-0.5 rounded-md text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-10 inline-flex items-center gap-1.5 px-3 rounded-xl border border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] hover:bg-[#F3F3F3] dark:hover:bg-[#303030] text-xs font-medium text-[#262626] dark:text-[#E5E5E5] transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>Reference Image</span>
                </button>
              )}

              {capabilities.supportsGoogleSearch && (
                <button
                  type="button"
                  aria-pressed={useGoogleSearch}
                  onClick={() => setUseGoogleSearch((prev) => !prev)}
                  title={
                    capabilities.supportsImageSearch
                      ? 'Google Web + Image Search grounding'
                      : 'Google Web Search grounding'
                  }
                  className={`h-10 inline-flex items-center gap-1.5 px-3 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    useGoogleSearch
                      ? 'border-[#0D0D0D] bg-[#0D0D0D] text-white dark:border-white dark:bg-white dark:text-[#0D0D0D]'
                      : 'border-[#DCDCDC] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F3F3F3] dark:hover:bg-[#303030]'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>{capabilities.supportsImageSearch ? 'Web + Img Search' : 'Web Search'}</span>
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={loading || !prompt.trim() || (!activeModel && Boolean(user))}
              className="min-h-[42px] ml-auto inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold text-white bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
              <span>
                {loading
                  ? 'Generating...'
                  : referenceImage
                  ? 'Edit Image'
                  : 'Generate Image'}
              </span>
            </button>
          </div>
        </form>

        {/* Persistent Image Gallery */}
        <div className="mt-8">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
              Your Image Library {gallery.length > 0 ? `(${gallery.length})` : ''}
            </h2>
            {loadingGallery && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Syncing saved images...</span>
              </span>
            )}
          </div>

          {gallery.length === 0 ? (
            <div className="rounded-3xl border border-[#EBEBEB] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-10 sm:p-12 text-center">
              <ImageIcon className="w-8 h-8 mx-auto text-[#8E8E93]" />
              <p className="mt-3 text-sm font-medium text-[#262626] dark:text-[#E5E5E5]">
                No saved images yet
              </p>
              <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                Generate or edit visuals above. Every creation is saved here automatically across sessions.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {gallery.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl overflow-hidden border border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#1B1B1B] flex flex-col"
                >
                  <div className="relative bg-[#171717] group">
                    <img
                      src={item.imageDataUrl}
                      alt={item.prompt}
                      onClick={() => setFullscreenItem(item)}
                      className="w-full aspect-video object-cover bg-[#171717] cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => setFullscreenItem(item)}
                      aria-label="Open fullscreen image preview"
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
                        {item.modelName} · {item.aspectRatio}
                        {item.imageSize ? ` · ${item.imageSize}` : ''}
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
                            data-testid="image-usage-meta"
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
                        {onAnimateInVideo && (
                          <button
                            type="button"
                            onClick={() => onAnimateInVideo({ imageDataUrl: item.imageDataUrl, prompt: item.prompt })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[#2563EB] dark:text-[#8FB0FF] bg-[#4F6BFF]/10 hover:bg-[#4F6BFF]/15 font-medium transition-colors"
                          >
                            <Film className="w-3.5 h-3.5" />
                            <span>Animate</span>
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleShare(item)}
                          aria-label="Share image prompt"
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
                          href={item.imageDataUrl}
                          download={`sostaai-${item.id.slice(0, 8)}.png`}
                          aria-label="Download image"
                          title="Download"
                          className="p-2 rounded-lg text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDelete(item)}
                          disabled={deletingId === item.id}
                          aria-label="Delete saved image"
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

      {/* Fullscreen Image Lightbox Modal */}
      <AnimatePresence>
        {fullscreenItem && (
          <motion.div
            key="image-fullscreen-backdrop"
            variants={modalBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            onClick={() => setFullscreenItem(null)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm p-4 sm:p-6 flex items-center justify-center"
          >
            <motion.div
              key="image-fullscreen-dialog"
              variants={modalDialogVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Fullscreen image preview"
              className="w-full max-w-4xl rounded-2xl overflow-hidden bg-[#141416] border border-white/10 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
                <p className="text-xs font-mono text-white/75 truncate">
                  {fullscreenItem.modelName} · {fullscreenItem.aspectRatio}
                  {fullscreenItem.imageSize ? ` · ${fullscreenItem.imageSize}` : ''}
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
              <img
                src={fullscreenItem.imageDataUrl}
                alt={fullscreenItem.prompt}
                className="w-full max-h-[72vh] bg-black object-contain"
              />
              <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-white/85 leading-relaxed line-clamp-3">
                  {fullscreenItem.prompt}
                </p>
                <a
                  href={fullscreenItem.imageDataUrl}
                  download={`sostaai-${fullscreenItem.id.slice(0, 8)}.png`}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-white text-[#0D0D0D] text-xs font-semibold hover:bg-white/90 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PNG</span>
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
