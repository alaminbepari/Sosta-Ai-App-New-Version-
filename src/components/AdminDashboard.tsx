import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { NATIVE_SPRING } from '../lib/motionConfig';
import { CustomSelectDropdown } from './CustomSelectDropdown';
import { MobileSwipeDrawer } from './MobileSwipeDrawer';
import { AdminModelsCatalog } from './AdminModelsCatalog';
import {
  APP_COLOR_THEMES,
  DEFAULT_APP_COLOR_THEME,
  normalizeAppColorTheme,
  type AppColorThemeId,
} from '../../shared/appThemes';
import { AdminModelHub } from './AdminModelHub';
import { AdminTrioAgentPanel } from './AdminTrioAgentPanel';
import { AdminMcpPanel } from './AdminMcpPanel';
import { AdminMotionVideoPanel } from './AdminMotionVideoPanel';
import { AdminFileStudioPanel } from './AdminFileStudioPanel';
import { AdminLiveModelPicker, type LiveModelSuggestionItem } from './AdminLiveModelPicker';
import {
  CREDITS_PER_USD,
  DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT,
  MEDIA_RETAIL_MULTIPLIER,
  getRetailMultiplierForMargin,
} from '../../shared/billingLogic';
import {
  getPlanTotalDailyChat,
  getPlanTotalWeeklyChat,
  parsePlanQuotaLimits,
  type PlanQuotaLimits,
} from '../../shared/quotaPolicy';
import {
  classifyModelProviderFamily,
  DEFAULT_PROVIDER_FAMILY_VISIBILITY,
  getProviderFamilyMeta,
  parseProviderFamilyBranding,
  parseProviderFamilyVisibility,
  setGlobalProviderFamilyBranding,
  type AdminModelGroupId,
  type AIProviderFamilyId,
  type ProviderFamilyBrandingMap,
  type ProviderFamilyBrandOverride,
  type ProviderFamilyVisibilityMap,
} from '../lib/providerFamilyUtils';
import { processLogoImageFile } from '../lib/logoUploadUtils';
import { ProviderBrandLogo } from './ProviderBrandLogo';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  Copy,
  Cpu,
  CreditCard,
  DollarSign,
  Download,
  FileStack,
  Film,
  History,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Menu,
  Moon,
  Palette,
  Pencil,
  Percent,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Tag,
  Trash2,
  Upload,
  Users,
  Wifi,
  Workflow,
  X,
  XCircle,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, type User as FirebaseUser } from 'firebase/auth';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AIModelRecord,
  AIProviderRecord,
  AdminActivityLogRecord,
  AdminSecurityEventRecord,
  CreditTransactionRecord,
  ManualAccountType,
  ManualPaymentConfig,
  ModelCapability,
  PaymentRecord,
  PromoCampaignConfig,
  SubscriptionPlanRecord,
  SubscriptionRecord,
  CreditPackRecord,
  SystemSettingsMap,
  UsageLogRecord,
  UserProfile,
} from '../../shared/types';
import {
  DEFAULT_PROMO_CAMPAIGN,
  calculatePlanEffectivePricing,
  escapeCsvCell,
  formatApiProviderLabel,
  formatUsdPrice,
  isChatCapableModel,
  isOwnerAdminEmail,
  isPromoCampaignActive,
  validateStrongAdminPassword,
} from '../../shared/billingLogic';
import {
  DEFAULT_MANUAL_BDT_RATE,
  calculateManualBdtAmount,
  getManualTransferActionLabel,
} from '../../shared/manualPaymentLogic';
import {
  api,
  beginGoogleSignInFlow,
  endGoogleSignInFlow,
  setOnAdminMutationHandler,
} from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  loadFirestorePaymentConfig,
  reconcileAdminCloudState,
  saveFullCloudAdminBackups,
} from '../lib/firestoreSync';

const ALL_CAPABILITIES: ModelCapability[] = [
  'chat',
  'writing',
  'coding',
  'vision',
  'image',
  'video',
  'reasoning',
];

function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const csvLines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type AdminTab =
  | 'overview'
  | 'users'
  | 'providers'
  | 'model-hub'
  | 'models'
  | 'trio-agent'
  | 'motion-video'
  | 'file-studio'
  | 'mcp'
  | 'plans'
  | 'payment-gateways'
  | 'financials'
  | 'usage'
  | 'theme'
  | 'settings';

interface AdminDashboardProps {
  user: UserProfile;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onBackToWorkspace: () => void;
  onLogout: () => void;
  onCatalogUpdated: () => void;
  onPortalPathChanged?: (nextPath: string) => void;
}

export function AdminDashboard({
  user,
  theme,
  onToggleTheme,
  onBackToWorkspace,
  onLogout,
  onCatalogUpdated,
  onPortalPathChanged,
}: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileOpen, setMobileOpen] = useState(false);
  const adminRootRef = useRef<HTMLDivElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Overview state
  const [kpis, setKpis] = useState<Awaited<ReturnType<typeof api.adminOverview>>['kpis'] | null>(null);
  const [dailyUsage, setDailyUsage] = useState<
    Awaited<ReturnType<typeof api.adminOverview>>['dailyUsage']
  >([]);
  const [providerBreakdown, setProviderBreakdown] = useState<
    NonNullable<Awaited<ReturnType<typeof api.adminOverview>>['providerBreakdown']>
  >([]);
  const [modelBreakdown, setModelBreakdown] = useState<
    Awaited<ReturnType<typeof api.adminOverview>>['modelBreakdown']
  >([]);

  // Users state
  const [users, setUsers] = useState<Awaited<ReturnType<typeof api.adminUsers>>['users']>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [editingUser, setEditingUser] = useState<
    Awaited<ReturnType<typeof api.adminUsers>>['users'][number] | null
  >(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserRole, setEditUserRole] = useState<'user' | 'admin'>('user');
  const [grantPlanCredits, setGrantPlanCredits] = useState(false);
  const [creditDeltaInput, setCreditDeltaInput] = useState('0');
  const [creditReasonInput, setCreditReasonInput] = useState('Admin adjustment');
  const [selectedUserPlan, setSelectedUserPlan] = useState('');
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [inspectingUser, setInspectingUser] = useState<{
    id: string;
    email: string;
    name: string;
    logs: UsageLogRecord[];
    transactions: CreditTransactionRecord[];
    loading: boolean;
  } | null>(null);

  // Providers & Models
  const [providers, setProviders] = useState<AIProviderRecord[]>([]);
  const [editingProvider, setEditingProvider] = useState<AIProviderRecord | null>(null);
  const [providerTestResults, setProviderTestResults] = useState<
    Record<string, { loading?: boolean; ok?: boolean; latencyMs?: number; message?: string }>
  >({});
  const [models, setModels] = useState<AIModelRecord[]>([]);
  const [providerFamilyVisibility, setProviderFamilyVisibility] =
    useState<ProviderFamilyVisibilityMap>(DEFAULT_PROVIDER_FAMILY_VISIBILITY);
  const [providerFamilyBranding, setProviderFamilyBranding] =
    useState<ProviderFamilyBrandingMap>({});
  const [togglingFamilyId, setTogglingFamilyId] = useState<string | null>(null);
  const [togglingModelId, setTogglingModelId] = useState<string | null>(null);
  const [showAddModel, setShowAddModel] = useState(false);
  const [editingModel, setEditingModel] = useState<AIModelRecord | null>(null);
  const [confirmDeleteModelId, setConfirmDeleteModelId] = useState<string | null>(null);
  const [quickAddingModelKey, setQuickAddingModelKey] = useState<string | null>(null);
  const [newModel, setNewModel] = useState({
    providerId: 'prov-openrouter',
    modelKey: '',
    displayName: '',
    description: '',
    logoUrl: '',
    capabilities: ['chat', 'writing', 'coding'] as ModelCapability[],
    creditCostBase: 0,
    creditCostPer1kTokens: 450,
    providerInputCostPer1m: 0.3,
    providerOutputCostPer1m: 1.2,
    maxInputTokens: 128000,
    maxOutputTokens: 8192,
    minPlanTier: 1,
  });

  // Plans & Marketing Promo Campaign
  const [plans, setPlans] = useState<SubscriptionPlanRecord[]>([]);
  const [creditPacks, setCreditPacks] = useState<CreditPackRecord[]>([]);
  const [yearlyBadgePct, setYearlyBadgePct] = useState<number>(20);
  const [savingCreditPacks, setSavingCreditPacks] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlanRecord | null>(null);
  const [editingPlanFeaturesText, setEditingPlanFeaturesText] = useState('');
  const [showAddPlan, setShowAddPlan] = useState(false);
  const [confirmDeletePlanId, setConfirmDeletePlanId] = useState<string | null>(null);
  const [adminBdtRate, setAdminBdtRate] = useState<number>(DEFAULT_MANUAL_BDT_RATE);
  const [promoCampaign, setPromoCampaign] = useState<PromoCampaignConfig>({
    ...DEFAULT_PROMO_CAMPAIGN,
    targetPlanIds: [...DEFAULT_PROMO_CAMPAIGN.targetPlanIds],
  });
  const [savingPromo, setSavingPromo] = useState(false);
  const [newPlan, setNewPlan] = useState({
    slug: '',
    name: '',
    targetAudience: '',
    tierLevel: 1,
    monthlyPriceUsd: 9,
    yearlyPriceUsd: 86,
    monthlyCredits: 2000000,
    maxInputTokens: 32000,
    maxOutputTokens: 4096,
    maxFileSizeMb: 20,
    dailyRequestLimit: 150,
    allowedModelIds: ['*'] as string[],
    featuresText: 'Priority model access\nDocument & image analysis',
    isActive: true,
  });

  // Financials & Usage
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [manualPaymentConfig, setManualPaymentConfig] = useState<ManualPaymentConfig>({
    enabled: true,
    bkashEnabled: true,
    bkashNumber: '',
    bkashAccountType: 'personal',
    nagadEnabled: true,
    nagadNumber: '',
    nagadAccountType: 'personal',
    bdtRate: DEFAULT_MANUAL_BDT_RATE,
    instructions: '',
  });
  const [savingManualPay, setSavingManualPay] = useState(false);
  const [manualPayFeedback, setManualPayFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'verified' | 'failed'>('all');
  const [paymentActionBusyId, setPaymentActionBusyId] = useState<string | null>(null);
  const [copiedTrxId, setCopiedTrxId] = useState<string | null>(null);
  const [usageLogs, setUsageLogs] = useState<UsageLogRecord[]>([]);
  const [usageSearch, setUsageSearch] = useState('');
  const [usageStatusFilter, setUsageStatusFilter] = useState<'all' | 'success' | 'error'>('all');

  // Settings, Security & Logs
  const [settings, setSettings] = useState<SystemSettingsMap | null>(null);
  const [securityInfo, setSecurityInfo] = useState<{
    totpEnabled: boolean;
    accessPinConfigured: boolean;
    activeAdminSessions: number;
    sessionTimeoutHours: number;
  } | null>(null);
  const [securityEvents, setSecurityEvents] = useState<AdminSecurityEventRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<AdminActivityLogRecord[]>([]);
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [savingAdminPw, setSavingAdminPw] = useState(false);
  const [totpSetupData, setTotpSetupData] = useState<{ secret: string; otpauthUri: string } | null>(
    null
  );
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [totpDisableCode, setTotpDisableCode] = useState('');
  const [showDisableTotp, setShowDisableTotp] = useState(false);
  const [totpBusy, setTotpBusy] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);

  const cloudSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflightCloudSyncRef = useRef<Promise<{ ok: boolean; errorMessage?: string }> | null>(null);
  const needsFollowUpSyncRef = useRef(false);
  const lastServerCloudSyncedAtRef = useRef(0);
  const [firebaseAdminUser, setFirebaseAdminUser] = useState<FirebaseUser | null>(
    () => auth.currentUser
  );
  const [cloudSyncState, setCloudSyncState] = useState<
    'unconnected' | 'syncing' | 'synced' | 'error'
  >(() => (auth.currentUser?.emailVerified ? 'syncing' : 'unconnected'));
  const cloudSyncStateRef = useRef(cloudSyncState);
  cloudSyncStateRef.current = cloudSyncState;
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [connectingCloudGoogle, setConnectingCloudGoogle] = useState(false);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setError(null);
    setTimeout(() => setNotice(null), 3500);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseAdminUser(fbUser);
      if (!fbUser?.emailVerified) {
        setCloudSyncState('unconnected');
      }
    });
    return () => unsub();
  }, []);

  const syncCloudBackupNow = useCallback(async (): Promise<{
    ok: boolean;
    errorMessage?: string;
  }> => {
    if (!auth.currentUser?.emailVerified) {
      setCloudSyncState('unconnected');
      const msg =
        'Google Admin session is not connected. Click "Connect Google Cloud Sync" above so your settings persist across publishes.';
      setCloudSyncError(msg);
      return { ok: false, errorMessage: msg };
    }
    if (inflightCloudSyncRef.current) {
      needsFollowUpSyncRef.current = true;
      return inflightCloudSyncRef.current;
    }

    const runSync = async (): Promise<{ ok: boolean; errorMessage?: string }> => {
      let lastResult: { ok: boolean; errorMessage?: string } = { ok: true };
      do {
        needsFollowUpSyncRef.current = false;
        setCloudSyncState('syncing');
        setCloudSyncError(null);
        try {
          const snapshot = await api.adminCloudSnapshot();
          const res = await saveFullCloudAdminBackups(
            snapshot,
            auth.currentUser?.email || user.email
          );
          if (res.ok) {
            setCloudSyncState('synced');
            setCloudSyncError(null);
            setLastCloudSyncAt(new Date().toISOString());
            lastResult = { ok: true };
          } else {
            setCloudSyncState('error');
            const errMsg =
              res.errorMessage || `Cloud sync failed (${res.failedDocs.join(', ')}).`;
            setCloudSyncError(errMsg);
            lastResult = { ok: false, errorMessage: errMsg };
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Cloud backup sync failed.';
          setCloudSyncState('error');
          setCloudSyncError(errMsg);
          lastResult = { ok: false, errorMessage: errMsg };
        }
      } while (needsFollowUpSyncRef.current && auth.currentUser?.emailVerified);
      return lastResult;
    };

    const promise = runSync().finally(() => {
      if (inflightCloudSyncRef.current === promise) {
        inflightCloudSyncRef.current = null;
      }
    });
    inflightCloudSyncRef.current = promise;
    return promise;
  }, [user.email]);

  const syncCloudBackupNowRef = useRef(syncCloudBackupNow);
  syncCloudBackupNowRef.current = syncCloudBackupNow;

  const scheduleCloudBackupSync = useCallback(
    (delayMs = 50) => {
      if (Date.now() - lastServerCloudSyncedAtRef.current < 1500) {
        return;
      }
      if (!auth.currentUser?.emailVerified) {
        setCloudSyncState('unconnected');
        setCloudSyncError(
          'Saved locally only — connect Google Cloud Sync above so changes survive Publish.'
        );
        return;
      }
      if (cloudSyncTimerRef.current) {
        clearTimeout(cloudSyncTimerRef.current);
      }
      if (delayMs <= 0) {
        cloudSyncTimerRef.current = null;
        void syncCloudBackupNow();
        return;
      }
      cloudSyncTimerRef.current = setTimeout(() => {
        cloudSyncTimerRef.current = null;
        void syncCloudBackupNow();
      }, delayMs);
    },
    [syncCloudBackupNow]
  );

  const flushPendingCloudSync = useCallback(async () => {
    if (cloudSyncTimerRef.current) {
      clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
      return syncCloudBackupNowRef.current();
    }
    if (inflightCloudSyncRef.current) {
      return inflightCloudSyncRef.current;
    }
    return { ok: true };
  }, []);

  const handleBackToWorkspace = useCallback(() => {
    void Promise.race([
      flushPendingCloudSync(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]).finally(() => {
      onBackToWorkspace();
    });
  }, [flushPendingCloudSync, onBackToWorkspace]);

  useEffect(() => {
    setOnAdminMutationHandler((_path, meta) => {
      if (meta?.serverCloudSynced) {
        lastServerCloudSyncedAtRef.current = Date.now();
        if (cloudSyncTimerRef.current) {
          clearTimeout(cloudSyncTimerRef.current);
          cloudSyncTimerRef.current = null;
        }
        setCloudSyncState('synced');
        setCloudSyncError(null);
        setLastCloudSyncAt(new Date().toISOString());
        return;
      }
      scheduleCloudBackupSync(50);
    });
    return () => {
      setOnAdminMutationHandler(null);
    };
  }, [scheduleCloudBackupSync]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && cloudSyncTimerRef.current) {
        void flushPendingCloudSync();
      }
    };
    const onPageHide = () => {
      if (cloudSyncTimerRef.current) {
        void flushPendingCloudSync();
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (cloudSyncTimerRef.current !== null || cloudSyncStateRef.current === 'syncing') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (cloudSyncTimerRef.current) {
        void flushPendingCloudSync();
      }
    };
  }, [flushPendingCloudSync]);

  const loadTabData = useCallback(async () => {
    setError(null);
    try {
      if (tab === 'overview') {
        const [res, sRes] = await Promise.all([api.adminOverview(), api.adminSettings()]);
        setKpis(res.kpis);
        setDailyUsage(res.dailyUsage);
        setProviderBreakdown(res.providerBreakdown ?? []);
        setModelBreakdown(res.modelBreakdown);
        setSettings(sRes.settings);
      } else if (tab === 'users') {
        const [uRes, pRes] = await Promise.all([
          api.adminUsers({ q: userSearch, status: userFilter }),
          api.adminPlans(),
        ]);
        setUsers(uRes.users);
        setPlans(pRes.plans);
      } else if (tab === 'providers') {
        const res = await api.adminProviders();
        setProviders(res.providers);
      } else if (tab === 'model-hub' || tab === 'models') {
        const [mRes, pRes] = await Promise.all([api.adminModels(), api.adminProviders()]);
        setModels(mRes.models);
        setProviderFamilyVisibility(parseProviderFamilyVisibility(mRes.providerFamilyVisibility));
        const parsedBranding = parseProviderFamilyBranding(mRes.providerFamilyBranding);
        setProviderFamilyBranding(parsedBranding);
        setGlobalProviderFamilyBranding(parsedBranding);
        setProviders(pRes.providers);
      } else if (tab === 'plans') {
        const [pRes, mRes, cpRes] = await Promise.all([
          api.adminPlans(),
          api.adminModels(),
          api.adminGetCreditPacks(),
        ]);
        setPlans(pRes.plans);
        setCreditPacks(cpRes.creditPacks || []);
        if (typeof cpRes.yearlyDiscountBadgePercent === 'number') {
          setYearlyBadgePct(cpRes.yearlyDiscountBadgePercent);
        }
        if (pRes.promoCampaign) {
          setPromoCampaign(pRes.promoCampaign);
        }
        if (typeof pRes.bdtRate === 'number' && Number.isFinite(pRes.bdtRate)) {
          setAdminBdtRate(pRes.bdtRate);
        }
        setModels(mRes.models);
      } else if (tab === 'payment-gateways' || tab === 'financials') {
        const res = await api.adminFinancials();
        setPayments(res.payments);
        setSubscriptions(res.subscriptions);
        let effectiveManual = res.manualPayment;

        // If local SQLite has no saved bKash/Nagad numbers (e.g. after server restart),
        // restore from Firestore cloud backup and re-sync to server SQLite automatically.
        if (
          effectiveManual &&
          !effectiveManual.bkashNumber.trim() &&
          !effectiveManual.nagadNumber.trim()
        ) {
          const cloudBackup = await loadFirestorePaymentConfig();
          if (
            cloudBackup &&
            (cloudBackup.manualPayment.bkashNumber.trim() ||
              cloudBackup.manualPayment.nagadNumber.trim())
          ) {
            effectiveManual = cloudBackup.manualPayment;
            void api.adminUpdateManualPaymentConfig(cloudBackup.manualPayment).catch(() => {});
          }
        }

        if (effectiveManual) {
          setManualPaymentConfig(effectiveManual);
        }
      } else if (tab === 'usage') {
        const res = await api.adminUsageLogs({
          q: usageSearch.trim() || undefined,
          status: usageStatusFilter,
        });
        setUsageLogs(res.logs);
      } else if (tab === 'settings' || tab === 'theme') {
        const [res, mRes] = await Promise.all([api.adminSettings(), api.adminModels()]);
        setSettings(res.settings);
        setSecurityInfo(res.security);
        setSecurityEvents(res.securityEvents);
        setActivityLogs(res.activityLogs);
        setModels(mRes.models);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data.');
    }
  }, [tab, userSearch, userFilter, usageSearch, usageStatusFilter]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  const reconciledFirebaseUidRef = useRef<string | null>(null);
  const onCatalogUpdatedRef = useRef(onCatalogUpdated);
  onCatalogUpdatedRef.current = onCatalogUpdated;
  const loadTabDataRef = useRef(loadTabData);
  loadTabDataRef.current = loadTabData;

  useEffect(() => {
    const fbUid = firebaseAdminUser?.emailVerified ? firebaseAdminUser.uid : null;
    if (!fbUid) {
      setCloudSyncState('unconnected');
      return;
    }
    if (reconciledFirebaseUidRef.current === fbUid) return;
    reconciledFirebaseUidRef.current = fbUid;
    let active = true;
    setCloudSyncState('syncing');
    setCloudSyncError(null);
    void reconcileAdminCloudState({
      getSnapshot: api.adminCloudSnapshot,
      restoreSnapshot: api.adminCloudRestore,
      updatedBy: firebaseAdminUser?.email || user.email,
    }).then((res) => {
      if (!active) return;
      if (res.action === 'restored') {
        setCloudSyncState('synced');
        setLastCloudSyncAt(res.cloudUpdatedAt || new Date().toISOString());
        onCatalogUpdatedRef.current();
        void loadTabDataRef.current();
      } else if (res.action === 'backed_up' || res.action === 'in_sync') {
        setCloudSyncState('synced');
        setLastCloudSyncAt(res.cloudUpdatedAt || new Date().toISOString());
      } else if (res.action === 'error') {
        setCloudSyncState('error');
        setCloudSyncError(res.errorMessage || 'Could not sync with Firestore cloud backup.');
      } else {
        setCloudSyncState('unconnected');
      }
    });
    return () => {
      active = false;
    };
  }, [firebaseAdminUser?.uid, firebaseAdminUser?.email, firebaseAdminUser?.emailVerified, user.email]);

  const handleConnectGoogleCloudSync = async () => {
    setConnectingCloudGoogle(true);
    setCloudSyncError(null);
    setError(null);
    beginGoogleSignInFlow();
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      if (!cred.user.emailVerified) {
        setCloudSyncState('error');
        setCloudSyncError('Please verify your Google account email to enable Cloud Sync.');
        return;
      }
      setFirebaseAdminUser(cred.user);
      reconciledFirebaseUidRef.current = cred.user.uid;
      setCloudSyncState('syncing');
      const res = await reconcileAdminCloudState({
        getSnapshot: api.adminCloudSnapshot,
        restoreSnapshot: api.adminCloudRestore,
        updatedBy: cred.user.email || user.email,
      });
      if (res.action === 'error') {
        setCloudSyncState('error');
        setCloudSyncError(res.errorMessage || 'Firestore rejected cloud backup.');
        setError(res.errorMessage || 'Firestore rejected cloud backup.');
      } else if (res.action === 'restored') {
        setCloudSyncState('synced');
        setLastCloudSyncAt(res.cloudUpdatedAt || new Date().toISOString());
        onCatalogUpdatedRef.current();
        void loadTabDataRef.current();
        flashNotice('Google Cloud Sync connected & saved cloud settings restored.');
      } else {
        setCloudSyncState('synced');
        setLastCloudSyncAt(res.cloudUpdatedAt || new Date().toISOString());
        flashNotice('Google Cloud Sync connected — all Admin Panel settings are now backed up to Firestore.');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        const msg =
          code === 'auth/popup-blocked'
            ? 'Popup blocked by browser. Allow popups to connect Google Cloud Sync.'
            : err instanceof Error
            ? err.message
            : 'Could not connect Google Cloud Sync.';
        setCloudSyncError(msg);
        setError(msg);
      }
    } finally {
      endGoogleSignInFlow();
      setConnectingCloudGoogle(false);
    }
  };

  const handleRestoreFromCloudNow = async () => {
    if (!auth.currentUser?.emailVerified) {
      setError('Connect Google Cloud Sync first to restore saved cloud settings.');
      return;
    }
    setCloudSyncState('syncing');
    setCloudSyncError(null);
    setError(null);
    const res = await reconcileAdminCloudState({
      getSnapshot: api.adminCloudSnapshot,
      restoreSnapshot: api.adminCloudRestore,
      updatedBy: auth.currentUser.email || user.email,
      forcePullCloud: true,
    });
    if (res.action === 'restored') {
      setCloudSyncState('synced');
      setLastCloudSyncAt(res.cloudUpdatedAt || new Date().toISOString());
      onCatalogUpdatedRef.current();
      void loadTabDataRef.current();
      flashNotice(`Restored [${(res.sections || []).join(', ')}] from Firestore cloud backup.`);
    } else if (res.action === 'error') {
      setCloudSyncState('error');
      setCloudSyncError(res.errorMessage || 'Failed to restore from Firestore.');
      setError(res.errorMessage || 'Failed to restore from Firestore.');
    } else {
      setCloudSyncState('synced');
      if (res.errorMessage) {
        setError(res.errorMessage);
      } else {
        flashNotice('Local server is already in sync with Firestore cloud backup.');
      }
    }
  };

  const handleToggleUserStatus = async (
    target: Awaited<ReturnType<typeof api.adminUsers>>['users'][number]
  ) => {
    try {
      const nextStatus = target.status === 'active' ? 'suspended' : 'active';
      await api.adminUpdateUser(target.id, { status: nextStatus });
      flashNotice(`User ${target.email} marked ${nextStatus}.`);
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update user status.');
    }
  };

  const handleSaveManualPaymentConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSavingManualPay(true);
    setError(null);
    setManualPayFeedback(null);
    try {
      const res = await api.adminUpdateManualPaymentConfig(manualPaymentConfig);
      const savedConfig = res.manualPayment ?? manualPaymentConfig;
      setManualPaymentConfig(savedConfig);
      const cloudRes = await syncCloudBackupNow();
      const successMsg = cloudRes.ok
        ? 'Manual bKash & Nagad settings saved & backed up to Firestore cloud.'
        : 'Manual bKash & Nagad settings saved locally (connect Google Cloud Sync to persist across publishes).';
      setManualPayFeedback({ type: 'success', text: successMsg });
      flashNotice(successMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save manual payment settings.';
      setManualPayFeedback({ type: 'error', text: msg });
      setError(msg);
    } finally {
      setSavingManualPay(false);
    }
  };

  const handleCopyTrx = async (trxId: string) => {
    try {
      await navigator.clipboard.writeText(trxId);
      setCopiedTrxId(trxId);
      setTimeout(() => setCopiedTrxId((prev) => (prev === trxId ? null : prev)), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handlePaymentDecision = async (
    payment: PaymentRecord,
    nextStatus: 'verified' | 'failed' | 'refunded'
  ) => {
    setPaymentActionBusyId(payment.id);
    setError(null);
    try {
      await api.adminUpdatePayment(payment.id, nextStatus);
      if (nextStatus === 'verified') {
        flashNotice(
          `Approved payment and activated ${payment.planName || 'plan'} for ${payment.userEmail || 'user'}.`
        );
      } else if (nextStatus === 'failed') {
        flashNotice(`Rejected manual payment ${payment.manualMeta?.trxId || payment.id}.`);
      } else {
        flashNotice(`Marked payment ${payment.id} as refunded.`);
      }
      await loadTabData();
      scheduleCloudBackupSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update payment status.');
    } finally {
      setPaymentActionBusyId(null);
    }
  };

  const handleSaveUserEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      const delta = Number(creditDeltaInput) || 0;
      const isProtected =
        editingUser.id === user.id || isOwnerAdminEmail(editingUser.email);
      await api.adminUpdateUser(editingUser.id, {
        name: editUserName.trim() || undefined,
        role: isProtected ? undefined : editUserRole,
        planId: selectedUserPlan || editingUser.planId,
        grantPlanCredits:
          selectedUserPlan && selectedUserPlan !== editingUser.planId ? grantPlanCredits : undefined,
        creditDelta: delta !== 0 ? delta : undefined,
        creditReason: creditReasonInput,
      });
      setEditingUser(null);
      setConfirmDeleteUserId(null);
      flashNotice(`Updated account for ${editingUser.email}.`);
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user.');
    }
  };

  const handleInspectUser = async (
    target: Awaited<ReturnType<typeof api.adminUsers>>['users'][number]
  ) => {
    setInspectingUser({
      id: target.id,
      email: target.email,
      name: target.name,
      logs: [],
      transactions: [],
      loading: true,
    });
    try {
      const res = await api.adminUserUsage(target.id);
      setInspectingUser({
        id: target.id,
        email: target.email,
        name: target.name,
        logs: res.logs,
        transactions: res.transactions,
        loading: false,
      });
    } catch (err) {
      setInspectingUser(null);
      setError(err instanceof Error ? err.message : 'Could not load user activity.');
    }
  };

  const handleRevokeUserSessions = async (targetId: string, email: string) => {
    try {
      const res = await api.adminRevokeUserSessions(targetId);
      flashNotice(
        `Signed out ${email} from ${res.revokedCount} active session${res.revokedCount === 1 ? '' : 's'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke user sessions.');
    }
  };

  const handleDeleteUser = async (targetId: string, email: string) => {
    if (confirmDeleteUserId !== targetId) {
      setConfirmDeleteUserId(targetId);
      return;
    }
    try {
      await api.adminDeleteUser(targetId);
      setEditingUser(null);
      setConfirmDeleteUserId(null);
      if (inspectingUser?.id === targetId) setInspectingUser(null);
      flashNotice(`Deleted account ${email}.`);
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.');
    }
  };

  const handleToggleProvider = async (prov: AIProviderRecord) => {
    try {
      await api.adminUpdateProvider(prov.id, { isActive: !prov.isActive });
      flashNotice(`${prov.name} ${!prov.isActive ? 'enabled' : 'disabled'}.`);
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update provider.');
    }
  };

  const handleSaveProviderConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingProvider) return;
    try {
      await api.adminUpdateProvider(editingProvider.id, {
        baseUrl: editingProvider.baseUrl.trim(),
        timeoutMs: Number(editingProvider.timeoutMs),
        maxRetries: Number(editingProvider.maxRetries),
        rateLimitRpm: Number(editingProvider.rateLimitRpm),
        isActive: editingProvider.isActive,
      });
      flashNotice(`Saved configuration for ${editingProvider.name}.`);
      setEditingProvider(null);
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update provider configuration.');
    }
  };

  const handleTestProvider = async (prov: AIProviderRecord) => {
    setProviderTestResults((prev) => ({ ...prev, [prov.id]: { loading: true } }));
    try {
      const res = await api.adminTestProvider(prov.id);
      if (typeof res.isConfigured === 'boolean') {
        setProviders((prev) =>
          prev.map((item) =>
            item.id === prov.id ? { ...item, isConfigured: res.isConfigured! } : item
          )
        );
      }
      setProviderTestResults((prev) => ({
        ...prev,
        [prov.id]: {
          loading: false,
          ok: res.ok,
          latencyMs: res.latencyMs,
          message: res.message,
        },
      }));
      void api
        .adminProviders()
        .then((listRes) => setProviders(listRes.providers))
        .catch(() => {});
    } catch (err) {
      setProviderTestResults((prev) => ({
        ...prev,
        [prov.id]: {
          loading: false,
          ok: false,
          message: err instanceof Error ? err.message : 'Connection probe failed.',
        },
      }));
    }
  };

  const handleToggleModel = async (m: AIModelRecord) => {
    setTogglingModelId(m.id);
    try {
      await api.adminUpdateModel(m.id, { isActive: !m.isActive });
      setModels((prev) =>
        prev.map((row) => (row.id === m.id ? { ...row, isActive: !m.isActive } : row))
      );
      flashNotice(`${m.displayName} ${!m.isActive ? 'enabled' : 'disabled'} for users.`);
      onCatalogUpdated();
      scheduleCloudBackupSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update model.');
    } finally {
      setTogglingModelId(null);
    }
  };

  const handleToggleProviderFamily = async (familyId: AIProviderFamilyId, enabled: boolean) => {
    setTogglingFamilyId(familyId);
    try {
      const res = await api.adminUpdateProviderFamilyVisibility(familyId, enabled);
      setProviderFamilyVisibility(parseProviderFamilyVisibility(res.providerFamilyVisibility));
      const meta = getProviderFamilyMeta(familyId);
      flashNotice(
        `${meta.label} provider ${enabled ? 'enabled' : 'disabled'} — user switcher updated.`
      );
      onCatalogUpdated();
      scheduleCloudBackupSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update provider visibility.');
    } finally {
      setTogglingFamilyId(null);
    }
  };

  const handleBulkToggleFamilyModels = async (groupId: AdminModelGroupId, isActive: boolean) => {
    setTogglingFamilyId(groupId);
    try {
      const res = await api.adminBulkToggleFamilyModels(groupId, isActive);
      const label =
        groupId === 'image'
          ? 'Image'
          : groupId === 'video'
            ? 'Video'
            : getProviderFamilyMeta(groupId).label;
      flashNotice(
        `${isActive ? 'Enabled' : 'Disabled'} ${res.affectedCount} ${label} model${res.affectedCount === 1 ? '' : 's'}.`
      );
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update provider models.');
    } finally {
      setTogglingFamilyId(null);
    }
  };

  const handleSaveProviderBranding = async (
    familyId: AIProviderFamilyId,
    payload: ProviderFamilyBrandOverride & { reset?: boolean }
  ) => {
    const res = await api.adminUpdateProviderFamilyBranding(familyId, payload);
    const parsedBranding = parseProviderFamilyBranding(res.providerFamilyBranding);
    setProviderFamilyBranding(parsedBranding);
    setGlobalProviderFamilyBranding(parsedBranding);
    const meta = getProviderFamilyMeta(familyId, parsedBranding);
    flashNotice(
      payload.reset
        ? `Restored default branding for ${meta.label}.`
        : `Saved brand identity for ${meta.label} — live across the app.`
    );
    onCatalogUpdated();
    scheduleCloudBackupSync();
  };

  const handleSelectLiveSuggestion = (item: LiveModelSuggestionItem) => {
    setNewModel({
      providerId: item.providerId || 'prov-openrouter',
      modelKey: item.modelKey,
      displayName: item.displayName,
      description: item.description,
      logoUrl: '',
      capabilities: item.capabilities.length > 0 ? item.capabilities : (['chat'] as ModelCapability[]),
      creditCostBase: item.creditCostBase,
      creditCostPer1kTokens: item.creditCostPer1kTokens,
      providerInputCostPer1m: item.providerInputCostPer1m,
      providerOutputCostPer1m: item.providerOutputCostPer1m,
      maxInputTokens: item.maxInputTokens,
      maxOutputTokens: item.maxOutputTokens,
      minPlanTier: item.minPlanTier,
    });
  };

  const handleQuickAddLiveModel = async (item: LiveModelSuggestionItem) => {
    setQuickAddingModelKey(item.modelKey);
    setError(null);
    try {
      const res = await api.adminCreateModel({
        providerId: item.providerId || 'prov-openrouter',
        modelKey: item.modelKey,
        displayName: item.displayName,
        description: item.description,
        capabilities:
          item.capabilities.length > 0 ? item.capabilities : (['chat'] as ModelCapability[]),
        creditCostBase: item.creditCostBase,
        creditCostPer1kTokens: item.creditCostPer1kTokens,
        providerInputCostPer1m: item.providerInputCostPer1m,
        providerOutputCostPer1m: item.providerOutputCostPer1m,
        maxInputTokens: item.maxInputTokens,
        maxOutputTokens: item.maxOutputTokens,
        minPlanTier: item.minPlanTier,
        isActive: true,
      });
      if (res.providerFamilyVisibility) {
        setProviderFamilyVisibility(parseProviderFamilyVisibility(res.providerFamilyVisibility));
      }
      const fam = res.autoAddedProviderFamily;
      flashNotice(
        fam?.isNew
          ? `Added ${item.displayName} and auto-added ${fam.label} provider to your site.`
          : fam
          ? `Added ${item.displayName} under ${fam.label}.`
          : `Added ${item.displayName} to your site.`
      );
      setShowAddModel(false);
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add live model.');
    } finally {
      setQuickAddingModelKey(null);
    }
  };

  const handleCreateModel = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.adminCreateModel({
        ...newModel,
        logoUrl: newModel.logoUrl.trim() || null,
        capabilities:
          newModel.capabilities.length > 0 ? newModel.capabilities : (['chat'] as ModelCapability[]),
        isActive: true,
      });
      if (res.providerFamilyVisibility) {
        setProviderFamilyVisibility(parseProviderFamilyVisibility(res.providerFamilyVisibility));
      }
      const fam = res.autoAddedProviderFamily;
      const createdName = newModel.displayName.trim() || newModel.modelKey.trim();
      setShowAddModel(false);
      setNewModel({
        ...newModel,
        modelKey: '',
        displayName: '',
        description: '',
        logoUrl: '',
        capabilities: ['chat', 'writing', 'coding'],
      });
      flashNotice(
        fam?.isNew
          ? `Added ${createdName} and auto-added ${fam.label} provider to your site.`
          : fam
          ? `Registered ${createdName} under ${fam.label}.`
          : 'New AI model registered in router.'
      );
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add model.');
    }
  };

  const handleSaveModelEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingModel) return;
    try {
      await api.adminUpdateModel(editingModel.id, {
        providerId: editingModel.providerId,
        modelKey: editingModel.modelKey.trim(),
        displayName: editingModel.displayName.trim(),
        description: editingModel.description.trim(),
        logoUrl: editingModel.logoUrl?.trim() ? editingModel.logoUrl.trim() : null,
        capabilities:
          editingModel.capabilities.length > 0 ? editingModel.capabilities : ['chat'],
        creditCostBase: Number(editingModel.creditCostBase),
        creditCostPer1kTokens: Number(editingModel.creditCostPer1kTokens),
        providerInputCostPer1m: Number(editingModel.providerInputCostPer1m),
        providerOutputCostPer1m: Number(editingModel.providerOutputCostPer1m),
        maxInputTokens: Number(editingModel.maxInputTokens),
        maxOutputTokens: Number(editingModel.maxOutputTokens),
        minPlanTier: Number(editingModel.minPlanTier),
        isActive: editingModel.isActive,
      });
      flashNotice(`Updated ${editingModel.displayName}.`);
      setEditingModel(null);
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save model changes.');
    }
  };

  const handleDeleteModel = async (m: AIModelRecord) => {
    if (confirmDeleteModelId !== m.id) {
      setConfirmDeleteModelId(m.id);
      return;
    }
    try {
      await api.adminDeleteModel(m.id);
      setConfirmDeleteModelId(null);
      if (editingModel?.id === m.id) setEditingModel(null);
      flashNotice(`Removed model ${m.displayName}.`);
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete model.');
    }
  };

  const handleCreatePlan = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const features = newPlan.featuresText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      await api.adminCreatePlan({
        slug: newPlan.slug.trim().toLowerCase(),
        name: newPlan.name.trim(),
        targetAudience: newPlan.targetAudience.trim(),
        tierLevel: Number(newPlan.tierLevel),
        monthlyPriceUsd: Number(newPlan.monthlyPriceUsd),
        yearlyPriceUsd: Number(newPlan.yearlyPriceUsd),
        monthlyCredits: Number(newPlan.monthlyCredits),
        maxInputTokens: Number(newPlan.maxInputTokens),
        maxOutputTokens: Number(newPlan.maxOutputTokens),
        maxFileSizeMb: Number(newPlan.maxFileSizeMb),
        dailyRequestLimit: Number(newPlan.dailyRequestLimit),
        allowedModelIds:
          newPlan.allowedModelIds.length > 0 ? newPlan.allowedModelIds : ['*'],
        features,
        isActive: newPlan.isActive,
      });
      setShowAddPlan(false);
      setNewPlan({
        slug: '',
        name: '',
        targetAudience: '',
        tierLevel: 1,
        monthlyPriceUsd: 9,
        yearlyPriceUsd: 86,
        monthlyCredits: 2000000,
        maxInputTokens: 32000,
        maxOutputTokens: 4096,
        maxFileSizeMb: 20,
        dailyRequestLimit: 150,
        allowedModelIds: ['*'],
        featuresText: 'Priority model access\nDocument & image analysis',
        isActive: true,
      });
      flashNotice('Created new subscription plan.');
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create plan.');
    }
  };

  const handleSavePlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    try {
      const features = editingPlanFeaturesText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const normalizedQuotas = parsePlanQuotaLimits(
        editingPlan.quotaLimits,
        editingPlan.slug,
        editingPlan.tierLevel
      );
      await api.adminUpdatePlan(editingPlan.id, {
        name: editingPlan.name.trim(),
        targetAudience: editingPlan.targetAudience.trim(),
        tierLevel: Number(editingPlan.tierLevel),
        monthlyPriceUsd: Number(editingPlan.monthlyPriceUsd),
        yearlyPriceUsd: Number(editingPlan.yearlyPriceUsd),
        monthlyCredits: Number(editingPlan.monthlyCredits),
        maxInputTokens: Number(editingPlan.maxInputTokens),
        maxOutputTokens: Number(editingPlan.maxOutputTokens),
        maxFileSizeMb: Number(editingPlan.maxFileSizeMb),
        dailyRequestLimit: getPlanTotalDailyChat(normalizedQuotas),
        allowedModelIds:
          editingPlan.allowedModelIds.length > 0 ? editingPlan.allowedModelIds : ['*'],
        features,
        quotaLimits: normalizedQuotas,
        isActive: editingPlan.isActive,
      });
      setEditingPlan(null);
      flashNotice(`Saved ${editingPlan.name} plan configuration.`);
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update plan.');
    }
  };

  const handleDeletePlan = async (plan: SubscriptionPlanRecord) => {
    if (confirmDeletePlanId !== plan.id) {
      setConfirmDeletePlanId(plan.id);
      return;
    }
    try {
      await api.adminDeletePlan(plan.id);
      setConfirmDeletePlanId(null);
      if (editingPlan?.id === plan.id) setEditingPlan(null);
      flashNotice(`Deleted subscription plan ${plan.name}.`);
      onCatalogUpdated();
      scheduleCloudBackupSync();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete plan.');
    }
  };

  const handleSavePromoCampaign = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPromo(true);
    setError(null);
    try {
      const normalizedTargets =
        promoCampaign.targetPlanIds.length > 0 ? promoCampaign.targetPlanIds : ['*'];
      const payload: PromoCampaignConfig = {
        ...promoCampaign,
        title: promoCampaign.title.trim() || DEFAULT_PROMO_CAMPAIGN.title,
        badgeText:
          promoCampaign.badgeText.trim() || `${Math.round(promoCampaign.discountPercent)}% OFF`,
        discountPercent: Math.max(0, Math.min(90, Number(promoCampaign.discountPercent) || 0)),
        targetPlanIds: normalizedTargets,
        endsAt: promoCampaign.endsAt ? promoCampaign.endsAt : null,
      };
      const res = await api.adminUpdatePromoCampaign(payload);
      setPromoCampaign(res.promoCampaign ?? payload);
      flashNotice(
        payload.enabled
          ? `Promotional offer active (${payload.discountPercent}% OFF — ${payload.title}).`
          : 'Promotional offer paused. Standard plan prices are live.'
      );
      onCatalogUpdated();
      scheduleCloudBackupSync();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save promotional campaign.');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      const prevPath = window.location.pathname;
      const res = await api.adminUpdateSettings(settings);
      const cloudRes = await syncCloudBackupNow();
      if (res.adminPortalPath && res.adminPortalPath !== prevPath) {
        onPortalPathChanged?.(res.adminPortalPath);
        flashNotice(
          `Settings saved. Your secret Admin Portal URL is now ${res.adminPortalPath}. Bookmark it safely.`
        );
      } else {
        flashNotice(
          cloudRes.ok
            ? 'System settings saved & secured to Firestore cloud backup.'
            : 'System settings saved locally (connect Google Cloud Sync so changes survive Publish).'
        );
      }
      onCatalogUpdated();
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save system settings.');
    }
  };

  const handleSetAdminPassword = async (e: FormEvent) => {
    e.preventDefault();
    const check = validateStrongAdminPassword(newAdminPassword);
    if (!check.valid) {
      setError(check.error || 'Admin password does not meet security requirements.');
      return;
    }
    setSavingAdminPw(true);
    setError(null);
    try {
      const res = await api.setAdminPassword({ newPassword: newAdminPassword });
      setNewAdminPassword('');
      const revokedNote =
        res.revokedSessions && res.revokedSessions > 0
          ? ` Revoked ${res.revokedSessions} other active session(s).`
          : '';
      flashNotice(`Strong admin password updated for ${user.email}.${revokedNote}`);
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admin password.');
    } finally {
      setSavingAdminPw(false);
    }
  };

  const handleStartTotpSetup = async () => {
    setTotpBusy(true);
    setError(null);
    try {
      const data = await api.adminTotpSetup();
      setTotpSetupData(data);
      setTotpVerifyCode('');
      setShowDisableTotp(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start 2FA setup.');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleEnableTotp = async (e: FormEvent) => {
    e.preventDefault();
    setTotpBusy(true);
    setError(null);
    try {
      await api.adminTotpEnable(totpVerifyCode.trim());
      setTotpSetupData(null);
      setTotpVerifyCode('');
      flashNotice('Two-Factor Authentication (2FA) is now active on your administrator account.');
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid 6-digit verification code.');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisableTotp = async (e: FormEvent) => {
    e.preventDefault();
    setTotpBusy(true);
    setError(null);
    try {
      await api.adminTotpDisable(totpDisableCode.trim());
      setTotpDisableCode('');
      setShowDisableTotp(false);
      flashNotice('Two-Factor Authentication (2FA) has been disabled.');
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disable 2FA.');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleRevokeOtherSessions = async () => {
    setRevokingSessions(true);
    setError(null);
    try {
      const res = await api.adminRevokeSessions();
      flashNotice(
        res.revokedCount > 0
          ? `Signed out ${res.revokedCount} other active admin session(s).`
          : 'No other active admin sessions were found.'
      );
      void loadTabData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke sessions.');
    } finally {
      setRevokingSessions(false);
    }
  };

  const handleCopyTotpSecret = async () => {
    if (!totpSetupData) return;
    try {
      await navigator.clipboard.writeText(totpSetupData.secret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const navItems: Array<{ id: AdminTab; group: string; label: string; icon: typeof BarChart3 }> = [
    { id: 'overview', group: 'Overview', label: 'Dashboard & Analytics', icon: BarChart3 },
    { id: 'users', group: 'Users', label: 'User Management', icon: Users },
    { id: 'providers', group: 'AI Router', label: 'AI Providers', icon: Server },
    { id: 'model-hub', group: 'AI Router', label: 'API & Model Hub', icon: PlugZap },
    { id: 'models', group: 'AI Router', label: 'AI Models & Pricing', icon: Cpu },
    { id: 'trio-agent', group: 'AI Router', label: 'Trio Agent', icon: Workflow },
    { id: 'motion-video', group: 'AI Router', label: 'Motion Video', icon: Film },
    { id: 'file-studio', group: 'AI Router', label: 'File & Image Studio', icon: FileStack },
    { id: 'mcp', group: 'AI Router', label: 'MCP Connectors', icon: Plug },
    { id: 'plans', group: 'Subscriptions', label: 'Subscription Plans', icon: Layers },
    { id: 'payment-gateways', group: 'Financials', label: 'Payment Gateway', icon: CreditCard },
    { id: 'financials', group: 'Financials', label: 'Payments & Revenue', icon: DollarSign },
    { id: 'usage', group: 'Telemetry', label: 'Usage & API Costs', icon: Activity },
    { id: 'theme', group: 'System', label: 'Color Theme', icon: Palette },
    { id: 'settings', group: 'System', label: 'Settings & Audit Logs', icon: Settings },
  ];

  const renderSidebar = (scope: 'desktop' | 'mobile') => (
    <div className="flex flex-col h-full bg-white dark:bg-[#0D1018] border-r border-slate-200 dark:border-[#1B2030]">
      <div className="p-4 border-b border-slate-200 dark:border-[#1B2030] flex items-center justify-between">
        <div>
          <p className="font-display text-sm font-bold text-slate-950 dark:text-white">
            Admin Console
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[165px]">
            {user.email}
          </p>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      <nav aria-label="Admin Navigation" className="flex-1 overflow-y-auto p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setMobileOpen(false);
              }}
              className={`relative w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'text-[#3B5BFF] dark:text-[#8BA1FF]'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#151A28]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={`admin-nav-pill-${scope}`}
                  transition={NATIVE_SPRING}
                  className="absolute inset-0 rounded-lg bg-[#4F6BFF]/12"
                />
              )}
              <Icon className="relative z-10 w-4 h-4 shrink-0" />
              <span className="relative z-10">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-[#1B2030] space-y-2">
        <button
          type="button"
          onClick={handleBackToWorkspace}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to Workspace</span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50/70 dark:bg-red-500/10 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Log out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div
      ref={adminRootRef}
      className="h-screen flex overflow-hidden bg-[#F8F9FC] dark:bg-[#090B10] text-slate-900 dark:text-slate-100"
    >
      <aside className="hidden lg:block w-[256px] shrink-0 h-full">{renderSidebar('desktop')}</aside>

      <MobileSwipeDrawer
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        containerRef={adminRootRef}
      >
        {renderSidebar('mobile')}
      </MobileSwipeDrawer>

      <div className="flex-1 flex flex-col min-w-0 h-full">
        <header className="shrink-0 h-14 px-5 border-b border-slate-200 dark:border-[#1B2030] bg-white dark:bg-[#0D1018] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open admin navigation"
              className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Admin / {navItems.find((n) => n.id === tab)?.label}
            </h1>
          </div>
          <button
            type="button"
            onClick={handleBackToWorkspace}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C] active:scale-[0.98] transition-all duration-150"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>User Workspace</span>
          </button>
        </header>

        <main className="flex-1 overflow-y-auto px-6 py-7">
          <div className="max-w-6xl mx-auto space-y-6">
            {/* Persistent Cloud Backup Status Banner */}
            {cloudSyncState === 'unconnected' ? (
              <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <CloudOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                    <span className="font-semibold">Cloud Backup Paused:</span> You are signed in with a local session only. Changes will reset when you publish unless you connect your Google Admin account to Firestore.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={connectingCloudGoogle}
                  onClick={() => void handleConnectGoogleCloudSync()}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 transition-colors"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>{connectingCloudGoogle ? 'Connecting...' : 'Connect Google Cloud Sync'}</span>
                </button>
              </div>
            ) : cloudSyncState === 'error' ? (
              <div className="rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50/90 dark:bg-red-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="text-xs text-red-800 dark:text-red-200 leading-relaxed">
                    <span className="font-semibold">Cloud Sync Error:</span> {cloudSyncError || 'Could not write admin settings to Firestore.'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void syncCloudBackupNow().then((res) => {
                        if (res.ok) {
                          flashNotice('All Admin Panel settings synced to Firestore cloud backup.');
                        } else if (res.errorMessage) {
                          setError(res.errorMessage);
                        }
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Sync</span>
                  </button>
                  <button
                    type="button"
                    disabled={connectingCloudGoogle}
                    onClick={() => void handleConnectGoogleCloudSync()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors"
                  >
                    <span>Switch Google Account</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-500/5 px-4 py-2 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
                  <Cloud className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-medium">
                    {cloudSyncState === 'syncing'
                      ? 'Syncing Admin Panel settings to Firestore...'
                      : 'Firestore Cloud Persistence Active'}
                  </span>
                  {firebaseAdminUser?.email && (
                    <span className="hidden sm:inline text-[11px] text-emerald-700/80 dark:text-emerald-400/80 font-mono">
                      ({firebaseAdminUser.email})
                    </span>
                  )}
                  {lastCloudSyncAt && cloudSyncState === 'synced' && (
                    <span className="hidden md:inline text-[11px] text-emerald-700/70 dark:text-emerald-400/70">
                      · Last synced {new Date(lastCloudSyncAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cloudSyncState === 'syncing'}
                    onClick={() =>
                      void syncCloudBackupNow().then((res) => {
                        if (res.ok) {
                          flashNotice('All Admin Panel settings synced to Firestore cloud backup.');
                        } else if (res.errorMessage) {
                          setError(res.errorMessage);
                        }
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-emerald-300 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/15 disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw className={`w-3 h-3 ${cloudSyncState === 'syncing' ? 'animate-spin' : ''}`} />
                    <span>Sync Now</span>
                  </button>
                  <button
                    type="button"
                    disabled={cloudSyncState === 'syncing'}
                    onClick={() => void handleRestoreFromCloudNow()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-300 dark:border-[#242B3E] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171C2C] disabled:opacity-50 transition-colors"
                  >
                    <Download className="w-3 h-3" />
                    <span>Restore Cloud</span>
                  </button>
                </div>
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="rounded-lg border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              >
                {notice}
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 12, scale: 0.994 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-6 will-change-transform"
            >
            {/* OVERVIEW TAB */}
            {tab === 'overview' && kpis && (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Total Users</p>
                    <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                      {kpis.totalUsers}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {kpis.activeUsers} active · {kpis.suspendedUsers} suspended
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Verified Revenue</p>
                    <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                      ${kpis.totalRevenueUsd.toLocaleString()}
                    </p>
                    <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400 font-mono">
                      Est. profit: ${kpis.netProfitEstimateUsd.toLocaleString()}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">AI Requests &amp; Credits</p>
                    <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                      {kpis.totalRequests.toLocaleString()}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {kpis.totalCreditsUsed.toLocaleString()} credits ·{' '}
                      {kpis.totalTokens.toLocaleString()} tok
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Provider API Cost</p>
                    <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-slate-950 dark:text-white">
                      ${kpis.totalProviderCostUsd.toFixed(4)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {kpis.activeSubscriptions} active subscriptions
                    </p>
                  </div>
                </div>

                {/* Usage Trend Chart */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5">
                  <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white mb-4">
                    Platform Request &amp; Credit Volume
                  </h2>
                  {dailyUsage.length === 0 ? (
                    <div className="h-48 flex items-center justify-center rounded-lg border border-dashed border-slate-200 dark:border-[#1E2436] text-xs text-slate-500">
                      No AI requests recorded yet. Live usage volume will appear here as users run prompts.
                    </div>
                  ) : (
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={dailyUsage}>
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
                          <Area
                            type="monotone"
                            dataKey="credits"
                            stroke="#4F6BFF"
                            fill="#4F6BFF"
                            fillOpacity={0.18}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                {/* API Provider Credit & Cost Breakdown */}
                <div
                  data-testid="admin-provider-cost-breakdown"
                  className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden"
                >
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030]">
                    <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      API Provider Credit &amp; Cost Breakdown
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Exact spend &amp; request volume grouped by the actual API provider key that fulfilled each request.
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500">
                          <th className="py-3 px-4">API Provider</th>
                          <th className="py-3 px-4 text-right">Requests</th>
                          <th className="py-3 px-4 text-right">Tokens</th>
                          <th className="py-3 px-4 text-right">Credits</th>
                          <th className="py-3 px-4 text-right">Est. API Cost</th>
                          <th className="py-3 px-4 text-right">Avg Latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                        {providerBreakdown.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 px-4 text-center text-xs text-slate-500">
                              No provider usage recorded yet. Real per-provider API spend will appear here automatically.
                            </td>
                          </tr>
                        ) : (
                          providerBreakdown.map((p) => {
                            const totalReqs = providerBreakdown.reduce((acc, item) => acc + item.requests, 0);
                            const sharePct = totalReqs > 0 ? Math.round((p.requests / totalReqs) * 100) : 0;
                            const label = formatApiProviderLabel(p.provider_slug, p.provider_name);
                            return (
                              <tr key={p.provider_slug} data-testid={`provider-cost-row-${p.provider_slug}`}>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`w-2 h-2 rounded-full shrink-0 ${
                                        p.provider_slug === 'freemodel'
                                          ? 'bg-emerald-500'
                                          : p.provider_slug === 'openrouter'
                                          ? 'bg-indigo-500'
                                          : p.provider_slug === 'google'
                                          ? 'bg-sky-500'
                                          : p.provider_slug === 'openai'
                                          ? 'bg-teal-500'
                                          : p.provider_slug === 'anthropic'
                                          ? 'bg-amber-500'
                                          : 'bg-slate-400'
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <span className="font-medium text-slate-900 dark:text-slate-100">
                                      {label}
                                    </span>
                                    <span className="text-[11px] font-mono text-slate-400">
                                      ({sharePct}%)
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                  {p.requests.toLocaleString()}
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                  {Number(p.tokens || 0).toLocaleString()}
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                  {p.credits.toLocaleString()}
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                  ${Number(p.cost_usd).toFixed(4)}
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                  {Math.round(p.avg_latency_ms)} ms
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Model Performance Breakdown */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030]">
                    <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      Model Performance &amp; Cost Breakdown
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Separated by actual fulfilling API provider so multi-provider usage stays clear.
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500">
                          <th className="py-3 px-4">Model</th>
                          <th className="py-3 px-4">API Provider</th>
                          <th className="py-3 px-4 text-right">Requests</th>
                          <th className="py-3 px-4 text-right">Credits</th>
                          <th className="py-3 px-4 text-right">Est. API Cost</th>
                          <th className="py-3 px-4 text-right">Avg Latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                        {modelBreakdown.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 px-4 text-center text-xs text-slate-500">
                              No model usage recorded yet. Real usage metrics will appear here automatically.
                            </td>
                          </tr>
                        ) : (
                          modelBreakdown.map((m) => (
                            <tr key={`${m.model_id}-${m.provider_slug}`}>
                              <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {m.model_name}
                              </td>
                              <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {formatApiProviderLabel(m.provider_slug, m.provider_name)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                {m.requests}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                {m.credits}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                ${Number(m.cost_usd).toFixed(4)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                {Math.round(m.avg_latency_ms)} ms
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {/* USERS TAB */}
            {tab === 'users' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <label htmlFor="admin-user-search" className="sr-only">
                      Search users
                    </label>
                    <input
                      id="admin-user-search"
                      type="search"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search by email or name..."
                      className="w-64 px-3.5 py-2 rounded-lg text-xs bg-white dark:bg-[#10131C] border border-slate-300 dark:border-[#242B3E] text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C]">
                      {(['all', 'active', 'suspended'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setUserFilter(f)}
                          className={`px-3 py-1 rounded-md text-xs font-medium capitalize ${
                            userFilter === f
                              ? 'bg-[#4F6BFF] text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          'sostaai-users.csv',
                          ['ID', 'Name', 'Email', 'Role', 'Status', 'Plan', 'Billing Cycle', 'Credits', 'Requests', 'Created At'],
                          users.map((u) => [
                            u.id,
                            u.name,
                            u.email,
                            u.role,
                            u.status,
                            u.planName,
                            u.billingCycle,
                            u.creditsBalance,
                            u.requestCount,
                            u.createdAt,
                          ])
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export CSV</span>
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500">
                          <th className="py-3 px-4">User</th>
                          <th className="py-3 px-4">Role / Status</th>
                          <th className="py-3 px-4">Plan</th>
                          <th className="py-3 px-4 text-right">Credits</th>
                          <th className="py-3 px-4 text-right">Requests</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                        {users.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 px-4 text-center text-xs text-slate-500">
                              No registered users match this filter yet.
                            </td>
                          </tr>
                        ) : (
                          users.map((u) => {
                            const isOwnerOrSelf =
                              u.id === user.id || isOwnerAdminEmail(u.email);
                            return (
                              <tr key={u.id}>
                                <td className="py-3 px-4">
                                  <p className="font-medium text-slate-900 dark:text-white">{u.name}</p>
                                  <p className="text-xs text-slate-500 font-mono">{u.email}</p>
                                </td>
                                <td className="py-3 px-4 text-xs">
                                  <span className="font-medium capitalize">{u.role}</span>
                                  <span className="mx-1.5 text-slate-400">·</span>
                                  <span
                                    className={
                                      u.status === 'active'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-red-600 dark:text-red-400'
                                    }
                                  >
                                    {u.status}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">
                                  {u.planName} ({u.billingCycle})
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                                  {u.creditsBalance.toLocaleString()}
                                </td>
                                <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                                  {u.requestCount}
                                </td>
                                <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => void handleInspectUser(u)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-[#242B3E] text-xs hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                                  >
                                    <History className="w-3 h-3" />
                                    <span>History</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingUser(u);
                                      setEditUserName(u.name);
                                      setEditUserRole(u.role);
                                      setSelectedUserPlan(u.planId);
                                      setGrantPlanCredits(false);
                                      setCreditDeltaInput('0');
                                      setCreditReasonInput('Admin adjustment');
                                      setConfirmDeleteUserId(null);
                                    }}
                                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-[#242B3E] text-xs hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                                  >
                                    Manage
                                  </button>
                                  {!isOwnerOrSelf && (
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleUserStatus(u)}
                                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-[#242B3E] text-xs text-amber-600 dark:text-amber-400 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                                    >
                                      {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {editingUser && (
                  <form
                    onSubmit={handleSaveUserEdit}
                    className="rounded-xl border border-[#4F6BFF] bg-white dark:bg-[#10131C] p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        Manage Account: {editingUser.email}
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingUser(null);
                          setConfirmDeleteUserId(null);
                        }}
                        aria-label="Close user editor"
                      >
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label
                          htmlFor="edit-user-name"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Full Name
                        </label>
                        <input
                          id="edit-user-name"
                          type="text"
                          value={editUserName}
                          onChange={(e) => setEditUserName(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="edit-user-role"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Account Role
                        </label>
                        <CustomSelectDropdown
                          id="edit-user-role"
                          ariaLabel="Account Role"
                          value={editUserRole}
                          disabled={
                            editingUser.id === user.id ||
                            isOwnerAdminEmail(editingUser.email)
                          }
                          onChange={(val) => setEditUserRole(val as 'user' | 'admin')}
                          options={[
                            { value: 'user', label: 'Standard User' },
                            { value: 'admin', label: 'Administrator' },
                          ]}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="edit-user-plan"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Subscription Plan
                        </label>
                        <CustomSelectDropdown
                          id="edit-user-plan"
                          ariaLabel="Subscription Plan"
                          value={selectedUserPlan}
                          onChange={setSelectedUserPlan}
                          options={plans.map((p) => ({
                            value: p.id,
                            label: `${p.name} (${p.monthlyCredits} cr/mo)`,
                          }))}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="edit-user-credits"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Credit Adjustment (+/-)
                        </label>
                        <input
                          id="edit-user-credits"
                          type="number"
                          value={creditDeltaInput}
                          onChange={(e) => setCreditDeltaInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label
                          htmlFor="edit-user-reason"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Audit Note
                        </label>
                        <input
                          id="edit-user-reason"
                          type="text"
                          value={creditReasonInput}
                          onChange={(e) => setCreditReasonInput(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                    </div>

                    {selectedUserPlan && selectedUserPlan !== editingUser.planId && (
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={grantPlanCredits}
                          onChange={(e) => setGrantPlanCredits(e.target.checked)}
                        />
                        <span>Also grant the new plan&apos;s monthly credits immediately</span>
                      </label>
                    )}

                    <div className="pt-3 border-t border-slate-200 dark:border-[#1E2436] flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleRevokeUserSessions(editingUser.id, editingUser.email)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>Force Logout Devices</span>
                        </button>
                        {editingUser.id !== user.id &&
                          !isOwnerAdminEmail(editingUser.email) && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteUser(editingUser.id, editingUser.email)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/20"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>
                                {confirmDeleteUserId === editingUser.id
                                  ? 'Confirm Delete User'
                                  : 'Delete User'}
                              </span>
                            </button>
                          )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUser(null);
                            setConfirmDeleteUserId(null);
                          }}
                          className="px-3.5 py-2 rounded-lg text-xs text-slate-600 dark:text-slate-300"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
                        >
                          Apply Changes
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {inspectingUser && (
                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                          Activity &amp; Credit Ledger: {inspectingUser.name}
                        </h2>
                        <p className="text-xs font-mono text-slate-500">{inspectingUser.email}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInspectingUser(null)}
                        aria-label="Close user activity panel"
                      >
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>
                    {inspectingUser.loading ? (
                      <p className="text-xs text-slate-500 py-4">Loading usage and ledger history...</p>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="rounded-lg border border-slate-200 dark:border-[#1E2436] overflow-hidden">
                          <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#0B0E17] border-b border-slate-200 dark:border-[#1E2436] text-xs font-semibold">
                            Recent AI Requests ({inspectingUser.logs.length})
                          </div>
                          <div className="max-h-60 overflow-y-auto divide-y divide-slate-200/60 dark:divide-[#1B2030] text-xs">
                            {inspectingUser.logs.length === 0 ? (
                              <p className="p-4 text-slate-500">No AI requests recorded.</p>
                            ) : (
                              inspectingUser.logs.slice(0, 20).map((l) => (
                                <div key={l.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="font-medium truncate">{l.modelName}</p>
                                    <p className="text-[11px] font-mono text-slate-500">
                                      {new Date(l.createdAt).toLocaleString()} · {l.status}
                                    </p>
                                  </div>
                                  <div className="text-right font-mono shrink-0">
                                    <p>-{l.creditsUsed} cr</p>
                                    <p className="text-[11px] text-slate-500">{l.latencyMs} ms</p>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-200 dark:border-[#1E2436] overflow-hidden">
                          <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#0B0E17] border-b border-slate-200 dark:border-[#1E2436] text-xs font-semibold">
                            Credit Transactions ({inspectingUser.transactions.length})
                          </div>
                          <div className="max-h-60 overflow-y-auto divide-y divide-slate-200/60 dark:divide-[#1B2030] text-xs">
                            {inspectingUser.transactions.length === 0 ? (
                              <p className="p-4 text-slate-500">No credit transactions recorded.</p>
                            ) : (
                              inspectingUser.transactions.slice(0, 20).map((tx) => (
                                <div key={tx.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="font-medium truncate">{tx.description}</p>
                                    <p className="text-[11px] font-mono text-slate-500">
                                      {new Date(tx.createdAt).toLocaleString()} · {tx.type}
                                    </p>
                                  </div>
                                  <div className="text-right font-mono shrink-0">
                                    <p
                                      className={
                                        tx.amount >= 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-slate-700 dark:text-slate-300'
                                      }
                                    >
                                      {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} cr
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                      Bal: {tx.balanceAfter}
                                    </p>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* PROVIDERS TAB */}
            {tab === 'providers' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                  <p>
                    Provider API keys are strictly managed via server-side environment secrets (never stored in browser state or entered via web forms). Toggle routing, test live connectivity, and adjust timeouts or rate limits below.
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadTabData()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium shrink-0 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh Env Status</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {providers.map((prov) => {
                    const testState = providerTestResults[prov.id];
                    return (
                      <div
                        key={prov.id}
                        className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                              {prov.name}
                            </h3>
                            <p className="text-xs font-mono text-slate-500 truncate">{prov.baseUrl}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleToggleProvider(prov)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 ${
                              prov.isActive
                                ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200 dark:bg-[#1B2234] text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {prov.isActive ? 'Enabled' : 'Disabled'}
                          </button>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 font-mono space-y-1">
                          <p>
                            Server Secret ({prov.envKeyName}):{' '}
                            <span
                              className={
                                prov.isConfigured
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }
                            >
                              {prov.isConfigured ? 'Configured in server env' : 'Not set in server env'}
                            </span>
                          </p>
                          <p>
                            Rate limit: {prov.rateLimitRpm} RPM · Max retries: {prov.maxRetries} ·
                            Timeout: {prov.timeoutMs / 1000}s
                          </p>
                        </div>

                        {testState && !testState.loading && (
                          <div
                            className={`rounded-lg px-3 py-2 text-xs ${
                              testState.ok
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                                : 'bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/20'
                            }`}
                          >
                            {testState.message}
                            {typeof testState.latencyMs === 'number' && ` (${testState.latencyMs} ms)`}
                          </div>
                        )}

                        <div className="pt-1 flex items-center gap-2">
                          <button
                            type="button"
                            disabled={testState?.loading}
                            onClick={() => void handleTestProvider(prov)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium hover:bg-slate-100 dark:hover:bg-[#171C2C] disabled:opacity-50"
                          >
                            <Wifi className="w-3.5 h-3.5" />
                            <span>{testState?.loading ? 'Testing...' : 'Test Connection'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingProvider({ ...prov })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>Configure</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {editingProvider && (
                  <form
                    onSubmit={handleSaveProviderConfig}
                    className="rounded-xl border border-[#4F6BFF] bg-white dark:bg-[#10131C] p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold">
                        Configure Provider: {editingProvider.name}
                      </h2>
                      <button
                        type="button"
                        onClick={() => setEditingProvider(null)}
                        aria-label="Close provider editor"
                      >
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="md:col-span-2">
                        <label htmlFor="ep-url" className="block text-xs mb-1 text-slate-500">
                          HTTPS Base URL
                        </label>
                        <input
                          id="ep-url"
                          type="url"
                          required
                          value={editingProvider.baseUrl}
                          onChange={(e) =>
                            setEditingProvider({ ...editingProvider, baseUrl: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-rpm" className="block text-xs mb-1 text-slate-500">
                          Rate Limit (RPM)
                        </label>
                        <input
                          id="ep-rpm"
                          type="number"
                          min={1}
                          max={10000}
                          value={editingProvider.rateLimitRpm}
                          onChange={(e) =>
                            setEditingProvider({
                              ...editingProvider,
                              rateLimitRpm: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-retries" className="block text-xs mb-1 text-slate-500">
                          Max Retries (0–5)
                        </label>
                        <input
                          id="ep-retries"
                          type="number"
                          min={0}
                          max={5}
                          value={editingProvider.maxRetries}
                          onChange={(e) =>
                            setEditingProvider({
                              ...editingProvider,
                              maxRetries: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-timeout" className="block text-xs mb-1 text-slate-500">
                          Timeout (ms, 5000–120000)
                        </label>
                        <input
                          id="ep-timeout"
                          type="number"
                          min={5000}
                          max={120000}
                          step={1000}
                          value={editingProvider.timeoutMs}
                          onChange={(e) =>
                            setEditingProvider({
                              ...editingProvider,
                              timeoutMs: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingProvider(null)}
                        className="px-3.5 py-2 text-xs text-slate-500"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
                      >
                        Save Provider Config
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {/* API & MODEL HUB TAB */}
            {tab === 'model-hub' && (
              <AdminModelHub
                onCatalogMutated={async (msg) => {
                  const [mRes, pRes] = await Promise.all([api.adminModels(), api.adminProviders()]);
                  setModels(mRes.models);
                  setProviderFamilyVisibility(
                    parseProviderFamilyVisibility(mRes.providerFamilyVisibility)
                  );
                  setProviders(pRes.providers);
                  await onCatalogUpdated();
                  scheduleCloudBackupSync();
                  if (msg) {
                    flashNotice(msg);
                  }
                }}
                onNavigateToPricing={() => setTab('models')}
              />
            )}

            {/* TRIO AGENT CONTROL TAB */}
            {tab === 'trio-agent' && (
              <AdminTrioAgentPanel
                onSaved={(msg, opts) => {
                  scheduleCloudBackupSync();
                  if (!opts?.silent) flashNotice(msg);
                }}
              />
            )}

            {/* AI MOTION VIDEO STUDIO CONTROL TAB */}
            {tab === 'motion-video' && (
              <AdminMotionVideoPanel
                onSaved={(msg, opts) => {
                  scheduleCloudBackupSync();
                  if (!opts?.silent) flashNotice(msg);
                }}
              />
            )}

            {/* FILE & IMAGE STUDIO CONTROL TAB */}
            {tab === 'file-studio' && (
              <AdminFileStudioPanel
                onSaved={(msg, opts) => {
                  scheduleCloudBackupSync();
                  if (!opts?.silent) flashNotice(msg);
                }}
              />
            )}

            {/* MCP CONNECTORS CONTROL TAB */}
            {tab === 'mcp' && (
              <AdminMcpPanel
                onSaved={(msg, opts) => {
                  scheduleCloudBackupSync();
                  if (!opts?.silent) flashNotice(msg);
                }}
              />
            )}

            {/* MODELS TAB */}
            {tab === 'models' && (
              <div className="space-y-5">

                {showAddModel && (
                  <form
                    onSubmit={handleCreateModel}
                    className="rounded-xl border border-[#4F6BFF] bg-white dark:bg-[#10131C] p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        Register New AI Model
                      </h2>
                      <button
                        type="button"
                        onClick={() => setShowAddModel(false)}
                        aria-label="Close new model form"
                      >
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>

                    {/* Live OpenRouter Auto-Suggest & 1-Click Add */}
                    <AdminLiveModelPicker
                      externalQuery={newModel.modelKey}
                      selectedModelKey={newModel.modelKey}
                      addingModelKey={quickAddingModelKey}
                      onSelectSuggestion={handleSelectLiveSuggestion}
                      onQuickAddSuggestion={(item) => void handleQuickAddLiveModel(item)}
                    />
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="nm-prov" className="block text-xs mb-1 text-slate-500">
                          Provider
                        </label>
                        <CustomSelectDropdown
                          id="nm-prov"
                          ariaLabel="Model Provider"
                          value={newModel.providerId}
                          onChange={(val) => setNewModel({ ...newModel, providerId: val })}
                          options={providers.map((p) => ({
                            value: p.id,
                            label: p.name,
                          }))}
                        />
                      </div>
                      <div>
                        <label htmlFor="nm-key" className="block text-xs mb-1 text-slate-500">
                          Provider Model ID
                        </label>
                        <input
                          id="nm-key"
                          required
                          value={newModel.modelKey}
                          onChange={(e) => setNewModel({ ...newModel, modelKey: e.target.value })}
                          placeholder="e.g. deepseek/deepseek-r1"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                        {newModel.modelKey.trim() && (() => {
                          const provSlug =
                            providers.find((p) => p.id === newModel.providerId)?.slug || 'openrouter';
                          const detectedFam = classifyModelProviderFamily({
                            id: 'preview',
                            modelKey: newModel.modelKey,
                            displayName: newModel.displayName || newModel.modelKey,
                            capabilities:
                              newModel.capabilities.length > 0 ? newModel.capabilities : ['chat'],
                            providerSlug: provSlug,
                          });
                          if (!detectedFam) return null;
                          const meta = getProviderFamilyMeta(detectedFam);
                          return (
                            <p className="mt-1 text-[11px] text-[#3B5BFF] dark:text-[#8BA1FF]">
                              Auto-provider: <span className="font-semibold">{meta.label}</span> (added &amp; enabled automatically)
                            </p>
                          );
                        })()}
                      </div>
                      <div>
                        <label htmlFor="nm-name" className="block text-xs mb-1 text-slate-500">
                          Display Name
                        </label>
                        <input
                          id="nm-name"
                          required
                          value={newModel.displayName}
                          onChange={(e) => setNewModel({ ...newModel, displayName: e.target.value })}
                          placeholder="e.g. GPT-4o Mini"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label htmlFor="nm-desc" className="block text-xs mb-1 text-slate-500">
                          Short Description
                        </label>
                        <input
                          id="nm-desc"
                          value={newModel.description}
                          onChange={(e) => setNewModel({ ...newModel, description: e.target.value })}
                          placeholder="Short capability summary shown to users"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label htmlFor="nm-logo" className="block text-xs mb-1 text-slate-500">
                          Custom Model Logo (Optional — Upload PNG/JPG/WebP or paste HTTPS URL)
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#161C2C] border border-slate-200 dark:border-[#242B3E] flex items-center justify-center shrink-0 overflow-hidden">
                            <ProviderBrandLogo
                              family={
                                classifyModelProviderFamily({
                                  id: 'new-preview',
                                  modelKey: newModel.modelKey || 'openai/gpt',
                                  displayName: newModel.displayName || 'Model',
                                  capabilities:
                                    newModel.capabilities.length > 0 ? newModel.capabilities : ['chat'],
                                }) || 'chatgpt'
                              }
                              logoUrl={newModel.logoUrl || null}
                              size="md"
                            />
                          </span>
                          <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2234] whitespace-nowrap shrink-0 cursor-pointer">
                            <Upload className="w-3.5 h-3.5 shrink-0" />
                            <span>Upload</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                try {
                                  const dataUrl = await processLogoImageFile(file);
                                  setNewModel((prev) => ({ ...prev, logoUrl: dataUrl }));
                                } catch (err) {
                                  setError(
                                    err instanceof Error ? err.message : 'Invalid logo image.'
                                  );
                                }
                              }}
                            />
                          </label>
                          <input
                            id="nm-logo"
                            type="text"
                            value={newModel.logoUrl.startsWith('data:') ? '' : newModel.logoUrl}
                            onChange={(e) =>
                              setNewModel({ ...newModel, logoUrl: e.target.value })
                            }
                            placeholder={
                              newModel.logoUrl.startsWith('data:')
                                ? 'Uploaded custom logo active'
                                : 'https://example.com/model-icon.png'
                            }
                            className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-1.5 text-xs font-mono"
                          />
                          {newModel.logoUrl && (
                            <button
                              type="button"
                              onClick={() => setNewModel({ ...newModel, logoUrl: '' })}
                              className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs text-slate-500 hover:text-red-600 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                      <div>
                        <label htmlFor="nm-base" className="block text-xs mb-1 text-slate-500">
                          Base Credits
                        </label>
                        <input
                          id="nm-base"
                          type="number"
                          min={0}
                          value={newModel.creditCostBase}
                          onChange={(e) =>
                            setNewModel({ ...newModel, creditCostBase: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="nm-1k" className="block text-xs mb-1 text-slate-500">
                          Credits / 1K Tokens
                        </label>
                        <input
                          id="nm-1k"
                          type="number"
                          min={0}
                          step="any"
                          value={newModel.creditCostPer1kTokens}
                          onChange={(e) =>
                            setNewModel({
                              ...newModel,
                              creditCostPer1kTokens: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="nm-tier" className="block text-xs mb-1 text-slate-500">
                          Min Plan Tier (0=Free, 1–2=Student, 3=Dev, 4=Business)
                        </label>
                        <input
                          id="nm-tier"
                          type="number"
                          min={0}
                          max={5}
                          value={newModel.minPlanTier}
                          onChange={(e) =>
                            setNewModel({ ...newModel, minPlanTier: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="nm-incost" className="block text-xs mb-1 text-slate-500">
                          API Input Cost ($/1M tok)
                        </label>
                        <input
                          id="nm-incost"
                          type="number"
                          min={0}
                          step="0.01"
                          value={newModel.providerInputCostPer1m}
                          onChange={(e) =>
                            setNewModel({
                              ...newModel,
                              providerInputCostPer1m: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="nm-outcost" className="block text-xs mb-1 text-slate-500">
                          API Output Cost ($/1M tok)
                        </label>
                        <input
                          id="nm-outcost"
                          type="number"
                          min={0}
                          step="0.01"
                          value={newModel.providerOutputCostPer1m}
                          onChange={(e) =>
                            setNewModel({
                              ...newModel,
                              providerOutputCostPer1m: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="nm-maxout" className="block text-xs mb-1 text-slate-500">
                          Max Output Tokens
                        </label>
                        <input
                          id="nm-maxout"
                          type="number"
                          min={256}
                          value={newModel.maxOutputTokens}
                          onChange={(e) =>
                            setNewModel({ ...newModel, maxOutputTokens: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500 mb-2">Capabilities</p>
                      <div className="flex flex-wrap gap-3">
                        {ALL_CAPABILITIES.map((cap) => {
                          const checked = newModel.capabilities.includes(cap);
                          return (
                            <label key={cap} className="inline-flex items-center gap-1.5 text-xs capitalize">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...newModel.capabilities, cap]
                                    : newModel.capabilities.filter((c) => c !== cap);
                                  setNewModel({ ...newModel, capabilities: next });
                                }}
                              />
                              <span>{cap}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddModel(false)}
                        className="px-3.5 py-2 text-xs text-slate-500"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF]"
                      >
                        Create Model
                      </button>
                    </div>
                  </form>
                )}

                {editingModel && (
                  <form
                    onSubmit={handleSaveModelEdit}
                    className="rounded-xl border border-[#4F6BFF] bg-white dark:bg-[#10131C] p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        Edit AI Model: {editingModel.displayName}
                      </h2>
                      <button
                        type="button"
                        onClick={() => setEditingModel(null)}
                        aria-label="Close model editor"
                      >
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="em-prov" className="block text-xs mb-1 text-slate-500">
                          Provider
                        </label>
                        <CustomSelectDropdown
                          id="em-prov"
                          ariaLabel="Edit Model Provider"
                          value={editingModel.providerId}
                          onChange={(val) => setEditingModel({ ...editingModel, providerId: val })}
                          options={providers.map((p) => ({
                            value: p.id,
                            label: p.name,
                          }))}
                        />
                      </div>
                      <div>
                        <label htmlFor="em-key" className="block text-xs mb-1 text-slate-500">
                          Provider Model ID
                        </label>
                        <input
                          id="em-key"
                          required
                          value={editingModel.modelKey}
                          onChange={(e) =>
                            setEditingModel({ ...editingModel, modelKey: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="em-name" className="block text-xs mb-1 text-slate-500">
                          Display Name
                        </label>
                        <input
                          id="em-name"
                          required
                          value={editingModel.displayName}
                          onChange={(e) =>
                            setEditingModel({ ...editingModel, displayName: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label htmlFor="em-desc" className="block text-xs mb-1 text-slate-500">
                          Short Description
                        </label>
                        <input
                          id="em-desc"
                          value={editingModel.description}
                          onChange={(e) =>
                            setEditingModel({ ...editingModel, description: e.target.value })
                          }
                          placeholder="Short summary shown to users in the model switcher"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label htmlFor="em-logo" className="block text-xs mb-1 text-slate-500">
                          Custom Model Logo (Optional — Upload PNG/JPG/WebP or paste HTTPS URL)
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#161C2C] border border-slate-200 dark:border-[#242B3E] flex items-center justify-center shrink-0 overflow-hidden">
                            <ProviderBrandLogo
                              family={classifyModelProviderFamily(editingModel) || 'chatgpt'}
                              logoUrl={editingModel.logoUrl}
                              size="md"
                            />
                          </span>
                          <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B2234] whitespace-nowrap shrink-0 cursor-pointer">
                            <Upload className="w-3.5 h-3.5 shrink-0" />
                            <span>Upload Logo</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                try {
                                  const dataUrl = await processLogoImageFile(file);
                                  setEditingModel((prev) =>
                                    prev ? { ...prev, logoUrl: dataUrl } : prev
                                  );
                                } catch (err) {
                                  setError(
                                    err instanceof Error ? err.message : 'Invalid logo image.'
                                  );
                                }
                              }}
                            />
                          </label>
                          <input
                            id="em-logo"
                            type="text"
                            value={
                              editingModel.logoUrl && editingModel.logoUrl.startsWith('data:')
                                ? ''
                                : editingModel.logoUrl || ''
                            }
                            onChange={(e) =>
                              setEditingModel({ ...editingModel, logoUrl: e.target.value })
                            }
                            placeholder={
                              editingModel.logoUrl?.startsWith('data:')
                                ? 'Uploaded custom logo image active'
                                : 'https://example.com/model-icon.png'
                            }
                            className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-1.5 text-xs font-mono"
                          />
                          {editingModel.logoUrl && (
                            <button
                              type="button"
                              onClick={() => setEditingModel({ ...editingModel, logoUrl: null })}
                              className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs text-slate-500 hover:text-red-600 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                      <div>
                        <label htmlFor="em-base" className="block text-xs mb-1 text-slate-500">
                          Base Credits
                        </label>
                        <input
                          id="em-base"
                          type="number"
                          min={0}
                          value={editingModel.creditCostBase}
                          onChange={(e) =>
                            setEditingModel({
                              ...editingModel,
                              creditCostBase: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="em-1k" className="block text-xs mb-1 text-slate-500">
                          Credits / 1K Tokens
                        </label>
                        <input
                          id="em-1k"
                          type="number"
                          min={0}
                          step="any"
                          value={editingModel.creditCostPer1kTokens}
                          onChange={(e) =>
                            setEditingModel({
                              ...editingModel,
                              creditCostPer1kTokens: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="em-tier" className="block text-xs mb-1 text-slate-500">
                          Min Plan Tier (0–4)
                        </label>
                        <input
                          id="em-tier"
                          type="number"
                          min={0}
                          max={5}
                          value={editingModel.minPlanTier}
                          onChange={(e) =>
                            setEditingModel({
                              ...editingModel,
                              minPlanTier: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="em-incost" className="block text-xs mb-1 text-slate-500">
                          API Input Cost ($/1M tok)
                        </label>
                        <input
                          id="em-incost"
                          type="number"
                          min={0}
                          step="0.01"
                          value={editingModel.providerInputCostPer1m}
                          onChange={(e) =>
                            setEditingModel({
                              ...editingModel,
                              providerInputCostPer1m: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="em-outcost" className="block text-xs mb-1 text-slate-500">
                          API Output Cost ($/1M tok)
                        </label>
                        <input
                          id="em-outcost"
                          type="number"
                          min={0}
                          step="0.01"
                          value={editingModel.providerOutputCostPer1m}
                          onChange={(e) =>
                            setEditingModel({
                              ...editingModel,
                              providerOutputCostPer1m: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="em-maxout" className="block text-xs mb-1 text-slate-500">
                          Max Output Tokens
                        </label>
                        <input
                          id="em-maxout"
                          type="number"
                          min={256}
                          value={editingModel.maxOutputTokens}
                          onChange={(e) =>
                            setEditingModel({
                              ...editingModel,
                              maxOutputTokens: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-slate-500 mb-2">Capabilities</p>
                        <div className="flex flex-wrap gap-3">
                          {ALL_CAPABILITIES.map((cap) => {
                            const checked = editingModel.capabilities.includes(cap);
                            return (
                              <label key={cap} className="inline-flex items-center gap-1.5 text-xs capitalize">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...editingModel.capabilities, cap]
                                      : editingModel.capabilities.filter((c) => c !== cap);
                                    setEditingModel({ ...editingModel, capabilities: next });
                                  }}
                                />
                                <span>{cap}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={editingModel.isActive}
                          onChange={(e) =>
                            setEditingModel({ ...editingModel, isActive: e.target.checked })
                          }
                        />
                        <span>Model active</span>
                      </label>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingModel(null)}
                        className="px-3.5 py-2 text-xs text-slate-500"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
                      >
                        Save Model Changes
                      </button>
                    </div>
                  </form>
                )}

                <AdminModelsCatalog
                  models={models}
                  providerFamilyVisibility={providerFamilyVisibility}
                  providerFamilyBranding={providerFamilyBranding}
                  togglingFamilyId={togglingFamilyId}
                  togglingModelId={togglingModelId}
                  confirmDeleteModelId={confirmDeleteModelId}
                  onToggleProviderFamily={(familyId, enabled) =>
                    void handleToggleProviderFamily(familyId, enabled)
                  }
                  onSaveProviderBranding={handleSaveProviderBranding}
                  onBulkToggleFamilyModels={(groupId, isActive) =>
                    void handleBulkToggleFamilyModels(groupId, isActive)
                  }
                  onToggleModel={(m) => void handleToggleModel(m)}
                  onEditModel={(m) => {
                    setEditingModel({ ...m, capabilities: [...m.capabilities] });
                    setShowAddModel(false);
                    setConfirmDeleteModelId(null);
                  }}
                  onDeleteModel={(m) => void handleDeleteModel(m)}
                  onOpenAddModel={() => {
                    setShowAddModel((v) => !v);
                    setEditingModel(null);
                  }}
                  onOpenModelHub={() => setTab('model-hub')}
                />
              </div>
            )}

            {/* PLANS TAB */}
            {tab === 'plans' && (() => {
              const promoActive = isPromoCampaignActive(promoCampaign);
              const paidPlans = plans.filter((pl) => pl.monthlyPriceUsd > 0 || pl.yearlyPriceUsd > 0);
              const targetAllPaid = promoCampaign.targetPlanIds.includes('*');

              return (
              <div className="space-y-5">
                {/* Marketing Offer & Discount Campaign Control */}
                <form
                  onSubmit={handleSavePromoCampaign}
                  className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-lg bg-[#4F6BFF]/10 text-[#4F6BFF] flex items-center justify-center shrink-0">
                        <Percent className="w-4 h-4" />
                      </div>
                      <div>
                        <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                          Marketing Offer &amp; Discount Campaign
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Run 20%, 50%, or custom promotional discounts across public pricing, billing, and bKash/Nagad/card checkouts.
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold ${
                        promoActive
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                          : 'bg-slate-100 dark:bg-[#171C2C] text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {promoActive
                        ? `LIVE · ${promoCampaign.badgeText || `${promoCampaign.discountPercent}% OFF`}`
                        : promoCampaign.enabled
                        ? 'Expired / 0%'
                        : 'Paused'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="promo-title" className="block text-xs mb-1 text-slate-500">
                        Campaign Title
                      </label>
                      <input
                        id="promo-title"
                        maxLength={80}
                        value={promoCampaign.title}
                        onChange={(e) =>
                          setPromoCampaign({ ...promoCampaign, title: e.target.value })
                        }
                        placeholder="e.g. Eid Mega Offer"
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                      />
                    </div>

                    <div>
                      <label htmlFor="promo-pct" className="block text-xs mb-1 text-slate-500">
                        Discount (%) — Max 90%
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          id="promo-pct"
                          type="number"
                          min={0}
                          max={90}
                          step="any"
                          value={promoCampaign.discountPercent}
                          onChange={(e) => {
                            const pct = Number(e.target.value);
                            setPromoCampaign((prev) => ({
                              ...prev,
                              discountPercent: pct,
                              badgeText:
                                !prev.badgeText.trim() || /^\d+(\.\d+)?%\s*OFF$/i.test(prev.badgeText.trim())
                                  ? `${pct}% OFF`
                                  : prev.badgeText,
                            }));
                          }}
                          className="w-24 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                        {[20, 30, 50, 70].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setPromoCampaign((prev) => ({
                                ...prev,
                                discountPercent: preset,
                                badgeText: `${preset}% OFF`,
                              }))
                            }
                            className={`px-2 py-1.5 rounded-lg border text-[11px] font-mono font-medium transition-colors ${
                              promoCampaign.discountPercent === preset
                                ? 'border-[#4F6BFF] bg-[#4F6BFF]/10 text-[#4F6BFF]'
                                : 'border-slate-200 dark:border-[#242B3E] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#171C2C]'
                            }`}
                          >
                            {preset}%
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label htmlFor="promo-badge" className="block text-xs mb-1 text-slate-500">
                        Promo Badge Label
                      </label>
                      <input
                        id="promo-badge"
                        maxLength={32}
                        value={promoCampaign.badgeText}
                        onChange={(e) =>
                          setPromoCampaign({ ...promoCampaign, badgeText: e.target.value })
                        }
                        placeholder="e.g. 50% OFF"
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                      />
                    </div>

                    <div>
                      <label htmlFor="promo-cycle" className="block text-xs mb-1 text-slate-500">
                        Billing Cycle Scope
                      </label>
                      <CustomSelectDropdown
                        id="promo-cycle"
                        ariaLabel="Promo Billing Cycle Scope"
                        value={promoCampaign.appliesToCycle}
                        onChange={(val) =>
                          setPromoCampaign({
                            ...promoCampaign,
                            appliesToCycle: val as PromoCampaignConfig['appliesToCycle'],
                          })
                        }
                        options={[
                          { value: 'both', label: 'Both Monthly & Yearly' },
                          { value: 'monthly', label: 'Monthly Plans Only' },
                          { value: 'yearly', label: 'Yearly Plans Only' },
                        ]}
                      />
                    </div>

                    <div>
                      <label htmlFor="promo-ends" className="block text-xs mb-1 text-slate-500">
                        Campaign Expiry (Optional)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          id="promo-ends"
                          type="datetime-local"
                          value={toDatetimeLocalValue(promoCampaign.endsAt)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (!raw) {
                              setPromoCampaign({ ...promoCampaign, endsAt: null });
                              return;
                            }
                            const parsed = new Date(raw);
                            setPromoCampaign({
                              ...promoCampaign,
                              endsAt: Number.isNaN(parsed.getTime()) ? null : parsed.toISOString(),
                            });
                          }}
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                        {promoCampaign.endsAt && (
                          <button
                            type="button"
                            onClick={() => setPromoCampaign({ ...promoCampaign, endsAt: null })}
                            className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-end">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 py-2">
                        <input
                          type="checkbox"
                          checked={promoCampaign.enabled}
                          onChange={(e) =>
                            setPromoCampaign({ ...promoCampaign, enabled: e.target.checked })
                          }
                        />
                        <span>Enable Promotional Offer Live</span>
                      </label>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 dark:border-[#1E2436] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={targetAllPaid}
                          onChange={(e) =>
                            setPromoCampaign({
                              ...promoCampaign,
                              targetPlanIds: e.target.checked
                                ? ['*']
                                : paidPlans.map((pl) => pl.id),
                            })
                          }
                        />
                        <span>Apply to all paid plans (*)</span>
                      </label>
                      {!targetAllPaid &&
                        paidPlans.map((pl) => {
                          const checked = promoCampaign.targetPlanIds.includes(pl.id);
                          return (
                            <label
                              key={pl.id}
                              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...promoCampaign.targetPlanIds.filter((id) => id !== '*'), pl.id]
                                    : promoCampaign.targetPlanIds.filter((id) => id !== pl.id);
                                  setPromoCampaign({
                                    ...promoCampaign,
                                    targetPlanIds: next,
                                  });
                                }}
                              />
                              <span>{pl.name}</span>
                            </label>
                          );
                        })}
                    </div>

                    <button
                      type="submit"
                      disabled={savingPromo}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8] disabled:opacity-60"
                    >
                      <Tag className="w-3.5 h-3.5" />
                      <span>{savingPromo ? 'Saving…' : 'Save Offer Campaign'}</span>
                    </button>
                  </div>
                </form>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddPlan((v) => !v);
                      setEditingPlan(null);
                      setConfirmDeletePlanId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Plan</span>
                  </button>
                </div>

                {showAddPlan && (
                  <form
                    onSubmit={handleCreatePlan}
                    className="rounded-xl border border-[#4F6BFF] bg-white dark:bg-[#10131C] p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold">
                        Create Subscription Plan
                      </h2>
                      <button
                        type="button"
                        onClick={() => setShowAddPlan(false)}
                        aria-label="Close new plan form"
                      >
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="np-slug" className="block text-xs mb-1 text-slate-500">
                          Slug (lowercase)
                        </label>
                        <input
                          id="np-slug"
                          required
                          value={newPlan.slug}
                          onChange={(e) => setNewPlan({ ...newPlan, slug: e.target.value })}
                          placeholder="e.g. team"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="np-name" className="block text-xs mb-1 text-slate-500">
                          Plan Name
                        </label>
                        <input
                          id="np-name"
                          required
                          value={newPlan.name}
                          onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })}
                          placeholder="e.g. Team"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="np-tier" className="block text-xs mb-1 text-slate-500">
                          Tier Level (0–5)
                        </label>
                        <input
                          id="np-tier"
                          type="number"
                          min={0}
                          max={5}
                          value={newPlan.tierLevel}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, tierLevel: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label htmlFor="np-aud" className="block text-xs mb-1 text-slate-500">
                          Target Audience
                        </label>
                        <input
                          id="np-aud"
                          value={newPlan.targetAudience}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, targetAudience: e.target.value })
                          }
                          placeholder="e.g. Growing teams and studios"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="np-mprice" className="block text-xs mb-1 text-slate-500">
                          Monthly Price (USD)
                        </label>
                        <input
                          id="np-mprice"
                          type="number"
                          min={0}
                          step="any"
                          value={newPlan.monthlyPriceUsd}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, monthlyPriceUsd: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                        <p className="mt-1 text-[11px] font-mono text-slate-400">
                          ≈ ৳
                          {(newPlan.monthlyPriceUsd > 0
                            ? calculateManualBdtAmount(newPlan.monthlyPriceUsd, adminBdtRate)
                            : 0
                          ).toLocaleString()}{' '}
                          BDT (@ ৳{adminBdtRate}/$)
                        </p>
                      </div>
                      <div>
                        <label htmlFor="np-yprice" className="block text-xs mb-1 text-slate-500">
                          Yearly Price (USD)
                        </label>
                        <input
                          id="np-yprice"
                          type="number"
                          min={0}
                          step="any"
                          value={newPlan.yearlyPriceUsd}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, yearlyPriceUsd: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                        <p className="mt-1 text-[11px] font-mono text-slate-400">
                          ≈ ৳
                          {(newPlan.yearlyPriceUsd > 0
                            ? calculateManualBdtAmount(newPlan.yearlyPriceUsd, adminBdtRate)
                            : 0
                          ).toLocaleString()}{' '}
                          BDT/yr
                        </p>
                      </div>
                      <div>
                        <label htmlFor="np-credits" className="block text-xs mb-1 text-slate-500">
                          Monthly Credits
                        </label>
                        <input
                          id="np-credits"
                          type="number"
                          min={0}
                          max={100000000}
                          value={newPlan.monthlyCredits}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, monthlyCredits: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="np-file" className="block text-xs mb-1 text-slate-500">
                          Max File Upload (MB)
                        </label>
                        <input
                          id="np-file"
                          type="number"
                          min={1}
                          value={newPlan.maxFileSizeMb}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, maxFileSizeMb: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="np-req" className="block text-xs mb-1 text-slate-500">
                          Daily Request Limit
                        </label>
                        <input
                          id="np-req"
                          type="number"
                          min={1}
                          value={newPlan.dailyRequestLimit}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, dailyRequestLimit: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="np-maxout" className="block text-xs mb-1 text-slate-500">
                          Max Output Tokens
                        </label>
                        <input
                          id="np-maxout"
                          type="number"
                          min={256}
                          value={newPlan.maxOutputTokens}
                          onChange={(e) =>
                            setNewPlan({ ...newPlan, maxOutputTokens: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label htmlFor="np-features" className="block text-xs mb-1 text-slate-500">
                          Feature Bullets (one per line)
                        </label>
                        <textarea
                          id="np-features"
                          rows={3}
                          value={newPlan.featuresText}
                          onChange={(e) => setNewPlan({ ...newPlan, featuresText: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddPlan(false)}
                        className="px-3.5 py-2 text-xs text-slate-500"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF]"
                      >
                        Create Plan
                      </button>
                    </div>
                  </form>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {plans.map((p) => {
                    const pricing = calculatePlanEffectivePricing(p, promoCampaign);
                    const bdtMonthly =
                      pricing.monthlyEffectiveUsd > 0
                        ? calculateManualBdtAmount(pricing.monthlyEffectiveUsd, adminBdtRate)
                        : 0;
                    const confirmingDelete = confirmDeletePlanId === p.id;

                    return (
                    <div
                      key={p.id}
                      className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-base font-bold text-slate-950 dark:text-white truncate">
                            {p.name}
                          </h3>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {pricing.hasAnyDiscount && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono font-semibold">
                                {pricing.badgeText}
                              </span>
                            )}
                            <span className="text-xs font-mono text-slate-500">
                              {p.isActive ? 'Active' : 'Hidden'}
                            </span>
                          </div>
                        </div>

                        {pricing.hasAnyDiscount ? (
                          <div className="mt-2">
                            <p className="font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                              ${formatUsdPrice(pricing.monthlyEffectiveUsd)}/mo · $
                              {formatUsdPrice(pricing.yearlyEffectiveUsd)}/yr
                            </p>
                            <p className="font-mono text-xs line-through text-slate-400 tabular-nums">
                              ${formatUsdPrice(pricing.monthlyOriginalUsd)}/mo · $
                              {formatUsdPrice(pricing.yearlyOriginalUsd)}/yr
                            </p>
                          </div>
                        ) : (
                          <p className="mt-2 font-mono text-xl font-bold tabular-nums">
                            ${formatUsdPrice(p.monthlyPriceUsd)}/mo · ${formatUsdPrice(p.yearlyPriceUsd)}/yr
                          </p>
                        )}
                        {bdtMonthly > 0 && (
                          <p className="mt-0.5 text-[11px] font-mono text-[#E2136E] dark:text-[#FF5C9E] tabular-nums">
                            ≈ ৳{bdtMonthly.toLocaleString()} BDT/mo
                          </p>
                        )}
                        {(() => {
                          const q = parsePlanQuotaLimits(p.quotaLimits, p.slug, p.tierLevel);
                          return (
                            <div className="mt-2 space-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                              <p>
                                Chat: {getPlanTotalDailyChat(q)}/day · {getPlanTotalWeeklyChat(q)}/wk
                              </p>
                              <p>
                                Images: {q.dailyImages}/d · {q.weeklyImages}/w · {q.monthlyImages}/mo
                              </p>
                              <p>
                                Video: {q.monthlyVideos}/mo · Trio: {q.monthlyTrio}/mo
                              </p>
                              <p className="text-emerald-600 dark:text-emerald-400">
                                Fair-Use Cap: ${(q.fairUseMaxMonthlyApiCostUsd ?? 0).toFixed(2)}/mo · {p.maxFileSizeMb} MB
                              </p>
                            </div>
                          );
                        })()}
                        <p className="mt-1.5 text-[11px] text-slate-500">
                          Tier {p.tierLevel} ·{' '}
                          {p.allowedModelIds.includes('*')
                            ? 'All models'
                            : `${p.allowedModelIds.length} allowed model(s)`}
                        </p>
                      </div>
                      <div className="mt-5 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPlan({
                              ...p,
                              allowedModelIds: [...p.allowedModelIds],
                              features: [...p.features],
                              quotaLimits: parsePlanQuotaLimits(p.quotaLimits, p.slug, p.tierLevel),
                            });
                            setEditingPlanFeaturesText(p.features.join('\n'));
                            setShowAddPlan(false);
                            setConfirmDeletePlanId(null);
                          }}
                          className="flex-1 py-2 px-3 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                        >
                          Configure Plan
                        </button>
                        {p.id !== 'plan-free' && (
                          <button
                            type="button"
                            onClick={() => void handleDeletePlan(p)}
                            title={confirmingDelete ? 'Click again to delete' : `Delete ${p.name}`}
                            className={`py-2 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                              confirmingDelete
                                ? 'border-red-500 bg-red-600 text-white'
                                : 'border-slate-300 dark:border-[#242B3E] text-slate-500 hover:text-red-600 hover:border-red-300'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {confirmingDelete && <span>Confirm</span>}
                          </button>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>

                {editingPlan && (
                  <form
                    onSubmit={handleSavePlan}
                    className="rounded-xl border border-[#4F6BFF] bg-white dark:bg-[#10131C] p-6 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold">
                        Edit Subscription Plan: {editingPlan.name}
                      </h2>
                      <button
                        type="button"
                        onClick={() => setEditingPlan(null)}
                        aria-label="Close plan editor"
                      >
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label htmlFor="ep-name" className="block text-xs mb-1 text-slate-500">
                          Plan Name
                        </label>
                        <input
                          id="ep-name"
                          value={editingPlan.name}
                          onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-aud" className="block text-xs mb-1 text-slate-500">
                          Target Audience
                        </label>
                        <input
                          id="ep-aud"
                          value={editingPlan.targetAudience}
                          onChange={(e) =>
                            setEditingPlan({ ...editingPlan, targetAudience: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-tier" className="block text-xs mb-1 text-slate-500">
                          Tier Level (0–5)
                        </label>
                        <input
                          id="ep-tier"
                          type="number"
                          min={0}
                          max={5}
                          value={editingPlan.tierLevel}
                          onChange={(e) =>
                            setEditingPlan({
                              ...editingPlan,
                              tierLevel: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-mprice" className="block text-xs mb-1 text-slate-500">
                          Monthly Price (USD)
                        </label>
                        <input
                          id="ep-mprice"
                          type="number"
                          min={0}
                          step="any"
                          value={editingPlan.monthlyPriceUsd}
                          onChange={(e) =>
                            setEditingPlan({
                              ...editingPlan,
                              monthlyPriceUsd: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                        <p className="mt-1 text-[11px] font-mono text-slate-400">
                          ≈ ৳
                          {(editingPlan.monthlyPriceUsd > 0
                            ? calculateManualBdtAmount(editingPlan.monthlyPriceUsd, adminBdtRate)
                            : 0
                          ).toLocaleString()}{' '}
                          BDT (@ ৳{adminBdtRate}/$)
                        </p>
                      </div>
                      <div>
                        <label htmlFor="ep-yprice" className="block text-xs mb-1 text-slate-500">
                          Yearly Price (USD)
                        </label>
                        <input
                          id="ep-yprice"
                          type="number"
                          min={0}
                          step="any"
                          value={editingPlan.yearlyPriceUsd}
                          onChange={(e) =>
                            setEditingPlan({
                              ...editingPlan,
                              yearlyPriceUsd: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                        <p className="mt-1 text-[11px] font-mono text-slate-400">
                          ≈ ৳
                          {(editingPlan.yearlyPriceUsd > 0
                            ? calculateManualBdtAmount(editingPlan.yearlyPriceUsd, adminBdtRate)
                            : 0
                          ).toLocaleString()}{' '}
                          BDT/yr
                        </p>
                      </div>
                      <div>
                        <label htmlFor="ep-credits" className="block text-xs mb-1 text-slate-500">
                          Monthly Credits
                        </label>
                        <input
                          id="ep-credits"
                          type="number"
                          min={0}
                          max={100000000}
                          value={editingPlan.monthlyCredits}
                          onChange={(e) =>
                            setEditingPlan({
                              ...editingPlan,
                              monthlyCredits: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-file" className="block text-xs mb-1 text-slate-500">
                          Max File Upload (MB)
                        </label>
                        <input
                          id="ep-file"
                          type="number"
                          min={1}
                          value={editingPlan.maxFileSizeMb}
                          onChange={(e) =>
                            setEditingPlan({
                              ...editingPlan,
                              maxFileSizeMb: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-req" className="block text-xs mb-1 text-slate-500">
                          Daily Request Limit
                        </label>
                        <input
                          id="ep-req"
                          type="number"
                          min={1}
                          value={editingPlan.dailyRequestLimit}
                          onChange={(e) =>
                            setEditingPlan({
                              ...editingPlan,
                              dailyRequestLimit: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="ep-maxout" className="block text-xs mb-1 text-slate-500">
                          Max Output Tokens
                        </label>
                        <input
                          id="ep-maxout"
                          type="number"
                          min={256}
                          value={editingPlan.maxOutputTokens}
                          onChange={(e) =>
                            setEditingPlan({
                              ...editingPlan,
                              maxOutputTokens: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <label htmlFor="ep-features" className="block text-xs mb-1 text-slate-500">
                          Feature List (one per line)
                        </label>
                        <textarea
                          id="ep-features"
                          rows={3}
                          value={editingPlanFeaturesText}
                          onChange={(e) => setEditingPlanFeaturesText(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                    </div>

                    {/* 3-Layer Daily / Weekly / Monthly Quota Editor */}
                    {(() => {
                      const q = parsePlanQuotaLimits(
                        editingPlan.quotaLimits,
                        editingPlan.slug,
                        editingPlan.tierLevel
                      );
                      const updateQuotaField = (key: keyof PlanQuotaLimits, value: number) => {
                        const safeVal = Number.isFinite(value) ? Math.max(0, value) : 0;
                        const nextQuotas: PlanQuotaLimits = { ...q, [key]: safeVal };
                        setEditingPlan({
                          ...editingPlan,
                          quotaLimits: nextQuotas,
                          dailyRequestLimit: getPlanTotalDailyChat(nextQuotas),
                        });
                      };

                      return (
                        <div className="pt-3 border-t border-slate-200 dark:border-[#1E2436] space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h3 className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                                3-Layer Quotas (Daily Burst · Weekly Auto-Reset · Monthly Caps)
                              </h3>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                Controls user chat, image, video, and Trio Agent limits plus the silent
                                backend monthly API spend ceiling.
                              </p>
                            </div>
                            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                              Total Chat: {getPlanTotalDailyChat(q)}/day · {getPlanTotalWeeklyChat(q)}/wk
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                            <div>
                              <label htmlFor="eq-dfast" className="block text-[11px] mb-1 text-slate-500">
                                Daily Fast Chat
                              </label>
                              <input
                                id="eq-dfast"
                                type="number"
                                min={0}
                                value={q.dailyFastChat}
                                onChange={(e) => updateQuotaField('dailyFastChat', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-dsmart" className="block text-[11px] mb-1 text-slate-500">
                                Daily Smart Chat
                              </label>
                              <input
                                id="eq-dsmart"
                                type="number"
                                min={0}
                                value={q.dailySmartChat}
                                onChange={(e) => updateQuotaField('dailySmartChat', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-dflag" className="block text-[11px] mb-1 text-slate-500">
                                Daily Flagship Chat
                              </label>
                              <input
                                id="eq-dflag"
                                type="number"
                                min={0}
                                value={q.dailyFlagshipChat}
                                onChange={(e) => updateQuotaField('dailyFlagshipChat', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-fairuse" className="block text-[11px] mb-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                Silent Fair-Use Cap ($/mo)
                              </label>
                              <input
                                id="eq-fairuse"
                                type="number"
                                min={0}
                                step="0.05"
                                value={q.fairUseMaxMonthlyApiCostUsd}
                                onChange={(e) =>
                                  updateQuotaField('fairUseMaxMonthlyApiCostUsd', Number(e.target.value))
                                }
                                className="w-full rounded-lg border border-emerald-400/60 dark:border-emerald-500/40 bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>

                            <div>
                              <label htmlFor="eq-wfast" className="block text-[11px] mb-1 text-slate-500">
                                Weekly Fast Pool
                              </label>
                              <input
                                id="eq-wfast"
                                type="number"
                                min={0}
                                value={q.weeklyFastChat}
                                onChange={(e) => updateQuotaField('weeklyFastChat', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-wsmart" className="block text-[11px] mb-1 text-slate-500">
                                Weekly Smart Pool
                              </label>
                              <input
                                id="eq-wsmart"
                                type="number"
                                min={0}
                                value={q.weeklySmartChat}
                                onChange={(e) => updateQuotaField('weeklySmartChat', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-wflag" className="block text-[11px] mb-1 text-slate-500">
                                Weekly Flagship Pool
                              </label>
                              <input
                                id="eq-wflag"
                                type="number"
                                min={0}
                                value={q.weeklyFlagshipChat}
                                onChange={(e) => updateQuotaField('weeklyFlagshipChat', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-dimg" className="block text-[11px] mb-1 text-slate-500">
                                Daily Images
                              </label>
                              <input
                                id="eq-dimg"
                                type="number"
                                min={0}
                                value={q.dailyImages}
                                onChange={(e) => updateQuotaField('dailyImages', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>

                            <div>
                              <label htmlFor="eq-wimg" className="block text-[11px] mb-1 text-slate-500">
                                Weekly Images
                              </label>
                              <input
                                id="eq-wimg"
                                type="number"
                                min={0}
                                value={q.weeklyImages}
                                onChange={(e) => updateQuotaField('weeklyImages', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-mimg" className="block text-[11px] mb-1 text-slate-500">
                                Monthly Images
                              </label>
                              <input
                                id="eq-mimg"
                                type="number"
                                min={0}
                                value={q.monthlyImages}
                                onChange={(e) => updateQuotaField('monthlyImages', Number(e.target.value))}
                                className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label htmlFor="eq-wvid" className="block text-[11px] mb-1 text-slate-500">
                                Weekly / Monthly Videos
                              </label>
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  id="eq-wvid"
                                  type="number"
                                  min={0}
                                  title="Weekly Videos"
                                  value={q.weeklyVideos}
                                  onChange={(e) => updateQuotaField('weeklyVideos', Number(e.target.value))}
                                  className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2 py-1.5 text-xs font-mono"
                                />
                                <input
                                  id="eq-mvid"
                                  type="number"
                                  min={0}
                                  title="Monthly Videos"
                                  value={q.monthlyVideos}
                                  onChange={(e) => updateQuotaField('monthlyVideos', Number(e.target.value))}
                                  className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2 py-1.5 text-xs font-mono"
                                />
                              </div>
                            </div>
                            <div>
                              <label htmlFor="eq-wtrio" className="block text-[11px] mb-1 text-slate-500">
                                Weekly / Monthly Trio
                              </label>
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  id="eq-wtrio"
                                  type="number"
                                  min={0}
                                  title="Weekly Trio Projects"
                                  value={q.weeklyTrio}
                                  onChange={(e) => updateQuotaField('weeklyTrio', Number(e.target.value))}
                                  className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2 py-1.5 text-xs font-mono"
                                />
                                <input
                                  id="eq-mtrio"
                                  type="number"
                                  min={0}
                                  title="Monthly Trio Projects"
                                  value={q.monthlyTrio}
                                  onChange={(e) => updateQuotaField('monthlyTrio', Number(e.target.value))}
                                  className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2 py-1.5 text-xs font-mono"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#1E2436]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-medium">
                          <input
                            type="checkbox"
                            checked={editingPlan.allowedModelIds.includes('*')}
                            onChange={(e) =>
                              setEditingPlan({
                                ...editingPlan,
                                allowedModelIds: e.target.checked
                                  ? ['*']
                                  : models.filter((m) => m.isActive).map((m) => m.id),
                              })
                            }
                          />
                          <span>Allow all active models (*)</span>
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={editingPlan.isActive}
                            onChange={(e) =>
                              setEditingPlan({ ...editingPlan, isActive: e.target.checked })
                            }
                          />
                          <span>Plan visible &amp; active</span>
                        </label>
                      </div>

                      {!editingPlan.allowedModelIds.includes('*') && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                          {models.map((m) => {
                            const checked = editingPlan.allowedModelIds.includes(m.id);
                            return (
                              <label
                                key={m.id}
                                className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...editingPlan.allowedModelIds, m.id]
                                      : editingPlan.allowedModelIds.filter((id) => id !== m.id);
                                    setEditingPlan({ ...editingPlan, allowedModelIds: next });
                                  }}
                                />
                                <span className="truncate">{m.displayName}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingPlan(null)}
                        className="px-3.5 py-2 text-xs text-slate-500"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF]"
                      >
                        Save Plan
                      </button>
                    </div>
                  </form>
                )}
                {/* One-Time Credit Packs Editor */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        One-Time Credit Packs (Pay-As-You-Go)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Configure one-time top-up packs shown alongside Monthly &amp; Yearly plans in user Billing.
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <span>Yearly Badge %:</span>
                        <input
                          type="number"
                          min={0}
                          max={90}
                          value={yearlyBadgePct}
                          onChange={(e) =>
                            setYearlyBadgePct(Math.max(0, Math.min(90, Number(e.target.value) || 0)))
                          }
                          className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-xs text-slate-900 dark:text-white"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={savingCreditPacks}
                        onClick={async () => {
                          setSavingCreditPacks(true);
                          try {
                            const res = await api.adminSaveCreditPacks(creditPacks, yearlyBadgePct);
                            setCreditPacks(res.creditPacks);
                            if (typeof res.yearlyDiscountBadgePercent === 'number') {
                              setYearlyBadgePct(res.yearlyDiscountBadgePercent);
                            }
                            await syncCloudBackupNow();
                            onCatalogUpdated();
                            flashNotice('Credit Packs & Yearly discount badge saved.');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to save credit packs.');
                          } finally {
                            setSavingCreditPacks(false);
                          }
                        }}
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {savingCreditPacks ? 'Saving...' : 'Save Credit Packs & Badge'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {creditPacks.map((pack, idx) => (
                      <div
                        key={pack.id}
                        className="rounded-xl border border-slate-200 dark:border-[#23293A] bg-slate-50/70 dark:bg-[#141824] p-4 space-y-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10.5px] text-slate-400">{pack.id}</span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium">
                            <input
                              type="checkbox"
                              checked={pack.isActive}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) => (i === idx ? { ...p, isActive: e.target.checked } : p))
                                )
                              }
                            />
                            Active
                          </label>
                        </div>
                        <input
                          type="text"
                          value={pack.name}
                          onChange={(e) =>
                            setCreditPacks((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p))
                            )
                          }
                          placeholder="Pack Name"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10.5px] text-slate-500 mb-0.5">Credits</label>
                            <input
                              type="number"
                              min={1000}
                              value={pack.credits}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, credits: Number(e.target.value) || 0 } : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10.5px] text-slate-500 mb-0.5">Price (USD)</label>
                            <input
                              type="number"
                              step="0.01"
                              min={0.25}
                              value={pack.priceUsd}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, priceUsd: Number(e.target.value) || 0.25 } : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                        <input
                          type="text"
                          value={pack.badge || ''}
                          onChange={(e) =>
                            setCreditPacks((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, badge: e.target.value } : p))
                            )
                          }
                          placeholder="Badge (optional, e.g. Best Value)"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              );
            })()}

            {/* PAYMENT GATEWAY TAB (Dedicated Manual + Automated Gateway Hub) */}
            {tab === 'payment-gateways' && (() => {
              const pendingManualCount = payments.filter(
                (p) => p.gateway === 'manual' && p.status === 'pending'
              ).length;
              const bkashConfigured =
                manualPaymentConfig.bkashEnabled && manualPaymentConfig.bkashNumber.trim().length > 0;
              const nagadConfigured =
                manualPaymentConfig.nagadEnabled && manualPaymentConfig.nagadNumber.trim().length > 0;
              const anyManualReady =
                manualPaymentConfig.enabled && (bkashConfigured || nagadConfigured);

              return (
                <div data-testid="admin-payment-gateways-panel" className="space-y-6">
                  {/* Top Gateway Overview Header */}
                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-lg bg-[#4F6BFF]/10 text-[#4F6BFF] inline-flex items-center justify-center shrink-0">
                        <CreditCard className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                          Payment Gateway Center
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
                          Manage live Manual bKash and Nagad receiving numbers, account types, and BDT conversion rates for plan checkouts.
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          <span className={anyManualReady ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                            Manual: {anyManualReady ? 'Live (bKash/Nagad)' : 'Needs Number'}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span>Rate: $1 = ৳{manualPaymentConfig.bdtRate || DEFAULT_MANUAL_BDT_RATE}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setTab('financials')}
                      className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50 dark:bg-[#0D1018] hover:bg-slate-100 dark:hover:bg-[#171C2C] text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Clock className="w-3.5 h-3.5 text-[#4F6BFF]" />
                      <span>
                        {pendingManualCount > 0
                          ? `Review ${pendingManualCount} Pending Payment${pendingManualCount > 1 ? 's' : ''}`
                          : 'View Payment Ledger'}
                      </span>
                    </button>
                  </div>

                  {/* Manual bKash & Nagad Gateway Configuration */}
                  <form
                    onSubmit={handleSaveManualPaymentConfig}
                    className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden"
                  >
                    <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030] flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-[#E2136E]/10 text-[#E2136E] flex items-center justify-center">
                          <Smartphone className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-sm font-semibold">
                              Manual bKash &amp; Nagad Gateway (Active Now)
                            </h3>
                            <span
                              className={`text-[11px] font-mono font-medium ${
                                !manualPaymentConfig.enabled
                                  ? 'text-slate-500'
                                  : anyManualReady
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              ·{' '}
                              {!manualPaymentConfig.enabled
                                ? 'Disabled'
                                : anyManualReady
                                  ? 'Active & Ready'
                                  : 'Number Needed'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            When users click Purchase on any package, a bKash/Nagad popup opens with these receiver numbers and exact BDT price.
                          </p>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={manualPaymentConfig.enabled}
                          onChange={(e) =>
                            setManualPaymentConfig((prev) => ({
                              ...prev,
                              enabled: e.target.checked,
                            }))
                          }
                          className="rounded border-slate-300 text-[#4F6BFF] focus:ring-[#4F6BFF]"
                        />
                        <span>Enable Manual Payments</span>
                      </label>
                    </div>

                    <div className="p-5 space-y-5">
                      {manualPaymentConfig.enabled && !anyManualReady && (
                        <div className="rounded-lg border border-amber-300/70 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
                          Add at least one valid 11-digit BD number (01XXXXXXXXX) for bKash or Nagad below and click Save so users can submit payments.
                        </div>
                      )}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* bKash Box */}
                        <div className="rounded-xl border border-[#E2136E]/25 bg-[#E2136E]/[0.03] dark:bg-[#E2136E]/[0.06] p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-[#E2136E]" />
                              <span className="font-display text-sm font-semibold text-[#E2136E]">
                                bKash
                              </span>
                            </div>
                            <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                              <input
                                type="checkbox"
                                checked={manualPaymentConfig.bkashEnabled}
                                onChange={(e) =>
                                  setManualPaymentConfig((prev) => ({
                                    ...prev,
                                    bkashEnabled: e.target.checked,
                                  }))
                                }
                                className="rounded border-slate-300 text-[#E2136E] focus:ring-[#E2136E]"
                              />
                              <span>Enable bKash</span>
                            </label>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label
                                htmlFor="admin-bkash-number"
                                className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                              >
                                bKash Receiver Number
                              </label>
                              <input
                                id="admin-bkash-number"
                                type="tel"
                                placeholder="017XXXXXXXX"
                                value={manualPaymentConfig.bkashNumber}
                                onChange={(e) =>
                                  setManualPaymentConfig((prev) => ({
                                    ...prev,
                                    bkashNumber: e.target.value,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0D1018] text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="admin-bkash-type"
                                className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                              >
                                Account Type
                              </label>
                              <select
                                id="admin-bkash-type"
                                value={manualPaymentConfig.bkashAccountType}
                                onChange={(e) =>
                                  setManualPaymentConfig((prev) => ({
                                    ...prev,
                                    bkashAccountType: e.target.value as ManualAccountType,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0D1018] text-xs"
                              >
                                <option value="personal">Personal (Send Money)</option>
                                <option value="merchant">Merchant (Make Payment)</option>
                                <option value="agent">Agent (Cash Out)</option>
                              </select>
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Checkout instruction: {getManualTransferActionLabel(manualPaymentConfig.bkashAccountType)} to{' '}
                            <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                              {manualPaymentConfig.bkashNumber.trim() || 'Not configured yet'}
                            </span>
                          </p>
                        </div>

                        {/* Nagad Box */}
                        <div className="rounded-xl border border-[#F15A24]/25 bg-[#F15A24]/[0.03] dark:bg-[#F15A24]/[0.06] p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-[#F15A24]" />
                              <span className="font-display text-sm font-semibold text-[#F15A24]">
                                Nagad
                              </span>
                            </div>
                            <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                              <input
                                type="checkbox"
                                checked={manualPaymentConfig.nagadEnabled}
                                onChange={(e) =>
                                  setManualPaymentConfig((prev) => ({
                                    ...prev,
                                    nagadEnabled: e.target.checked,
                                  }))
                                }
                                className="rounded border-slate-300 text-[#F15A24] focus:ring-[#F15A24]"
                              />
                              <span>Enable Nagad</span>
                            </label>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label
                                htmlFor="admin-nagad-number"
                                className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                              >
                                Nagad Receiver Number
                              </label>
                              <input
                                id="admin-nagad-number"
                                type="tel"
                                placeholder="018XXXXXXXX"
                                value={manualPaymentConfig.nagadNumber}
                                onChange={(e) =>
                                  setManualPaymentConfig((prev) => ({
                                    ...prev,
                                    nagadNumber: e.target.value,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0D1018] text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="admin-nagad-type"
                                className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                              >
                                Account Type
                              </label>
                              <select
                                id="admin-nagad-type"
                                value={manualPaymentConfig.nagadAccountType}
                                onChange={(e) =>
                                  setManualPaymentConfig((prev) => ({
                                    ...prev,
                                    nagadAccountType: e.target.value as ManualAccountType,
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0D1018] text-xs"
                              >
                                <option value="personal">Personal (Send Money)</option>
                                <option value="merchant">Merchant (Make Payment)</option>
                                <option value="agent">Agent (Cash Out)</option>
                              </select>
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Checkout instruction: {getManualTransferActionLabel(manualPaymentConfig.nagadAccountType)} to{' '}
                            <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                              {manualPaymentConfig.nagadNumber.trim() || 'Not configured yet'}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label
                            htmlFor="admin-bdt-rate"
                            className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                          >
                            USD to BDT Rate (৳ per $1)
                          </label>
                          <input
                            id="admin-bdt-rate"
                            type="number"
                            min={50}
                            max={500}
                            step={1}
                            value={manualPaymentConfig.bdtRate}
                            onChange={(e) =>
                              setManualPaymentConfig((prev) => ({
                                ...prev,
                                bdtRate: Number(e.target.value) || DEFAULT_MANUAL_BDT_RATE,
                              }))
                            }
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0D1018] text-xs font-mono"
                          />
                          <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                            Example: $8.25 Student Pro = ৳{Math.round(8.25 * (manualPaymentConfig.bdtRate || DEFAULT_MANUAL_BDT_RATE)).toLocaleString()}
                          </p>
                        </div>

                        <div className="md:col-span-2">
                          <label
                            htmlFor="admin-manual-instructions"
                            className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                          >
                            Payment Instructions Shown to Users
                          </label>
                          <input
                            id="admin-manual-instructions"
                            type="text"
                            maxLength={600}
                            value={manualPaymentConfig.instructions}
                            onChange={(e) =>
                              setManualPaymentConfig((prev) => ({
                                ...prev,
                                instructions: e.target.value,
                              }))
                            }
                            placeholder="Send the exact BDT amount and submit your sender number & TrxID..."
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0D1018] text-xs"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-h-[20px]">
                          {manualPayFeedback && (
                            <p
                              role={manualPayFeedback.type === 'error' ? 'alert' : 'status'}
                              className={`text-xs font-medium ${
                                manualPayFeedback.type === 'error'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {manualPayFeedback.text}
                            </p>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={savingManualPay}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3F5AF0] disabled:opacity-60 transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{savingManualPay ? 'Saving...' : 'Save Manual Payment Settings'}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                  {/* One-Time Credit Packs Editor */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        One-Time Credit Packs (Pay-As-You-Go)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Configure one-time top-up packs shown alongside Monthly &amp; Yearly plans in user Billing.
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <span>Yearly Badge %:</span>
                        <input
                          type="number"
                          min={0}
                          max={90}
                          value={yearlyBadgePct}
                          onChange={(e) =>
                            setYearlyBadgePct(Math.max(0, Math.min(90, Number(e.target.value) || 0)))
                          }
                          className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-xs text-slate-900 dark:text-white"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={savingCreditPacks}
                        onClick={async () => {
                          setSavingCreditPacks(true);
                          try {
                            const res = await api.adminSaveCreditPacks(creditPacks, yearlyBadgePct);
                            setCreditPacks(res.creditPacks);
                            if (typeof res.yearlyDiscountBadgePercent === 'number') {
                              setYearlyBadgePct(res.yearlyDiscountBadgePercent);
                            }
                            await syncCloudBackupNow();
                            onCatalogUpdated();
                            flashNotice('Credit Packs & Yearly discount badge saved.');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to save credit packs.');
                          } finally {
                            setSavingCreditPacks(false);
                          }
                        }}
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {savingCreditPacks ? 'Saving...' : 'Save Credit Packs & Badge'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {creditPacks.map((pack, idx) => (
                      <div
                        key={pack.id}
                        className="rounded-xl border border-slate-200 dark:border-[#23293A] bg-slate-50/70 dark:bg-[#141824] p-4 space-y-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10.5px] text-slate-400">{pack.id}</span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium">
                            <input
                              type="checkbox"
                              checked={pack.isActive}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) => (i === idx ? { ...p, isActive: e.target.checked } : p))
                                )
                              }
                            />
                            Active
                          </label>
                        </div>
                        <input
                          type="text"
                          value={pack.name}
                          onChange={(e) =>
                            setCreditPacks((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p))
                            )
                          }
                          placeholder="Pack Name"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10.5px] text-slate-500 mb-0.5">Credits</label>
                            <input
                              type="number"
                              min={1000}
                              value={pack.credits}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, credits: Number(e.target.value) || 0 } : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10.5px] text-slate-500 mb-0.5">Price (USD)</label>
                            <input
                              type="number"
                              step="0.01"
                              min={0.25}
                              value={pack.priceUsd}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, priceUsd: Number(e.target.value) || 0.25 } : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                        <input
                          type="text"
                          value={pack.badge || ''}
                          onChange={(e) =>
                            setCreditPacks((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, badge: e.target.value } : p))
                            )
                          }
                          placeholder="Badge (optional, e.g. Best Value)"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              );
            })()}

            {/* FINANCIALS TAB */}
            {tab === 'financials' && (() => {
              const pendingManualCount = payments.filter(
                (p) => p.gateway === 'manual' && p.status === 'pending'
              ).length;
              const filteredPayments = payments.filter((p) =>
                paymentFilter === 'all' ? true : p.status === paymentFilter
              );
              const bkashConfigured =
                manualPaymentConfig.bkashEnabled && manualPaymentConfig.bkashNumber.trim().length > 0;
              const nagadConfigured =
                manualPaymentConfig.nagadEnabled && manualPaymentConfig.nagadNumber.trim().length > 0;
              const anyManualReady =
                manualPaymentConfig.enabled && (bkashConfigured || nagadConfigured);

              return (
                <div className="space-y-6">
                  {/* Quick Gateway Status Strip linking to dedicated Payment Gateway menu */}
                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Smartphone className="w-4 h-4 text-[#E2136E] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          Active Checkout:{' '}
                          <span className={anyManualReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                            {anyManualReady ? 'Manual bKash & Nagad Live' : 'Setup Required'}
                          </span>
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          bKash: {manualPaymentConfig.bkashNumber || 'Not set'} · Nagad: {manualPaymentConfig.nagadNumber || 'Not set'} · $1 = ৳{manualPaymentConfig.bdtRate || DEFAULT_MANUAL_BDT_RATE}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('payment-gateways')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#242B3E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#171C2C] transition-colors shrink-0"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-[#4F6BFF]" />
                      <span>Configure Payment Gateways</span>
                    </button>
                  </div>

                  {/* Payment Transactions & Manual Approvals */}
                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030] flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <CreditCard className="w-4 h-4 text-[#4F6BFF]" />
                        <h2 className="font-display text-sm font-semibold">
                          Payment Transactions ({filteredPayments.length})
                        </h2>
                        {pendingManualCount > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-semibold">
                            <Clock className="w-3 h-3" />
                            {pendingManualCount} Pending Verification
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#242B3E] p-0.5 bg-slate-50 dark:bg-[#0D1018]">
                          {(['all', 'pending', 'verified', 'failed'] as const).map((statusKey) => (
                            <button
                              key={statusKey}
                              type="button"
                              onClick={() => setPaymentFilter(statusKey)}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium capitalize transition-colors ${
                                paymentFilter === statusKey
                                  ? 'bg-white dark:bg-[#1A2033] text-slate-900 dark:text-white shadow-xs'
                                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                              }`}
                            >
                              {statusKey === 'failed' ? 'Rejected' : statusKey}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            downloadCsv(
                              'sostaai-payments.csv',
                              [
                                'Date',
                                'User Email',
                                'Plan',
                                'Billing Cycle',
                                'Gateway',
                                'Method',
                                'Sender Number',
                                'TrxID',
                                'Amount BDT',
                                'Amount USD',
                                'Status',
                              ],
                              payments.map((p) => [
                                p.createdAt,
                                p.userEmail || '',
                                p.planName || '',
                                p.billingCycle,
                                p.gateway,
                                p.manualMeta?.manualMethod || '',
                                p.manualMeta?.senderNumber || '',
                                p.manualMeta?.trxId || '',
                                p.manualMeta?.bdtAmount ?? '',
                                p.amountUsd.toFixed(2),
                                p.status,
                              ])
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#242B3E] text-xs font-medium hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Export CSV</span>
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500">
                            <th className="py-3 px-4">Date</th>
                            <th className="py-3 px-4">User</th>
                            <th className="py-3 px-4">Plan</th>
                            <th className="py-3 px-4">Method & TrxID</th>
                            <th className="py-3 px-4 text-right">Amount</th>
                            <th className="py-3 px-4 text-right">Status</th>
                            <th className="py-3 px-4 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                          {filteredPayments.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-8 px-4 text-center text-xs text-slate-500">
                                {paymentFilter === 'all'
                                  ? 'No payment transactions recorded yet.'
                                  : `No ${paymentFilter === 'failed' ? 'rejected' : paymentFilter} payments found.`}
                              </td>
                            </tr>
                          ) : (
                            filteredPayments.map((p) => {
                              const isPendingManual = p.gateway === 'manual' && p.status === 'pending';
                              const isBusy = paymentActionBusyId === p.id;
                              const meta = p.manualMeta;
                              return (
                                <tr
                                  key={p.id}
                                  className={
                                    isPendingManual
                                      ? 'bg-amber-50/40 dark:bg-amber-500/[0.04]'
                                      : undefined
                                  }
                                >
                                  <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                    {new Date(p.createdAt).toLocaleDateString()}
                                    <div className="text-[10px] text-slate-400">
                                      {new Date(p.createdAt).toLocaleTimeString([], {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-xs font-mono">{p.userEmail}</td>
                                  <td className="py-3 px-4 text-xs whitespace-nowrap">
                                    <div className="font-medium text-slate-900 dark:text-slate-100">
                                      {p.planName}
                                    </div>
                                    <div className="text-[11px] text-slate-500 capitalize">
                                      {p.billingCycle}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-xs">
                                    {p.gateway === 'manual' && meta ? (
                                      <div className="space-y-1">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                              meta.manualMethod === 'bkash'
                                                ? 'bg-[#E2136E]/15 text-[#E2136E]'
                                                : 'bg-[#F15A24]/15 text-[#F15A24]'
                                            }`}
                                          >
                                            {meta.manualMethod === 'bkash' ? 'bKash' : 'Nagad'}
                                          </span>
                                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                            {meta.trxId}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => void handleCopyTrx(meta.trxId)}
                                            aria-label={`Copy TrxID ${meta.trxId}`}
                                            className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                                            title="Copy TrxID"
                                          >
                                            {copiedTrxId === meta.trxId ? (
                                              <Check className="w-3 h-3 text-emerald-500" />
                                            ) : (
                                              <Copy className="w-3 h-3" />
                                            )}
                                          </button>
                                        </div>
                                        <div className="text-[11px] text-slate-500 font-mono">
                                          From: {meta.senderNumber}
                                          {meta.receiverNumber ? ` → ${meta.receiverNumber}` : ''}
                                        </div>
                                        {meta.note && (
                                          <div className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
                                            Note: {meta.note}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="font-mono uppercase">{p.gateway}</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                    {meta?.bdtAmount ? (
                                      <div>
                                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                                          ৳{meta.bdtAmount.toLocaleString()}
                                        </div>
                                        <div className="text-[10px] text-slate-500">
                                          ${p.amountUsd.toFixed(2)}
                                        </div>
                                      </div>
                                    ) : (
                                      <span>${p.amountUsd.toFixed(2)}</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 text-right whitespace-nowrap">
                                    <span
                                      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono capitalize ${
                                        p.status === 'verified'
                                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                          : p.status === 'pending'
                                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                            : p.status === 'failed'
                                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                              : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                      }`}
                                    >
                                      {p.status === 'failed' ? 'rejected' : p.status}
                                    </span>
                                  </td>
                                  <td className="py-3 px-4 text-right whitespace-nowrap">
                                    {isPendingManual ? (
                                      <div className="inline-flex items-center justify-end gap-1.5">
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => void handlePaymentDecision(p, 'verified')}
                                          aria-label={`Approve payment ${meta?.trxId || p.id}`}
                                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50 transition-colors"
                                        >
                                          <CheckCircle2 className="w-3.5 h-3.5" />
                                          <span>{isBusy ? 'Working...' : 'Approve'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => void handlePaymentDecision(p, 'failed')}
                                          aria-label={`Reject payment ${meta?.trxId || p.id}`}
                                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-[11px] font-semibold disabled:opacity-50 transition-colors"
                                        >
                                          <XCircle className="w-3.5 h-3.5" />
                                          <span>Reject</span>
                                        </button>
                                      </div>
                                    ) : p.status === 'verified' ? (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handlePaymentDecision(p, 'refunded')}
                                        className="text-xs text-amber-600 dark:text-amber-400 hover:underline disabled:opacity-50"
                                      >
                                        Mark Refunded
                                      </button>
                                    ) : (
                                      <span className="text-[11px] text-slate-400">—</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030]">
                    <h2 className="font-display text-sm font-semibold">
                      Subscriptions Ledger ({subscriptions.length})
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500">
                          <th className="py-3 px-4">Subscriber</th>
                          <th className="py-3 px-4">Plan</th>
                          <th className="py-3 px-4">Gateway</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Period End</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                        {subscriptions.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 px-4 text-center text-xs text-slate-500">
                              No subscriptions recorded yet.
                            </td>
                          </tr>
                        ) : (
                          subscriptions.map((s) => (
                            <tr key={s.id}>
                              <td className="py-3 px-4 text-xs font-mono">{s.userEmail}</td>
                              <td className="py-3 px-4 text-xs">
                                {s.planName} ({s.billingCycle})
                              </td>
                              <td className="py-3 px-4 text-xs uppercase font-mono">{s.gateway}</td>
                              <td className="py-3 px-4 text-xs">{s.status}</td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                                {new Date(s.currentPeriodEnd).toLocaleDateString()}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
                {/* One-Time Credit Packs Editor */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        One-Time Credit Packs (Pay-As-You-Go)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Configure one-time top-up packs shown alongside Monthly &amp; Yearly plans in user Billing.
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <span>Yearly Badge %:</span>
                        <input
                          type="number"
                          min={0}
                          max={90}
                          value={yearlyBadgePct}
                          onChange={(e) =>
                            setYearlyBadgePct(Math.max(0, Math.min(90, Number(e.target.value) || 0)))
                          }
                          className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-xs text-slate-900 dark:text-white"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={savingCreditPacks}
                        onClick={async () => {
                          setSavingCreditPacks(true);
                          try {
                            const res = await api.adminSaveCreditPacks(creditPacks, yearlyBadgePct);
                            setCreditPacks(res.creditPacks);
                            if (typeof res.yearlyDiscountBadgePercent === 'number') {
                              setYearlyBadgePct(res.yearlyDiscountBadgePercent);
                            }
                            await syncCloudBackupNow();
                            onCatalogUpdated();
                            flashNotice('Credit Packs & Yearly discount badge saved.');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to save credit packs.');
                          } finally {
                            setSavingCreditPacks(false);
                          }
                        }}
                        className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {savingCreditPacks ? 'Saving...' : 'Save Credit Packs & Badge'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {creditPacks.map((pack, idx) => (
                      <div
                        key={pack.id}
                        className="rounded-xl border border-slate-200 dark:border-[#23293A] bg-slate-50/70 dark:bg-[#141824] p-4 space-y-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10.5px] text-slate-400">{pack.id}</span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium">
                            <input
                              type="checkbox"
                              checked={pack.isActive}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) => (i === idx ? { ...p, isActive: e.target.checked } : p))
                                )
                              }
                            />
                            Active
                          </label>
                        </div>
                        <input
                          type="text"
                          value={pack.name}
                          onChange={(e) =>
                            setCreditPacks((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p))
                            )
                          }
                          placeholder="Pack Name"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10.5px] text-slate-500 mb-0.5">Credits</label>
                            <input
                              type="number"
                              min={1000}
                              value={pack.credits}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, credits: Number(e.target.value) || 0 } : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10.5px] text-slate-500 mb-0.5">Price (USD)</label>
                            <input
                              type="number"
                              step="0.01"
                              min={0.25}
                              value={pack.priceUsd}
                              onChange={(e) =>
                                setCreditPacks((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, priceUsd: Number(e.target.value) || 0.25 } : p
                                  )
                                )
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                            />
                          </div>
                        </div>
                        <input
                          type="text"
                          value={pack.badge || ''}
                          onChange={(e) =>
                            setCreditPacks((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, badge: e.target.value } : p))
                            )
                          }
                          placeholder="Badge (optional, e.g. Best Value)"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262E45] bg-white dark:bg-[#0D1018] text-slate-900 dark:text-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              );
            })()}

            {/* USAGE LOGS TAB */}
            {tab === 'usage' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="admin-usage-search" className="sr-only">
                      Search usage logs
                    </label>
                    <input
                      id="admin-usage-search"
                      type="search"
                      value={usageSearch}
                      onChange={(e) => setUsageSearch(e.target.value)}
                      placeholder="Filter by user email, model, or error..."
                      className="w-64 px-3.5 py-2 rounded-lg text-xs bg-white dark:bg-[#10131C] border border-slate-300 dark:border-[#242B3E] text-slate-900 dark:text-slate-100"
                    />
                    <div className="inline-flex items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C]">
                      {(['all', 'success', 'error'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setUsageStatusFilter(st)}
                          className={`px-3 py-1 rounded-md text-xs font-medium capitalize ${
                            usageStatusFilter === st
                              ? 'bg-[#4F6BFF] text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadTabData()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs font-medium hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          'sostaai-usage-logs.csv',
                          ['Timestamp', 'User', 'Model', 'API Provider', 'Mode', 'Status', 'Input Tokens', 'Output Tokens', 'Credits', 'Est. Cost USD', 'Latency ms', 'Error'],
                          usageLogs.map((l) => [
                            l.createdAt,
                            l.userEmail || '',
                            l.modelName || '',
                            formatApiProviderLabel(l.providerSlug, l.providerName),
                            l.mode,
                            l.status,
                            l.inputTokens,
                            l.outputTokens,
                            l.creditsUsed,
                            l.estimatedCostUsd.toFixed(5),
                            l.latencyMs,
                            l.errorMessage || '',
                          ])
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs font-medium hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export CSV</span>
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030]">
                    <h2 className="font-display text-sm font-semibold">
                      Global AI Request &amp; Cost Telemetry ({usageLogs.length})
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#1B2030] text-xs text-slate-500">
                          <th className="py-3 px-4">Timestamp</th>
                          <th className="py-3 px-4">User</th>
                          <th className="py-3 px-4">Model</th>
                          <th className="py-3 px-4">API Provider</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4 text-right">Tokens</th>
                          <th className="py-3 px-4 text-right">Credits</th>
                          <th className="py-3 px-4 text-right">Est. Cost</th>
                          <th className="py-3 px-4 text-right">Latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                        {usageLogs.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="py-8 px-4 text-center text-xs text-slate-500">
                              No AI requests match this filter yet.
                            </td>
                          </tr>
                        ) : (
                          usageLogs.map((l) => (
                            <tr key={l.id}>
                              <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                {new Date(l.createdAt).toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-xs font-mono whitespace-nowrap">{l.userEmail}</td>
                              <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">{l.modelName}</td>
                              <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {formatApiProviderLabel(l.providerSlug, l.providerName)}
                              </td>
                              <td className="py-3 px-4 text-xs">
                                <span
                                  className={
                                    l.status === 'success'
                                      ? 'font-medium text-emerald-600 dark:text-emerald-400'
                                      : 'font-medium text-red-600 dark:text-red-400'
                                  }
                                  title={l.errorMessage || undefined}
                                >
                                  {l.status}
                                </span>
                                {l.errorMessage && (
                                  <p className="text-[11px] text-red-500 dark:text-red-400 truncate max-w-[200px]">
                                    {l.errorMessage}
                                  </p>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                {(l.inputTokens + l.outputTokens).toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                {l.creditsUsed}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                ${l.estimatedCostUsd.toFixed(5)}
                              </td>
                              <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                                {l.latencyMs} ms
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* COLOR THEME TAB */}
            {tab === 'theme' && settings && (
              <div className="space-y-6">
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        Global App Color Theme
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Select a color theme here and it will update automatically across the entire workspace for all users.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/25">
                      <Palette className="w-3.5 h-3.5" />
                      Active:{' '}
                      {APP_COLOR_THEMES.find(
                        (t) =>
                          t.id ===
                          normalizeAppColorTheme(settings.appColorTheme || DEFAULT_APP_COLOR_THEME)
                      )?.name || 'Emerald Graphite'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {APP_COLOR_THEMES.map((preset) => {
                      const activeId = normalizeAppColorTheme(
                        settings.appColorTheme || DEFAULT_APP_COLOR_THEME
                      );
                      const isSelected = activeId === preset.id;
                      const previewColors = theme === 'dark' ? preset.dark : preset.light;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={async () => {
                            const nextSettings = {
                              ...settings,
                              appColorTheme: preset.id as AppColorThemeId,
                            };
                            setSettings(nextSettings);
                            document.documentElement.dataset.colorTheme = preset.id;
                            try {
                              window.localStorage.setItem('sosta_app_color_theme', preset.id);
                            } catch {
                              // Ignore storage errors
                            }
                            try {
                              await api.adminUpdateSettings(nextSettings);
                              await syncCloudBackupNow();
                              flashNotice(
                                `${preset.name} theme activated across the entire app!`
                              );
                              onCatalogUpdated();
                            } catch (err) {
                              setError(
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to update app color theme.'
                              );
                            }
                          }}
                          className={`group text-left rounded-2xl border p-4 transition-all duration-150 ${
                            isSelected
                              ? 'border-emerald-500 ring-2 ring-emerald-500/25 bg-emerald-500/[0.04]'
                              : 'border-slate-200 dark:border-[#23293A] hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50/70 dark:bg-[#141824]'
                          }`}
                        >
                          {/* Mini UI Visual Preview */}
                          <div
                            style={{
                              backgroundColor: previewColors.bg,
                              borderColor: previewColors.border,
                            }}
                            className="rounded-xl border overflow-hidden mb-3.5 h-28 flex"
                          >
                            <div
                              style={{
                                backgroundColor: previewColors.sidebar,
                                borderColor: previewColors.border,
                              }}
                              className="w-1/4 border-r p-2 flex flex-col justify-between"
                            >
                              <div
                                style={{
                                  backgroundColor: previewColors.accent,
                                  color: previewColors.accentText,
                                }}
                                className="h-4 rounded-md text-[8px] font-bold flex items-center justify-center"
                              >
                                + New
                              </div>
                              <div className="space-y-1">
                                <div
                                  style={{ backgroundColor: previewColors.surface }}
                                  className="h-2 w-full rounded opacity-80"
                                />
                                <div
                                  style={{ backgroundColor: previewColors.surface }}
                                  className="h-2 w-3/4 rounded opacity-60"
                                />
                              </div>
                            </div>
                            <div className="flex-1 p-2.5 flex flex-col justify-between">
                              <div className="flex justify-end">
                                <div
                                  style={{
                                    backgroundColor: previewColors.surface,
                                    color: previewColors.text,
                                  }}
                                  className="px-2 py-1 rounded-lg text-[8px] font-medium"
                                >
                                  Hello SostaAI
                                </div>
                              </div>
                              <div
                                style={{
                                  backgroundColor: previewColors.surface,
                                  borderColor: previewColors.border,
                                }}
                                className="h-6 rounded-lg border px-2 flex items-center justify-between"
                              >
                                <span
                                  style={{ color: previewColors.mutedText }}
                                  className="text-[8px]"
                                >
                                  Ask anything...
                                </span>
                                <span
                                  style={{ backgroundColor: previewColors.accent }}
                                  className="w-3.5 h-3.5 rounded-full inline-block"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {preset.name}
                              </span>
                              {preset.badge && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200/80 dark:bg-white/10 text-slate-700 dark:text-slate-200 shrink-0">
                                  {preset.badge}
                                </span>
                              )}
                            </div>
                            {isSelected && (
                              <span className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0">
                                <Check className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                            {preset.subtitle}
                          </p>

                          <div className="mt-3 flex items-center gap-1.5">
                            {[
                              previewColors.bg,
                              previewColors.sidebar,
                              previewColors.surface,
                              previewColors.accent,
                            ].map((hex, i) => (
                              <span
                                key={`${preset.id}-sw-${i}`}
                                title={hex}
                                style={{ backgroundColor: hex }}
                                className="w-5 h-5 rounded-full border border-black/15 dark:border-white/15"
                              />
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* SETTINGS & AUDIT LOGS TAB */}
            {tab === 'settings' && settings && (
              <div className="space-y-6">
                <form
                  onSubmit={handleSaveSettings}
                  className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-6"
                >
                  <div>
                    <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      Platform Branding, Feature Controls &amp; AI Defaults
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      All switches below take effect immediately across the public app and AI API endpoints.
                    </p>
                  </div>

                  {/* App Icon & Logo Downloads */}
                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-slate-50/70 dark:bg-[#0B0E17] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <img
                        src="/sostaai-logo.png"
                        alt="SostaAI App Icon"
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-[20%] shadow-sm shrink-0 object-cover"
                      />
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          App Icon &amp; Logo Assets (20% Rounded)
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          PNG has transparent 20% rounded corners; JPG includes a soft card shadow.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href="/api/logo.png?download=1"
                        download="sostaai-logo-rounded.png"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5CF0] text-white text-xs font-medium transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download PNG</span>
                      </a>
                      <a
                        href="/api/logo.jpg?download=1"
                        download="sostaai-logo-rounded.jpg"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#131826] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2033] text-xs font-medium transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download JPG</span>
                      </a>
                    </div>
                  </div>

                  {/* Branding & Defaults */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="sys-name" className="block text-xs mb-1 text-slate-500">
                        Website Name
                      </label>
                      <input
                        id="sys-name"
                        value={settings.siteName}
                        onChange={(e) => setSettings({ ...settings, siteName: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="sys-email" className="block text-xs mb-1 text-slate-500">
                        Support Email
                      </label>
                      <input
                        id="sys-email"
                        type="email"
                        value={settings.supportEmail}
                        onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label htmlFor="sys-tagline" className="block text-xs mb-1 text-slate-500">
                        Tagline
                      </label>
                      <input
                        id="sys-tagline"
                        value={settings.tagline}
                        onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="sys-credits" className="block text-xs mb-1 text-slate-500">
                        Default Free Signup Credits
                      </label>
                      <input
                        id="sys-credits"
                        type="number"
                        min={0}
                        value={settings.defaultFreeCredits}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            defaultFreeCredits: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="sys-profit-margin" className="block text-xs mb-1 text-slate-500">
                        OpenRouter Profit Margin (%)
                      </label>
                      <input
                        id="sys-profit-margin"
                        type="number"
                        min={0}
                        max={85}
                        step={1}
                        value={
                          settings.openrouterProfitMarginPercent ??
                          DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT
                        }
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            openrouterProfitMarginPercent: Math.max(
                              0,
                              Math.min(85, Number(e.target.value))
                            ),
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                      />
                      {(() => {
                        const margin =
                          settings.openrouterProfitMarginPercent ??
                          DEFAULT_OPENROUTER_PROFIT_MARGIN_PERCENT;
                        const mult = getRetailMultiplierForMargin(margin);
                        const apiSpendPer10 = Number((10 / mult).toFixed(2));
                        const profitPer10 = Number((10 - apiSpendPer10).toFixed(2));
                        return (
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            Chat/Text: {mult}× · Image &amp; Video: {MEDIA_RETAIL_MULTIPLIER}× · {CREDITS_PER_USD.toLocaleString()} cr = $1.00 · Per $10 paid: $
                            {apiSpendPer10.toFixed(2)} OpenRouter + ${profitPer10.toFixed(2)} profit
                          </p>
                        );
                      })()}
                    </div>
                    <div>
                      <label htmlFor="sys-default-model" className="block text-xs mb-1 text-slate-500">
                        Default Model for New Users
                      </label>
                      <CustomSelectDropdown
                        id="sys-default-model"
                        ariaLabel="Default Model for New Users"
                        value={settings.defaultNewUserModelId}
                        onChange={(val) =>
                          setSettings({ ...settings, defaultNewUserModelId: val })
                        }
                        options={models
                          .filter((m) => m.isActive && isChatCapableModel(m))
                          .map((m) => ({
                            value: m.id,
                            label: m.displayName,
                          }))}
                      />
                    </div>
                    <div>
                      <label htmlFor="sys-background-model" className="block text-xs mb-1 text-slate-500">
                        App Background AI Model (Agent &amp; Auto Mode)
                      </label>
                      <CustomSelectDropdown
                        id="sys-background-model"
                        ariaLabel="App Background AI Model"
                        value={settings.backgroundModelId || 'auto'}
                        onChange={(val) =>
                          setSettings({ ...settings, backgroundModelId: val })
                        }
                        options={[
                          {
                            value: 'auto',
                            label: 'Auto (Use Active Chat Model)',
                          },
                          ...models
                            .filter((m) => m.isActive && isChatCapableModel(m))
                            .map((m) => ({
                              value: m.id,
                              label: m.displayName,
                            })),
                        ]}
                      />
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        Choose which AI model runs silently in the background for Auto Mode, Web Agent research, and AI Writing Agent tasks.
                      </p>
                    </div>
                  </div>

                  {/* Maintenance & Announcement */}
                  <div className="pt-4 border-t border-slate-200 dark:border-[#1E2436] space-y-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Access, Maintenance &amp; Global Announcement
                    </h3>
                    <div className="flex flex-wrap items-center gap-6">
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={settings.allowRegistration}
                          onChange={(e) =>
                            setSettings({ ...settings, allowRegistration: e.target.checked })
                          }
                        />
                        <span>Allow public registration</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                        <input
                          type="checkbox"
                          checked={settings.maintenanceMode}
                          onChange={(e) =>
                            setSettings({ ...settings, maintenanceMode: e.target.checked })
                          }
                        />
                        <span>Maintenance mode (blocks non-admins)</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={settings.announcementEnabled}
                          onChange={(e) =>
                            setSettings({ ...settings, announcementEnabled: e.target.checked })
                          }
                        />
                        <span>Show global announcement banner</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="sys-maint-msg" className="block text-xs mb-1 text-slate-500">
                          Maintenance Screen Message
                        </label>
                        <input
                          id="sys-maint-msg"
                          value={settings.maintenanceMessage}
                          onChange={(e) =>
                            setSettings({ ...settings, maintenanceMessage: e.target.value })
                          }
                          placeholder="We are upgrading our AI servers. Back in a few minutes."
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="sys-ann-text" className="block text-xs mb-1 text-slate-500">
                          Announcement Banner Text
                        </label>
                        <input
                          id="sys-ann-text"
                          value={settings.announcementText}
                          onChange={(e) =>
                            setSettings({ ...settings, announcementText: e.target.value })
                          }
                          placeholder="New free AI models are now live across all accounts!"
                          className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Feature Kill-Switches & Guest Limits */}
                  <div className="pt-4 border-t border-slate-200 dark:border-[#1E2436] space-y-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Feature Kill-Switches &amp; Guest Controls
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={settings.guestChatEnabled}
                          onChange={(e) =>
                            setSettings({ ...settings, guestChatEnabled: e.target.checked })
                          }
                        />
                        <span>Guest trial chats enabled</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={settings.voiceChatEnabled}
                          onChange={(e) =>
                            setSettings({ ...settings, voiceChatEnabled: e.target.checked })
                          }
                        />
                        <span>Voice chat &amp; dictation</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={settings.fileUploadEnabled}
                          onChange={(e) =>
                            setSettings({ ...settings, fileUploadEnabled: e.target.checked })
                          }
                        />
                        <span>File &amp; document uploads</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={settings.imageStudioEnabled}
                          onChange={(e) =>
                            setSettings({ ...settings, imageStudioEnabled: e.target.checked })
                          }
                        />
                        <span>Image Generation Studio</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={settings.videoStudioEnabled}
                          onChange={(e) =>
                            setSettings({ ...settings, videoStudioEnabled: e.target.checked })
                          }
                        />
                        <span>Video Generation Studio</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <label htmlFor="sys-guest-limit" className="text-xs text-slate-500 shrink-0">
                          Guest chat limit:
                        </label>
                        <input
                          id="sys-guest-limit"
                          type="number"
                          min={0}
                          max={50}
                          value={settings.guestChatLimit}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              guestChatLimit: Math.max(0, Math.min(50, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-20 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Global AI System Prompt & Secret Portal URL */}
                  <div className="pt-4 border-t border-slate-200 dark:border-[#1E2436] space-y-4">
                    <div>
                      <label htmlFor="sys-global-prompt" className="block text-xs mb-1 text-slate-500">
                        Global AI System Prompt (applied automatically to all AI chats)
                      </label>
                      <textarea
                        id="sys-global-prompt"
                        rows={3}
                        value={settings.globalSystemPrompt}
                        onChange={(e) =>
                          setSettings({ ...settings, globalSystemPrompt: e.target.value })
                        }
                        placeholder="Optional global instructions, tone guidelines, or safety rules appended to every chat..."
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                      />
                    </div>

                    <div className="max-w-md">
                      <label htmlFor="sys-portal-path" className="block text-xs mb-1 text-slate-500">
                        Secret Admin Portal URL
                      </label>
                      <input
                        id="sys-portal-path"
                        value={settings.adminPortalPath ?? '/zelora-admin'}
                        onChange={(e) =>
                          setSettings({ ...settings, adminPortalPath: e.target.value })
                        }
                        placeholder="/zelora-admin"
                        className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs font-mono"
                      />
                      <p className="mt-1 text-[11px] text-slate-500">
                        Customize to hide the login page (e.g. <span className="font-mono">/ops-panel-92</span>). Old URLs automatically fall back to the public workspace.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#4F6BFF] hover:bg-[#3E58E8]"
                    >
                      Save System Settings
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void syncCloudBackupNow().then((res) => {
                          if (res.ok) {
                            flashNotice('All settings, models, plans, security & accounts backed up to Firestore.');
                          } else {
                            setError(
                              res.errorMessage ||
                                'Could not reach Firestore cloud backup. Please try again.'
                            );
                          }
                        });
                      }}
                      className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-[#242B3E] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#171B26]"
                    >
                      Backup All Data to Cloud Now
                    </button>
                  </div>
                </form>

                {/* ADMIN PORTAL SECURITY & 2FA CENTER */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-[#4F6BFF]/10 text-[#4F6BFF] flex items-center justify-center">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                          Admin Portal Security &amp; 2FA
                        </h2>
                        <p className="text-xs text-slate-500">
                          Brute-force lockout (5 attempts / 15 min), strict rate limits, and {securityInfo?.sessionTimeoutHours ?? 4}-hour admin session expiry are always active.
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                        securityInfo?.totpEnabled
                          ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      2FA: {securityInfo?.totpEnabled ? 'Active' : 'Not Enabled'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Authenticator 2FA Card */}
                    <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-slate-50/60 dark:bg-[#0B0E17] p-4 space-y-3">
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                          Authenticator App (2FA)
                        </h3>
                      </div>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Require a 6-digit code from Google Authenticator or Authy whenever signing into the admin console with email &amp; password.
                      </p>

                      {!securityInfo?.totpEnabled && !totpSetupData && (
                        <button
                          type="button"
                          disabled={totpBusy}
                          onClick={() => void handleStartTotpSetup()}
                          className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-[#0D0D0D] dark:bg-white dark:text-[#0D0D0D] hover:opacity-90 disabled:opacity-60"
                        >
                          {totpBusy ? 'Generating key...' : 'Set Up 2FA Authenticator'}
                        </button>
                      )}

                      {totpSetupData && (
                        <form onSubmit={handleEnableTotp} className="space-y-3 pt-1">
                          <div className="rounded-lg border border-slate-200 dark:border-[#242B3E] bg-white dark:bg-[#10131C] p-3 space-y-2">
                            <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              1. Add this setup key manually in Google Authenticator or Authy (Time-based):
                            </p>
                            <div className="flex items-center gap-2">
                              <code className="flex-1 px-2.5 py-1.5 rounded bg-slate-100 dark:bg-[#0B0E17] font-mono text-xs tracking-wider text-slate-900 dark:text-white break-all">
                                {totpSetupData.secret}
                              </code>
                              <button
                                type="button"
                                onClick={() => void handleCopyTotpSecret()}
                                aria-label="Copy 2FA setup key"
                                className="p-2 rounded-lg border border-slate-200 dark:border-[#242B3E] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                              >
                                {copiedSecret ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                          <div>
                            <label
                              htmlFor="totp-verify-input"
                              className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1"
                            >
                              2. Enter the 6-digit code shown in your app
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                id="totp-verify-input"
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                required
                                value={totpVerifyCode}
                                onChange={(e) =>
                                  setTotpVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                                }
                                placeholder="000000"
                                className="w-32 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] px-3 py-1.5 text-xs font-mono tracking-widest text-center"
                              />
                              <button
                                type="submit"
                                disabled={totpBusy || totpVerifyCode.length !== 6}
                                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60"
                              >
                                Verify &amp; Enable
                              </button>
                              <button
                                type="button"
                                onClick={() => setTotpSetupData(null)}
                                className="px-2.5 py-1.5 text-xs text-slate-500"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </form>
                      )}

                      {securityInfo?.totpEnabled && !showDisableTotp && (
                        <button
                          type="button"
                          onClick={() => setShowDisableTotp(true)}
                          className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-500/30 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                        >
                          Disable 2FA
                        </button>
                      )}

                      {securityInfo?.totpEnabled && showDisableTotp && (
                        <form onSubmit={handleDisableTotp} className="flex flex-wrap items-center gap-2 pt-1">
                          <label htmlFor="totp-disable-input" className="sr-only">
                            6-digit Authenticator code to disable 2FA
                          </label>
                          <input
                            id="totp-disable-input"
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            required
                            value={totpDisableCode}
                            onChange={(e) =>
                              setTotpDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                            }
                            placeholder="6-digit code"
                            className="w-32 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] px-3 py-1.5 text-xs font-mono text-center"
                          />
                          <button
                            type="submit"
                            disabled={totpBusy || totpDisableCode.length !== 6}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60"
                          >
                            Confirm Disable
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowDisableTotp(false);
                              setTotpDisableCode('');
                            }}
                            className="px-2 py-1.5 text-xs text-slate-500"
                          >
                            Cancel
                          </button>
                        </form>
                      )}
                    </div>

                    {/* Session Protection & Access PIN Status */}
                    <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-slate-50/60 dark:bg-[#0B0E17] p-4 space-y-3">
                      <div className="flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                          Sessions &amp; Portal Access PIN
                        </h3>
                      </div>
                      <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <p>
                          Active Admin Sessions:{' '}
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {securityInfo?.activeAdminSessions ?? 1}
                          </span>{' '}
                          <span className="text-slate-500">
                            (auto-expires after {securityInfo?.sessionTimeoutHours ?? 4}h)
                          </span>
                        </p>
                        <p>
                          Server Access PIN (<span className="font-mono">ADMIN_ACCESS_PIN</span>):{' '}
                          <span
                            className={
                              securityInfo?.accessPinConfigured
                                ? 'font-medium text-emerald-600 dark:text-emerald-400'
                                : 'font-medium text-slate-500'
                            }
                          >
                            {securityInfo?.accessPinConfigured
                              ? 'Configured & Required'
                              : 'Optional (set in Environment Secrets)'}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={revokingSessions}
                        onClick={() => void handleRevokeOtherSessions()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#10131C] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C] disabled:opacity-60"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>
                          {revokingSessions ? 'Revoking...' : 'Sign Out All Other Devices'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>

                <form
                  onSubmit={handleSetAdminPassword}
                  className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-4"
                >
                  <div>
                    <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                      Administrator Portal Password
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Set or rotate a strong 12+ character password for <span className="font-mono">{user.email}</span>. Rotating your password immediately signs out all other admin sessions.
                    </p>
                  </div>
                  <div className="max-w-sm">
                    <label htmlFor="admin-new-pw" className="block text-xs mb-1 text-slate-500">
                      New Admin Password (12+ chars, upper, lower, number, symbol)
                    </label>
                    <input
                      id="admin-new-pw"
                      type="password"
                      required
                      minLength={12}
                      value={newAdminPassword}
                      onChange={(e) => setNewAdminPassword(e.target.value)}
                      placeholder="e.g. Strong#Pass2026!"
                      className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingAdminPw}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#0D0D0D] dark:bg-white dark:text-[#0D0D0D] hover:opacity-90 disabled:opacity-60"
                  >
                    {savingAdminPw ? 'Updating...' : 'Update Admin Password'}
                  </button>
                </form>

                {/* ADMIN SECURITY & LOGIN AUDIT LOG */}
                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030]">
                    <h2 className="font-display text-sm font-semibold">
                      Admin Security &amp; Login Audit Log ({securityEvents.length})
                    </h2>
                  </div>
                  {securityEvents.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No admin sign-in or security events recorded yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-[#1B2030] text-slate-500">
                            <th className="py-3 px-4">Timestamp</th>
                            <th className="py-3 px-4">Event</th>
                            <th className="py-3 px-4">Account</th>
                            <th className="py-3 px-4">IP Address</th>
                            <th className="py-3 px-4">Outcome</th>
                            <th className="py-3 px-4">Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                          {securityEvents.map((ev) => (
                            <tr key={ev.id}>
                              <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                                {new Date(ev.createdAt).toLocaleString()}
                              </td>
                              <td className="py-2.5 px-4 font-mono">{ev.eventType}</td>
                              <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                                {ev.emailMasked}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-500">
                                {ev.ipAddress}
                              </td>
                              <td className="py-2.5 px-4">
                                <span
                                  className={
                                    ev.success
                                      ? 'font-medium text-emerald-600 dark:text-emerald-400'
                                      : 'font-medium text-red-600 dark:text-red-400'
                                  }
                                >
                                  {ev.success ? 'Allowed' : 'Blocked'}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                                {ev.details}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1B2030]">
                    <h2 className="font-display text-sm font-semibold">
                      Admin Activity Audit Log ({activityLogs.length})
                    </h2>
                  </div>
                  {activityLogs.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No administrative changes recorded yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-[#1B2030] text-slate-500">
                            <th className="py-3 px-4">Timestamp</th>
                            <th className="py-3 px-4">Admin</th>
                            <th className="py-3 px-4">Action</th>
                            <th className="py-3 px-4">Target</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-[#1B2030]">
                          {activityLogs.map((log) => (
                            <tr key={log.id}>
                              <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums">
                                {new Date(log.createdAt).toLocaleString()}
                              </td>
                              <td className="py-2.5 px-4 font-mono">{log.adminEmail}</td>
                              <td className="py-2.5 px-4 font-medium">{log.action}</td>
                              <td className="py-2.5 px-4 font-mono text-slate-500">
                                {log.targetType}:{log.targetId}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
            </motion.div>
          </div>
        </main>
      </div>
    </div>
  );
}
