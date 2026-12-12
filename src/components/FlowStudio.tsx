import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Clapperboard, Image as ImageIcon, Lock, Sparkles } from 'lucide-react';
import type { AIModelRecord, UserProfile } from '../../shared/types';
import type { UserQuotaStatus } from '../../shared/quotaPolicy';
import { getAuthToken } from '../lib/api';
import { NATIVE_SPRING } from '../lib/motionConfig';
import { ImageStudio } from './ImageStudio';
import { VideoStudio, type PendingVideoStartFrame } from './VideoStudio';

export type FlowStudioTab = 'images' | 'videos';

interface FlowStudioProps {
  activeTab: FlowStudioTab;
  onTabChange: (tab: FlowStudioTab) => void;
  imageEnabled: boolean;
  videoEnabled: boolean;
  user: UserProfile | null;
  models: AIModelRecord[];
  onCreditsUpdated: (newBalance: number, quotaStatus?: UserQuotaStatus) => void;
  onOpenUpgrade: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
}

async function resolveImageUrlToFrame(
  imageDataUrl: string,
  prompt: string
): Promise<PendingVideoStartFrame | null> {
  const safePrompt = prompt.trim();
  const dataMatch = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(imageDataUrl);
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' =
      rawMime === 'image/jpeg' ? 'image/jpeg' : rawMime === 'image/webp' ? 'image/webp' : 'image/png';
    return {
      id: Date.now(),
      name: 'flow-image-frame.png',
      mimeType,
      dataBase64: dataMatch[2],
      previewUrl: imageDataUrl,
      prompt: safePrompt,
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
      reader.onerror = () => reject(new Error('Failed to encode image frame'));
      reader.readAsDataURL(blob);
    });
    const base64 = dataUrl.split(',')[1] || '';
    if (!base64) return null;
    return {
      id: Date.now(),
      name: 'flow-image-frame.png',
      mimeType,
      dataBase64: base64,
      previewUrl: dataUrl,
      prompt: safePrompt,
    };
  } catch {
    return null;
  }
}

export function FlowStudio({
  activeTab,
  onTabChange,
  imageEnabled,
  videoEnabled,
  user,
  models,
  onCreditsUpdated,
  onOpenUpgrade,
  onOpenAuth,
}: FlowStudioProps) {
  const [pendingFrame, setPendingFrame] = useState<PendingVideoStartFrame | null>(null);

  const effectiveTab: FlowStudioTab =
    activeTab === 'videos' && videoEnabled
      ? 'videos'
      : activeTab === 'images' && imageEnabled
      ? 'images'
      : videoEnabled
      ? 'videos'
      : 'images';

  const [initialTab] = useState<FlowStudioTab>(effectiveTab);
  const [mountedTabs, setMountedTabs] = useState<{ images: boolean; videos: boolean }>(() => ({
    images: effectiveTab === 'images',
    videos: effectiveTab === 'videos',
  }));
  const isImagesActive = effectiveTab === 'images';
  const isVideosActive = effectiveTab === 'videos';
  const hasSwitched = effectiveTab !== initialTab || (mountedTabs.images && mountedTabs.videos);

  useEffect(() => {
    setMountedTabs((prev) => (prev[effectiveTab] ? prev : { ...prev, [effectiveTab]: true }));
  }, [effectiveTab]);

  const handleAnimateInVideo = useCallback(
    async (item: { imageDataUrl: string; prompt: string }) => {
      if (!videoEnabled) return;
      const frame = await resolveImageUrlToFrame(item.imageDataUrl, item.prompt);
      if (frame) {
        setPendingFrame(frame);
      }
      onTabChange('videos');
    },
    [onTabChange, videoEnabled]
  );

  const isFreePlan =
    Boolean(user) &&
    user?.role !== 'admin' &&
    user?.planSlug?.trim().toLowerCase() === 'free';

  if (isFreePlan || (!imageEnabled && !videoEnabled)) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-white dark:bg-[#212121]">
        <div className="max-w-md w-full rounded-3xl border border-[#E5E5E5] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#4F6BFF]/10 text-[#4F6BFF] mx-auto flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-[#0D0D0D] dark:text-white">
              Media Studio Requires a Paid Plan
            </h2>
            <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
              {isFreePlan
                ? 'Media Studio (AI Image & Video generation) is not available on the Free plan. Upgrade to Starter, Pro, Business, or Agency to unlock Media Studio.'
                : 'Media Studio is currently unavailable for your workspace.'}
            </p>
          </div>
          {isFreePlan && (
            <button
              type="button"
              onClick={onOpenUpgrade}
              className="w-full h-10 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              View Plans &amp; Upgrade
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-white dark:bg-[#212121]">
      {/* Google Flow-style unified switcher bar */}
      <div className="shrink-0 border-b border-[#EBEBEB] dark:border-[#2E2E2E] bg-[#FAFAFA]/90 dark:bg-[#1B1B1D]/90 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="hidden sm:flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#2563EB] via-[#7C3AED] to-[#EC4899] text-white inline-flex items-center justify-center shadow-xs shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold text-[#0D0D0D] dark:text-white leading-none">
              Media Studio
            </p>
            <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA] mt-0.5 truncate">
              Image &amp; Video creation workspace
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Media Studio mode"
          data-testid="flow-studio-tabs"
          className="relative inline-flex items-center p-1 rounded-full border border-[#E2E2E2] dark:border-[#36363A] bg-white dark:bg-[#262629] shadow-2xs mx-auto sm:mx-0"
        >
          {imageEnabled && (
            <button
              type="button"
              role="tab"
              aria-selected={isImagesActive}
              data-testid="flow-tab-images"
              onClick={() => onTabChange('images')}
              className={`relative z-10 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                isImagesActive
                  ? 'text-white dark:text-[#0D0D0D]'
                  : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
              }`}
            >
              {isImagesActive && (
                <motion.span
                  layoutId="flow-studio-active-pill"
                  transition={NATIVE_SPRING}
                  className="absolute inset-0 -z-10 rounded-full bg-[#0D0D0D] dark:bg-white shadow-xs"
                />
              )}
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Create Image</span>
            </button>
          )}
          {videoEnabled && (
            <button
              type="button"
              role="tab"
              aria-selected={isVideosActive}
              data-testid="flow-tab-videos"
              onClick={() => onTabChange('videos')}
              className={`relative z-10 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                isVideosActive
                  ? 'text-white dark:text-[#0D0D0D]'
                  : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
              }`}
            >
              {isVideosActive && (
                <motion.span
                  layoutId="flow-studio-active-pill"
                  transition={NATIVE_SPRING}
                  className="absolute inset-0 -z-10 rounded-full bg-[#0D0D0D] dark:bg-white shadow-xs"
                />
              )}
              <Clapperboard className="w-3.5 h-3.5 shrink-0" />
              <span>Create Video</span>
            </button>
          )}
        </div>

        <span className="hidden lg:inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
          <Clapperboard className="w-3.5 h-3.5 text-[#4F6BFF]" />
          <span>Animate any image straight into Video</span>
        </span>
      </div>

      {/* Section-only smooth horizontal slide + scale + fade transition (zero page reload / zero re-mount) */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {imageEnabled && mountedTabs.images && (
          <motion.div
            role="tabpanel"
            aria-hidden={!isImagesActive}
            initial={hasSwitched ? { opacity: 0, x: -32, scale: 0.99 } : false}
            animate={
              isImagesActive
                ? { opacity: 1, x: 0, scale: 1, display: 'block' }
                : { opacity: 0, x: -32, scale: 0.99, transitionEnd: { display: 'none' } }
            }
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            style={{ pointerEvents: isImagesActive ? 'auto' : 'none' }}
            className="absolute inset-0 h-full min-h-0 will-change-transform"
          >
            <ImageStudio
              user={user}
              models={models}
              onCreditsUpdated={onCreditsUpdated}
              onOpenUpgrade={onOpenUpgrade}
              onOpenAuth={onOpenAuth}
              onAnimateInVideo={videoEnabled ? (item) => void handleAnimateInVideo(item) : undefined}
            />
          </motion.div>
        )}

        {videoEnabled && mountedTabs.videos && (
          <motion.div
            role="tabpanel"
            aria-hidden={!isVideosActive}
            initial={hasSwitched ? { opacity: 0, x: 32, scale: 0.99 } : false}
            animate={
              isVideosActive
                ? { opacity: 1, x: 0, scale: 1, display: 'block' }
                : { opacity: 0, x: 32, scale: 0.99, transitionEnd: { display: 'none' } }
            }
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            style={{ pointerEvents: isVideosActive ? 'auto' : 'none' }}
            className="absolute inset-0 h-full min-h-0 will-change-transform"
          >
            <VideoStudio
              user={user}
              models={models}
              onCreditsUpdated={onCreditsUpdated}
              onOpenUpgrade={onOpenUpgrade}
              onOpenAuth={onOpenAuth}
              pendingStartFrame={pendingFrame}
              onPendingStartFrameConsumed={() => setPendingFrame(null)}
            />
          </motion.div>
        )}
      </div>
    </div>
  );
}
