import { Lock } from 'lucide-react';
import type { AIModelRecord, UserProfile } from '../../shared/types';
import type { UserQuotaStatus } from '../../shared/quotaPolicy';
import { UnifiedMediaStudio, type MediaNavigationRequest } from './UnifiedMediaStudio';

export type FlowStudioTab = 'images' | 'videos';

interface FlowStudioProps {
  activeTab: FlowStudioTab;
  onTabChange: (tab: FlowStudioTab) => void;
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

export function FlowStudio({
  activeTab,
  onTabChange,
  imageEnabled,
  videoEnabled,
  user,
  models,
  mediaRequest,
  onActiveSessionChange,
  onCreditsUpdated,
  onOpenUpgrade,
  onOpenAuth,
}: FlowStudioProps) {
  const isFreePlan =
    Boolean(user) &&
    user?.role !== 'admin' &&
    user?.planSlug?.trim().toLowerCase() === 'free';

  if (isFreePlan || (!imageEnabled && !videoEnabled)) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-white dark:bg-[#171717]">
        <div className="max-w-md w-full rounded-3xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#212121] p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-500 mx-auto flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-[#0D0D0D] dark:text-white">
              Media Studio Requires a Paid Plan
            </h2>
            <p className="text-xs text-[#6B6B6B] dark:text-neutral-400 leading-relaxed">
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
    <UnifiedMediaStudio
      mode={activeTab === 'videos' ? 'video' : 'image'}
      onModeChange={(nextMode) => onTabChange(nextMode === 'video' ? 'videos' : 'images')}
      imageEnabled={imageEnabled}
      videoEnabled={videoEnabled}
      user={user}
      models={models}
      mediaRequest={mediaRequest}
      onActiveSessionChange={onActiveSessionChange}
      onCreditsUpdated={onCreditsUpdated}
      onOpenUpgrade={onOpenUpgrade}
      onOpenAuth={onOpenAuth}
    />
  );
}
