import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Film,
  Loader2,
  Lock,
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
  type MotionDurationSec,
  type MotionVideoAdminConfig,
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

const RECOMMENDED_TIERS = [
  {
    tier: 'Best Overall (Recommended)',
    modelHint: 'Claude Sonnet (3.7 / 4 / 5.5)',
    strength:
      'Best balance of creative timing, crisp kinetic typography, bug-free HTML5 Canvas 2D geometry, and fast response times.',
    matchRegex: /claude.*sonnet/i,
  },
  {
    tier: 'Highest Visual Complexity',
    modelHint: 'Claude Opus (4 / 5.5)',
    strength:
      'Top choice for complex multi-scene infographics, layered vector diagrams, and intricate choreography (higher API cost).',
    matchRegex: /claude.*opus/i,
  },
  {
    tier: 'Fast & Cost-Effective',
    modelHint: 'Gemini Pro / Flash · Claude Haiku',
    strength:
      'Great for high-volume users or Step 1 Storyboard & Revisions where speed and lower token cost matter most.',
    matchRegex: /(gemini.*(pro|hydrogen|flash)|claude.*haiku)/i,
  },
  {
    tier: 'Strong Structured Storyboards',
    modelHint: 'GPT-5 / GPT-4o / DeepSeek',
    strength:
      'Clean Bangla/English copywriting and tightly structured scene JSON when paired with Claude Sonnet for animation code.',
    matchRegex: /(gpt-5|gpt-6|gpt-4o|deepseek)/i,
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
  const [resolved, setResolved] = useState<{
    storyboard: ResolvedModelSummary | null;
    renderCode: ResolvedModelSummary | null;
  }>({ storyboard: null, renderCode: null });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminGetMotionVideo();
      setConfig(data.config);
      setModels(data.models);
      setPlans(data.plans);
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
      const aClaude = /claude/i.test(`${a.modelKey} ${a.displayName}`) ? 0 : 1;
      const bClaude = /claude/i.test(`${b.modelKey} ${b.displayName}`) ? 0 : 1;
      if (aClaude !== bClaude) return aClaude - bClaude;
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
      setResolved(res.resolved);
      const msg = 'AI Motion Video Studio model settings saved.';
      setNotice(msg);
      onSaved?.(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Motion Video settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyRecommended = () => {
    const configured = sortedModels.filter((m) => m.providerConfigured);
    const sonnet = configured.find((m) => /claude.*sonnet/i.test(`${m.modelKey} ${m.displayName}`));
    const opus = configured.find((m) => /claude.*opus/i.test(`${m.modelKey} ${m.displayName}`));
    const haikuOrGemini = configured.find((m) =>
      /(claude.*haiku|gemini.*(flash|hydrogen|pro))/i.test(`${m.modelKey} ${m.displayName}`)
    );

    const bestRender = sonnet || opus || configured[0];
    const bestStoryboard = sonnet || haikuOrGemini || bestRender;

    if (!bestRender) {
      setConfig((prev) => ({
        ...prev,
        storyboardModelId: 'auto',
        renderCodeModelId: 'auto',
      }));
      setNotice('Applied Auto mode (selects best available Claude/configured model). Click Save to confirm.');
      return;
    }

    setConfig((prev) => ({
      ...prev,
      storyboardModelId: bestStoryboard ? bestStoryboard.id : 'auto',
      renderCodeModelId: bestRender.id,
      fallbackToAutoIfUnavailable: true,
    }));
    setNotice(
      `Preset selected: Storyboard -> ${bestStoryboard?.displayName || 'Auto'}, Animation Code -> ${bestRender.displayName}. Click Save Changes to apply.`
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
            Choose exactly which AI models generate Scene Storyboards, Revisions, and HTML5 Canvas Motion Graphics code, plus control maximum duration and subscription plan access.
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

      {/* Active Engine Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Active Storyboard &amp; Revision Engine
          </p>
          <p className="mt-1 text-sm font-semibold text-slate-950 dark:text-white">
            {resolved.storyboard ? resolved.storyboard.displayName : 'No configured AI key detected'}
          </p>
          {resolved.storyboard && (
            <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {resolved.storyboard.providerSlug} · {resolved.storyboard.modelKey}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Active Motion Canvas Code Engine
          </p>
          <p className="mt-1 text-sm font-semibold text-slate-950 dark:text-white">
            {resolved.renderCode ? resolved.renderCode.displayName : 'No configured AI key detected'}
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
              Model Routing Configuration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Assign the same model for both steps or split Storyboarding and Motion Code generation across two models.
            </p>
          </div>
          <button
            type="button"
            onClick={handleApplyRecommended}
            className="h-8 px-3 rounded-lg border border-[#4F6BFF]/40 bg-[#4F6BFF]/10 text-[#3B5BFF] dark:text-[#8BA1FF] hover:bg-[#4F6BFF]/15 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Apply Recommended</span>
          </button>
        </div>

        {/* Enable Toggle */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Enable AI Motion Video Studio
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Allow signed-in users to generate storyboards and render downloadable MP4 motion videos.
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

        {/* Two-Stage Model Selectors */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label
              htmlFor="mv-storyboard-model"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#4F6BFF]" />
              <span>Step 1 &amp; 2 Model (Storyboard &amp; Revisions)</span>
            </label>
            <select
              id="mv-storyboard-model"
              value={config.storyboardModelId}
              onChange={(e) => setConfig((prev) => ({ ...prev, storyboardModelId: e.target.value }))}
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
              Handles scene-by-scene titles, subtitles, color theme, and user revision prompts.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="mv-render-model"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <Cpu className="w-3.5 h-3.5 text-[#4F6BFF]" />
              <span>Step 3 Model (HTML5 Canvas Motion Code)</span>
            </label>
            <select
              id="mv-render-model"
              value={config.renderCodeModelId}
              onChange={(e) => setConfig((prev) => ({ ...prev, renderCodeModelId: e.target.value }))}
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
              Generates the deterministic Canvas 2D / GSAP-style animation frame code for MP4 export.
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
              If the chosen model is disabled or missing its API key, gracefully fall back to Auto routing instead of failing.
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
            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0E17]">
              {MOTION_DURATIONS.map((dur) => {
                const active = config.maxDurationSec === dur;
                return (
                  <button
                    key={dur}
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, maxDurationSec: dur as MotionDurationSec }))}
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

      {/* Model Recommendation Guide */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
            Recommended Models for AI Motion Graphics
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Motion graphics require clean JSON storyboarding plus pixel-accurate Canvas 2D easing math.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-[#1A2030]">
          {RECOMMENDED_TIERS.map((rec) => {
            const matched = sortedModels.find(
              (m) => m.providerConfigured && rec.matchRegex.test(`${m.modelKey} ${m.displayName}`)
            );
            return (
              <div
                key={rec.tier}
                className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      {rec.modelHint}
                    </span>
                    <span className="text-[11px] text-[#3B5BFF] dark:text-[#8BA1FF] font-medium">
                      · {rec.tier}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {rec.strength}
                  </p>
                </div>

                {matched && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfig((prev) => ({
                        ...prev,
                        storyboardModelId: matched.id,
                        renderCodeModelId: matched.id,
                      }));
                      setNotice(`Selected ${matched.displayName} for both Storyboard & Motion Code. Click Save Changes.`);
                    }}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#161C2C] hover:border-[#4F6BFF] text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    Use {matched.displayName}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
