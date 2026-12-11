import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  Film,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  MOTION_ASPECT_RATIOS,
  MOTION_DURATIONS,
  MOTION_VISUAL_STYLES,
  getDefaultThemeForStyle,
  rebalanceSceneDurations,
  type MotionAspectRatio,
  type MotionDurationSec,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionVisualStyle,
} from '../../shared/motionVideo';
import { api } from '../lib/api';
import { buildMotionPlayerSrcDoc } from '../lib/motionVideoRuntime';

interface MotionVideoStudioProps {
  onBack?: () => void;
  onOpenUpgrade?: () => void;
  initialAllowed?: boolean;
}

type StudioStep = 1 | 2 | 3;

const TOPIC_EXAMPLES: ReadonlyArray<{ label: string; text: string; style: MotionVisualStyle }> = [
  {
    label: 'SaaS Product Launch',
    style: 'Tech Explainer',
    text: 'Introduce SostaAI Workspace — one unified AI platform combining GPT, Claude, Gemini, Live Connectors, and Code Studio so teams ship 3x faster at half the cost.',
  },
  {
    label: 'AI Trends Infographic',
    style: 'Infographic',
    text: '2026 Global AI Productivity Report: 78% of developers use AI copilots daily, code delivery speed rose 2.6x, and autonomous agents save 11 hours per week.',
  },
  {
    label: 'Bangla Tech Promo',
    style: 'Dark Neon',
    text: 'স্মার্ট ফ্রিল্যান্সিং ও AI অটোমেশন ২০২৬: কিভাবে ডিজিটাল ক্রিয়েটররা AI টুল ব্যবহার করে ৩ গুণ দ্রুত ভিডিও, ওয়েবসাইট ও কনটেন্ট তৈরি করছে।',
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

export function MotionVideoStudio({
  onBack,
  onOpenUpgrade,
  initialAllowed = true,
}: MotionVideoStudioProps) {
  const [step, setStep] = useState<StudioStep>(1);

  // Step 1 inputs
  const [topic, setTopic] = useState('');
  const [visualStyle, setVisualStyle] = useState<MotionVisualStyle>('Tech Explainer');
  const [aspectRatio, setAspectRatio] = useState<MotionAspectRatio>('16:9');
  const [durationSec, setDurationSec] = useState<MotionDurationSec>(15);

  // Step 2 storyboard & revision
  const [storyboard, setStoryboard] = useState<MotionStoryboard | null>(null);
  const [revisionPrompt, setRevisionPrompt] = useState('');
  const [activeModelLabel, setActiveModelLabel] = useState<string>('Claude');
  const [maxAllowedDuration, setMaxAllowedDuration] = useState<MotionDurationSec>(60);
  const [configLoading, setConfigLoading] = useState<boolean>(true);
  const [studioEnabled, setStudioEnabled] = useState<boolean>(true);
  const [planAllowed, setPlanAllowed] = useState<boolean>(initialAllowed);

  useEffect(() => {
    let cancelled = false;
    setConfigLoading(true);
    api
      .getMotionVideoConfig()
      .then((cfg) => {
        if (cancelled) return;
        const label =
          cfg.storyboardModelName === cfg.renderCodeModelName
            ? cfg.renderCodeModelName
            : `${cfg.storyboardModelName} + ${cfg.renderCodeModelName}`;
        if (label) setActiveModelLabel(label);
        setStudioEnabled(cfg.enabled);
        setPlanAllowed(cfg.planAllowed !== false);
        setMaxAllowedDuration(cfg.maxDurationSec);
        setDurationSec((prev) => (prev > cfg.maxDurationSec ? cfg.maxDurationSec : prev));
      })
      .catch(() => {
        // Keep initialAllowed fallback if config fetch fails transiently
      })
      .finally(() => {
        if (!cancelled) setConfigLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Step 3 rendered animation
  const [renderCode, setRenderCode] = useState<string>('');
  const [isRendered, setIsRendered] = useState(false);
  const [showCodeDrawer, setShowCodeDrawer] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Loading & feedback states
  const [generatingStoryboard, setGeneratingStoryboard] = useState(false);
  const [revisingStoryboard, setRevisingStoryboard] = useState(false);
  const [renderingVideo, setRenderingVideo] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Player & export state
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState<number>(15);
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const playerSrcDoc = useMemo(() => {
    if (!isRendered || !storyboard) return '';
    return buildMotionPlayerSrcDoc({ storyboard, renderCode });
  }, [isRendered, storyboard, renderCode]);

  const sceneBoundaries = useMemo(() => {
    if (!storyboard) return [];
    let cursor = 0;
    return storyboard.scenes.map((s) => {
      const start = cursor;
      cursor += Math.max(1, s.durationSec);
      return { id: s.id, title: s.title, sceneNumber: s.sceneNumber, start, end: cursor, duration: s.durationSec };
    });
  }, [storyboard]);

  const postToPlayer = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(message, '*');
  }, []);

  // Listen strictly to messages originating from our sandboxed player iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

      if (data.type === 'MOTION_TIME_UPDATE') {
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
          const mimeType = typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : 'video/mp4';
          const ext = typeof data.extension === 'string' && data.extension === 'mp4' ? 'mp4' : 'webm';
          const blob = new Blob([buf], { type: mimeType });
          const url = URL.createObjectURL(blob);
          const safeName = (storyboard?.videoTitle || 'ai-motion-video')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 48) || 'ai-motion-video';
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `${safeName}.${ext}`;
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          setStatusNotice(
            ext === 'mp4'
              ? `Downloaded ${safeName}.mp4 successfully.`
              : `Downloaded ${safeName}.webm (this browser's recorder outputs WebM).`
          );
        }
      } else if (data.type === 'MOTION_EXPORT_ERROR') {
        setExporting(false);
        setExportProgress(0);
        setErrorMsg(typeof data.error === 'string' ? data.error : 'Video export failed in this browser.');
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [storyboard]);

  const handleGenerateStoryboard = async () => {
    const cleanTopic = topic.trim();
    if (cleanTopic.length < 4) {
      setErrorMsg('Please enter a video topic or brief (at least 4 characters).');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setGeneratingStoryboard(true);
    try {
      const res = await api.generateMotionStoryboard({
        topic: cleanTopic,
        visualStyle,
        aspectRatio,
        durationSec,
      });
      setStoryboard(res.storyboard);
      setActiveModelLabel(res.modelDisplayName || 'Claude');
      setTotalDuration(res.storyboard.totalDurationSec);
      setIsRendered(false);
      setRenderCode('');
      setStep(2);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate storyboard.');
    } finally {
      setGeneratingStoryboard(false);
    }
  };

  const handleRequestRevision = async () => {
    if (!storyboard) return;
    const prompt = revisionPrompt.trim();
    if (prompt.length < 3) {
      setErrorMsg('Enter what you would like Claude to revise in the storyboard.');
      return;
    }
    setErrorMsg(null);
    setStatusNotice(null);
    setRevisingStoryboard(true);
    try {
      const res = await api.reviseMotionStoryboard({
        storyboard,
        revisionPrompt: prompt,
      });
      setStoryboard(res.storyboard);
      setActiveModelLabel(res.modelDisplayName || activeModelLabel);
      setRevisionPrompt('');
      setIsRendered(false);
      setStatusNotice('Storyboard revised by Claude. Review the updated scenes below.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to revise storyboard.');
    } finally {
      setRevisingStoryboard(false);
    }
  };

  const handleApproveAndRender = async () => {
    if (!storyboard) return;
    setErrorMsg(null);
    setStatusNotice(null);
    setRenderingVideo(true);
    try {
      const balanced: MotionStoryboard = {
        ...storyboard,
        scenes: rebalanceSceneDurations(storyboard.scenes, storyboard.totalDurationSec),
      };
      setStoryboard(balanced);
      const res = await api.renderMotionVideoCode({ storyboard: balanced });
      setRenderCode(res.renderCode || '');
      setActiveModelLabel(res.modelDisplayName || activeModelLabel);
      setIsRendered(true);
      setIsPlaying(true);
      setCurrentTime(0);
      setTotalDuration(balanced.totalDurationSec);
      setStep(3);
      setStatusNotice('Animation rendered and ready to preview or download.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to render motion video.');
    } finally {
      setRenderingVideo(false);
    }
  };

  const updateScene = (sceneId: string, patch: Partial<MotionStoryboardScene>) => {
    setStoryboard((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        scenes: prev.scenes.map((s) => (s.id === sceneId ? { ...s, ...patch } : s)),
      };
    });
    setIsRendered(false);
  };

  const handleAddScene = () => {
    setStoryboard((prev) => {
      if (!prev || prev.scenes.length >= 12) return prev;
      const nextNum = prev.scenes.length + 1;
      const nextScene: MotionStoryboardScene = {
        id: `scene-${Date.now().toString(36)}`,
        sceneNumber: nextNum,
        durationSec: 4,
        title: `Scene ${nextNum} Highlight`,
        subtitle: 'Add your key point or call-to-action here.',
        visualAnimation: 'Clean kinetic slide-in with geometric accent reveal.',
        accentColor: prev.colorTheme.accent,
        layoutStyle: 'split-stat',
      };
      return {
        ...prev,
        scenes: rebalanceSceneDurations([...prev.scenes, nextScene], prev.totalDurationSec),
      };
    });
    setIsRendered(false);
  };

  const handleRemoveScene = (sceneId: string) => {
    setStoryboard((prev) => {
      if (!prev || prev.scenes.length <= 1) return prev;
      const filtered = prev.scenes.filter((s) => s.id !== sceneId);
      return {
        ...prev,
        scenes: rebalanceSceneDurations(filtered, prev.totalDurationSec),
      };
    });
    setIsRendered(false);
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
    setIsRendered(false);
  };

  const handleTogglePlay = () => {
    if (!isRendered || exporting) return;
    if (isPlaying) {
      postToPlayer({ type: 'MOTION_PAUSE' });
      setIsPlaying(false);
    } else {
      postToPlayer({ type: 'MOTION_PLAY' });
      setIsPlaying(true);
    }
  };

  const handleSeek = (timeSec: number) => {
    if (!isRendered || exporting) return;
    setCurrentTime(timeSec);
    postToPlayer({ type: 'MOTION_SEEK', time: timeSec });
  };

  const handleRestart = () => {
    if (!isRendered || exporting) return;
    setCurrentTime(0);
    setIsPlaying(true);
    postToPlayer({ type: 'MOTION_RESTART' });
  };

  const handleDownloadMp4 = () => {
    if (!isRendered || exporting) return;
    setErrorMsg(null);
    setStatusNotice(null);
    setExporting(true);
    setExportProgress(1);
    postToPlayer({ type: 'MOTION_EXPORT' });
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

  const activeRatio = storyboard?.aspectRatio || aspectRatio;
  const previewStageAspectClass =
    activeRatio === '9:16'
      ? 'w-full max-w-[230px] sm:max-w-[280px] aspect-[9/16] mx-auto'
      : activeRatio === '1:1'
      ? 'w-full max-w-[320px] sm:max-w-[420px] aspect-square mx-auto'
      : 'w-full max-w-[760px] aspect-video mx-auto';

  const previewTheme = storyboard?.colorTheme || getDefaultThemeForStyle(visualStyle);

  if (configLoading && !initialAllowed) {
    return (
      <div className="h-full flex items-center justify-center bg-white dark:bg-[#191919] text-[#6B6B6B] dark:text-[#A1A1AA] text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Checking AI Motion Video access...</span>
      </div>
    );
  }

  if (!studioEnabled || !planAllowed) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-white dark:bg-[#191919]">
        <div className="max-w-md w-full rounded-3xl border border-[#E5E5E5] dark:border-[#2E2E2E] bg-[#FAFAFA] dark:bg-[#202022] p-7 text-center space-y-4">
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
                className="flex-1 h-10 px-4 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                View Plans &amp; Upgrade
              </button>
            )}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="flex-1 h-10 px-4 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A] transition-colors"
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
    <div className="h-full min-h-0 flex flex-col bg-white dark:bg-[#191919] text-[#0D0D0D] dark:text-[#F4F4F6]">
      {/* Studio Step Bar */}
      <div className="shrink-0 border-b border-[#EBEBEB] dark:border-[#2B2B2B] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Film className="w-4 h-4 text-[#0D0D0D] dark:text-white shrink-0" />
          <div className="flex items-center gap-2 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] min-w-0">
            <span className="font-semibold text-[#0D0D0D] dark:text-white whitespace-nowrap">
              AI Motion Video Studio
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">Powered by {activeModelLabel}</span>
          </div>
        </div>

        {/* 3-Step Interactive Progress Tabs */}
        <div
          role="tablist"
          aria-label="Motion video workflow steps"
          className="flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F5] dark:bg-[#232325]"
        >
          {(
            [
              { id: 1, label: '01. Input' },
              { id: 2, label: '02. Storyboard' },
              { id: 3, label: '03. Render & MP4' },
            ] as const
          ).map((item) => {
            const disabled =
              (item.id === 2 && !storyboard) || (item.id === 3 && !isRendered);
            const active = step === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={disabled}
                onClick={() => !disabled && setStep(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white dark:bg-[#323236] text-[#0D0D0D] dark:text-white shadow-xs'
                    : disabled
                    ? 'text-[#A1A1AA] dark:text-[#55555C] cursor-not-allowed'
                    : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split Studio Workspace: vertical stack on mobile (zero overlap), 2-column studio split on desktop */}
      <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden flex flex-col lg:grid lg:grid-cols-[minmax(380px,470px)_1fr]">
        {/* LEFT PANE: 3-Step Creation, Storyboard Editing & Revision */}
        <div className="shrink-0 lg:shrink lg:min-h-0 lg:overflow-y-auto border-b lg:border-b-0 lg:border-r border-[#EBEBEB] dark:border-[#2B2B2B] p-4 sm:p-6 space-y-5">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {statusNotice && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
              <Check className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{statusNotice}</span>
            </div>
          )}

          {/* STEP 1: INPUT FORM */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-lg font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
                  1. Describe Your Motion Video
                </h2>
                <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
                  Share your topic or key facts. Claude will craft a scene-by-scene storyboard you can refine before rendering.
                </p>
              </div>

              {/* Topic Textarea */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="motion-topic-input"
                    className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7]"
                  >
                    Video Topic / Information
                  </label>
                  <span className="text-[11px] text-[#71717A] tabular-nums">
                    {topic.length} / 2500
                  </span>
                </div>
                <textarea
                  id="motion-topic-input"
                  rows={5}
                  maxLength={2500}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Write your topic, product pitch, data points, or script ideas in English or বাংলা..."
                  className="w-full rounded-2xl border border-[#E2E2E6] dark:border-[#333338] bg-[#FAFAFB] dark:bg-[#222225] px-3.5 py-3 text-sm text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white resize-y transition-colors"
                />
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-[#71717A] mr-1">Try an example:</span>
                  {TOPIC_EXAMPLES.map((ex) => (
                    <button
                      key={ex.label}
                      type="button"
                      onClick={() => {
                        setTopic(ex.text);
                        setVisualStyle(ex.style);
                      }}
                      className="text-[11.5px] font-medium text-[#3F3F46] dark:text-[#D4D4D8] hover:text-[#0D0D0D] dark:hover:text-white underline underline-offset-4 decoration-[#D4D4D8] dark:decoration-[#52525B] px-1 py-0.5"
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Visual Style Selector */}
              <div className="space-y-2.5">
                <label className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block">
                  Visual Style
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {MOTION_VISUAL_STYLES.map((item) => {
                    const selected = visualStyle === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setVisualStyle(item.id)}
                        className={`text-left rounded-2xl border p-3.5 transition-all ${
                          selected
                            ? 'border-[#0D0D0D] dark:border-white bg-[#F5F5F7] dark:bg-[#26262A]'
                            : 'border-[#E5E5E8] dark:border-[#303035] bg-white dark:bg-[#1E1E21] hover:border-[#BDBDC4] dark:hover:border-[#4A4A52]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white">
                            {item.id}
                          </span>
                          <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
                            <span
                              className="w-3 h-3 rounded-full border border-black/15"
                              style={{ backgroundColor: item.defaultTheme.background }}
                            />
                            <span
                              className="w-3 h-3 rounded-full border border-black/15"
                              style={{ backgroundColor: item.defaultTheme.accent }}
                            />
                          </span>
                        </div>
                        <p className="mt-1 text-[11.5px] leading-snug text-[#636366] dark:text-[#A1A1AA]">
                          {item.tagline}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Aspect Ratio & Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block">
                    Aspect Ratio
                  </span>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F4F4F5] dark:bg-[#232325]">
                    {MOTION_ASPECT_RATIOS.map((ar) => {
                      const active = aspectRatio === ar.id;
                      return (
                        <button
                          key={ar.id}
                          type="button"
                          onClick={() => setAspectRatio(ar.id)}
                          className={`py-2 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                            active
                              ? 'bg-white dark:bg-[#323236] text-[#0D0D0D] dark:text-white shadow-xs'
                              : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                          }`}
                        >
                          {ar.id}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block">
                    Duration
                  </span>
                  <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F4F4F5] dark:bg-[#232325]">
                    {MOTION_DURATIONS.map((dur) => {
                      const active = durationSec === dur;
                      const locked = dur > maxAllowedDuration;
                      return (
                        <button
                          key={dur}
                          type="button"
                          disabled={locked}
                          title={locked ? `Max allowed duration is ${maxAllowedDuration}s` : undefined}
                          onClick={() => !locked && setDurationSec(dur)}
                          className={`py-2 rounded-lg text-xs font-semibold tabular-nums transition-colors ${
                            active
                              ? 'bg-white dark:bg-[#323236] text-[#0D0D0D] dark:text-white shadow-xs'
                              : locked
                              ? 'text-[#A1A1AA] dark:text-[#52525B] cursor-not-allowed'
                              : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                          }`}
                        >
                          {dur}s
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={generatingStoryboard}
                onClick={handleGenerateStoryboard}
                className="w-full h-11 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {generatingStoryboard ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Claude is crafting your storyboard...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Generate Storyboard</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* STEP 2: AI STORYBOARD REVIEW, MANUAL EDIT & CLAUDE REVISION */}
          {step === 2 && storyboard && (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
                    2. Review &amp; Edit Storyboard
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                    {storyboard.visualStyle} · {storyboard.aspectRatio} · {storyboard.totalDurationSec}s · {storyboard.scenes.length} scenes
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white whitespace-nowrap"
                >
                  Change brief
                </button>
              </div>

              {/* Video Title & Theme Palette Controls */}
              <div className="space-y-3 pb-4 border-b border-[#EBEBEB] dark:border-[#2C2C30]">
                <div>
                  <label
                    htmlFor="motion-video-title"
                    className="text-[11.5px] font-medium text-[#52525B] dark:text-[#A1A1AA] block mb-1"
                  >
                    Video Title
                  </label>
                  <input
                    id="motion-video-title"
                    type="text"
                    value={storyboard.videoTitle}
                    onChange={(e) => {
                      setStoryboard({ ...storyboard, videoTitle: e.target.value });
                      setIsRendered(false);
                    }}
                    className="w-full rounded-xl border border-[#E2E2E6] dark:border-[#333338] bg-[#FAFAFB] dark:bg-[#222225] px-3 py-2 text-sm font-medium text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    Color Theme: <strong className="text-[#0D0D0D] dark:text-white">{storyboard.colorTheme.themeName}</strong>
                  </span>
                  <div className="flex items-center gap-3">
                    {(
                      [
                        { key: 'background', label: 'BG' },
                        { key: 'primary', label: 'Primary' },
                        { key: 'accent', label: 'Accent' },
                      ] as const
                    ).map((swatch) => (
                      <label key={swatch.key} className="inline-flex items-center gap-1.5 text-[11px] text-[#52525B] dark:text-[#A1A1AA] cursor-pointer">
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
              </div>

              {/* Editable Scene-by-Scene List */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7]">
                    Scenes
                  </span>
                  <button
                    type="button"
                    disabled={storyboard.scenes.length >= 12}
                    onClick={handleAddScene}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add scene</span>
                  </button>
                </div>

                <div className="divide-y divide-[#EBEBEB] dark:divide-[#2C2C30] border border-[#E5E5E8] dark:border-[#303035] rounded-2xl overflow-hidden bg-white dark:bg-[#1E1E21]">
                  {storyboard.scenes.map((scene, idx) => (
                    <div key={scene.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0D0D0D] dark:text-white tabular-nums">
                          Scene {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="flex items-center gap-2.5">
                          <label className="inline-flex items-center gap-1 text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                            <span>Sec</span>
                            <input
                              type="number"
                              min={2}
                              max={25}
                              value={scene.durationSec}
                              onChange={(e) =>
                                updateScene(scene.id, {
                                  durationSec: Math.max(2, Math.min(25, Number(e.target.value) || 2)),
                                })
                              }
                              className="w-12 rounded-md border border-[#E2E2E6] dark:border-[#38383E] bg-[#FAFAFB] dark:bg-[#26262A] px-1.5 py-0.5 text-xs text-center tabular-nums text-[#0D0D0D] dark:text-white"
                            />
                          </label>
                          <input
                            type="color"
                            aria-label={`Scene ${idx + 1} accent color`}
                            value={scene.accentColor}
                            onChange={(e) => updateScene(scene.id, { accentColor: e.target.value })}
                            className="w-5 h-5 rounded cursor-pointer border border-black/15 bg-transparent p-0"
                          />
                          {storyboard.scenes.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Remove scene ${idx + 1}`}
                              onClick={() => handleRemoveScene(scene.id)}
                              className="p-1 text-[#71717A] hover:text-red-600 dark:hover:text-red-400 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <input
                        type="text"
                        value={scene.title}
                        onChange={(e) => updateScene(scene.id, { title: e.target.value })}
                        placeholder="Scene title"
                        className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-[#FAFAFB] dark:bg-[#252529] px-2.5 py-1.5 text-[13px] font-semibold text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                      />

                      <textarea
                        rows={2}
                        value={scene.subtitle}
                        onChange={(e) => updateScene(scene.id, { subtitle: e.target.value })}
                        placeholder="Subtitle / supporting text"
                        className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-[#FAFAFB] dark:bg-[#252529] px-2.5 py-1.5 text-xs text-[#3F3F46] dark:text-[#D4D4D8] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white resize-none"
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_115px] gap-2">
                        <input
                          type="text"
                          value={scene.visualAnimation}
                          onChange={(e) => updateScene(scene.id, { visualAnimation: e.target.value })}
                          placeholder="Visual animation choreography"
                          className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-transparent px-2.5 py-1.5 text-[11.5px] text-[#52525B] dark:text-[#A1A1AA] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                        />
                        <input
                          type="text"
                          value={scene.metricHighlight || ''}
                          onChange={(e) =>
                            updateScene(scene.id, {
                              metricHighlight: e.target.value.trim() ? e.target.value : undefined,
                            })
                          }
                          placeholder="Stat (e.g. 3x)"
                          className="w-full rounded-lg border border-[#E5E5E8] dark:border-[#34343A] bg-transparent px-2.5 py-1.5 text-[11.5px] font-mono text-[#52525B] dark:text-[#A1A1AA] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Request Revision with Claude */}
              <div className="space-y-2 pt-1">
                <label
                  htmlFor="motion-revision-input"
                  className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block"
                >
                  Request Revision from Claude
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="motion-revision-input"
                    type="text"
                    value={revisionPrompt}
                    onChange={(e) => setRevisionPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !revisingStoryboard) {
                        e.preventDefault();
                        handleRequestRevision();
                      }
                    }}
                    placeholder="e.g. Make Scene 2 punchier, add a pricing CTA at the end..."
                    className="flex-1 min-w-0 rounded-xl border border-[#E2E2E6] dark:border-[#333338] bg-[#FAFAFB] dark:bg-[#222225] px-3 py-2 text-xs text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white"
                  />
                  <button
                    type="button"
                    disabled={revisingStoryboard || !revisionPrompt.trim()}
                    onClick={handleRequestRevision}
                    className="h-9 px-3.5 rounded-xl border border-[#DCDCE0] dark:border-[#3A3A40] bg-white dark:bg-[#26262A] text-xs font-semibold text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F5] dark:hover:bg-[#323238] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 transition-colors"
                  >
                    {revisingStoryboard ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>Revise</span>
                  </button>
                </div>
              </div>

              {/* Step 2 -> Step 3 Primary CTA */}
              <button
                type="button"
                disabled={renderingVideo || revisingStoryboard}
                onClick={handleApproveAndRender}
                className="w-full h-11 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {renderingVideo ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Claude is generating Canvas animation...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" />
                    <span>Approve &amp; Render Video</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* STEP 3: APPROVED SCENE NAVIGATION & EXPORT CONTROLS */}
          {step === 3 && storyboard && (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
                    3. Motion Video Ready
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                    {storyboard.videoTitle} · {storyboard.aspectRatio} · {storyboard.totalDurationSec}s
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
                >
                  Edit storyboard
                </button>
              </div>

              {/* Clickable Scene Jump List */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-[#18181B] dark:text-[#E4E4E7] block">
                  Scene Timeline
                </span>
                <div className="divide-y divide-[#EBEBEB] dark:divide-[#2C2C30] border border-[#E5E5E8] dark:border-[#303035] rounded-2xl overflow-hidden">
                  {sceneBoundaries.map((sb, idx) => {
                    const isCurrent = idx === activeSceneIndex;
                    return (
                      <button
                        key={sb.id}
                        type="button"
                        onClick={() => handleSeek(sb.start + 0.05)}
                        className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                          isCurrent
                            ? 'bg-[#F4F4F7] dark:bg-[#27272C]'
                            : 'bg-white dark:bg-[#1E1E21] hover:bg-[#FAFAFB] dark:hover:bg-[#232327]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#0D0D0D] dark:text-white truncate">
                            {String(sb.sceneNumber).padStart(2, '0')}. {sb.title}
                          </div>
                          <div className="text-[11px] text-[#71717A] dark:text-[#A1A1AA] font-mono tabular-nums mt-0.5">
                            {formatTimeSec(sb.start)} – {formatTimeSec(sb.end)}
                          </div>
                        </div>
                        <span className="text-[11px] font-medium text-[#52525B] dark:text-[#A1A1AA] tabular-nums shrink-0">
                          {sb.duration}s
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Primary Export & Re-render Actions */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={exporting || !isRendered}
                  onClick={handleDownloadMp4}
                  className="w-full h-11 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {exporting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span className="tabular-nums">Encoding MP4 · {exportProgress}%</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Download MP4</span>
                    </>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={renderingVideo || exporting}
                    onClick={handleApproveAndRender}
                    className="h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-white dark:bg-[#222226] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F5] dark:hover:bg-[#2B2B30] inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${renderingVideo ? 'animate-spin' : ''}`} />
                    <span>Regenerate Motion</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep(1);
                      setIsRendered(false);
                      setStoryboard(null);
                      setRenderCode('');
                      setErrorMsg(null);
                      setStatusNotice(null);
                    }}
                    className="h-9 rounded-xl border border-[#E2E2E6] dark:border-[#34343A] bg-white dark:bg-[#222226] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F5] dark:hover:bg-[#2B2B30] inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Video</span>
                  </button>
                </div>
              </div>

              {/* Optional Collapsible Generated Canvas Code Inspector */}
              {renderCode && (
                <div className="border border-[#E5E5E8] dark:border-[#303035] rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowCodeDrawer((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-[#3F3F46] dark:text-[#D4D4D8] hover:bg-[#FAFAFB] dark:hover:bg-[#232327]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Generated Canvas Animation Code</span>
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
                          className="inline-flex items-center gap-1 text-[11px] text-[#A1A1AA] hover:text-white"
                        >
                          {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedCode ? 'Copied' : 'Copy code'}</span>
                        </button>
                      </div>
                      <pre className="text-[11px] font-mono overflow-x-auto max-h-56 leading-relaxed">
                        {renderCode}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT PANE: LIVE PREVIEW PLAYER & TIMELINE */}
        <div
          className={`shrink-0 lg:shrink lg:min-h-0 flex flex-col bg-[#F7F7F8] dark:bg-[#121214] p-4 sm:p-6 justify-between gap-4 overflow-hidden ${
            step === 3 ? 'order-first lg:order-none border-b lg:border-b-0 border-[#EBEBEB] dark:border-[#2B2B2B]' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] min-w-0">
            <span className="truncate">
              Live Preview · {storyboard?.aspectRatio || aspectRatio} · {storyboard?.totalDurationSec || durationSec}s · 30 fps
            </span>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white whitespace-nowrap shrink-0"
              >
                Back to Chat
              </button>
            )}
          </div>

          {/* Centered Video Stage — strict aspect container with zero overflow */}
          <div className="w-full lg:flex-1 lg:min-h-0 flex items-center justify-center py-1">
            {isRendered && playerSrcDoc ? (
              <div
                className={`${previewStageAspectClass} relative rounded-2xl overflow-hidden border border-black/10 dark:border-white/10 bg-[#06070A] shadow-lg`}
              >
                <iframe
                  ref={iframeRef}
                  title="AI Motion Video Live Preview"
                  sandbox="allow-scripts"
                  srcDoc={playerSrcDoc}
                  className="w-full h-full border-0 block"
                />
                {exporting && (
                  <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 text-white px-5 text-center">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    <p className="text-sm font-semibold tabular-nums">
                      Recording &amp; encoding video... {exportProgress}%
                    </p>
                    <p className="text-xs text-white/75 max-w-xs">
                      Keep this tab open while frames render cleanly into your downloadable video file.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div
                className={`${previewStageAspectClass} rounded-2xl border border-[#E2E2E6] dark:border-[#2B2B30] overflow-hidden flex flex-col items-center justify-center p-5 sm:p-6 text-center transition-colors`}
                style={{
                  background: `radial-gradient(circle at 30% 25%, ${previewTheme.accent}22, transparent 55%), ${previewTheme.background}`,
                  color: previewTheme.text,
                }}
              >
                <div className="max-w-xs sm:max-w-sm space-y-2">
                  <p
                    className="text-[11px] font-semibold tracking-wider uppercase"
                    style={{ color: previewTheme.accent }}
                  >
                    {storyboard ? `${storyboard.scenes.length} Scenes Drafted` : visualStyle}
                  </p>
                  <h3 className="font-display text-lg sm:text-2xl font-bold leading-tight text-balance">
                    {storyboard
                      ? storyboard.videoTitle
                      : topic.trim()
                      ? topic.trim().slice(0, 84)
                      : 'Your AI Motion Graphics Stage'}
                  </h3>
                  <p
                    className="text-[11.5px] sm:text-xs leading-relaxed"
                    style={{ color: previewTheme.mutedText }}
                  >
                    {storyboard
                      ? 'Review or revise your scenes, then click "Approve & Render Video" to launch the interactive animation player.'
                      : 'Enter your topic and visual style to generate a Claude storyboard, refine scenes, and export MP4.'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Player Controls & Interactive Scrubbing Timeline */}
          <div className="shrink-0 rounded-2xl border border-[#E5E5E8] dark:border-[#2A2A2F] bg-white dark:bg-[#1C1C1F] px-3 sm:px-4 py-2.5 sm:py-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <button
                  type="button"
                  disabled={!isRendered || exporting}
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                  className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] inline-flex items-center justify-center hover:opacity-90 disabled:opacity-35 transition-opacity"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 ml-0.5" />}
                </button>
                <button
                  type="button"
                  disabled={!isRendered || exporting}
                  onClick={handleRestart}
                  aria-label="Restart preview"
                  className="w-8 h-8 shrink-0 rounded-full border border-[#E5E5E8] dark:border-[#34343A] text-[#3F3F46] dark:text-[#D4D4D8] inline-flex items-center justify-center hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A2F] disabled:opacity-35 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <span className="ml-0.5 text-[11px] sm:text-xs font-mono tabular-nums whitespace-nowrap text-[#3F3F46] dark:text-[#D4D4D8]">
                  {formatTimeSec(currentTime)} / {formatTimeSec(totalDuration)}
                </span>
              </div>

              <button
                type="button"
                disabled={!isRendered || exporting}
                onClick={handleDownloadMp4}
                className="h-8 sm:h-9 px-3 sm:px-3.5 shrink-0 rounded-xl bg-[#0D0D0D] hover:bg-[#242426] dark:bg-white dark:hover:bg-[#E4E4E7] text-white dark:text-[#0D0D0D] text-[11.5px] sm:text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-35 transition-colors"
              >
                {exporting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span className="tabular-nums">{exportProgress}%</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>Download MP4</span>
                  </>
                )}
              </button>
            </div>

            {/* Timeline Scrubber */}
            <div className="space-y-1">
              <input
                type="range"
                aria-label="Video playback timeline"
                min={0}
                max={totalDuration || 15}
                step={0.05}
                disabled={!isRendered || exporting}
                value={Math.min(currentTime, totalDuration || 15)}
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="w-full accent-[#0D0D0D] dark:accent-white cursor-pointer disabled:opacity-40"
              />
              {sceneBoundaries.length > 0 && (
                <div className="flex items-center gap-1">
                  {sceneBoundaries.map((sb, idx) => (
                    <button
                      key={sb.id}
                      type="button"
                      disabled={!isRendered || exporting}
                      onClick={() => handleSeek(sb.start + 0.05)}
                      style={{ flexGrow: sb.duration }}
                      title={`Scene ${sb.sceneNumber}: ${sb.title}`}
                      className={`h-1.5 rounded-full transition-colors ${
                        isRendered && idx === activeSceneIndex
                          ? 'bg-[#0D0D0D] dark:bg-white'
                          : 'bg-[#E2E2E6] dark:bg-[#34343A] hover:bg-[#BDBDC4] dark:hover:bg-[#52525B]'
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
