import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { api } from '../lib/api';

type GuardianReportData = Awaited<ReturnType<typeof api.adminGuardianReport>>['report'];

const QUICK_PROMPTS = [
  'গত ২৪ ঘণ্টায় ইউজাররা কী কী সমস্যায় পড়েছে ও সমাধান কী?',
  'OpenRouter-এ নতুন কী সস্তা ও ভালো মডেল এসেছে?',
  'অ্যাপের সেফটি ও আপগ্রেডের জন্য কী কী করা উচিত?',
  'SostaAI-এর জন্য Facebook ও TikTok রিলস মার্কেটিং স্ক্রিপ্ট লিখে দাও',
];

export function AdminGuardianTab() {
  const [report, setReport] = useState<GuardianReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [addingModelKey, setAddingModelKey] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Record<string, boolean>>({});

  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatMessages, setChatMessages] = useState<
    Array<{ role: 'user' | 'assistant'; text: string; modelUsed?: string }>
  >([
    {
      role: 'assistant',
      text: 'হ্যালো Admin! আমি SostaAI Guardian Agent। আমি তোমার অ্যাপের সেফটি, ইউজার এরর, নতুন OpenRouter মডেল, আপগ্রেড সাজেশন এবং মার্কেটিং ক্যাম্পেইনে সাহায্য করতে প্রস্তুত। নিচের যেকোনো প্রশ্ন করতে পারো!',
    },
  ]);

  const loadReport = useCallback(async (forceScan = false) => {
    if (forceScan) setScanning(true);
    else setLoading(true);
    setErrorMsg(null);
    try {
      const res = forceScan ? await api.adminGuardianScan() : await api.adminGuardianReport();
      setReport(res.report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load AI Guardian report.');
    } finally {
      setLoading(false);
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(false);
  }, [loadReport]);

  const handleAddModel = async (m: GuardianReportData['marketModels'][number]) => {
    setAddingModelKey(m.modelKey);
    try {
      await api.adminGuardianAddModel({
        modelKey: m.modelKey,
        name: m.name,
        kind: m.kind,
        description: m.description,
      });
      setAddedKeys((prev) => ({ ...prev, [m.modelKey]: true }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add model.');
    } finally {
      setAddingModelKey(null);
    }
  };

  const handleSendChat = async (customText?: string) => {
    const text = (customText ?? chatInput).trim();
    if (!text || chatSending) return;
    if (!customText) setChatInput('');
    const nextHistory = [...chatMessages, { role: 'user' as const, text }];
    setChatMessages(nextHistory);
    setChatSending(true);
    try {
      const res = await api.adminGuardianChat({
        message: text,
        history: nextHistory.slice(-8).map((m) => ({ role: m.role, text: m.text })),
      });
      setChatMessages((prev) => [
        ...prev,
        { role: 'assistant', text: res.reply, modelUsed: res.modelUsed },
      ]);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to reach AI Guardian right now.',
        },
      ]);
    } finally {
      setChatSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5" />
          </span>
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-950 dark:text-white">
              SostaAI Guardian &amp; Growth Agent
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              24/7 app safety monitor, user error radar, OpenRouter market tracker &amp; marketing copilot
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadReport(true)}
          disabled={scanning || loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-55 transition"
        >
          {scanning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>{scanning ? 'Scanning...' : 'Scan App & Market'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* KPI Cards */}
      {loading && !report ? (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
          <span>Running app safety &amp; OpenRouter market scan...</span>
        </div>
      ) : (
        report && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-slate-200 dark:border-[#242B3D] bg-white dark:bg-[#121622] p-4">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  App Safety Score
                </p>
                <p
                  className={`mt-1 text-2xl font-bold tabular-nums ${
                    report.safetyScore >= 85
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : report.safetyScore >= 60
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {report.safetyScore}/100
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {report.metrics.failedLogins24h} failed admin logins (24h)
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-[#242B3D] bg-white dark:bg-[#121622] p-4">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  User Errors (24h)
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                  {report.metrics.errorRequests24h}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  out of {report.metrics.totalRequests24h} total requests
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-[#242B3D] bg-white dark:bg-[#121622] p-4">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Pending Payments
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  {report.metrics.pendingPayments}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {report.metrics.totalUsers} users ({report.metrics.newUsers24h} new 24h)
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-[#242B3D] bg-white dark:bg-[#121622] p-4">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  New Market Models
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-sky-600 dark:text-sky-400">
                  {report.metrics.newMarketModelsCount}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {report.metrics.activeModelsCount} active in app
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Left: Alerts + Upgrade Suggestions + Market Radar */}
              <div className="xl:col-span-7 space-y-5">
                {/* Alerts */}
                <div className="rounded-2xl border border-slate-200 dark:border-[#242B3D] bg-white dark:bg-[#121622] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
                      Live Safety &amp; User Issue Alerts
                    </h3>
                  </div>
                  <div className="space-y-2">
                    {report.alerts.map((a) => (
                      <div
                        key={a.id}
                        className={`rounded-xl border p-3 text-xs ${
                          a.severity === 'critical'
                            ? 'border-rose-300 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10'
                            : a.severity === 'warning'
                              ? 'border-amber-300 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10'
                              : a.severity === 'opportunity'
                                ? 'border-sky-300 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-500/10'
                                : 'border-emerald-300 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-950 dark:text-white">
                          <span className="inline-flex items-center gap-1.5">
                            {a.severity === 'info' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            )}
                            {a.title}
                          </span>
                          {a.actionHint && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-white/80 dark:bg-black/30">
                              {a.actionHint}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-slate-600 dark:text-slate-300">{a.detail}</p>
                      </div>
                    ))}
                  </div>

                  {report.upgradeSuggestions.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-[#242B3D]">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5 inline-flex items-center gap-1">
                        <TrendingUp className="w-3 h-3 text-emerald-500" />
                        <span>Recommended Upgrades</span>
                      </p>
                      <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4">
                        {report.upgradeSuggestions.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* OpenRouter Market Radar */}
                <div className="rounded-2xl border border-slate-200 dark:border-[#242B3D] bg-white dark:bg-[#121622] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
                        New OpenRouter Models Radar
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-500">1-Click Add to App</span>
                  </div>

                  {report.marketModels.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      No new models pending—your catalog is up to date.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {report.marketModels.map((m) => {
                        const isAdded = Boolean(addedKeys[m.modelKey]);
                        return (
                          <div
                            key={m.modelKey}
                            className="rounded-xl border border-slate-200 dark:border-[#242B3D] bg-slate-50/70 dark:bg-[#171C2C] p-3 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-slate-950 dark:text-white truncate">
                                  {m.name}
                                </span>
                                <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium uppercase">
                                  {m.kind}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 font-mono truncate">
                                {m.modelKey} · {m.pricingLabel}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={isAdded || addingModelKey === m.modelKey}
                              onClick={() => void handleAddModel(m)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0 transition ${
                                isAdded
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-950 text-white'
                              }`}
                            >
                              {addingModelKey === m.modelKey ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : isAdded ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                <Plus className="w-3 h-3" />
                              )}
                              <span>{isAdded ? 'Added' : 'Add'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: AI Guardian Interactive Copilot Chat */}
              <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-[#242B3D] bg-white dark:bg-[#121622] flex flex-col h-[560px]">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-[#242B3D] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-emerald-500" />
                    <span className="text-sm font-semibold text-slate-950 dark:text-white">
                      Guardian &amp; Marketing Copilot
                    </span>
                  </div>
                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                    Live DB Connected
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {chatMessages.map((msg, idx) => (
                    <div
                      key={idx}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                          msg.role === 'user'
                            ? 'bg-emerald-600 text-white rounded-br-sm'
                            : 'bg-slate-100 dark:bg-[#1A2033] text-slate-900 dark:text-slate-100 rounded-bl-sm'
                        }`}
                      >
                        {msg.text}
                      </div>
                    </div>
                  ))}
                  {chatSending && (
                    <div className="inline-flex items-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                      <span>Analyzing live app &amp; market data...</span>
                    </div>
                  )}
                </div>

                {/* Quick Prompt Chips */}
                <div className="px-3 pb-2 flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((qp) => (
                    <button
                      key={qp}
                      type="button"
                      onClick={() => void handleSendChat(qp)}
                      disabled={chatSending}
                      className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-[#1A2033] hover:bg-slate-200 dark:hover:bg-[#242B42] text-[10.5px] text-slate-700 dark:text-slate-300 transition truncate max-w-full"
                    >
                      {qp}
                    </button>
                  ))}
                </div>

                {/* Chat Input */}
                <div className="p-3 border-t border-slate-200 dark:border-[#242B3D] flex items-center gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSendChat();
                      }
                    }}
                    placeholder="Ask about safety, user issues, models, or marketing..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#171C2C] border border-slate-200 dark:border-[#2A3248] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSendChat()}
                    disabled={!chatInput.trim() || chatSending}
                    className="p-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-45 transition"
                    aria-label="Send to AI Guardian"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}
