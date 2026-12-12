import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  BillingCycle,
  GatewayStatusInfo,
  ManualPaymentConfig,
  ManualPaymentMethod,
  PromoCampaignConfig,
  SubscriptionPlanRecord,
} from '../../shared/types';
import { calculatePlanEffectivePricing, formatUsdPrice } from '../../shared/billingLogic';
import {
  calculateManualBdtAmount,
  getManualTransferActionLabel,
  isManualMethodReady,
  normalizeTrxId,
  validateBdMobileNumber,
  validateTrxId,
} from '../../shared/manualPaymentLogic';
import {
  getPlanTotalDailyChat,
  getPlanTotalWeeklyChat,
  parsePlanQuotaLimits,
} from '../../shared/quotaPolicy';
import { api } from '../lib/api';
import { modalBackdropVariants, modalDialogVariants } from '../lib/motionConfig';
import {
  BkashBrandIcon,
  CardGatewayBrandIcon,
  NagadBrandIcon,
  SslCommerzBrandIcon,
} from './PaymentBrandIcons';

type CheckoutSelection = 'bkash' | 'nagad' | 'stripe' | 'sslcommerz' | 'auto_bkash';

interface ManualPaymentModalProps {
  open: boolean;
  plan: SubscriptionPlanRecord | null;
  billingCycle: BillingCycle;
  config: ManualPaymentConfig | null;
  automatedGateways?: GatewayStatusInfo[];
  promoCampaign?: PromoCampaignConfig | null;
  initialMethod?: ManualPaymentMethod;
  onClose: () => void;
  onSubmitted: (message: string) => void;
  onAutomatedCheckout?: (
    plan: SubscriptionPlanRecord,
    gateway: 'stripe' | 'sslcommerz' | 'bkash'
  ) => Promise<void> | void;
}

export function ManualPaymentModal({
  open,
  plan,
  billingCycle,
  config,
  automatedGateways = [],
  promoCampaign = null,
  initialMethod = 'bkash',
  onClose,
  onSubmitted,
  onAutomatedCheckout,
}: ManualPaymentModalProps) {
  const [selection, setSelection] = useState<CheckoutSelection>(initialMethod);
  const [senderNumber, setSenderNumber] = useState('');
  const [trxId, setTrxId] = useState('');
  const [note, setNote] = useState('');
  const [copiedField, setCopiedField] = useState<'number' | 'amount' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<{
    message: string;
    method: ManualPaymentMethod;
    methodLabel: string;
    bdtAmount: number;
    trxId: string;
    senderNumber: string;
    planName: string;
  } | null>(null);

  const manualBkashEnabled = Boolean(config?.enabled && config.bkashEnabled);
  const manualNagadEnabled = Boolean(config?.enabled && config.nagadEnabled);
  const activeAutoGateways = automatedGateways.filter((g) => g.enabled);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSubmitting(false);
    setCopiedField(null);
    setSubmittedReceipt(null);

    if (manualBkashEnabled && (initialMethod === 'bkash' || !manualNagadEnabled)) {
      if (isManualMethodReady(config, 'bkash') || !manualNagadEnabled) {
        setSelection('bkash');
        return;
      }
    }
    if (manualNagadEnabled && (initialMethod === 'nagad' || isManualMethodReady(config, 'nagad'))) {
      setSelection('nagad');
      return;
    }
    if (manualBkashEnabled) {
      setSelection('bkash');
      return;
    }
    if (manualNagadEnabled) {
      setSelection('nagad');
      return;
    }
    if (activeAutoGateways.length > 0) {
      const firstGw = activeAutoGateways[0].gateway;
      setSelection(firstGw === 'bkash' ? 'auto_bkash' : firstGw);
    } else {
      setSelection(initialMethod);
    }
  }, [open, initialMethod, config, manualBkashEnabled, manualNagadEnabled, activeAutoGateways.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (typeof document === 'undefined') return null;

  const pricing = plan ? calculatePlanEffectivePricing(plan, promoCampaign) : null;
  const originalUsd = pricing
    ? billingCycle === 'yearly'
      ? pricing.yearlyOriginalUsd
      : pricing.monthlyOriginalUsd
    : 0;
  const amountUsd = pricing
    ? billingCycle === 'yearly'
      ? pricing.yearlyEffectiveUsd
      : pricing.monthlyEffectiveUsd
    : 0;
  const appliedDiscountPercent = pricing
    ? billingCycle === 'yearly'
      ? pricing.yearlyDiscountPercent
      : pricing.monthlyDiscountPercent
    : 0;
  const bdtRate = config?.bdtRate ?? 120;
  const originalBdtAmount = originalUsd > 0 ? calculateManualBdtAmount(originalUsd, bdtRate) : 0;
  const bdtAmount = calculateManualBdtAmount(amountUsd, bdtRate);

  const planQuotas = plan
    ? parsePlanQuotaLimits(plan.quotaLimits, plan.slug, plan.tierLevel)
    : null;
  const dailyChatsTotal = planQuotas ? getPlanTotalDailyChat(planQuotas) : 0;
  const weeklyChatsTotal = planQuotas ? getPlanTotalWeeklyChat(planQuotas) : 0;

  const isManualSelection = selection === 'bkash' || selection === 'nagad';
  const manualMethod: ManualPaymentMethod = selection === 'nagad' ? 'nagad' : 'bkash';
  const isBkash = selection === 'bkash';
  const methodLabel = isBkash ? 'bKash' : 'Nagad';
  const receiverNumber = isBkash ? config?.bkashNumber || '' : config?.nagadNumber || '';
  const accountType = isBkash
    ? config?.bkashAccountType || 'personal'
    : config?.nagadAccountType || 'personal';
  const transferAction = getManualTransferActionLabel(accountType);
  const methodReady = isManualSelection && isManualMethodReady(config, manualMethod);

  const selectedAutoGateway = !isManualSelection
    ? activeAutoGateways.find(
        (g) => (g.gateway === 'bkash' ? 'auto_bkash' : g.gateway) === selection
      ) ?? null
    : null;

  const handleCopy = async (text: string, field: 'number' | 'amount') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!plan || submitting) return;
    setError(null);

    if (!isManualSelection && selectedAutoGateway) {
      if (!onAutomatedCheckout) {
        setError('Automated checkout handler is not available right now.');
        return;
      }
      setSubmitting(true);
      try {
        await onAutomatedCheckout(plan, selectedAutoGateway.gateway);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to start automated checkout.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!methodReady) {
      setError(`${methodLabel} receiving number is not configured yet by the administrator.`);
      return;
    }

    const senderCheck = validateBdMobileNumber(senderNumber);
    if (!senderCheck.valid || !senderCheck.normalized) {
      setError(senderCheck.error || 'Enter a valid 11-digit Bangladeshi mobile number.');
      return;
    }

    const trxCheck = validateTrxId(trxId);
    if (!trxCheck.valid || !trxCheck.normalized) {
      setError(trxCheck.error || 'Enter a valid Transaction ID (TrxID).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitManualPayment({
        planId: plan.id,
        billingCycle,
        method: manualMethod,
        senderNumber: senderCheck.normalized,
        trxId: trxCheck.normalized,
        note: note.trim() || undefined,
      });
      setSubmittedReceipt({
        message: res.message,
        method: manualMethod,
        methodLabel,
        bdtAmount,
        trxId: trxCheck.normalized,
        senderNumber: senderCheck.normalized,
        planName: plan.name,
      });
      setSenderNumber('');
      setTrxId('');
      setNote('');
      onSubmitted(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit payment verification.');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {open && plan && (
        <motion.div
          key="manual-payment-backdrop"
          variants={modalBackdropVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          onClick={() => {
            if (!submitting) onClose();
          }}
          className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            key="manual-payment-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="manual-pay-modal-title"
            data-testid="manual-payment-modal"
            variants={modalDialogVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#0F1320] shadow-2xl"
          >
            {/* Mobile Sheet Handle */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-0.5">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>

            {/* Checkout Header */}
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-3.5 sm:py-4 border-b border-slate-200 dark:border-[#1E2436] bg-white/95 dark:bg-[#0F1320]/95 backdrop-blur-xs">
              <div className="flex items-center gap-3 min-w-0">
                {submittedReceipt ? (
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white inline-flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                ) : selection === 'bkash' ? (
                  <BkashBrandIcon size={36} className="shrink-0 shadow-xs" />
                ) : selection === 'nagad' ? (
                  <NagadBrandIcon size={36} className="shrink-0 shadow-xs" />
                ) : selection === 'sslcommerz' ? (
                  <SslCommerzBrandIcon size={36} className="shrink-0 shadow-xs" />
                ) : (
                  <CardGatewayBrandIcon size={36} className="shrink-0 shadow-xs" />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2
                      id="manual-pay-modal-title"
                      className="font-display text-base font-bold text-slate-950 dark:text-white truncate"
                    >
                      {submittedReceipt ? 'Payment Request Received' : 'Secure Checkout'}
                    </h2>
                    <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {plan.name} · {billingCycle === 'yearly' ? 'Annual Plan (2 Mo Free)' : 'Monthly Plan'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                aria-label="Close checkout"
                className="w-10 h-10 rounded-xl inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1C2233] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {submittedReceipt ? (
              <div
                data-testid="manual-payment-receipt"
                className="p-6 text-center space-y-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
              >
                <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                    Verification Request Submitted
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                    {submittedReceipt.message}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50/80 dark:bg-[#0A0D16] p-4 text-left space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Package</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {submittedReceipt.planName} ({billingCycle === 'yearly' ? 'Yearly' : 'Monthly'})
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Payment Method</span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                      {submittedReceipt.method === 'bkash' ? (
                        <BkashBrandIcon size={18} />
                      ) : (
                        <NagadBrandIcon size={18} />
                      )}
                      <span>{submittedReceipt.methodLabel}</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Amount Paid</span>
                    <span className="font-mono font-bold tabular-nums text-slate-950 dark:text-white">
                      ৳{submittedReceipt.bdtAmount.toLocaleString()} BDT
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Sender Number</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200 tabular-nums">
                      {submittedReceipt.senderNumber}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Transaction ID</span>
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {submittedReceipt.trxId}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-slate-200/80 dark:border-[#1E2436] flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-500" />
                      Status
                    </span>
                    <span className="font-medium text-amber-600 dark:text-amber-400">
                      Pending Admin Verification (5–15 mins)
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#4F6BFF] hover:bg-[#3E58E8] text-white text-sm font-semibold transition-colors"
                >
                  Back to Plans
                </button>
              </div>
            ) : (
              <div className="p-5 space-y-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                {/* Order Summary Banner */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-slate-50/90 dark:bg-[#0B0E18] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
                        Order Summary
                      </p>
                      <p className="mt-0.5 font-display text-base font-bold text-slate-950 dark:text-white">
                        {plan.name}{' '}
                        <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                          · {billingCycle === 'yearly' ? '12 Months' : '30 Days'}
                        </span>
                      </p>
                      {planQuotas && (
                        <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                          {dailyChatsTotal.toLocaleString()} chats/day ·{' '}
                          {weeklyChatsTotal.toLocaleString()}/wk reset ·{' '}
                          {planQuotas.monthlyImages.toLocaleString()} images/mo
                          {planQuotas.monthlyVideos > 0
                            ? ` · ${planQuotas.monthlyVideos} videos/mo`
                            : ''}
                          {planQuotas.monthlyTrio > 0 ? ` · ${planQuotas.monthlyTrio} Trio/mo` : ''}
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-xl font-bold text-slate-950 dark:text-white tabular-nums">
                        ৳{bdtAmount.toLocaleString()}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        ${formatUsdPrice(amountUsd)} USD
                      </p>
                      {appliedDiscountPercent > 0 && originalBdtAmount > bdtAmount && (
                        <p className="text-[10.5px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                          <span className="line-through text-slate-400 mr-1">
                            ৳{originalBdtAmount.toLocaleString()}
                          </span>
                          {pricing?.badgeText || `${appliedDiscountPercent}% OFF`}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Step 1: Select Payment Method (inside Checkout Modal only) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      1. Choose Payment Method
                    </p>
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      $1 = ৳{bdtRate}
                    </span>
                  </div>

                  <div
                    role="tablist"
                    aria-label="Choose payment method"
                    className="grid grid-cols-2 gap-2.5"
                  >
                    {manualBkashEnabled && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selection === 'bkash'}
                        onClick={() => {
                          setSelection('bkash');
                          setError(null);
                        }}
                        className={`min-h-[60px] rounded-xl border p-3 text-left transition-all flex items-center gap-3 ${
                          selection === 'bkash'
                            ? 'border-[#E2136E] bg-[#E2136E]/[0.07] dark:bg-[#E2136E]/[0.14] ring-1 ring-[#E2136E]/35'
                            : 'border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#121726] hover:border-[#E2136E]/45'
                        }`}
                      >
                        <BkashBrandIcon size={34} className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-display text-sm font-bold text-slate-950 dark:text-white">
                              bKash
                            </span>
                            {selection === 'bkash' && (
                              <span className="w-4 h-4 rounded-full bg-[#E2136E] text-white inline-flex items-center justify-center shrink-0">
                                <Check className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {isManualMethodReady(config, 'bkash')
                              ? getManualTransferActionLabel(config?.bkashAccountType || 'personal')
                              : 'Not configured'}
                          </p>
                        </div>
                      </button>
                    )}

                    {manualNagadEnabled && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selection === 'nagad'}
                        onClick={() => {
                          setSelection('nagad');
                          setError(null);
                        }}
                        className={`min-h-[60px] rounded-xl border p-3 text-left transition-all flex items-center gap-3 ${
                          selection === 'nagad'
                            ? 'border-[#F15A24] bg-[#F15A24]/[0.07] dark:bg-[#F15A24]/[0.14] ring-1 ring-[#F15A24]/35'
                            : 'border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#121726] hover:border-[#F15A24]/45'
                        }`}
                      >
                        <NagadBrandIcon size={34} className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-display text-sm font-bold text-slate-950 dark:text-white">
                              Nagad
                            </span>
                            {selection === 'nagad' && (
                              <span className="w-4 h-4 rounded-full bg-[#F15A24] text-white inline-flex items-center justify-center shrink-0">
                                <Check className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {isManualMethodReady(config, 'nagad')
                              ? getManualTransferActionLabel(config?.nagadAccountType || 'personal')
                              : 'Not configured'}
                          </p>
                        </div>
                      </button>
                    )}

                    {activeAutoGateways.map((gw) => {
                      const selKey: CheckoutSelection =
                        gw.gateway === 'bkash' ? 'auto_bkash' : gw.gateway;
                      const isActive = selection === selKey;
                      return (
                        <button
                          key={gw.gateway}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          onClick={() => {
                            setSelection(selKey);
                            setError(null);
                          }}
                          className={`min-h-[60px] rounded-xl border p-3 text-left transition-all flex items-center gap-3 ${
                            isActive
                              ? 'border-[#4F6BFF] bg-[#4F6BFF]/[0.08] dark:bg-[#4F6BFF]/[0.14] ring-1 ring-[#4F6BFF]/35'
                              : 'border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#121726] hover:border-[#4F6BFF]/45'
                          }`}
                        >
                          {gw.gateway === 'sslcommerz' ? (
                            <SslCommerzBrandIcon size={34} className="shrink-0" />
                          ) : gw.gateway === 'bkash' ? (
                            <BkashBrandIcon size={34} className="shrink-0" />
                          ) : (
                            <CardGatewayBrandIcon size={34} className="shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-display text-sm font-bold text-slate-950 dark:text-white truncate">
                                {gw.label}
                              </span>
                              {isActive && (
                                <span className="w-4 h-4 rounded-full bg-[#4F6BFF] text-white inline-flex items-center justify-center shrink-0">
                                  <Check className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Instant checkout · {gw.currencies[0]}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Step 2: Payment Instructions (Manual bKash/Nagad OR Automated Redirect) */}
                {isManualSelection ? (
                  <>
                    <div
                      className={`rounded-xl border p-4 space-y-3.5 ${
                        isBkash
                          ? 'border-[#E2136E]/30 bg-[#E2136E]/[0.03] dark:bg-[#E2136E]/[0.08]'
                          : 'border-[#F15A24]/30 bg-[#F15A24]/[0.03] dark:bg-[#F15A24]/[0.08]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {methodLabel} {accountType.charAt(0).toUpperCase() + accountType.slice(1)}{' '}
                            Number ({transferAction})
                          </p>
                          {methodReady ? (
                            <p className="mt-0.5 font-mono text-xl font-bold tracking-wide text-slate-950 dark:text-white tabular-nums">
                              {receiverNumber}
                            </p>
                          ) : (
                            <p className="mt-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                              Receiving number not set yet. Admin can add it in Admin Panel → Payment
                              Gateway.
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopy(String(bdtAmount), 'amount')}
                            className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A334B] bg-white dark:bg-[#141928] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2235]"
                          >
                            {copiedField === 'amount' ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>৳{bdtAmount.toLocaleString()}</span>
                              </>
                            )}
                          </button>
                          {methodReady && (
                            <button
                              type="button"
                              onClick={() => void handleCopy(receiverNumber, 'number')}
                              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-colors ${
                                isBkash
                                  ? 'bg-[#E2136E] hover:bg-[#C60E5F]'
                                  : 'bg-[#F15A24] hover:bg-[#D94D1B]'
                              }`}
                            >
                              {copiedField === 'number' ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <ol className="pt-3 border-t border-slate-200/80 dark:border-[#242B3E] space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                        <li className="flex items-start gap-2">
                          <span className="font-mono font-bold text-slate-400">01</span>
                          <span>
                            Open your <strong>{methodLabel} App</strong> and tap{' '}
                            <strong>{transferAction}</strong>.
                          </span>
                        </li>
                        <li className="flex items-start gap-2">
                          <span className="font-mono font-bold text-slate-400">02</span>
                          <span>
                            Send exactly{' '}
                            <strong className="font-mono tabular-nums">
                              ৳{bdtAmount.toLocaleString()} BDT
                            </strong>{' '}
                            to{' '}
                            <span className="font-mono font-semibold">
                              {methodReady ? receiverNumber : `the ${methodLabel} number above`}
                            </span>
                            .
                          </span>
                        </li>
                        <li className="flex items-start gap-2">
                          <span className="font-mono font-bold text-slate-400">03</span>
                          <span>
                            Enter your sender mobile number and <strong>Transaction ID (TrxID)</strong>{' '}
                            below to activate your package.
                          </span>
                        </li>
                      </ol>

                      {config?.instructions && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                          {config.instructions}
                        </p>
                      )}
                    </div>

                    {error && (
                      <div
                        role="alert"
                        className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{error}</span>
                      </div>
                    )}

                    {/* Step 3: Verification Form */}
                    <form onSubmit={handleSubmit} className="space-y-3.5">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        2. Confirm Your {methodLabel} Transfer
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="manual-pay-sender"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                          >
                            Your {methodLabel} Number <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="manual-pay-sender"
                            type="tel"
                            inputMode="tel"
                            required
                            placeholder="017XXXXXXXX"
                            value={senderNumber}
                            onChange={(e) => setSenderNumber(e.target.value)}
                            disabled={!methodReady || submitting}
                            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-[#2A334B] bg-white dark:bg-[#0B0E17] px-3.5 py-2.5 text-sm font-mono text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/40 disabled:opacity-50"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="manual-pay-trxid"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                          >
                            Transaction ID (TrxID) <span className="text-red-500">*</span>
                          </label>
                          <input
                            id="manual-pay-trxid"
                            type="text"
                            required
                            placeholder="e.g. 8N7A5K2P9Q"
                            value={trxId}
                            onChange={(e) => setTrxId(normalizeTrxId(e.target.value))}
                            disabled={!methodReady || submitting}
                            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-[#2A334B] bg-white dark:bg-[#0B0E17] px-3.5 py-2.5 text-sm font-mono uppercase text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/40 disabled:opacity-50"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="manual-pay-note"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                          Reference Note (Optional)
                        </label>
                        <input
                          id="manual-pay-note"
                          type="text"
                          maxLength={200}
                          placeholder="Optional note for billing team"
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          disabled={!methodReady || submitting}
                          className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-[#2A334B] bg-white dark:bg-[#0B0E17] px-3.5 py-2 text-xs text-slate-950 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#4F6BFF]/40 disabled:opacity-50"
                        />
                      </div>

                      <div className="rounded-xl bg-slate-50 dark:bg-[#0B0E18] border border-slate-200/80 dark:border-[#1E2436] px-3.5 py-2.5 flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                        <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                        <span>
                          Fast verification (usually 5–15 mins) · Duplicate TrxIDs are automatically
                          protected.
                        </span>
                      </div>

                      <div className="pt-1 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={onClose}
                          disabled={submitting}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-[#2A334B] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#192033]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={!methodReady || submitting}
                          className={`min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold text-white transition-colors disabled:opacity-50 ${
                            isBkash
                              ? 'bg-[#E2136E] hover:bg-[#C60E5F]'
                              : 'bg-[#F15A24] hover:bg-[#D94D1B]'
                          }`}
                        >
                          {submitting ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Verifying Request…</span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Confirm {methodLabel} Payment · ৳{bdtAmount.toLocaleString()}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </form>
                  </>
                ) : (
                  <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="rounded-xl border border-slate-200 dark:border-[#242B3E] bg-slate-50/80 dark:bg-[#0B0E18] p-4 space-y-2">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Instant Automated Checkout via {selectedAutoGateway?.label}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        You will be redirected to {selectedAutoGateway?.label}&apos;s encrypted
                        payment page. Your {plan.name} quotas activate immediately after payment.
                      </p>
                    </div>

                    {error && (
                      <div
                        role="alert"
                        className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{error}</span>
                      </div>
                    )}

                    <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
                      <button
                        type="button"
                        onClick={onClose}
                        disabled={submitting}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-[#2A334B] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#192033]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#4F6BFF] hover:bg-[#3E58E8] text-xs font-semibold text-white transition-colors disabled:opacity-50"
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Redirecting…</span>
                          </>
                        ) : (
                          <>
                            <span>Continue to {selectedAutoGateway?.label}</span>
                            <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
