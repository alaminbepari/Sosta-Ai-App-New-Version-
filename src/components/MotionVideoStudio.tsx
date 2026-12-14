import { useEffect, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { api } from '../lib/api';
import {
  ChatWorkspace,
  type AdminMotionModelOption,
  type MotionNavigationRequest,
} from './motion-studio/ChatWorkspace';

interface MotionVideoStudioProps {
  onBack?: () => void;
  onOpenUpgrade?: () => void;
  initialAllowed?: boolean;
  motionRequest?: MotionNavigationRequest;
  onActiveSessionChange?: (sessionId: string | null) => void;
}

export function MotionVideoStudio({
  onBack,
  onOpenUpgrade,
  initialAllowed = true,
  motionRequest,
  onActiveSessionChange,
}: MotionVideoStudioProps) {
  const [configLoading, setConfigLoading] = useState(true);
  const [studioEnabled, setStudioEnabled] = useState(true);
  const [planAllowed, setPlanAllowed] = useState(initialAllowed);
  const [voiceoverEnabled, setVoiceoverEnabled] = useState(true);
  const [adminModels, setAdminModels] = useState<AdminMotionModelOption[]>([]);
  const [duoStoryModels, setDuoStoryModels] = useState<AdminMotionModelOption[]>([]);
  const [duoAnimationModels, setDuoAnimationModels] = useState<AdminMotionModelOption[]>([]);
  const [defaultStoryModelId, setDefaultStoryModelId] = useState<string>('auto');
  const [defaultAnimationModelId, setDefaultAnimationModelId] = useState<string>('auto');

  useEffect(() => {
    let cancelled = false;
    setConfigLoading(true);
    api
      .getMotionVideoConfig()
      .then((cfg) => {
        if (cancelled) return;
        setStudioEnabled(cfg.enabled);
        setPlanAllowed(cfg.planAllowed !== false);
        setVoiceoverEnabled(cfg.voiceoverEnabled !== false);
        if (Array.isArray(cfg.adminModels) && cfg.adminModels.length > 0) {
          setAdminModels(cfg.adminModels);
        }
        if (Array.isArray(cfg.duoStoryModels) && cfg.duoStoryModels.length > 0) {
          setDuoStoryModels(cfg.duoStoryModels);
        }
        if (Array.isArray(cfg.duoAnimationModels) && cfg.duoAnimationModels.length > 0) {
          setDuoAnimationModels(cfg.duoAnimationModels);
        }
        if (cfg.defaultStoryModelId) {
          setDefaultStoryModelId(cfg.defaultStoryModelId);
        }
        if (cfg.defaultAnimationModelId) {
          setDefaultAnimationModelId(cfg.defaultAnimationModelId);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setConfigLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (configLoading) {
    return (
      <div className="h-full flex items-center justify-center bg-white dark:bg-[#171717] text-[#5C5C5C] dark:text-neutral-300 text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
        <span>Loading AI Motion Studio...</span>
      </div>
    );
  }

  if (!studioEnabled || !planAllowed) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-white dark:bg-[#171717] text-[#0D0D0D] dark:text-neutral-100">
        <div className="max-w-md w-full rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#212121] p-7 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-amber-500/15 text-amber-500 mx-auto flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold">
            {!studioEnabled ? 'AI Motion Studio Disabled' : 'Upgrade to Unlock AI Motion Studio'}
          </h2>
          <p className="text-xs text-[#6B6B6B] dark:text-neutral-400 leading-relaxed">
            {!studioEnabled
              ? 'An administrator has temporarily disabled AI Motion Studio.'
              : 'Upgrade your workspace plan to access AI Motion Video Studio.'}
          </p>
          <div className="flex gap-2">
            {studioEnabled && onOpenUpgrade && (
              <button
                type="button"
                onClick={onOpenUpgrade}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 text-neutral-950 text-xs font-semibold"
              >
                View Plans
              </button>
            )}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="flex-1 py-2.5 rounded-xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#171717] text-xs font-medium text-[#0D0D0D] dark:text-neutral-200"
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
    <ChatWorkspace
      onBack={onBack}
      adminModels={adminModels}
      duoStoryModels={duoStoryModels}
      duoAnimationModels={duoAnimationModels}
      defaultStoryModelId={defaultStoryModelId}
      defaultAnimationModelId={defaultAnimationModelId}
      voiceoverEnabled={voiceoverEnabled}
      motionRequest={motionRequest}
      onActiveSessionChange={onActiveSessionChange}
    />
  );
}
