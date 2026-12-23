import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  Brush,
  Check,
  ChevronDown,
  Clapperboard,
  Cpu,
  Download,
  Eraser,
  Film,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  Palette,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Video,
  X,
  ZoomIn,
} from 'lucide-react';
import { CompactSelectPill } from './CompactSelectPill';
import { MediaInpaintModal } from './MediaInpaintModal';
import {
  getDynamicMediaSuggestions,
  recordMediaActivity,
} from '../lib/dynamicPromptSuggestions';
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
import { api, getAuthToken } from '../lib/api';
import { auth } from '../lib/firebase';
import {
  deleteFirestoreImageRecord,
  deleteFirestoreVideoRecord,
  saveFirestoreImageRecord,
  saveFirestoreUsageLog,
  saveFirestoreVideoRecord,
} from '../lib/firestoreSync';
import {
  formatElapsedTimer,
  getImageRenderStage,
  getVideoRenderStage,
  type VideoDuration,
} from '../lib/videoStudioUtils';
import {
  appendItemsToMediaSession,
  createEmptyMediaSessionId,
  ensureSessionsForGalleryItems,
  loadMediaSessions,
  MEDIA_SESSIONS_UPDATED_EVENT,
  removeItemFromMediaSessions,
  type MediaChatSession,
} from '../lib/mediaSessions';

export type UnifiedMediaMode = 'image' | 'video';

export interface MediaNavigationRequest {
  mode: 'new' | 'open';
  sessionId?: string;
  nonce: number;
}

export interface UnifiedMediaStudioProps {
  mode: UnifiedMediaMode;
  onModeChange: (mode: UnifiedMediaMode) => void;
  imageEnabled: boolean;
  videoEnabled: boolean;
  user: UserProfile | null;
  models: AIModelRecord[];
  mediaRequest?: MediaNavigationRequest;
  onActiveSessionChange?: (sessionId: string | null) => void;
  onCreditsUpdated: (newBalance: number, quotaStatus?: UserQuotaStatus) => void;
  onOpenUpgrade: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
}

interface AttachedFrameImage {
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  dataBase64: string;
  previewUrl: string;
}

interface UnifiedStreamItem {
  id: string;
  mediaType: 'image' | 'video';
  prompt: string;
  aspectRatio: string;
  resolution?: string;
  duration?: string;
  modelId: string;
  modelName: string;
  mediaDataUrl: string;
  revisedPrompt?: string;
  interactionId?: string;
  creditsUsed: number;
  createdAt: string;
}

const IMAGE_RATIOS: readonly ImageAspectRatio[] = ['16:9', '9:16', '1:1', '3:4'] as const;
const VIDEO_RATIOS: ReadonlyArray<'16:9' | '9:16'> = ['16:9', '9:16'] as const;
const VIDEO_DURATIONS: readonly VideoDuration[] = ['5s', '8s', '10s'] as const;

function mapGalleryItem(item: MediaGalleryItem): UnifiedStreamItem {
  return {
    id: item.id,
    mediaType: item.kind === 'video' ? 'video' : 'image',
    prompt: item.prompt,
    aspectRatio: item.aspectRatio || '16:9',
    resolution: item.resolution || undefined,
    duration: item.duration || undefined,
    modelId: item.modelId,
    modelName: item.modelName,
    mediaDataUrl: item.mediaDataUrl,
    revisedPrompt: item.revisedPrompt || undefined,
    interactionId: item.interactionId || undefined,
    creditsUsed: item.creditsUsed,
    createdAt: item.createdAt,
  };
}

function stripProviderTag(name: string): string {
  return name
    .replace(/\s*\([^)]*(?:freemodel|openrouter|openai|anthropic|google|gemini|deepseek|xai|groq)[^)]*\)\s*$/i, '')
    .trim();
}

async function resolveImageUrlToAttachedFrame(
  imageDataUrl: string,
  name = 'reference-image.png'
): Promise<AttachedFrameImage | null> {
  const dataMatch = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(imageDataUrl);
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' =
      rawMime === 'image/jpeg' ? 'image/jpeg' : rawMime === 'image/webp' ? 'image/webp' : 'image/png';
    return {
      name,
      mimeType,
      dataBase64: dataMatch[2],
      previewUrl: imageDataUrl,
    };
  }

  try {
    const token = getAuthToken();
    const res = await fetch(imageDataUrl, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' =
      blob.type === 'image/jpeg' ? 'image/jpeg' : blob.type === 'image/webp' ? 'image/webp' : 'image/png';
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to encode image'));
      reader.readAsDataURL(blob);
    });
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) return null;
    return {
      name,
      mimeType,
      dataBase64: base64,
      previewUrl: dataUrl,
    };
  } catch {
    return null;
  }
}

export const UnifiedMediaStudio: React.FC<UnifiedMediaStudioProps> = ({
  mode,
  onModeChange,
  imageEnabled,
  videoEnabled,
  user,
  models,
  mediaRequest,
  onActiveSessionChange,
  onCreditsUpdated,
  onOpenUpgrade,
  onOpenAuth,
}) => {
  const effectiveMode: UnifiedMediaMode =
    mode === 'video' && videoEnabled
      ? 'video'
      : mode === 'image' && imageEnabled
      ? 'image'
      : imageEnabled
      ? 'image'
      : 'video';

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

  const [selectedImageModelId, setSelectedImageModelId] = useState<string>(
    () => imageModels[0]?.id || ''
  );
  const [selectedVideoModelId, setSelectedVideoModelId] = useState<string>(
    () => videoModels[0]?.id || ''
  );
  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [suggestionSeed, setSuggestionSeed] = useState(0);
  const [imageRatio, setImageRatio] = useState<ImageAspectRatio>('16:9');
  const [imageSize, setImageSize] = useState<ImageResolution>('1K');
  const [batchCount, setBatchCount] = useState<1 | 2 | 4>(1);
  const [imageStylePreset, setImageStylePreset] = useState<string>('Auto');
  const [videoCameraPreset, setVideoCameraPreset] = useState<string>('Auto');
  const [inpaintTarget, setInpaintTarget] = useState<UnifiedStreamItem | null>(null);
  const [videoRatio, setVideoRatio] = useState<'16:9' | '9:16'>('16:9');
  const [videoDuration, setVideoDuration] = useState<VideoDuration>('5s');
  const [attachedImage, setAttachedImage] = useState<AttachedFrameImage | null>(null);

  const [items, setItems] = useState<UnifiedStreamItem[]>([]);
  const [sessions, setSessions] = useState<MediaChatSession[]>(() => loadMediaSessions());
  const [activeSessionId, setActiveSessionId] = useState<string>(() =>
    mediaRequest?.mode === 'open' && mediaRequest.sessionId
      ? mediaRequest.sessionId
      : createEmptyMediaSessionId()
  );
  const [streamFilter, setStreamFilter] = useState<'all' | 'image' | 'video'>('all');
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [generatingMode, setGeneratingMode] = useState<UnifiedMediaMode | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [fullscreenItem, setFullscreenItem] = useState<UnifiedStreamItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modelPickerRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (imageModels.length > 0 && !imageModels.some((m) => m.id === selectedImageModelId)) {
      setSelectedImageModelId(imageModels[0].id);
    }
  }, [imageModels, selectedImageModelId]);

  useEffect(() => {
    if (videoModels.length > 0 && !videoModels.some((m) => m.id === selectedVideoModelId)) {
      setSelectedVideoModelId(videoModels[0].id);
    }
  }, [videoModels, selectedVideoModelId]);

  const activeModelList = effectiveMode === 'video' ? videoModels : imageModels;
  const activeModel = useMemo(() => {
    const selectedId = effectiveMode === 'video' ? selectedVideoModelId : selectedImageModelId;
    return activeModelList.find((m) => m.id === selectedId) || activeModelList[0] || null;
  }, [activeModelList, effectiveMode, selectedImageModelId, selectedVideoModelId]);

  const imageCaps = useMemo(
    () => getImageModelCapabilities(activeModel?.modelKey || 'gemini-3.1-flash-lite-image'),
    [activeModel?.modelKey]
  );

  // Close model dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (modelPickerRef.current && !modelPickerRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const sync = () => setSessions(loadMediaSessions());
    window.addEventListener(MEDIA_SESSIONS_UPDATED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(MEDIA_SESSIONS_UPDATED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (!mediaRequest) return;
    if (mediaRequest.mode === 'open' && mediaRequest.sessionId) {
      setActiveSessionId(mediaRequest.sessionId);
      setErrorMsg(null);
      setStatusNotice(null);
      onActiveSessionChange?.(mediaRequest.sessionId);
    } else if (mediaRequest.mode === 'new') {
      const freshId = createEmptyMediaSessionId();
      setActiveSessionId(freshId);
      setPrompt('');
      setErrorMsg(null);
      setStatusNotice(null);
      onActiveSessionChange?.(null);
    }
  }, [mediaRequest, onActiveSessionChange]);

  // Load saved images & videos into unified stream
  useEffect(() => {
    if (!user?.id) {
      setItems([]);
      return;
    }
    let mounted = true;
    setLoadingGallery(true);
    api
      .getMediaGallery()
      .then((res) => {
        if (!mounted) return;
        const mapped = (res.items || [])
          .map(mapGalleryItem)
          .sort((a, b) => Date.parse(a.createdAt || '') - Date.parse(b.createdAt || ''));
        setItems(mapped);
        setSessions(
          ensureSessionsForGalleryItems(
            mapped.map((m) => ({
              id: m.id,
              prompt: m.prompt,
              mediaType: m.mediaType,
              createdAt: m.createdAt,
            }))
          )
        );
      })
      .catch(() => {
        // Keep silent if offline
      })
      .finally(() => {
        if (mounted) setLoadingGallery(false);
      });
    return () => {
      mounted = false;
    };
  }, [user?.id]);

  // Elapsed timer during active generation
  useEffect(() => {
    if (!generatingMode) {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [generatingMode]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!fullscreenItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreenItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenItem]);

  const scrollToBottom = useCallback(() => {
    setTimeout(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 80);
  }, []);

  const handleAttachFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowed: Array<'image/png' | 'image/jpeg' | 'image/webp'> = [
      'image/png',
      'image/jpeg',
      'image/webp',
    ];
    if (!allowed.includes(file.type as 'image/png' | 'image/jpeg' | 'image/webp')) {
      setErrorMsg('Please select a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg('Image attachment must be 6 MB or smaller.');
      return;
    }
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!base64) return;
      setAttachedImage({
        name: file.name,
        mimeType: file.type as 'image/png' | 'image/jpeg' | 'image/webp',
        dataBase64: base64,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleStopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setGeneratingMode(null);
    setPendingPrompt(null);
    setStatusNotice('Generation stopped.');
  };

  const handleGenerate = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || generatingMode) return;
    recordMediaActivity(cleanPrompt);
    if (!user) {
      onOpenAuth('register', 'Sign in to create images and videos in Media Studio.');
      return;
    }
    if (!activeModel) {
      setErrorMsg(
        effectiveMode === 'video'
          ? 'No active video model is available for your plan.'
          : 'No active image model is available for your plan.'
      );
      return;
    }

    setErrorMsg(null);
    setStatusNotice(null);
    setGeneratingMode(effectiveMode);
    setPendingPrompt(cleanPrompt);
    const controller = new AbortController();
    abortRef.current = controller;
    scrollToBottom();

    try {
      if (effectiveMode === 'image') {
        const styleSuffix =
          imageStylePreset !== 'Auto' ? `, ${imageStylePreset} style, ultra-detailed` : '';
        const finalPrompt = `${cleanPrompt}${styleSuffix}`;
        const normalized = normalizeImageGenerationParams(
          activeModel.modelKey,
          imageRatio,
          imageSize
        );
        const count = attachedImage ? 1 : batchCount;
        const responses = await Promise.all(
          Array.from({ length: count }, () =>
            api.generateImage(
              {
                prompt: finalPrompt,
                modelId: activeModel.id,
                aspectRatio: normalized.aspectRatio,
                imageSize: imageCaps.supportsImageSize ? normalized.imageSize : undefined,
                referenceImage: attachedImage
                  ? { dataBase64: attachedImage.dataBase64, mimeType: attachedImage.mimeType }
                  : undefined,
                idempotencyKey: 'img-' + crypto.randomUUID(),
              },
              { signal: controller.signal }
            )
          )
        );
        const res = responses[responses.length - 1];
        const newItems: UnifiedStreamItem[] = responses.map((r) => ({
          id: r.id || 'img-' + crypto.randomUUID(),
          mediaType: 'image',
          prompt: cleanPrompt,
          aspectRatio: normalized.aspectRatio,
          resolution: imageCaps.supportsImageSize ? normalized.imageSize : undefined,
          modelId: activeModel.id,
          modelName: r.modelName || activeModel.displayName,
          mediaDataUrl: r.imageDataUrl,
          revisedPrompt: r.revisedPrompt,
          creditsUsed: r.creditsUsed,
          createdAt: r.createdAt || new Date().toISOString(),
        }));
        setItems((prev) => [...prev, ...newItems]);
        setSessions(
          appendItemsToMediaSession(
            activeSessionId,
            cleanPrompt,
            'image',
            newItems.map((i) => i.id)
          )
        );
        onActiveSessionChange?.(activeSessionId);
        if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
          for (const newItem of newItems) {
            void saveFirestoreImageRecord(auth.currentUser.uid, {
              id: newItem.id,
              prompt: cleanPrompt,
              revisedPrompt: newItem.revisedPrompt,
              modelId: activeModel.id,
              aspectRatio: normalized.aspectRatio,
              imageSize: imageCaps.supportsImageSize ? normalized.imageSize : '1K',
              creditsUsed: newItem.creditsUsed ?? 0,
            }).catch(() => {});
          }
          void saveFirestoreUsageLog(auth.currentUser.uid, {
            id: res.usageLogId || `usg-${newItems[0]?.id || Date.now()}`,
            modelId: activeModel.id,
            providerSlug: res.providerSlug,
            mode: 'image',
            inputTokens: res.inputTokens || Math.max(1, Math.ceil(cleanPrompt.length / 4)),
            outputTokens: 0,
            creditsCharged: res.creditsUsed,
            estimatedCostUsd: res.estimatedCostUsd,
            latencyMs: res.latencyMs,
            status: 'success',
          }).catch(() => {});
        }
        onCreditsUpdated(res.creditsBalance, res.quotaStatus);
        setPrompt('');
        setAttachedImage(null);
        scrollToBottom();
      } else {
        const res = await api.generateVideo(
          {
            prompt: cleanPrompt,
            modelId: activeModel.id,
            aspectRatio: videoRatio,
            duration: videoDuration,
            resolution: '720p',
            referenceImage: attachedImage
              ? { dataBase64: attachedImage.dataBase64, mimeType: attachedImage.mimeType }
              : undefined,
            idempotencyKey: 'vid-' + crypto.randomUUID(),
          },
          { signal: controller.signal }
        );
        const newItem: UnifiedStreamItem = {
          id: res.id || 'vid-' + crypto.randomUUID(),
          mediaType: 'video',
          prompt: cleanPrompt,
          aspectRatio: videoRatio,
          duration: videoDuration,
          resolution: '720p',
          modelId: activeModel.id,
          modelName: res.modelName || activeModel.displayName,
          mediaDataUrl: res.videoDataUrl,
          interactionId: res.interactionId,
          creditsUsed: res.creditsUsed,
          createdAt: res.createdAt || new Date().toISOString(),
        };
        setItems((prev) => [...prev, newItem]);
        setSessions(
          appendItemsToMediaSession(activeSessionId, cleanPrompt, 'video', [newItem.id])
        );
        onActiveSessionChange?.(activeSessionId);
        if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
          void saveFirestoreVideoRecord(auth.currentUser.uid, {
            id: newItem.id,
            prompt: cleanPrompt,
            modelId: activeModel.id,
            aspectRatio: videoRatio,
            duration: videoDuration,
            resolution: '720p',
            creditsUsed: res.creditsUsed,
          }).catch(() => {});
          void saveFirestoreUsageLog(auth.currentUser.uid, {
            id: res.usageLogId || `usg-${newItem.id}`,
            modelId: activeModel.id,
            providerSlug: res.providerSlug,
            mode: 'video',
            inputTokens: res.inputTokens || Math.max(1, Math.ceil(cleanPrompt.length / 4)),
            outputTokens: 0,
            creditsCharged: res.creditsUsed,
            estimatedCostUsd: res.estimatedCostUsd,
            latencyMs: res.latencyMs,
            status: 'success',
          }).catch(() => {});
        }
        onCreditsUpdated(res.creditsBalance, res.quotaStatus);
        setPrompt('');
        setAttachedImage(null);
        scrollToBottom();
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        setStatusNotice('Generation stopped.');
      } else {
        const msg = err instanceof Error ? err.message : 'Media generation failed.';
        if (/upgrade|plan|credit/i.test(msg)) {
          setErrorMsg(msg);
        } else {
          setErrorMsg(msg);
        }
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setGeneratingMode(null);
      setPendingPrompt(null);
    }
  };

  const handleDownloadMedia = async (item: UnifiedStreamItem) => {
    const ext = item.mediaType === 'video' ? 'mp4' : 'png';
    const safeName = (item.prompt || item.mediaType)
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 42);
    const filename = `${safeName || 'media'}.${ext}`;

    try {
      if (item.mediaDataUrl.startsWith('data:')) {
        const a = document.createElement('a');
        a.href = item.mediaDataUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      const token = getAuthToken();
      const res = await fetch(item.mediaDataUrl, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 3000);
    } catch {
      setErrorMsg('Unable to download file right now.');
    }
  };

  const handleAnimateImageToVideo = async (item: UnifiedStreamItem) => {
    if (!videoEnabled) return;
    const frame = await resolveImageUrlToAttachedFrame(item.mediaDataUrl, 'start-frame.png');
    if (frame) {
      setAttachedImage(frame);
    }
    setPrompt(item.prompt);
    onModeChange('video');
    setStatusNotice('Loaded image as Video Start Frame. Click Create Video to animate.');
  };

  const handleUseAsReference = async (item: UnifiedStreamItem) => {
    const frame = await resolveImageUrlToAttachedFrame(item.mediaDataUrl, 'reference.png');
    if (frame) {
      setAttachedImage(frame);
      setStatusNotice('Attached image as reference for editing.');
    }
  };

  const handleQuickImageTransform = async (
    item: UnifiedStreamItem,
    kind: 'upscale' | 'remove_bg'
  ) => {
    const frame = await resolveImageUrlToAttachedFrame(item.mediaDataUrl, 'transform.png');
    if (!frame) return;
    setAttachedImage(frame);
    setPrompt(
      kind === 'upscale'
        ? `${item.prompt} — 4K ultra-sharp upscale, crisp fine details, preserve exact subject`
        : 'Isolate the main subject on a pure clean white studio background, crisp edges, remove all background clutter'
    );
    if (kind === 'upscale') setImageSize('4K');
    onModeChange('image');
    setStatusNotice(
      kind === 'upscale'
        ? 'Prepared 4K Upscale prompt with reference image. Click Generate!'
        : 'Prepared Background Removal prompt with reference image. Click Generate!'
    );
  };

  const handleDeleteItem = async (item: UnifiedStreamItem) => {
    if (deletingId) return;
    setDeletingId(item.id);
    try {
      await api.deleteMediaGalleryItem(item.id);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setSessions(removeItemFromMediaSessions(item.id));
      if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
        if (item.mediaType === 'video') {
          void deleteFirestoreVideoRecord(auth.currentUser.uid, item.id).catch(() => {});
        } else {
          void deleteFirestoreImageRecord(auth.currentUser.uid, item.id).catch(() => {});
        }
      }
    } catch {
      setErrorMsg('Unable to remove item right now.');
    } finally {
      setDeletingId(null);
    }
  };

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const visibleItems = useMemo(() => {
    const scoped = activeSession
      ? items.filter((i) => activeSession.itemIds.includes(i.id))
      : [];
    if (streamFilter === 'all') return scoped;
    return scoped.filter((i) => i.mediaType === streamFilter);
  }, [items, activeSession, streamFilter]);

  const activeStageText = useMemo(() => {
    if (generatingMode === 'video') {
      return getVideoRenderStage(elapsedSeconds, Boolean(attachedImage)).label;
    }
    if (generatingMode === 'image') {
      return getImageRenderStage(elapsedSeconds, Boolean(attachedImage)).label;
    }
    return '';
  }, [generatingMode, elapsedSeconds, attachedImage]);

  return (
    <div
      data-testid="unified-media-studio"
      className="h-full min-h-0 flex flex-col bg-white dark:bg-[#171717] text-[#0D0D0D] dark:text-neutral-100"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleAttachFile}
      />

      {/* Centered Single-Screen Chat Stream (matching AI Motion Video Studio) */}
      <main className="flex-1 overflow-y-auto px-4 py-6">
        <div className="max-w-3xl mx-auto space-y-5">
          {/* Compact Stream Filter when user has creations */}
          {visibleItems.length > 0 && (
            <div className="flex items-center justify-between gap-2 pb-1">
              <span className="text-xs font-medium text-[#6B6B6B] dark:text-neutral-400">
                Recent Creations ({visibleItems.length})
              </span>
              <div className="inline-flex items-center rounded-lg bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] p-0.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'image', label: 'Images' },
                    { id: 'video', label: 'Videos' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStreamFilter(f.id)}
                    className={`px-2.5 py-1 rounded-md font-medium transition ${
                      streamFilter === f.id
                        ? 'bg-amber-500 text-neutral-950 font-semibold'
                        : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Empty State — Mirrors AI Motion Studio's Clean Centered Welcome */}
          {!loadingGallery && visibleItems.length === 0 && !generatingMode && (
            <div className="py-10 text-center space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] mx-auto flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-amber-500" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold">
                  AI Image &amp; Video Studio
                </h2>
                <p className="text-xs text-[#6B6B6B] dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
                  Create photorealistic images and cinematic AI videos from one workspace. Switch
                  between Image and Video mode right in the composer below.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 max-w-xl mx-auto pt-1">
                {getDynamicMediaSuggestions(
                  sessions.map((s) => s.title).filter(Boolean),
                  suggestionSeed
                ).map((ex, i) => (
                  <button
                    key={`${suggestionSeed}-${i}`}
                    type="button"
                    onClick={() => {
                      if (ex.mode === 'video' && videoEnabled) onModeChange('video');
                      if (ex.mode === 'image' && imageEnabled) onModeChange('image');
                      setPrompt(ex.text);
                    }}
                    className="text-left px-3.5 py-2.5 rounded-xl bg-[#FAFAFA] dark:bg-[#212121] hover:bg-[#F3F3F3] dark:hover:bg-[#262626] border border-[#E5E5E5] dark:border-[#2e2e2e] text-[13px] text-[#262626] dark:text-neutral-300 transition flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {ex.mode === 'video' ? (
                        <Clapperboard className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      )}
                      <span className="truncate">“{ex.text}”</span>
                    </div>
                    <span className="shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300">
                      {ex.badge}
                    </span>
                  </button>
                ))}
                <div className="flex justify-center pt-0.5">
                  <button
                    type="button"
                    onClick={() => setSuggestionSeed((s) => s + 1)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5 transition"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>New ideas</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {loadingGallery && items.length === 0 && (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#6B6B6B] dark:text-neutral-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
              <span>Loading your Media Studio history...</span>
            </div>
          )}

          {/* Unified Chat Stream of Both Images and Videos */}
          {visibleItems.map((item) => (
            <div key={item.id} className="space-y-3">
              {/* Prompt Bubble */}
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#F3F3F3] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-4 py-2.5 text-sm">
                  {item.prompt}
                </div>
              </div>

              {/* Media Output Card */}
              <div className="max-w-xl">
                <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#1e1e1e] overflow-hidden shadow-sm">
                  {/* Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {item.mediaType === 'video' ? (
                          <Clapperboard className="w-4 h-4 text-amber-500 shrink-0" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-amber-500 shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-[#0D0D0D] dark:text-neutral-100 truncate">
                          {stripProviderTag(item.modelName)}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-semibold">
                          {item.aspectRatio}
                        </span>
                        {item.duration && (
                          <span className="text-[10px] text-[#6B6B6B] dark:text-neutral-400 font-mono">
                            {item.duration}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {item.mediaType === 'image' && videoEnabled && (
                        <button
                          type="button"
                          onClick={() => void handleAnimateImageToVideo(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F3F3F3] dark:bg-[#2a2a2a] hover:bg-[#E5E5E5] dark:hover:bg-[#333] text-[#0D0D0D] dark:text-neutral-200 text-[11px] font-medium transition"
                          title="Animate this image into a Video"
                        >
                          <Film className="w-3.5 h-3.5 text-amber-500" />
                          <span>Animate</span>
                        </button>
                      )}
                      {item.mediaType === 'image' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setInpaintTarget(item)}
                            className="p-1.5 rounded-lg bg-[#F3F3F3] dark:bg-[#2a2a2a] hover:bg-[#E5E5E5] dark:hover:bg-[#333] text-[#5C5C5C] dark:text-neutral-300 transition"
                            title="Inpaint Brush Mask Edit"
                          >
                            <Brush className="w-3.5 h-3.5 text-amber-500" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQuickImageTransform(item, 'upscale')}
                            className="p-1.5 rounded-lg bg-[#F3F3F3] dark:bg-[#2a2a2a] hover:bg-[#E5E5E5] dark:hover:bg-[#333] text-[#5C5C5C] dark:text-neutral-300 transition"
                            title="Upscale to 4K"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleQuickImageTransform(item, 'remove_bg')}
                            className="p-1.5 rounded-lg bg-[#F3F3F3] dark:bg-[#2a2a2a] hover:bg-[#E5E5E5] dark:hover:bg-[#333] text-[#5C5C5C] dark:text-neutral-300 transition"
                            title="Remove Background"
                          >
                            <Eraser className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleUseAsReference(item)}
                            className="p-1.5 rounded-lg bg-[#F3F3F3] dark:bg-[#2a2a2a] hover:bg-[#E5E5E5] dark:hover:bg-[#333] text-[#5C5C5C] dark:text-neutral-300 transition"
                            title="Use as reference image"
                          >
                            <ImagePlus className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setFullscreenItem(item)}
                        className="p-1.5 rounded-lg bg-[#F3F3F3] dark:bg-[#2a2a2a] hover:bg-[#E5E5E5] dark:hover:bg-[#333] text-[#5C5C5C] dark:text-neutral-300 transition"
                        title="Fullscreen preview"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadMedia(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-semibold transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{item.mediaType === 'video' ? 'MP4' : 'Download'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteItem(item)}
                        disabled={deletingId === item.id}
                        className="p-1.5 rounded-lg hover:bg-rose-500/15 text-[#8E8E93] hover:text-rose-500 transition"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Media Stage */}
                  <div className="bg-[#0B0F19] p-3 flex justify-center">
                    {item.mediaType === 'video' ? (
                      <video
                        src={item.mediaDataUrl}
                        controls
                        playsInline
                        preload="metadata"
                        className="rounded-xl max-h-[440px] w-auto max-w-full bg-black"
                      />
                    ) : (
                      <img
                        src={item.mediaDataUrl}
                        alt={item.prompt}
                        onClick={() => setFullscreenItem(item)}
                        className="rounded-xl max-h-[440px] w-auto max-w-full object-contain cursor-pointer"
                      />
                    )}
                  </div>
                  <div className="px-4 py-2 border-t border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#212121] flex items-center justify-between text-[11px] text-[#6B6B6B] dark:text-neutral-400">
                    <span>{item.mediaType === 'video' ? 'Video Generation' : 'Image Generation'}</span>
                    <span className="font-mono tabular-nums">
                      {Number(item.creditsUsed || 0).toLocaleString()} credits
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))}

          {/* Live Rendering Card */}
          {generatingMode && pendingPrompt && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#F3F3F3] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] px-4 py-2.5 text-sm">
                  {pendingPrompt}
                </div>
              </div>
              <div className="max-w-xl rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#1e1e1e] overflow-hidden shadow-sm">
                <div className="px-4 py-2.5 border-b border-[#E5E5E5] dark:border-[#2e2e2e] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 text-amber-500 animate-pulse shrink-0" />
                    <span className="text-xs font-semibold text-[#0D0D0D] dark:text-white truncate">
                      {generatingMode === 'video' ? 'Creating AI Video' : 'Creating AI Image'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-semibold">
                      {generatingMode === 'video' ? videoRatio : imageRatio}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-300 shrink-0">
                    {formatElapsedTimer(elapsedSeconds)}
                  </span>
                </div>
                <div className="p-3 bg-[#0B0F19]">
                  <div
                    className={`relative w-full overflow-hidden rounded-xl bg-[#0f1629] border border-white/10 ${
                      (generatingMode === 'video' ? videoRatio : imageRatio) === '9:16'
                        ? 'aspect-[9/16] max-h-[340px] mx-auto max-w-[210px]'
                        : (generatingMode === 'video' ? videoRatio : imageRatio) === '3:4'
                          ? 'aspect-[3/4] max-h-[320px] mx-auto max-w-[250px]'
                          : (generatingMode === 'video' ? videoRatio : imageRatio) === '1:1'
                            ? 'aspect-square max-h-[300px] mx-auto max-w-[300px]'
                            : 'aspect-video'
                    }`}
                  >
                    {/* ChatGPT / Gemini style glowing aurora color-cloud reveal */}
                    <div
                      className="absolute -inset-6 opacity-75 blur-2xl animate-pulse"
                      style={{
                        background:
                          'radial-gradient(circle at 25% 30%, rgba(56,189,248,0.55), transparent 55%), radial-gradient(circle at 75% 35%, rgba(168,85,247,0.55), transparent 55%), radial-gradient(circle at 50% 78%, rgba(245,158,11,0.45), transparent 58%)',
                      }}
                    />
                    <div
                      className="absolute inset-0 opacity-45"
                      style={{
                        background:
                          'linear-gradient(115deg, transparent 20%, rgba(255,255,255,0.18) 48%, transparent 76%)',
                        backgroundSize: '200% 100%',
                        animation: 'sostaShimmerSweep 2.2s ease-in-out infinite',
                      }}
                    />
                    <style>{`@keyframes sostaShimmerSweep { 0% { background-position: 180% 0; } 100% { background-position: -80% 0; } }`}</style>
                    <div className="relative z-10 h-full flex flex-col items-center justify-center p-4 text-center">
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-black/45 backdrop-blur-md border border-white/15 shadow-lg">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                        <span className="text-xs font-medium text-white/95">
                          {activeStageText || (generatingMode === 'video' ? 'Rendering video frames...' : 'Painting image details...')}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {statusNotice && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2">
              <span>{statusNotice}</span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{errorMsg}</span>
              {/upgrade|plan|credit/i.test(errorMsg) && (
                <button
                  type="button"
                  onClick={onOpenUpgrade}
                  className="shrink-0 underline font-semibold"
                >
                  Upgrade
                </button>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </main>

      {/* Bottom Unified Composer Dock */}
      <footer className="shrink-0 px-4 pb-4 pt-2 bg-white dark:bg-[#171717]">
        <div className="max-w-3xl mx-auto rounded-2xl bg-[#FAFAFA] dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] focus-within:border-amber-500/60 p-3 space-y-2.5 shadow-sm transition">
          {/* Top Mode Tabs + Live Settings Hint */}
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#E5E5E5] dark:border-[#2e2e2e]">
            {imageEnabled && videoEnabled ? (
              <div
                role="tablist"
                aria-label="Creation type"
                className="inline-flex items-center gap-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveMode === 'image'}
                  data-testid="media-mode-image"
                  onClick={() => {
                    onModeChange('image');
                    setModelMenuOpen(false);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition ${
                    effectiveMode === 'image'
                      ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] shadow-sm'
                      : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>Image</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveMode === 'video'}
                  data-testid="media-mode-video"
                  onClick={() => {
                    onModeChange('video');
                    setModelMenuOpen(false);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition ${
                    effectiveMode === 'video'
                      ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] shadow-sm'
                      : 'text-[#6B6B6B] dark:text-neutral-400 hover:text-[#0D0D0D] dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <Clapperboard className="w-3.5 h-3.5 shrink-0" />
                  <span>Video</span>
                </button>
              </div>
            ) : (
              <span className="text-xs font-semibold text-[#0D0D0D] dark:text-neutral-200 px-1">
                {effectiveMode === 'video' ? 'AI Video' : 'AI Image'}
              </span>
            )}

            <span className="hidden sm:inline text-[11px] text-[#6B6B6B] dark:text-neutral-400 truncate">
              {activeModel ? stripProviderTag(activeModel.displayName) : 'Auto'} ·{' '}
              {effectiveMode === 'video' ? videoRatio : imageRatio} ·{' '}
              {effectiveMode === 'video' ? videoCameraPreset : imageStylePreset}
            </span>
          </div>

          {/* Attached Reference / Start Frame Preview Chip */}
          {attachedImage && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={attachedImage.previewUrl}
                  alt={attachedImage.name}
                  className="w-8 h-8 rounded-lg object-cover border border-amber-500/30 shrink-0"
                />
                <div className="min-w-0">
                  <p className="font-semibold text-[#0D0D0D] dark:text-neutral-100 truncate">
                    {effectiveMode === 'video' ? 'Start Frame' : 'Reference Image'}: {attachedImage.name}
                  </p>
                  <p className="text-[11px] text-[#6B6B6B] dark:text-neutral-400">
                    {effectiveMode === 'video'
                      ? 'Video will animate smoothly from this image'
                      : 'Image will be edited or styled from this reference'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 text-[#6B6B6B] dark:text-neutral-300"
                aria-label="Remove attached image"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <textarea
            rows={2}
            data-testid="media-studio-prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleGenerate();
              }
            }}
            placeholder={
              effectiveMode === 'video'
                ? 'Describe the video scene, camera movement, and atmosphere...'
                : 'Describe the image you want to create or how to edit your reference image...'
            }
            className="w-full bg-transparent text-sm text-[#0D0D0D] dark:text-neutral-100 placeholder:text-[#8E8E93] dark:placeholder:text-neutral-500 outline-none resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#E5E5E5] dark:border-[#2e2e2e]">
            {/* Left Controls: Compact Dropdown Pills + Reference */}
            <div className="flex flex-wrap items-center gap-1.5 relative" ref={modelPickerRef}>
              {/* Compact Model Selector */}
              <button
                type="button"
                data-testid="media-model-picker-btn"
                onClick={() => setModelMenuOpen((o) => !o)}
                aria-expanded={modelMenuOpen}
                className="inline-flex items-center gap-1.5 max-w-[175px] rounded-lg bg-white dark:bg-[#171717] border border-[#E5E5E5] dark:border-[#2e2e2e] px-2.5 py-1.5 text-[11px] font-medium text-[#0D0D0D] dark:text-neutral-200 hover:border-amber-500/50 transition"
                title="Select AI Model"
              >
                <Cpu className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="truncate">
                  {activeModel ? stripProviderTag(activeModel.displayName) : 'Select Model'}
                </span>
                <ChevronDown className="w-3 h-3 text-[#8E8E93] shrink-0" />
              </button>

              {modelMenuOpen && (
                <div className="absolute bottom-11 left-0 z-50 w-72 rounded-2xl bg-white dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#2e2e2e] shadow-2xl overflow-hidden p-2 space-y-1">
                  <div className="px-2 py-1 border-b border-[#E5E5E5] dark:border-[#2e2e2e] flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#0D0D0D] dark:text-white">
                      {effectiveMode === 'video' ? 'Video Models' : 'Image Models'}
                    </span>
                    <span className="text-[10px] text-[#6B6B6B] dark:text-neutral-400">
                      {activeModelList.length} available
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-0.5">
                    {activeModelList.length === 0 ? (
                      <div className="px-2.5 py-4 text-center text-xs text-[#6B6B6B] dark:text-neutral-400">
                        No active models configured.
                      </div>
                    ) : (
                      activeModelList.map((m) => {
                        const isSelected = activeModel?.id === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              if (effectiveMode === 'video') {
                                setSelectedVideoModelId(m.id);
                              } else {
                                setSelectedImageModelId(m.id);
                              }
                              setModelMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition ${
                              isSelected
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold'
                                : 'hover:bg-[#F3F3F3] dark:hover:bg-[#2a2a2a] text-[#0D0D0D] dark:text-neutral-200'
                            }`}
                          >
                            <span className="truncate">{stripProviderTag(m.displayName)}</span>
                            {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Compact Aspect Ratio Dropdown */}
              <CompactSelectPill
                value={effectiveMode === 'video' ? videoRatio : imageRatio}
                options={(effectiveMode === 'video' ? VIDEO_RATIOS : IMAGE_RATIOS).map((r) => ({
                  value: r,
                  label: r,
                  hint:
                    r === '16:9'
                      ? 'Widescreen / YouTube'
                      : r === '9:16'
                        ? 'Reels / Shorts / TikTok'
                        : r === '1:1'
                          ? 'Square Post'
                          : 'Portrait / 3:4',
                }))}
                onChange={(val) => {
                  if (effectiveMode === 'video') {
                    setVideoRatio(val as '16:9' | '9:16');
                  } else {
                    setImageRatio(val as ImageAspectRatio);
                  }
                }}
                ariaLabel="Aspect Ratio"
                title="Choose Aspect Ratio"
                menuWidthClass="w-48"
              />

              {/* Compact Style / Camera Dropdown */}
              {effectiveMode === 'image' ? (
                <CompactSelectPill
                  value={imageStylePreset}
                  prefix="Style"
                  icon={<Palette className="w-3.5 h-3.5 text-amber-500" />}
                  options={[
                    { value: 'Auto', label: 'Auto', hint: 'Best match for your prompt' },
                    { value: 'Photorealistic', label: 'Photorealistic', hint: 'DSLR photo look' },
                    { value: '3D Pixar', label: '3D Pixar', hint: 'Stylized 3D character render' },
                    { value: 'Anime', label: 'Anime', hint: 'Crisp anime illustration' },
                    { value: 'Product Ad', label: 'Product Ad', hint: 'Clean commercial studio' },
                  ]}
                  onChange={setImageStylePreset}
                  ariaLabel="Image Style"
                  title="Choose Visual Style"
                  menuWidthClass="w-52"
                />
              ) : (
                <CompactSelectPill
                  value={videoCameraPreset}
                  prefix="Camera"
                  icon={<Film className="w-3.5 h-3.5 text-amber-500" />}
                  options={[
                    { value: 'Auto', label: 'Auto', hint: 'Natural AI camera motion' },
                    { value: 'Zoom In', label: 'Zoom In', hint: 'Smooth dramatic push-in' },
                    { value: 'Orbit', label: 'Orbit', hint: '360° cinematic arc' },
                    { value: 'Drone Pan', label: 'Drone Pan', hint: 'Wide aerial sweep' },
                    { value: 'Slow-Mo', label: 'Slow-Mo', hint: 'Silky slow-motion capture' },
                  ]}
                  onChange={(cam) => {
                    setVideoCameraPreset(cam);
                    if (cam !== 'Auto' && !prompt.toLowerCase().includes(cam.toLowerCase())) {
                      setPrompt((p) => (p.trim() ? `${p.trim()}, ${cam} camera` : `${cam} camera shot`));
                    }
                  }}
                  ariaLabel="Camera Motion"
                  title="Choose Camera Movement"
                  menuWidthClass="w-52"
                />
              )}

              {/* Video Duration or Image Resolution */}
              {effectiveMode === 'video' ? (
                <CompactSelectPill
                  value={videoDuration}
                  options={VIDEO_DURATIONS.map((d) => ({ value: d, label: d }))}
                  onChange={setVideoDuration}
                  ariaLabel="Video Duration"
                  title="Video Duration"
                  menuWidthClass="w-28"
                />
              ) : (
                imageCaps.supportsImageSize && (
                  <CompactSelectPill
                    value={imageSize}
                    options={(['1K', '2K', '4K'] as const).map((sz) => ({
                      value: sz,
                      label: sz,
                    }))}
                    onChange={setImageSize}
                    ariaLabel="Image Resolution"
                    title="Image Resolution"
                    menuWidthClass="w-28"
                  />
                )
              )}

              {/* Image Batch Count */}
              {effectiveMode === 'image' && !attachedImage && (
                <CompactSelectPill
                  value={batchCount}
                  icon={<Layers className="w-3 h-3 text-amber-500" />}
                  options={([1, 2, 4] as const).map((cnt) => ({
                    value: cnt,
                    label: `${cnt}x`,
                    hint: cnt === 1 ? 'Single image' : `${cnt} variations`,
                  }))}
                  onChange={setBatchCount}
                  ariaLabel="Image Count"
                  title="Number of variations"
                  menuWidthClass="w-36"
                />
              )}

              {/* Attach Reference / Start Frame Image */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={Boolean(generatingMode)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition disabled:opacity-45 ${
                  attachedImage
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                    : 'bg-white dark:bg-[#171717] border-[#E5E5E5] dark:border-[#2e2e2e] text-[#0D0D0D] dark:text-neutral-200 hover:border-amber-500/50'
                }`}
                title={
                  effectiveMode === 'video'
                    ? 'Attach Start Frame Image'
                    : 'Attach Reference Image'
                }
              >
                <ImagePlus className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>{effectiveMode === 'video' ? 'Frame' : 'Reference'}</span>
              </button>
            </div>

            {/* Right Action Button: Create Image / Create Video (or Stop while generating) */}
            <div className="flex items-center gap-2">
              {generatingMode ? (
                <button
                  type="button"
                  data-testid="media-studio-stop-btn"
                  onClick={handleStopGeneration}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="media-studio-create-btn"
                  onClick={() => void handleGenerate()}
                  disabled={!prompt.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold disabled:opacity-45 transition whitespace-nowrap"
                >
                  {effectiveMode === 'video' ? (
                    <Video className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{effectiveMode === 'video' ? 'Create Video' : 'Create Image'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>

      {/* Fullscreen Lightbox Modal */}
      {fullscreenItem && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setFullscreenItem(null)}
        >
          <div
            className="relative max-w-4xl w-full max-h-[90vh] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setFullscreenItem(null)}
              className="self-end p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition"
              aria-label="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
            {fullscreenItem.mediaType === 'video' ? (
              <video
                src={fullscreenItem.mediaDataUrl}
                controls
                autoPlay
                playsInline
                className="max-h-[78vh] max-w-full rounded-2xl bg-black"
              />
            ) : (
              <img
                src={fullscreenItem.mediaDataUrl}
                alt={fullscreenItem.prompt}
                className="max-h-[78vh] max-w-full rounded-2xl object-contain"
              />
            )}
            <p className="text-xs text-neutral-300 text-center max-w-2xl line-clamp-2">
              {fullscreenItem.prompt}
            </p>
          </div>
        </div>
      )}

      {inpaintTarget && (
        <MediaInpaintModal
          open={Boolean(inpaintTarget)}
          imageUrl={inpaintTarget.mediaDataUrl}
          onClose={() => setInpaintTarget(null)}
          onApplyMask={({ maskedBase64, instruction }) => {
            setAttachedImage({
              name: 'inpaint-mask.png',
              mimeType: 'image/png',
              dataBase64: maskedBase64,
              previewUrl: `data:image/png;base64,${maskedBase64}`,
            });
            setPrompt(`Inpaint the amber-highlighted region: ${instruction}`);
            onModeChange('image');
            setStatusNotice('Inpaint mask attached! Click Generate to apply.');
          }}
        />
      )}
    </div>
  );
};
