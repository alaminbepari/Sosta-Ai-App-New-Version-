import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileStack,
  Image as ImageIcon,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Sliders,
} from 'lucide-react';
import {
  DEFAULT_FILE_STUDIO_CONFIG,
  FILE_STUDIO_FORMATS,
  FILE_STUDIO_FORMAT_IDS,
  FILE_STUDIO_IMAGE_MODE_OPTIONS,
  FILE_STUDIO_NO_PLANS_SENTINEL,
  type FileStudioAdminConfig,
  type FileStudioFormat,
  type FileStudioImageMode,
} from '../../shared/fileStudio';
import type { AIModelRecord } from '../../shared/types';
import { api } from '../lib/api';

interface AdminFileStudioPanelProps {
  onSaved?: (message: string, opts?: { silent?: boolean }) => void;
}

interface PlanSummary {
  id: string;
  slug: string;
  name: string;
  tierLevel: number;
  isActive: boolean;
}

export function AdminFileStudioPanel({ onSaved }: AdminFileStudioPanelProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingImage, setTestingImage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [imageTestResult, setImageTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [config, setConfig] = useState<FileStudioAdminConfig>(DEFAULT_FILE_STUDIO_CONFIG);
  const [models, setModels] = useState<AIModelRecord[]>([]);
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [imageProvidersReady, setImageProvidersReady] = useState<{
    freeKeyless: boolean;
    builtInDesign: boolean;
    paidImageApi: boolean;
    paidModelName: string | null;
  }>({
    freeKeyless: true,
    builtInDesign: true,
    paidImageApi: false,
    paidModelName: null,
  });
  const [resolvedModel, setResolvedModel] = useState<{
    id: string;
    displayName: string;
    modelKey: string;
    providerSlug: string;
  } | null>(null);
  const [editSeq, setEditSeq] = useState(0);

  const latestConfigRef = useRef<FileStudioAdminConfig>(config);
  latestConfigRef.current = config;
  const latestEditSeqRef = useRef(0);
  const hasPendingAutoSaveRef = useRef(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const markEdited = useCallback(() => {
    hasPendingAutoSaveRef.current = true;
    latestEditSeqRef.current += 1;
    setEditSeq(latestEditSeqRef.current);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    hasPendingAutoSaveRef.current = false;
    try {
      const data = await api.adminGetFileStudio();
      setConfig({
        ...DEFAULT_FILE_STUDIO_CONFIG,
        ...data.config,
      });
      setModels(data.models || []);
      setPlans(data.plans || []);
      if (data.imageProvidersReady) {
        setImageProvidersReady(data.imageProvidersReady);
      }
      setResolvedModel(data.resolvedModel || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load File & Image Studio config.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const persistSnapshot = useCallback(
    async (
      snapshot: FileStudioAdminConfig,
      opts?: { auto?: boolean; unmounting?: boolean }
    ) => {
      const targetSeq = latestEditSeqRef.current;
      if (!opts?.unmounting) {
        setSaving(true);
        setError(null);
        if (!opts?.auto) setNotice(null);
      }
      try {
        const res = await api.adminUpdateFileStudio(snapshot);
        if (latestEditSeqRef.current === targetSeq) {
          hasPendingAutoSaveRef.current = false;
        }
        const msg = opts?.auto
          ? 'File & Image Studio settings auto-saved.'
          : 'File & Image Studio settings saved.';
        if (!opts?.unmounting) {
          if (latestEditSeqRef.current === targetSeq) {
            setConfig(res.config);
          }
          if (res.imageProvidersReady) setImageProvidersReady(res.imageProvidersReady);
          setResolvedModel(res.resolvedModel || null);
          setNotice(msg);
          window.setTimeout(() => setNotice(null), 2500);
        }
        onSavedRef.current?.(msg, { silent: Boolean(opts?.auto) });
      } catch (err) {
        if (!opts?.unmounting) {
          setError(err instanceof Error ? err.message : 'Failed to save File & Image Studio settings.');
        }
      } finally {
        if (!opts?.unmounting) {
          setSaving(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (editSeq === 0 || !hasPendingAutoSaveRef.current) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistSnapshot(latestConfigRef.current, { auto: true });
    }, 320);
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [editSeq, persistSnapshot]);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (hasPendingAutoSaveRef.current) {
        hasPendingAutoSaveRef.current = false;
        void persistSnapshot(latestConfigRef.current, { auto: true, unmounting: true });
      }
    };
  }, [persistSnapshot]);

  const handleSave = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    await persistSnapshot(latestConfigRef.current, { auto: false });
  };

  const handleTestHybridImage = async () => {
    setTestingImage(true);
    setImageTestResult(null);
    try {
      const res = await api.adminTestFileStudioImage({
        prompt: 'Clean minimalist geometric sunrise poster design',
        style: 'auto',
      });
      if (res.imageProvidersReady) setImageProvidersReady(res.imageProvidersReady);
      if (res.ok) {
        const kb = res.sizeBytes ? `${(res.sizeBytes / 1024).toFixed(1)} KB` : '';
        setImageTestResult({
          ok: true,
          message: `Connected: ${res.engineLabel || 'Hybrid Engine'}${kb ? ` · ${kb}` : ''}`,
        });
      } else {
        setImageTestResult({
          ok: false,
          message: res.error || 'Hybrid image test failed.',
        });
      }
    } catch (err) {
      setImageTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Hybrid image test failed.',
      });
    } finally {
      setTestingImage(false);
    }
  };

  const toggleFormat = (formatId: FileStudioFormat) => {
    setConfig((prev) => {
      const exists = prev.enabledFormats.includes(formatId);
      const next = exists
        ? prev.enabledFormats.filter((f) => f !== formatId)
        : [...prev.enabledFormats, formatId];
      return { ...prev, enabledFormats: next };
    });
    markEdited();
  };

  const toggleAllowedPlan = (slug: string) => {
    const normalized = slug.toLowerCase();
    setConfig((prev) => {
      const currentExplicit =
        prev.allowedPlanSlugs.length === 0
          ? plans.map((p) => p.slug.toLowerCase())
          : prev.allowedPlanSlugs.filter((s) => s !== FILE_STUDIO_NO_PLANS_SENTINEL);
      const exists = currentExplicit.includes(normalized);
      const next = exists
        ? currentExplicit.filter((s) => s !== normalized)
        : [...currentExplicit, normalized];
      return {
        ...prev,
        allowedPlanSlugs: next.length === 0 ? [FILE_STUDIO_NO_PLANS_SENTINEL] : next,
      };
    });
    markEdited();
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-10 flex items-center justify-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading File &amp; Image Studio controls...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <FileStack className="w-5 h-5 text-[#3B3B5E] dark:text-[#8BA1FF]" />
            <span>Background File &amp; Hybrid Image Engine</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
            Runs invisibly in the background inside the main Chat Interface whenever users ask for files (PDF, Word, Excel, PowerPoint, XML, CSV, JSON, HTML, MD, TXT, SVG) or visuals (thumbnails, posters, banners, logos, photos). No user-facing menu is shown — everything is controlled here.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="h-9 px-3 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2234] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="h-9 px-4 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5CF0] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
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

      {/* Master Enable, Model & Quotas Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#1E2538]">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Enable File &amp; Image Studio Menu
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Show the dedicated File &amp; Image Studio menu in the user workspace for generating, previewing, and downloading files.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            onClick={() => {
              setConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
              markEdited();
            }}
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

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="md:col-span-2 space-y-1.5">
            <label
              htmlFor="fs-ai-model"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Document &amp; Design AI Model
            </label>
            <select
              id="fs-ai-model"
              value={config.modelId}
              onChange={(e) => {
                setConfig((prev) => ({ ...prev, modelId: e.target.value }));
                markEdited();
              }}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
            >
              <option value="auto">
                Auto Best Available ({resolvedModel?.displayName || 'Site Default'})
              </option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} · {m.providerName || m.providerSlug}
                  {m.providerConfigured && m.isActive ? '' : ' (Inactive)'}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="fs-file-credits"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Credits per File
            </label>
            <input
              id="fs-file-credits"
              type="number"
              min={0}
              max={100}
              value={config.fileCreditCost}
              onChange={(e) => {
                setConfig((prev) => ({
                  ...prev,
                  fileCreditCost: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                }));
                markEdited();
              }}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#0B0E17] text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="fs-image-credits"
              className="text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Credits per Image
            </label>
            <input
              id="fs-image-credits"
              type="number"
              min={0}
              max={100}
              value={config.imageCreditCost}
              onChange={(e) => {
                setConfig((prev) => ({
                  ...prev,
                  imageCreditCost: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                }));
                markEdited();
              }}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#0B0E17] text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
            />
          </div>
        </div>

        <div className="max-w-xs space-y-1.5">
          <label
            htmlFor="fs-daily-cap"
            className="text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            Max Daily Generations per User (0 = Unlimited)
          </label>
          <input
            id="fs-daily-cap"
            type="number"
            min={0}
            max={10000}
            value={config.maxDailyGenerations}
            onChange={(e) => {
              setConfig((prev) => ({
                ...prev,
                maxDailyGenerations: Math.max(0, Math.min(10000, Number(e.target.value) || 0)),
              }));
              markEdited();
            }}
            className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#0B0E17] text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-[#4F6BFF]"
          />
        </div>
      </div>

      {/* Hybrid Image Engine Control Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-5">
        <div className="pb-4 border-b border-slate-200 dark:border-[#1E2538]">
          <h3 className="text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-[#4F6BFF]" />
            <span>Hybrid Image Generator Engine ($0 Extra API Cost Ready)</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure how images are routed across your Built-in AI Design Engine and Paid Image APIs.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {FILE_STUDIO_IMAGE_MODE_OPTIONS.map((opt) => {
            const active = config.imageMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setConfig((prev) => ({ ...prev, imageMode: opt.id as FileStudioImageMode }));
                  markEdited();
                }}
                className={`p-3.5 rounded-xl border text-left transition-colors ${
                  active
                    ? 'border-[#4F6BFF] bg-[#4F6BFF]/8 dark:bg-[#4F6BFF]/12'
                    : 'border-slate-200 dark:border-[#242B3E] hover:border-slate-300 dark:hover:border-[#34405E]'
                }`}
              >
                <p className="text-xs font-semibold text-slate-950 dark:text-white">{opt.label}</p>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {opt.description}
                </p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#242B3E] cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Built-in Design Engine
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                $0 extra API · Logos, posters &amp; Bangla
              </p>
            </div>
            <input
              type="checkbox"
              checked={config.enableBuiltInDesignEngine}
              onChange={(e) => {
                setConfig((prev) => ({ ...prev, enableBuiltInDesignEngine: e.target.checked }));
                markEdited();
              }}
              className="mt-1 h-4 w-4 accent-[#4F6BFF]"
            />
          </label>

          <label className="flex items-start justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#242B3E] cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Paid Image API (Optional)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {imageProvidersReady.paidImageApi
                  ? `Ready · ${imageProvidersReady.paidModelName}`
                  : 'Not configured (stays $0)'}
              </p>
            </div>
            <input
              type="checkbox"
              checked={config.enablePaidImageApi}
              onChange={(e) => {
                setConfig((prev) => ({ ...prev, enablePaidImageApi: e.target.checked }));
                markEdited();
              }}
              className="mt-1 h-4 w-4 accent-[#4F6BFF]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={testingImage}
            onClick={() => void handleTestHybridImage()}
            className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#151B2C] hover:border-[#4F6BFF]/50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
          >
            {testingImage ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4F6BFF]" />
            ) : (
              <ImageIcon className="w-3.5 h-3.5 text-[#4F6BFF]" />
            )}
            <span>Test Hybrid Image Engine</span>
          </button>

          {imageTestResult && (
            <div
              role="status"
              className={`flex-1 min-w-[220px] rounded-lg px-3 py-2 text-xs flex items-center gap-2 ${
                imageTestResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                  : 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/30'
              }`}
            >
              {imageTestResult.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{imageTestResult.message}</span>
            </div>
          )}
        </div>
      </div>

      {/* Allowed File Formats Control Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#1E2538]">
          <div>
            <h3 className="text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#4F6BFF]" />
              <span>Enabled File Formats ({config.enabledFormats.length} / {FILE_STUDIO_FORMATS.length})</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose which file types users can generate, preview, and download in File &amp; Image Studio.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setConfig((prev) => ({ ...prev, enabledFormats: [...FILE_STUDIO_FORMAT_IDS] }));
                markEdited();
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#242B3E] text-slate-700 dark:text-slate-200 hover:border-[#4F6BFF]/50 font-medium"
            >
              Enable All
            </button>
            <button
              type="button"
              onClick={() => {
                setConfig((prev) => ({ ...prev, enabledFormats: [] }));
                markEdited();
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#242B3E] text-rose-600 dark:text-rose-400 hover:border-rose-400/50 font-medium"
            >
              Disable All
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {FILE_STUDIO_FORMATS.map((fmt) => {
            const enabled = config.enabledFormats.includes(fmt.id);
            return (
              <button
                key={fmt.id}
                type="button"
                aria-pressed={enabled}
                onClick={() => toggleFormat(fmt.id)}
                className={`p-3 rounded-xl border text-left flex items-start justify-between gap-2.5 transition-colors ${
                  enabled
                    ? 'border-[#4F6BFF]/50 bg-[#4F6BFF]/6 dark:bg-[#4F6BFF]/10'
                    : 'border-slate-200 dark:border-[#242B3E] opacity-70 hover:opacity-100'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    {fmt.label} ({fmt.extension})
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                    {fmt.description}
                  </p>
                </div>
                <span
                  className={`mt-0.5 text-[11px] font-semibold shrink-0 ${
                    enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {enabled ? 'On' : 'Off'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Allowed Subscription Packages Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#1E2538] bg-white dark:bg-[#10131C] p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-slate-950 dark:text-white">
            Allowed Subscription Packages
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {config.allowedPlanSlugs.length === 0
              ? 'All signed-in plans'
              : config.allowedPlanSlugs.includes(FILE_STUDIO_NO_PLANS_SENTINEL)
              ? 'Admin only (all plans blocked)'
              : `${config.allowedPlanSlugs.length} package${
                  config.allowedPlanSlugs.length === 1 ? '' : 's'
                } allowed`}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {plans.map((plan) => {
            const slug = plan.slug.toLowerCase();
            const isNone = config.allowedPlanSlugs.includes(FILE_STUDIO_NO_PLANS_SENTINEL);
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

        <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
          <button
            type="button"
            onClick={() => {
              setConfig((prev) => ({ ...prev, allowedPlanSlugs: [] }));
              markEdited();
            }}
            className="font-medium text-[#3B5BFF] dark:text-[#8BA1FF] hover:underline underline-offset-4"
          >
            Allow all packages
          </button>
          <button
            type="button"
            onClick={() => {
              setConfig((prev) => ({ ...prev, allowedPlanSlugs: [FILE_STUDIO_NO_PLANS_SENTINEL] }));
              markEdited();
            }}
            className="font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white underline underline-offset-4"
          >
            Restrict to Admin only
          </button>
        </div>
      </div>
    </div>
  );
}
