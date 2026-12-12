import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  FileText,
  Film,
  Loader2,
  Lock,
  Mic,
  RefreshCw,
  Save,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_MOTION_ALLOWED_PLAN_SLUGS,
  DEFAULT_MOTION_VIDEO_CONFIG,
  MOTION_DURATIONS,
  MOTION_NO_PLANS_SENTINEL,
  MOTION_VOICE_OPTIONS,
  type MotionDurationSec,
  type MotionVideoAdminConfig,
  type MotionVoiceName,
} from '../../shared/motionVideo';
import type { AIModelRecord } from '../../shared/types';
import { api } from '../lib/api';

interface AdminMotionVideoPanelProps {
  onSaved?: (message: string) => void;
}

interface PlanSummary {
  id: string;
  slug: string;
  name: string;
  tierLevel: number;
  isActive: boolean;
}

interface ResolvedModelSummary {
  id: string;
  displayName: string;
  modelKey: string;
  providerSlug: string;
}

const PIPELINE_GUIDE = [
  {
    stage: 'Step 1 & 2 · Voiceover Script',
    modelHint: 'GPT-5 / GPT-4o (Recommended)',
    strength:
      'Strongest natural spoken storytelling in Bangla, Banglish, and English with accurate reference-image understanding.',
  },
  {
    stage: 'Step 3A · Voiceover Audio',
    modelHint: 'Gemini Neural TTS (gemini-3.8-flash-lite-tts)',
    strength:
      'Generates studio-grade voiceover WAV clips per scene and computes exact audio duration so visuals sync cleanly.',
  },
  {
    stage: 'Step 3B & 3C · Storyboard & Canvas Animation',
    modelHint: 'Claude Sonnet (3.7 / 4 / 5.5) or Claude Opus',
    strength:
      'Best creative motion timing, zero-clip typography layouts, and deterministic HTML5 Canvas 2D choreography for MP4 export.',
  },
];

export function AdminMotionVideoPanel({ onSaved }: AdminMotionVideoPanelProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [config, setConfig] = useState<MotionVideoAdminConfig>(DEFAULT_MOTION_VIDEO_CONFIG);
  const [models, setModels] = useState<AIModelRecord[]>([]);
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [geminiVoiceoverReady, setGeminiVoiceoverReady] = useState(false);
  const [resolved, setResolved] = useState<{
    script: ResolvedModelSummary | null;
    storyboard: ResolvedModelSummary | null;
    renderCode: ResolvedModelSummary | null;
  }>({ script: null, storyboard: null, renderCode: null });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminGetMotionVideo();
      setConfig(data.config);
      setModels(data.models);
      setPlans(data.plans);
      setGeminiVoiceoverReady(data.geminiVoiceoverReady);
      setResolved(data.resolved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Motion Video configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const sortedModels = useMemo(() => {
    return [...models].sort((a, b) => {
      const aConf = a.providerConfigured ? 0 : 1;
      const bConf = b.providerConfigured ? 0 : 1;
      if (aConf !== bConf) return aConf - bConf;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [models]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminUpdateMotionVideo(config);
      setConfig(res.config);
      setGeminiVoiceoverReady(res.geminiVoiceoverReady);
      setResolved(res.resolved);
      const msg = 'AI Motion Video Studio 3-AI pipeline settings saved.';
      setNotice(msg);
      onSaved?.(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Motion Video settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyRecommendedTrio = () => {
    const configured = sortedModels.filter((m) => m.providerConfigured);
    const bestGpt =
      configured.find(
        (m) =>
          /gpt-?(5|6|4o|4\.1)/i.test(`${m.modelKey} ${m.displayName}`) &&
          !/mini|nano|image|tts/i.test(m.modelKey)
      ) || configured.find((m) => /gpt/i.test(`${m.modelKey} ${m.displayName}`));

    const bestClaude =
      configured.find((m) => /claude.*sonnet/i.test(`${m.modelKey} ${m.displayName}`)) ||
      configured.find((m) => /claude.*opus/i.test(`${m.modelKey} ${m.displayName}`)) ||
      configured.find((m) => /claude/i.test(`${m.modelKey} ${m.displayName}`));

    setConfig((prev) => ({
      ...prev,
      scriptModelId: bestGpt ? bestGpt.id : 'auto',
      voiceoverEnabled: true,
      defaultVoiceName: prev.defaultVoiceName || 'Kore',
      storyboardModelId: bestClaude ? bestClaude.id : 'auto',
      renderCodeModelId: bestClaude ? bestClaude.id : 'auto',
      fallbackToAutoIfUnavailable: true,
    }));

    setNotice(
      `Recommended Trio selected: Script -> ${bestGpt?.displayName || 'Auto (GPT)'}, Voiceover -> Gemini TTS, Animation -> ${bestClaude?.displayName || 'Auto (Claude)'}. Click Save Changes to apply.`
    );
  };

  const toggleAllowedPlan = (slug: string) => {
    const normalized = slug.toLowerCase();
    setConfig((prev) => {
      const currentExplicit =
        prev.allowedPlanSlugs.length === 0
          ? plans.map((p) => p.slug.toLowerCase())
          : prev.allowedPlanSlugs.filter((s) => s !== MOTION_NO_PLANS_SENTINEL);
      const exists = currentExplicit.includes(normalized);
      const next = exists
        ? currentExplicit.filter((s) => s !== normalized)
        : [...currentExplicit, normalized];
      return {
        ...prev,
        allowedPlanSlugs: next.length === 0 ? [MOTION_NO_PLANS_SENTINEL] : next,
      };
    });
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-10 flex items-center justify-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading AI Motion Video Studio settings...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <Film className="w-5 h-5 text-[#4F6BFF]" />
            <span>AI Motion Video Studio Control Panel</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
            Manage the 3-AI Motion Video pipeline: GPT for Voiceover Scripts, Gemini TTS for Narration Audio, and Claude for Synced Storyboards &amp; HTML5 Canvas Animation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2234] inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-9 px-4 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5CF0] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Changes</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Active 3-AI Engine Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Step 1–2 · Voiceover Script
          </p>
          <p className="mt-1 text-sm font-semibold text-slate-950 dark:text-white">
            {resolved.script ? resolved.script.displayName : 'No configured AI key'}
          </p>
          {resolved.script && (
            <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {resolved.script.providerSlug} · {resolved.script.modelKey}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Step 3A · Voiceover Audio
          </p>
          <p className="mt-1 text-sm font-semibold text-slate-950 dark:text-white">
            {config.voiceoverEnabled
              ? geminiVoiceoverReady
                ? `Gemini TTS (${config.defaultVoiceName})`
                : 'Gemini Key Missing'
              : 'Disabled (Silent Videos)'}
          </p>
          <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
            gemini-3.8-flash-lite-tts · WAV sync
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Step 3B · Synced Animation
          </p>
          <p className="mt-1 text-sm font-semibold text-slate-950 dark:text-white">
            {resolved.renderCode ? resolved.renderCode.displayName : 'No configured AI key'}
          </p>
          {resolved.renderCode && (
            <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {resolved.renderCode.providerSlug} · {resolved.renderCode.modelKey}
            </p>
          )}
        </div>
      </div>

      {/* Model Assignment & Controls Card */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#1E2538]">
          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
              3-AI Pipeline Model Routing
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Customize which model powers Voiceover Script, Gemini TTS narration, Visual Storyboard, and Canvas Animation.
            </p>
          </div>
          <button
            type="button"
            onClick={handleApplyRecommendedTrio}
            className="h-8 px-3 rounded-lg border border-[#4F6BFF]/40 bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF] hover:bg-[#4F6BFF]/15 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Apply Recommended Trio</span>
          </button>
        </div>

        {/* Master Enable Toggle */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Enable AI Motion Video Studio
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Allow signed-in users to create voiceover-synced motion graphics videos and download MP4 files.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            onClick={() => setConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              config.enabled ? 'bg-[#4F6BFF]' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                config.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* 4 Pipeline Controls Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Step 1-2: GPT Script Model */}
          <div className="space-y-1.5">
            <label
              htmlFor="mv-script-model"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5 text-[#4F6BFF]" />
              <span>Step 1 &amp; 2 · Voiceover Script Model (GPT)</span>
            </label>
            <select
              id="mv-script-model"
              value={config.scriptModelId}
              onChange={(e) => setConfig((prev) => ({ ...prev, scriptModelId: e.target.value }))}
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
            >
              <option value="auto">Auto — Best Configured GPT / Active Model</option>
              {sortedModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} ({m.providerName}){m.providerConfigured ? '' : ' — API key missing'}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Writes and revises the scene-by-scene spoken script (analyzes optional Reference Image).
            </p>
          </div>

          {/* Step 3A: Gemini Voiceover Toggle & Default Voice */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="mv-default-voice"
                className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
              >
                <Mic className="w-3.5 h-3.5 text-[#4F6BFF]" />
                <span>Step 3A · Gemini Voiceover &amp; Default Voice</span>
              </label>
              <button
                type="button"
                role="switch"
                aria-checked={config.voiceoverEnabled}
                onClick={() =>
                  setConfig((prev) => ({ ...prev, voiceoverEnabled: !prev.voiceoverEnabled }))
                }
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  config.voiceoverEnabled ? 'bg-[#4F6BFF]' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    config.voiceoverEnabled ? 'translate-x-4' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            <select
              id="mv-default-voice"
              disabled={!config.voiceoverEnabled}
              value={config.defaultVoiceName}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  defaultVoiceName: e.target.value as MotionVoiceName,
                }))
              }
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF] disabled:opacity-50"
            >
              {MOTION_VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} — {v.tone}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Synthesizes real narration audio via Gemini TTS and locks scene durations to spoken timing.
            </p>
          </div>

          {/* Step 3B: Claude Storyboard Model */}
          <div className="space-y-1.5">
            <label
              htmlFor="mv-storyboard-model"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#4F6BFF]" />
              <span>Step 3B · Visual Storyboard Model (Claude)</span>
            </label>
            <select
              id="mv-storyboard-model"
              value={config.storyboardModelId}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, storyboardModelId: e.target.value }))
              }
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
            >
              <option value="auto">Auto — Best Configured Claude / Active Model</option>
              {sortedModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} ({m.providerName}){m.providerConfigured ? '' : ' — API key missing'}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Choreographs on-screen headlines, palette, reference-image placement, and revisions synced to voiceover.
            </p>
          </div>

          {/* Step 3C: Claude Animation Code Model */}
          <div className="space-y-1.5">
            <label
              htmlFor="mv-render-model"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <Cpu className="w-3.5 h-3.5 text-[#4F6BFF]" />
              <span>Step 3C · HTML5 Canvas Animation Model (Claude)</span>
            </label>
            <select
              id="mv-render-model"
              value={config.renderCodeModelId}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, renderCodeModelId: e.target.value }))
              }
              className="w-full h-10 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
            >
              <option value="auto">Auto — Best Configured Claude / Active Model</option>
              {sortedModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} ({m.providerName}){m.providerConfigured ? '' : ' — API key missing'}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Generates deterministic Canvas 2D / GSAP-style animation frame code muxed with audio into MP4.
            </p>
          </div>
        </div>

        {/* Fallback Toggle */}
        <div className="flex items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-[#1A2030]">
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              Automatic Fallback if Selected Model Key is Unavailable
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              If a chosen model is disabled or missing its API key, gracefully fall back to Auto routing.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.fallbackToAutoIfUnavailable}
            onClick={() =>
              setConfig((prev) => ({
                ...prev,
                fallbackToAutoIfUnavailable: !prev.fallbackToAutoIfUnavailable,
              }))
            }
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              config.fallbackToAutoIfUnavailable ? 'bg-[#4F6BFF]' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                config.fallbackToAutoIfUnavailable ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Max Duration & Allowed Plans */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2 border-t border-slate-100 dark:border-[#1A2030]">
          <div className="space-y-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
              Maximum Allowed Video Duration
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0E17]">
              {MOTION_DURATIONS.map((dur) => {
                const active = config.maxDurationSec === dur;
                return (
                  <button
                    key={dur}
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({ ...prev, maxDurationSec: dur as MotionDurationSec }))
                    }
                    className={`py-1.5 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                      active
                        ? 'bg-white dark:bg-[#1E2538] text-slate-950 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {dur}s
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Allowed Subscription Packages
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {config.allowedPlanSlugs.length === 0
                  ? 'All signed-in plans'
                  : config.allowedPlanSlugs.includes(MOTION_NO_PLANS_SENTINEL)
                  ? 'Admin only (all plans blocked)'
                  : `${config.allowedPlanSlugs.length} package${config.allowedPlanSlugs.length === 1 ? '' : 's'} allowed`}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {plans.map((plan) => {
                const slug = plan.slug.toLowerCase();
                const isNone = config.allowedPlanSlugs.includes(MOTION_NO_PLANS_SENTINEL);
                const selected =
                  !isNone &&
                  (config.allowedPlanSlugs.length === 0 || config.allowedPlanSlugs.includes(slug));
                return (
                  <button
                    key={plan.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleAllowedPlan(plan.slug)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                      selected
                        ? 'border-[#4F6BFF] bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF]'
                        : 'border-slate-200 dark:border-[#242B3E] text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    {selected ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Lock className="w-3 h-3 shrink-0 opacity-70" />
                    )}
                    <span>{plan.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    allowedPlanSlugs: [...DEFAULT_MOTION_ALLOWED_PLAN_SLUGS],
                  }))
                }
                className="font-medium text-[#3B5BFF] dark:text-[#8BA1FF] hover:underline underline-offset-4"
              >
                Reset to Default (Pro+ only)
              </button>
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, allowedPlanSlugs: [] }))}
                className="font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white underline underline-offset-4"
              >
                Allow all packages
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Free and Starter are blocked by default. Toggle any package above and click Save Changes to update access immediately.
            </p>
          </div>
        </div>
      </div>

      {/* 3-AI Pipeline Recommendation Guide */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
            Recommended 3-AI Motion Video Architecture
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Each AI handles what it does best so every video gets natural speech, crisp visual pacing, and reliable MP4 output.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-[#1A2030]">
          {PIPELINE_GUIDE.map((item) => (
            <div key={item.stage} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  {item.stage}
                </span>
                <span className="text-[11px] text-[#3B5BFF] dark:text-[#8BA1FF] font-medium">
                  · {item.modelHint}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {item.strength}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
