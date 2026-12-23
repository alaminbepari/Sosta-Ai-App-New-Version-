import { useEffect, useRef, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  staggerContainerVariants,
  staggerItemVariants,
} from '../lib/motionConfig';
import { PersonalizationSettingsCard } from './PersonalizationSettingsCard';
import {
  AlertCircle,
  Check,
  Clock,
  Crown,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  calculatePlanEffectivePricing,
  formatCompactTokenCount,
  formatPaymentAmount,
  formatUsdPrice,
  isChatCapableModel,
  isPromoCampaignActive,
} from '../../shared/billingLogic';
import { calculateManualBdtAmount } from '../../shared/manualPaymentLogic';
import {
  formatResetCountdown,
  parsePlanQuotaLimits,
} from '../../shared/quotaPolicy';
import type {
  AIModelRecord,
  BillingCycle,
  CreditPackRecord,
  ManualPaymentConfig,
  PaymentRecord,
  PromoCampaignConfig,
  SubscriptionPlanRecord,
  SubscriptionRecord,
  UsageLogRecord,
  UserProfile,
} from '../../shared/types';
import { api } from '../lib/api';
import { loadFirestorePaymentConfig } from '../lib/firestoreSync';
import type { LegalDocType } from './LegalPageView';
import { ManualPaymentModal } from './ManualPaymentModal';
import { ModelSelectorDropdown } from './ModelSelectorDropdown';
import { BkashBrandIcon, NagadBrandIcon } from './PaymentBrandIcons';
import { PWAInstallButton } from './PWAInstallButton';

/* ===================== CIRCULAR QUOTA RING ===================== */
function QuotaProgressCircle({
  percent,
  label,
  strokeClass,
  trackClass = 'text-slate-200 dark:text-[#1A2033]',
  subLabel = 'Remaining',
}: {
  percent: number;
  label: string;
  strokeClass: string;
  trackClass?: string;
  subLabel?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 29;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="rounded-xl bg-slate-50 dark:bg-[#0B0E17] border border-slate-200/70 dark:border-[#1B2030] p-3.5 flex items-center gap-3.5">
      <div className="relative w-[72px] h-[72px] shrink-0 flex items-center justify-center">
        <svg className="w-[72px] h-[72px] -rotate-90" viewBox="0 0 72 72" aria-hidden="true">
          <circle
            cx="36"
            cy="36"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="6"
            className={trackClass}
          />
          <circle
            cx="36"
            cy="36"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={`${strokeClass} transition-[stroke-dashoffset] duration-500 ease-out`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
          <span className="font-mono text-[13px] font-bold text-slate-950 dark:text-white tabular-nums">
            {clamped}%
          </span>
        </div>
      </div>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{label}</p>
        <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          {clamped}% left
        </p>
        <p className="mt-0.5 text-[10.5px] text-slate-400 dark:text-slate-500">{subLabel}</p>
      </div>
    </div>
  );
}

/* ===================== USAGE & QUOTAS VIEW ===================== */
export function UsageCreditsView({
  user,
  onUserUpdated,
}: {
  user: UserProfile;
  onUserUpdated?: (u: UserProfile) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [totals, setTotals] = useState({ totalRequests: 0, totalTokens: 0, totalCreditsUsed: 0 });
  const [logs, setLogs] = useState<UsageLogRecord[]>([]);
  const onUserUpdatedRef = useRef(onUserUpdated);
  onUserUpdatedRef.current = onUserUpdated;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    api
      .getUsage()
      .then((data) => {
        if (!active) return;
        setTotals(data.totals);
        setLogs(data.usageLogs);
        if (data.user) {
          onUserUpdatedRef.current?.(data.user);
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load usage data.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const chartData = Object.values(
    logs.reduce<Record<string, { day: string; requests: number; tokensK: number }>>((acc, log) => {
      const day = log.createdAt.slice(0, 10);
      if (!acc[day]) acc[day] = { day, requests: 0, tokensK: 0 };
      acc[day].requests += 1;
      acc[day].tokensK += Math.round((log.inputTokens + log.outputTokens) / 1000);
      return acc;
    }, {})
  ).sort((a, b) => a.day.localeCompare(b.day));

  const qs = user.quotaStatus;
  const toPct = (remaining: number, limit: number) =>
    Math.max(0, Math.min(100, Math.round((remaining / Math.max(1, limit)) * 100)));

  const dailyChatPct = qs ? toPct(qs.dailyChatRemaining, qs.dailyChatLimit) : 100;
  const weeklyChatPct = qs ? toPct(qs.weeklyChatRemaining, qs.weeklyChatLimit) : 100;
  const monthlyImgPct = qs ? toPct(qs.monthlyImagesRemaining, qs.monthlyImagesLimit) : 100;

  const extraRings: Array<{
    key: string;
    percent: number;
    label: string;
    strokeClass: string;
    subLabel: string;
  }> = [];

  if (qs) {
    if (qs.limits.dailySmartChat > 0) {
      const rem = Math.max(0, qs.limits.dailySmartChat - qs.usage.dailySmartChatUsed);
      extraRings.push({
        key: 'smart',
        percent: toPct(rem, qs.limits.dailySmartChat),
        label: 'Smart Models',
        strokeClass: 'text-sky-500',
        subLabel: 'Daily tier',
      });
    }
    if (qs.limits.dailyFlagshipChat > 0) {
      const rem = Math.max(0, qs.limits.dailyFlagshipChat - qs.usage.dailyFlagshipChatUsed);
      extraRings.push({
        key: 'flagship',
        percent: toPct(rem, qs.limits.dailyFlagshipChat),
        label: 'Flagship Models',
        strokeClass: 'text-amber-500',
        subLabel: 'Daily tier',
      });
    }
    if (qs.monthlyVideosLimit > 0) {
      extraRings.push({
        key: 'videos',
        percent: toPct(qs.monthlyVideosRemaining, qs.monthlyVideosLimit),
        label: 'Monthly Videos',
        strokeClass: 'text-violet-500',
        subLabel: 'Video Studio',
      });
    }
    if (qs.monthlyTrioLimit > 0) {
      extraRings.push({
        key: 'trio',
        percent: toPct(qs.monthlyTrioRemaining, qs.monthlyTrioLimit),
        label: '3-AI Trio Agent',
        strokeClass: 'text-rose-500',
        subLabel: 'Monthly pool',
      });
    }
  }

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-5 sm:py-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="pb-5 border-b border-slate-200 dark:border-[#1B2030]">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            Usage &amp; Quotas
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Track your daily allowance, weekly auto-reset pool, monthly studio quotas, and recent AI
            activity.
          </p>
        </div>

        {loadError && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        {/* Active Plan & Circular Quota Rings */}
        <div className="rounded-2xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="font-medium text-slate-500 dark:text-slate-400">
                Active Workspace Plan
              </span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                · {user.planName} ({user.billingCycle})
              </span>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                · Renews {new Date(user.cycleRenewsAt).toLocaleDateString()}
              </span>
            </div>

            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
              <span>{totals.totalRequests.toLocaleString()} requests</span>
              <span aria-hidden="true">·</span>
              <span>4K / Pro images count as 2×</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <QuotaProgressCircle
              percent={dailyChatPct}
              label="Today's Chat"
              strokeClass="text-[#4F6BFF]"
              subLabel={
                qs
                  ? `Resets in ${formatResetCountdown(qs.windows.dailyResetsAtIso)}`
                  : 'Daily allowance'
              }
            />
            <QuotaProgressCircle
              percent={weeklyChatPct}
              label="Weekly Auto-Reset"
              strokeClass="text-emerald-500"
              subLabel={
                qs
                  ? `Resets in ${formatResetCountdown(qs.windows.weeklyResetsAtIso)}`
                  : 'Weekly pool'
              }
            />
            <QuotaProgressCircle
              percent={monthlyImgPct}
              label="Monthly Images"
              strokeClass="text-indigo-500"
              subLabel="Studio allowance"
            />
          </div>

          {extraRings.length > 0 && (
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 ${
                extraRings.length >= 4
                  ? 'lg:grid-cols-4'
                  : extraRings.length === 3
                    ? 'lg:grid-cols-3'
                    : 'lg:grid-cols-2'
              } gap-3 pt-1`}
            >
              {extraRings.map((ring) => (
                <QuotaProgressCircle
                  key={ring.key}
                  percent={ring.percent}
                  label={ring.label}
                  strokeClass={ring.strokeClass}
                  subLabel={ring.subLabel}
                />
              ))}
            </div>
          )}
        </div>

        {/* Daily AI Activity Chart */}
        {chartData.length > 0 && (
          <div className="rounded-2xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 shadow-sm">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-4">
              Daily AI Requests
            </h2>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#94A3B8' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#10131C',
                      border: '1px solid #242B3E',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                  />
                  <Bar dataKey="requests" name="Requests" fill="#4F6BFF" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* AI Request History */}
        <div className="rounded-2xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] shadow-sm">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#1B2030] flex items-center justify-between gap-4">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Recent AI Activity ({logs.length})
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {totals.totalTokens.toLocaleString()} tokens processed
            </span>
          </div>

          {loading ? (
            <div className="p-5 space-y-2.5 animate-pulse">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="h-9 rounded-lg bg-slate-100 dark:bg-[#161B2B]" />
              ))}
            </div>
          ) : logs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No AI requests logged yet. Send a message in AI Chat to record live usage here.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Model</th>
                    <th className="py-3 px-4">Mode</th>
                    <th className="py-3 px-4 text-right">Tokens</th>
                    <th className="py-3 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                  {logs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-[#141927]">
                      <td className="py-3 px-4 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {new Date(l.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {l.modelName || l.modelId}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 capitalize">
                        {l.mode}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {(l.inputTokens + l.outputTokens).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right text-xs">
                        <span
                          className={
                            l.status === 'success'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {l.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ===================== SUBSCRIPTION & BILLING VIEW ===================== */
export function SubscriptionBillingView({
  mode,
  user,
  onUserUpdated,
}: {
  mode: 'subscription' | 'billing';
  user: UserProfile;
  onUserUpdated: (u: UserProfile) => void;
}) {
  const [plans, setPlans] = useState<SubscriptionPlanRecord[]>([]);
  const [creditPacks, setCreditPacks] = useState<CreditPackRecord[]>([]);
  const [yearlyBadgePct, setYearlyBadgePct] = useState<number>(20);
  const [manualPayment, setManualPayment] = useState<ManualPaymentConfig | null>(null);
  const [promoCampaign, setPromoCampaign] = useState<PromoCampaignConfig | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(user.billingCycle);
  const [billingViewTab, setBillingViewTab] = useState<'plans' | 'credit-packs'>('plans');
  const [displayCurrency, setDisplayCurrency] = useState<'bdt' | 'usd'>('bdt');
  const [checkoutModalPlan, setCheckoutModalPlan] = useState<SubscriptionPlanRecord | null>(null);
  const [checkoutModalPack, setCheckoutModalPack] = useState<CreditPackRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkoutBusyId, setCheckoutBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);

  const loadBilling = (silent = false) => {
    if (!silent) setLoading(true);
    api
      .getBilling()
      .then(async (d) => {
        setPlans(d.plans);
        setCreditPacks(d.creditPacks ?? []);
        if (typeof d.yearlyDiscountBadgePercent === 'number') {
          setYearlyBadgePct(d.yearlyDiscountBadgePercent);
        }
        setPromoCampaign(d.promoCampaign ?? null);
        let manualCfg = d.manualPayment ?? null;
        if (manualCfg && !manualCfg.bkashNumber.trim() && !manualCfg.nagadNumber.trim()) {
          const cloudBackup = await loadFirestorePaymentConfig();
          if (
            cloudBackup &&
            (cloudBackup.manualPayment.bkashNumber.trim() ||
              cloudBackup.manualPayment.nagadNumber.trim())
          ) {
            manualCfg = cloudBackup.manualPayment;
          }
        }
        setManualPayment(manualCfg);
        setSubscription(d.subscription);
        setPayments(d.payments);
        onUserUpdated(d.user);
      })
      .catch((err) => {
        if (!silent) {
          setNotice({
            type: 'error',
            text: err instanceof Error ? err.message : 'Unable to load billing details.',
          });
        }
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    loadBilling(false);
  }, []);

  useEffect(() => {
    loadBilling(true);
  }, [billingViewTab, mode, user.creditsBalance]);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        loadBilling(true);
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, []);

  const hasManualOption = Boolean(
    manualPayment?.enabled && (manualPayment.bkashEnabled || manualPayment.nagadEnabled)
  );

  const switchToFreePlan = async (plan: SubscriptionPlanRecord) => {
    setNotice(null);
    setCheckoutBusyId(plan.id);
    try {
      const res = await api.initiateCheckout({
        planId: plan.id,
        billingCycle,
      });
      if (res.user) {
        onUserUpdated(res.user);
      }
      setNotice({ type: 'info', text: res.message });
      loadBilling();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to switch plan right now.',
      });
      loadBilling();
    } finally {
      setCheckoutBusyId(null);
    }
  };

  const handleCheckout = async (plan: SubscriptionPlanRecord) => {
    setNotice(null);
    const pricing = calculatePlanEffectivePricing(plan, promoCampaign);
    const amountUsd =
      billingCycle === 'yearly' ? pricing.yearlyEffectiveUsd : pricing.monthlyEffectiveUsd;

    if (amountUsd <= 0) {
      await switchToFreePlan(plan);
      return;
    }

    if (!hasManualOption) {
      setNotice({
        type: 'error',
        text: 'Manual bKash / Nagad payment is currently unavailable. Please contact the administrator.',
      });
      return;
    }

    setCheckoutModalPlan(plan);
  };

  const handleCancelSubscription = async () => {
    setNotice(null);
    try {
      const res = await api.cancelSubscription();
      onUserUpdated(res.user);
      setNotice({ type: 'info', text: 'Subscription canceled and reverted to Free tier.' });
      loadBilling();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not cancel subscription.',
      });
    }
  };

  if (loading) {
    return (
      <div className="h-full overflow-y-auto px-4 sm:px-6 py-8">
        <div className="max-w-6xl mx-auto space-y-6 animate-pulse">
          <div className="h-16 rounded-2xl bg-slate-200/70 dark:bg-[#141928]" />
          <div className="h-24 rounded-2xl bg-slate-200/70 dark:bg-[#141928]" />
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="h-96 rounded-2xl bg-slate-200/70 dark:bg-[#141928]" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const bdtRate = manualPayment?.bdtRate ?? 120;
  const showBdtPrimary = hasManualOption && displayCurrency === 'bdt';
  const qs = user.quotaStatus;
  const dailyChatPct = qs
    ? Math.max(0, Math.min(100, Math.round((qs.dailyChatRemaining / Math.max(1, qs.dailyChatLimit)) * 100)))
    : 100;
  const weeklyChatPct = qs
    ? Math.max(0, Math.min(100, Math.round((qs.weeklyChatRemaining / Math.max(1, qs.weeklyChatLimit)) * 100)))
    : 100;
  const monthlyImgPct = qs
    ? Math.max(
        0,
        Math.min(100, Math.round((qs.monthlyImagesRemaining / Math.max(1, qs.monthlyImagesLimit)) * 100))
      )
    : 100;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-5 sm:py-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Hero Header & Cycle / Currency Controls */}
        <div className="pb-5 border-b border-slate-200 dark:border-[#1B2030] flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#4F6BFF] mb-1.5 inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{mode === 'subscription' ? 'No-Credit · Daily & Weekly Auto-Reset Plans' : 'Verified Billing Ledger'}</span>
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
              {mode === 'subscription' ? 'Upgrade Your AI Workspace' : 'Billing History'}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {mode === 'subscription'
                ? 'Simple daily & weekly quotas across Gemini, GPT, Claude, Grok, Image & Video Studios — zero confusing credit math.'
                : 'Complete invoice and payment verification audit log.'}
            </p>
          </div>

          {mode === 'subscription' && (
            <div className="flex flex-wrap items-center gap-2.5">
              {hasManualOption && (
                <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C]">
                  <button
                    type="button"
                    onClick={() => setDisplayCurrency('bdt')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      displayCurrency === 'bdt'
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    ৳ BDT
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayCurrency('usd')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      displayCurrency === 'usd'
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    $ USD
                  </button>
                </div>
              )}

              <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] shadow-sm">
                <button
                  type="button"
                  onClick={() => {
                    setBillingViewTab('plans');
                    setBillingCycle('monthly');
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    billingViewTab === 'plans' && billingCycle === 'monthly'
                      ? 'bg-[#4F6BFF] text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBillingViewTab('plans');
                    setBillingCycle('yearly');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    billingViewTab === 'plans' && billingCycle === 'yearly'
                      ? 'bg-[#4F6BFF] text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>Yearly</span>
                  {yearlyBadgePct > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                        billingViewTab === 'plans' && billingCycle === 'yearly'
                          ? 'bg-white/20 text-white'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {yearlyBadgePct}% Off
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setBillingViewTab('credit-packs')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    billingViewTab === 'credit-packs'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>Credit Packs</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {notice && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              notice.type === 'error'
                ? 'border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200'
                : 'border-indigo-300 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-900 dark:text-indigo-200'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{notice.text}</span>
            </div>
          </div>
        )}

        {mode === 'subscription' ? (
          <>
            {/* Active Workspace Quotas Strip */}
            <div className="rounded-2xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-4 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="font-medium text-slate-500 dark:text-slate-400">
                    Active Workspace Plan
                  </span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    · {user.planName} ({user.billingCycle})
                  </span>
                  {subscription && (
                    <span className="text-[11px] font-mono text-slate-400">
                      via {subscription.gateway}
                    </span>
                  )}
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    · Renews {new Date(user.cycleRenewsAt).toLocaleDateString()}
                  </span>
                </div>

                {user.planSlug !== 'free' && (
                  <button
                    type="button"
                    onClick={handleCancelSubscription}
                    className="px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171C2C] whitespace-nowrap shrink-0 transition-colors self-start sm:self-auto"
                  >
                    Cancel to Free Plan
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <QuotaProgressCircle
                  percent={!user.dailyCreditLimit ? 0 : dailyChatPct}
                  label="Today's Usage"
                  strokeClass="text-[#4F6BFF]"
                  subLabel={
                    !user.dailyCreditLimit
                      ? `${(user.dailyCreditsUsed ?? 0).toLocaleString()} used · No limit`
                      : `${(user.dailyCreditsUsed ?? 0).toLocaleString()} / ${user.dailyCreditLimit.toLocaleString()}`
                  }
                />
                <QuotaProgressCircle
                  percent={!user.weeklyCreditLimit ? 0 : weeklyChatPct}
                  label="Weekly Usage"
                  strokeClass="text-emerald-500"
                  subLabel={
                    !user.weeklyCreditLimit
                      ? `${(user.weeklyCreditsUsed ?? 0).toLocaleString()} used · No limit`
                      : `${(user.weeklyCreditsUsed ?? 0).toLocaleString()} / ${user.weeklyCreditLimit.toLocaleString()}`
                  }
                />
                <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Top-Up Credits
                    </p>
                    <p className="text-xl font-bold font-mono text-slate-950 dark:text-white tabular-nums mt-0.5">
                      {(user.topupCredits ?? 0).toLocaleString()}
                    </p>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                      Never expires
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBillingViewTab('credit-packs')}
                    className="px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shrink-0 cursor-pointer shadow-xs"
                  >
                    + Top Up
                  </button>
                </div>
                <QuotaProgressCircle
                  percent={monthlyImgPct}
                  label="Monthly Pool"
                  strokeClass="text-indigo-500"
                  subLabel="Studio ready"
                />
              </div>
            </div>

            {/* Pending Manual Payment Requests */}
            {payments.some((p) => p.gateway === 'manual' && p.status === 'pending') && (
              <div className="rounded-xl border border-amber-300/70 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>Pending Manual Payment Verification</span>
                </div>
                <div className="space-y-1.5">
                  {payments
                    .filter((p) => p.gateway === 'manual' && p.status === 'pending')
                    .map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900/90 dark:text-amber-100/90"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {p.manualMeta?.manualMethod === 'nagad' ? (
                            <NagadBrandIcon size={16} />
                          ) : (
                            <BkashBrandIcon size={16} />
                          )}
                          <strong>{p.manualMeta?.manualMethod === 'nagad' ? 'Nagad' : 'bKash'}</strong>
                          <span>
                            · {p.planName} ({p.billingCycle}) · TrxID:{' '}
                            <span className="font-mono font-semibold">{p.manualMeta?.trxId || '—'}</span>
                          </span>
                        </span>
                        <span className="font-mono tabular-nums">
                          ৳{(p.manualMeta?.bdtAmount || calculateManualBdtAmount(p.amountUsd, bdtRate)).toLocaleString()} BDT · Awaiting Admin Approval
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Active Promotional Offer Banner */}
            {isPromoCampaignActive(promoCampaign) && promoCampaign && (
              <div className="rounded-2xl border border-emerald-300 dark:border-emerald-500/30 bg-gradient-to-r from-emerald-50 to-teal-50/70 dark:from-emerald-500/15 dark:to-teal-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-mono font-semibold shrink-0">
                    <Tag className="w-3 h-3" />
                    {promoCampaign.badgeText || `${promoCampaign.discountPercent}% OFF`}
                  </span>
                  <span className="text-xs font-semibold text-emerald-950 dark:text-emerald-100 truncate">
                    {promoCampaign.title}
                  </span>
                </div>
                {promoCampaign.endsAt && (
                  <span className="text-[11px] font-mono text-emerald-800 dark:text-emerald-300 shrink-0">
                    Ends {new Date(promoCampaign.endsAt).toLocaleDateString()}
                  </span>
                )}
              </div>
            )}

            {/* Structured 5-Package Pricing Sections or One-Time Credit Packs */}
            {billingViewTab === 'credit-packs' ? (
              <div className="space-y-5">
                <div className="rounded-3xl border border-emerald-500/30 bg-emerald-500/[0.06] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-slate-950 dark:text-white">
                        One-Time Credit Packs
                      </h2>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-semibold">
                        Never Expires
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Stacks on top of your plan · Works across Chat, Code, Image, Motion &amp; Voice Studio
                    </p>
                  </div>
                  <div className="px-3.5 py-1.5 rounded-full bg-white dark:bg-[#10131C] border border-slate-200 dark:border-[#1E2436] text-xs shrink-0 self-start sm:self-auto">
                    <span className="text-slate-500 dark:text-slate-400">Balance: </span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {user.creditsBalance.toLocaleString()} cr
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {creditPacks.map((pack) => {
                    const packBdt = calculateManualBdtAmount(pack.priceUsd, bdtRate);
                    const isBest = /best/i.test(pack.badge || '');
                    const isProChoice = /pro|studio/i.test(pack.badge || '');
                    const estLabel =
                      pack.credits >= 5_000_000
                        ? `≈ ${Math.round(pack.credits / 55_000)} Videos`
                        : pack.credits >= 900_000
                          ? `≈ ${Math.round(pack.credits / 55_000)} Videos`
                          : pack.credits >= 400_000
                            ? `≈ ${Math.round(pack.credits / 12_000)} Images`
                            : `≈ ${Math.round(pack.credits / 300)} Chats`;

                    return (
                      <div
                        key={pack.id}
                        className={`relative flex flex-col justify-between gap-4 rounded-3xl p-5 transition-all ${
                          isBest
                            ? 'border-2 border-emerald-500/70 bg-gradient-to-b from-emerald-500/[0.06] via-white to-white dark:from-emerald-500/[0.08] dark:via-[#10131C] dark:to-[#10131C] shadow-md'
                            : isProChoice
                              ? 'border border-indigo-500/50 bg-gradient-to-b from-indigo-500/[0.05] via-white to-white dark:from-indigo-500/[0.08] dark:via-[#10131C] dark:to-[#10131C] shadow-sm'
                              : 'border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] shadow-sm hover:border-slate-300 dark:hover:border-[#2C3550]'
                        }`}
                      >
                        {pack.badge && (
                          <div
                            className={`absolute -top-2.5 right-4 px-2.5 py-0.5 rounded-full text-white text-[10px] font-bold uppercase tracking-wider shadow-xs ${
                              isProChoice ? 'bg-indigo-500' : 'bg-emerald-500'
                            }`}
                          >
                            {pack.badge}
                          </div>
                        )}

                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                              {pack.name}
                            </h3>
                            <span
                              className={`text-[11px] font-medium ${
                                isBest
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : isProChoice
                                    ? 'text-indigo-500 dark:text-indigo-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {estLabel}
                            </span>
                          </div>

                          <div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                            +{pack.credits.toLocaleString()}{' '}
                            <span className="text-xs font-sans font-normal text-slate-500 dark:text-slate-400">
                              cr
                            </span>
                          </div>

                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            ${formatUsdPrice(pack.priceUsd)}
                            {hasManualOption ? ` · ৳${packBdt.toLocaleString()}` : ''} one-time
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!hasManualOption}
                          onClick={() => {
                            if (!hasManualOption) {
                              setNotice({
                                type: 'error',
                                text: 'Manual bKash / Nagad payment is currently unavailable.',
                              });
                              return;
                            }
                            setCheckoutModalPack(pack);
                          }}
                          className={`w-full py-2 px-4 rounded-full text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer ${
                            isBest
                              ? 'bg-emerald-500 hover:bg-emerald-400 text-white shadow-xs'
                              : isProChoice
                                ? 'bg-indigo-500 hover:bg-indigo-400 text-white shadow-xs'
                                : 'border border-slate-300 dark:border-[#242B3E] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#191F30]'
                          }`}
                        >
                          {showBdtPrimary
                            ? `Buy · ৳${packBdt.toLocaleString()}`
                            : `Buy · $${formatUsdPrice(pack.priceUsd)}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (() => {
              const studentPlans = plans.filter((p) => p.tierLevel <= 2);
              const proBusinessPlans = plans.filter((p) => p.tierLevel >= 3);
              const useSplitSections = studentPlans.length > 0 && proBusinessPlans.length > 0;

              const renderPlanCard = (plan: SubscriptionPlanRecord) => {
                const isCurrent = plan.id === user.planId;
                const isPopular =
                  plan.slug === 'student-pro' || plan.slug === 'pro' || plan.tierLevel === 2;
                const isEnterprise = plan.tierLevel >= 4;
                const pricing = calculatePlanEffectivePricing(plan, promoCampaign);
                const effectiveCycleUsd =
                  billingCycle === 'yearly'
                    ? pricing.yearlyEffectiveUsd
                    : pricing.monthlyEffectiveUsd;
                const activeDiscountPct =
                  billingCycle === 'yearly'
                    ? pricing.yearlyDiscountPercent
                    : pricing.monthlyDiscountPercent;
                const effectiveMonthlyEquivalent =
                  billingCycle === 'yearly'
                    ? pricing.yearlyEffectiveUsd / 12
                    : pricing.monthlyEffectiveUsd;
                const originalMonthlyEquivalent =
                  billingCycle === 'yearly'
                    ? pricing.yearlyOriginalUsd / 12
                    : pricing.monthlyOriginalUsd;
                const bdtCycleTotal =
                  effectiveCycleUsd > 0
                    ? calculateManualBdtAmount(effectiveCycleUsd, bdtRate)
                    : 0;
                const bdtMonthlyEquivalent =
                  effectiveMonthlyEquivalent > 0
                    ? calculateManualBdtAmount(effectiveMonthlyEquivalent, bdtRate)
                    : 0;
                const originalBdtMonthlyEquivalent =
                  originalMonthlyEquivalent > 0
                    ? calculateManualBdtAmount(originalMonthlyEquivalent, bdtRate)
                    : 0;

                const quotas = parsePlanQuotaLimits(plan.quotaLimits, plan.slug, plan.tierLevel);
                const isNoDailyWeeklyCard =
                  plan.tierLevel <= 2 ||
                  plan.slug === 'free' ||
                  plan.slug === 'starter' ||
                  plan.slug === 'pro';
                const dailyCreditCap = isNoDailyWeeklyCard
                  ? 0
                  : Math.max(5_000, Math.round(plan.monthlyCredits / 20));
                const weeklyCreditCap = isNoDailyWeeklyCard
                  ? 0
                  : Math.max(25_000, Math.round(plan.monthlyCredits / 4));

                const categoryLabel =
                  plan.tierLevel === 0
                    ? 'Free Tier'
                    : plan.tierLevel === 1
                      ? 'Starter · Everyday AI'
                      : plan.tierLevel === 2
                        ? 'Pro · Most Popular'
                        : plan.tierLevel === 3
                          ? 'Business · Pro Trio AI'
                          : 'Agency · Flagship Trio';

                const ctaLabel = isCurrent
                  ? 'Current Plan'
                  : effectiveCycleUsd <= 0
                    ? 'Switch to Free'
                    : !hasManualOption
                      ? 'Payments Disabled'
                      : showBdtPrimary
                        ? `Purchase ${plan.name} · ৳${bdtCycleTotal.toLocaleString()}`
                        : `Purchase ${plan.name} · $${formatUsdPrice(effectiveCycleUsd)}`;

                return (
                  <motion.div
                    key={plan.id}
                    variants={staggerItemVariants}
                    data-testid={`plan-card-${plan.slug}`}
                    className={`zelora-interactive-card relative flex flex-col rounded-3xl border p-6 ${
                      isPopular
                        ? 'border-2 border-emerald-500/70 bg-gradient-to-b from-emerald-500/[0.06] via-white to-white dark:from-emerald-500/[0.08] dark:via-[#10131C] dark:to-[#10131C] shadow-lg shadow-emerald-500/10'
                        : isEnterprise
                          ? 'border-slate-300 dark:border-[#323C59] bg-gradient-to-b from-slate-50 via-white to-white dark:from-[#151B2E] dark:via-[#10131C] dark:to-[#10131C] shadow-sm'
                          : isCurrent
                            ? 'border-emerald-500/60 bg-white dark:bg-[#10131C] shadow-sm'
                            : 'border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] hover:border-slate-300 dark:hover:border-[#2C3550] shadow-sm'
                    }`}
                  >
                    {isPopular && (
                      <div className="absolute -top-3 left-6 inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-bold uppercase tracking-wider shadow-xs whitespace-nowrap">
                        <Crown className="w-3 h-3" />
                        <span>Popular</span>
                      </div>
                    )}

                    {/* Category & Title */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#4F6BFF] dark:text-[#8BA1FF]">
                          {categoryLabel}
                        </p>
                        <h3 className="mt-0.5 font-display text-lg font-bold text-slate-950 dark:text-white">
                          {plan.name}
                        </h3>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed min-h-[2.25rem]">
                          {plan.targetAudience}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {isCurrent && (
                          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            Active
                          </span>
                        )}
                        {activeDiscountPct > 0 && pricing.badgeText && (
                          <span className="text-[10.5px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                            {pricing.badgeText}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Price Block */}
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-[#1B2030] min-h-[4.5rem] flex flex-col justify-center">
                      {effectiveCycleUsd <= 0 ? (
                        <div className="flex items-baseline gap-2">
                          <span className="font-display text-3xl font-bold text-slate-950 dark:text-white tabular-nums">
                            ৳0
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Free forever
                          </span>
                        </div>
                      ) : showBdtPrimary ? (
                        <>
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <p className="font-display text-3xl font-bold text-slate-950 dark:text-white tabular-nums">
                              ৳
                              {(billingCycle === 'yearly'
                                ? bdtMonthlyEquivalent
                                : bdtCycleTotal
                              ).toLocaleString()}
                              <span className="text-xs font-normal text-slate-500">/mo</span>
                            </p>
                            {activeDiscountPct > 0 &&
                              originalBdtMonthlyEquivalent > bdtMonthlyEquivalent && (
                                <span className="font-mono text-xs line-through text-slate-400 tabular-nums">
                                  ৳{originalBdtMonthlyEquivalent.toLocaleString()}
                                </span>
                              )}
                          </div>
                          <p className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            ${formatUsdPrice(effectiveMonthlyEquivalent)} USD/mo
                            {billingCycle === 'yearly' &&
                              ` · Billed ৳${bdtCycleTotal.toLocaleString()}/yr`}
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <p className="font-display text-3xl font-bold text-slate-950 dark:text-white tabular-nums">
                              ${formatUsdPrice(effectiveMonthlyEquivalent)}
                              <span className="text-xs font-normal text-slate-500">/mo</span>
                            </p>
                            {activeDiscountPct > 0 && (
                              <span className="font-mono text-xs line-through text-slate-400 tabular-nums">
                                ${formatUsdPrice(originalMonthlyEquivalent)}/mo
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {hasManualOption
                              ? `৳${(billingCycle === 'yearly' ? bdtMonthlyEquivalent : bdtCycleTotal).toLocaleString()} BDT/mo`
                              : ''}
                            {billingCycle === 'yearly' &&
                              `${hasManualOption ? ' · ' : ''}Billed $${formatUsdPrice(effectiveCycleUsd)}/yr`}
                          </p>
                        </>
                      )}
                    </div>

                    {/* Clean Monthly Credit & Studio Summary Pill */}
                    <div className="mt-4 rounded-2xl bg-slate-50 dark:bg-[#0B0E17] border border-slate-200/70 dark:border-[#1B2030] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatCompactTokenCount(plan.monthlyCredits)} credits/mo
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          quotas.monthlyVideos > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {quotas.monthlyVideos > 0
                          ? 'Video Unlocked'
                          : dailyCreditCap > 0
                            ? `${formatCompactTokenCount(dailyCreditCap)}/day`
                            : 'No daily cap'}
                      </span>
                    </div>

                    {/* Feature List */}
                    <ul className="mt-4 space-y-2.5 text-xs text-slate-600 dark:text-slate-300 flex-1">
                      {plan.features.map((f, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-0.5 w-4 h-4 rounded-full bg-emerald-500/12 text-emerald-500 inline-flex items-center justify-center shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                          </span>
                          <span className="leading-snug">{f}</span>
                        </li>
                      ))}
                    </ul>

                    <button
                      type="button"
                      data-testid={`purchase-plan-${plan.slug}`}
                      disabled={isCurrent || checkoutBusyId === plan.id || (effectiveCycleUsd > 0 && !hasManualOption)}
                      onClick={() => handleCheckout(plan)}
                      className={`mt-5 w-full min-h-[42px] py-2.5 px-4 rounded-full text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        isCurrent
                          ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 cursor-default'
                          : isPopular && effectiveCycleUsd > 0
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-500/20'
                            : 'bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-200 text-white dark:text-slate-950 shadow-sm'
                      }`}
                    >
                      {checkoutBusyId === plan.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{ctaLabel}</span>
                    </button>
                  </motion.div>
                );
              };

              if (!useSplitSections) {
                return (
                  <motion.div
                    variants={staggerContainerVariants}
                    initial="initial"
                    animate="animate"
                    className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-stretch pt-1"
                  >
                    {plans.map(renderPlanCard)}
                  </motion.div>
                );
              }

              return (
                <div className="space-y-8 pt-1">
                  {/* Personal & Student Plans */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          Personal &amp; Creator Plans
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Affordable plans built for daily chat, study, research, coding &amp; creative media.
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400">
                        Gemini · GPT · Claude · Grok
                      </span>
                    </div>
                    <motion.div
                      variants={staggerContainerVariants}
                      initial="initial"
                      animate="animate"
                      className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch"
                    >
                      {studentPlans.map(renderPlanCard)}
                    </motion.div>
                  </div>

                  {/* Developer & Business Plans */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          Business &amp; Agency Plans
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          High-volume weekly pools, flagship reasoning models &amp; full 3-AI Trio Agent power.
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400">
                        Full 3-AI Trio Agent Included
                      </span>
                    </div>
                    <motion.div
                      variants={staggerContainerVariants}
                      initial="initial"
                      animate="animate"
                      className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch"
                    >
                      {proBusinessPlans.map(renderPlanCard)}
                    </motion.div>
                  </div>
                </div>
              );
            })()}

            {/* Bottom Value & Payment Trust Strip */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              <div className="rounded-xl border border-slate-200/80 dark:border-[#1B2030] bg-white/70 dark:bg-[#10131C]/70 p-3.5 flex items-start gap-3">
                <Zap className="w-4 h-4 text-[#4F6BFF] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Auto-Resetting Weekly Pools
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Fresh daily chat burst plus automatic 7-day resets — no confusing credit math.
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 dark:border-[#1B2030] bg-white/70 dark:bg-[#10131C]/70 p-3.5 flex items-start gap-3">
                <Layers className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    4 Top AI Families in 1 App
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    ChatGPT, Gemini, Claude &amp; Grok plus Image &amp; Video Studios.
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 dark:border-[#1B2030] bg-white/70 dark:bg-[#10131C]/70 p-3.5 flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Trusted BD Checkout
                  </p>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <BkashBrandIcon size={16} />
                    <NagadBrandIcon size={16} />
                    <span>bKash &amp; Nagad · Zero hidden fees</span>
                  </div>
                </div>
              </div>
            </div>

            <ManualPaymentModal
              open={Boolean(checkoutModalPlan || checkoutModalPack)}
              plan={checkoutModalPlan}
              creditPack={checkoutModalPack}
              billingCycle={billingCycle}
              yearlyDiscountBadgePercent={yearlyBadgePct}
              config={manualPayment}
              promoCampaign={promoCampaign}
              onClose={() => {
                setCheckoutModalPlan(null);
                setCheckoutModalPack(null);
              }}
              onSubmitted={(message) => {
                setNotice({ type: 'info', text: message });
                loadBilling();
              }}
            />
          </>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
            {payments.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                No payment transactions recorded for your account yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Plan</th>
                      <th className="py-3 px-4">Method &amp; Reference</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-right">Verification Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {new Date(p.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                          {p.planName} ({p.billingCycle})
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {p.manualMeta ? (
                            <div className="space-y-0.5">
                              <span
                                className={`inline-flex items-center gap-1.5 font-semibold ${
                                  p.manualMeta.manualMethod === 'bkash'
                                    ? 'text-[#E2136E]'
                                    : 'text-[#F15A24]'
                                }`}
                              >
                                {p.manualMeta.manualMethod === 'bkash' ? (
                                  <BkashBrandIcon size={16} />
                                ) : (
                                  <NagadBrandIcon size={16} />
                                )}
                                <span>
                                  {p.manualMeta.manualMethod === 'bkash' ? 'bKash' : 'Nagad'}
                                </span>
                              </span>
                              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                TrxID: {p.manualMeta.trxId} · From: {p.manualMeta.senderNumber}
                              </p>
                              {p.manualMeta.adminNote && (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Admin note: {p.manualMeta.adminNote}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="uppercase font-mono">{p.gateway}</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                          {p.manualMeta?.bdtAmount
                            ? `৳${p.manualMeta.bdtAmount.toLocaleString()} BDT ($${p.amountUsd.toFixed(2)})`
                            : formatPaymentAmount(p.amountUsd, p.currency)}
                        </td>
                        <td className="py-3 px-4 text-right text-xs font-mono whitespace-nowrap">
                          <span
                            className={
                              p.status === 'verified'
                                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                : p.status === 'pending'
                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                : p.status === 'failed'
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }
                          >
                            {p.status === 'pending'
                              ? 'Pending Review'
                              : p.status === 'verified'
                              ? 'Verified'
                              : p.status === 'failed'
                              ? 'Rejected'
                              : p.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ===================== SETTINGS & PROFILE VIEW ===================== */
export function SettingsProfileView({
  tab,
  user,
  models,
  theme,
  themePreference = 'system',
  onToggleTheme,
  onChangeThemePreference,
  onUserUpdated,
  onAccountDeleted,
  onOpenLegal,
}: {
  tab: 'settings' | 'profile';
  user: UserProfile;
  models: AIModelRecord[];
  theme: 'dark' | 'light';
  themePreference?: 'system' | 'light' | 'dark';
  onToggleTheme: () => void;
  onChangeThemePreference?: (preference: 'system' | 'light' | 'dark') => void;
  onUserUpdated: (u: UserProfile) => void;
  onAccountDeleted?: () => void;
  onOpenLegal?: (doc: LegalDocType) => void;
}) {
  const [name, setName] = useState(user.name);
  const [defaultModelId, setDefaultModelId] = useState(user.defaultModelId);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(user.name);
    setDefaultModelId(user.defaultModelId);
  }, [user.name, user.defaultModelId]);

  const initials = user.name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'U';

  const handleExportData = async () => {
    setExporting(true);
    setError(null);
    setFeedback(null);
    try {
      const payload = await api.exportAccountData();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `sostaai-account-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setFeedback('Your workspace data export has been downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export account data.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (deleteConfirm.trim() !== 'DELETE') {
      setError('Type DELETE in all caps to confirm permanent account deletion.');
      return;
    }
    setDeleting(true);
    setError(null);
    setFeedback(null);
    try {
      await api.deleteAccount();
      onAccountDeleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.updateProfile({ name, defaultModelId });
      onUserUpdated(res.user);
      setFeedback('Preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.changePassword({
        ...(user.hasPassword !== false ? { currentPassword } : {}),
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      if (res.user) {
        onUserUpdated(res.user);
      } else if (user.hasPassword === false) {
        onUserUpdated({ ...user, hasPassword: true });
      }
      setFeedback(user.hasPassword === false ? 'Account password set securely.' : 'Password updated securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-5 sm:py-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="pb-5 border-b border-slate-200 dark:border-[#1B2030]">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {tab === 'profile' ? 'Profile & Security' : 'Workspace Settings'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {tab === 'profile'
              ? 'Update your account identity and password.'
              : 'Configure appearance, default AI model, and workspace preferences.'}
          </p>
        </div>

        {feedback && (
          <div className="rounded-lg border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
            {feedback}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {tab === 'settings' ? (
          <>
            <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Interface Theme
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {themePreference === 'system'
                    ? `Auto (follows system · currently ${theme === 'dark' ? 'Dark' : 'Light'}).`
                    : `Manual (${theme === 'dark' ? 'Dark' : 'Light'} mode).`}
                </p>
              </div>
              {onChangeThemePreference ? (
                <div
                  role="group"
                  aria-label="Interface theme preference"
                  className="inline-flex items-center p-1 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-100 dark:bg-[#171C2C]"
                >
                  {(['system', 'light', 'dark'] as const).map((mode) => {
                    const active = themePreference === mode;
                    const label = mode === 'system' ? 'Auto' : mode === 'light' ? 'Light' : 'Dark';
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onChangeThemePreference(mode)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                          active
                            ? 'bg-white dark:bg-[#0B0E17] text-slate-950 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'}</span>
                </button>
              )}
            </div>

            <form
              onSubmit={handleSaveProfile}
              className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-4"
            >
              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default &amp; Background AI Model
                </span>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                  Used automatically for new chats, background Auto routing, Writing Agent, and built-in workspace tasks.
                </p>
                <ModelSelectorDropdown
                  models={models.filter((m) => isChatCapableModel(m))}
                  selectedModelId={defaultModelId}
                  onSelectModel={setDefaultModelId}
                  variant="field"
                  label="Default & Background AI Model"
                  emptyText="No active chat models"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
              >
                Save Preferences
              </button>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Mobile &amp; Desktop App (PWA)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Install directly to your phone home screen or desktop for full-screen standalone launch and quick shortcuts.
                </p>
              </div>
              <div className="sm:w-44 shrink-0">
                <PWAInstallButton />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6">
              <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white mb-3">
                Keyboard Shortcuts
              </h2>
              <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-[#1B2030]">
                  <span>Send message</span>
                  <kbd className="font-mono text-slate-800 dark:text-slate-200">Enter</kbd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-[#1B2030]">
                  <span>Insert new line in composer</span>
                  <kbd className="font-mono text-slate-800 dark:text-slate-200">Shift + Enter</kbd>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-[#1B2030]">
                  <span>Search conversations</span>
                  <kbd className="font-mono text-slate-800 dark:text-slate-200">Cmd / Ctrl + K</kbd>
                </div>
                <div className="flex items-center justify-between py-1.5">
                  <span>Close modals, menus &amp; voice mode</span>
                  <kbd className="font-mono text-slate-800 dark:text-slate-200">Esc</kbd>
                </div>
              </div>
            </div>

            {onOpenLegal && (
              <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                    Legal &amp; Policies
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Review how your data and account are protected.
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => onOpenLegal('privacy')}
                    className="text-[#4F6BFF] hover:underline"
                  >
                    Privacy Policy
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLegal('terms')}
                    className="text-[#4F6BFF] hover:underline"
                  >
                    Terms of Service
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLegal('refund')}
                    className="text-[#4F6BFF] hover:underline"
                  >
                    Refund Policy
                  </button>
                </div>
              </div>
            )}

            <PersonalizationSettingsCard />
          </>
        ) : (
          <>
            <form
              onSubmit={handleSaveProfile}
              className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-5"
            >
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 shrink-0 aspect-square rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] flex items-center justify-center font-display font-bold text-lg select-none">
                  {initials}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-display font-semibold text-slate-950 dark:text-white truncate">
                    {user.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                    {user.email} · Role: {user.role} · Plan: {user.planName}
                  </p>
                </div>
              </div>

              <div>
                <label
                  htmlFor="profile-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Display Name
                </label>
                <input
                  id="profile-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
              >
                Update Profile
              </button>
            </form>

            <form
              onSubmit={handlePasswordChange}
              className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-4"
            >
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  {user.hasPassword === false ? 'Set Account Password' : 'Change Password'}
                </h2>
                {user.hasPassword === false && (
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    You signed in with Google or OTP. Set a password if you also want to sign in with your email or phone and password.
                  </p>
                )}
              </div>
              {user.hasPassword !== false && (
                <div>
                  <label
                    htmlFor="cur-pw"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Current Password
                  </label>
                  <input
                    id="cur-pw"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
              <div>
                <label
                  htmlFor="new-pw"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  New Password (min 8 characters)
                </label>
                <input
                  id="new-pw"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
              >
                {user.hasPassword === false ? 'Set Password' : 'Update Password'}
              </button>
            </form>

            {/* Data Export */}
            <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                  Export Your Data
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Download a JSON copy of your profile, projects, conversations, and credit history.
                </p>
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExportData()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#171C2C] disabled:opacity-50"
              >
                {exporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Export Data (JSON)</span>
              </button>
            </div>

            {/* Danger Zone: Delete Account */}
            <form
              onSubmit={handleDeleteAccount}
              className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50/40 dark:bg-red-500/5 p-6 space-y-4"
            >
              <div>
                <h2 className="font-display text-sm font-semibold text-red-700 dark:text-red-400">
                  Delete Account
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Permanently remove your account, conversations, and workspace data. Type{' '}
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">DELETE</span>{' '}
                  below to confirm.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="delete-account-confirm" className="sr-only">
                  Type DELETE to confirm account deletion
                </label>
                <input
                  id="delete-account-confirm"
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder="Type DELETE"
                  className="w-44 rounded-lg border border-red-300 dark:border-red-500/40 bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={deleting || deleteConfirm.trim() !== 'DELETE'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-40 transition-colors"
                >
                  {deleting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>Permanently Delete Account</span>
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
