import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Bookmark,
  Check,
  ChevronDown,
  Clapperboard,
  Code2,
  CreditCard,
  Film,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  Library,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  MessageCircle,
  Mic,
  Moon,
  PanelLeft,
  PenTool,
  Pencil,
  Pin,
  PinOff,
  Puzzle,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Sun,
  Tag,
  Trash2,
  User as UserIcon,
  Wrench,
  X,
} from 'lucide-react';
import type { ThemePreference } from '../lib/themeUtils';
import {
  MOTION_SESSIONS_UPDATED_EVENT,
  deleteMotionSession,
  loadSavedMotionSessions,
  renameMotionSession,
  type MotionChatSession,
} from '../lib/motionSessions';
import { useMotionJobSync } from '../hooks/useMotionJobSync';
import type { MotionNavigationRequest } from './motion-studio/ChatWorkspace';
import {
  MEDIA_SESSIONS_UPDATED_EVENT,
  deleteMediaSession,
  loadMediaSessions,
  renameMediaSession,
  type MediaChatSession,
} from '../lib/mediaSessions';
import {
  VOICE_SESSIONS_UPDATED_EVENT,
  deleteVoiceSession,
  loadVoiceSessions,
  renameVoiceSession,
  type VoiceChatSession,
} from '../lib/voiceSessions';
import type { MediaNavigationRequest } from './UnifiedMediaStudio';
import type {
  AIModelRecord,
  BillingCycle,
  ChatMessage,
  Conversation,
  ProjectRecord,
  PromoCampaignConfig,
  RuntimeConfigMap,
  SubscriptionPlanRecord,
  UserProfile,
  WorkspaceMode,
} from '../../shared/types';
import {
  GUEST_FREE_CHAT_LIMIT,
  calculatePlanEffectivePricing,
  formatCompactTokenCount,
  formatUsdPrice,
  isChatCapableModel,
  isGuestEligibleModel,
  isPremiumSubscription,
  isPromoCampaignActive,
} from '../../shared/billingLogic';
import {
  DEFAULT_MANUAL_BDT_RATE,
  calculateManualBdtAmount,
} from '../../shared/manualPaymentLogic';
import {
  parsePlanQuotaLimits,
  type UserQuotaStatus,
} from '../../shared/quotaPolicy';
import {
  parseAndroidLaunchIntent,
  stripAndroidLaunchParams,
} from '../../shared/twaUtils';
import { api } from '../lib/api';
import {
  reconcileConversations,
  reconcileProjects,
} from '../lib/conversationHistoryUtils';
import {
  NATIVE_SPRING,
  expandCollapseVariants,
  popoverVariants,
  staggerContainerVariants,
  staggerItemVariants,
} from '../lib/motionConfig';
import {
  deleteFirestoreConversation,
  deleteFirestoreProject,
  saveFirestoreMessages,
  saveFirestoreUsageLog,
  subscribeFirestoreConversations,
  subscribeFirestoreMessages,
  subscribeFirestoreProjects,
  upsertFirestoreConversation,
  upsertFirestoreProject,
} from '../lib/firestoreSync';
import { ChatInterface, type GuestQuotaState } from './ChatInterface';
import type { LegalDocType } from './LegalPageView';
import { MobileSwipeDrawer } from './MobileSwipeDrawer';
import { ProviderBrandLogo } from './ProviderBrandLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { lazyWithRetry, scheduleBackgroundPreload } from '../lib/lazyWithRetry';
import {
  classifyModelProviderFamily,
  getVisibleProviderFamilies,
} from '../lib/providerFamilyUtils';

const loadFlowStudio = () => import('./FlowStudio').then((m) => ({ default: m.FlowStudio }));
const loadAccountViews = () => import('./AccountViews');
const loadConnectorsDirectoryView = () =>
  import('./ConnectorsDirectoryView').then((m) => ({ default: m.ConnectorsDirectoryView }));
const loadMotionVideoStudio = () =>
  import('./MotionVideoStudio').then((m) => ({ default: m.MotionVideoStudio }));
const loadVoiceStudio = () =>
  import('./VoiceStudio').then((m) => ({ default: m.VoiceStudio }));

const FlowStudio = lazyWithRetry(loadFlowStudio);
const SettingsProfileView = lazyWithRetry(() =>
  loadAccountViews().then((m) => ({ default: m.SettingsProfileView }))
);
const SubscriptionBillingView = lazyWithRetry(() =>
  loadAccountViews().then((m) => ({ default: m.SubscriptionBillingView }))
);
const UsageCreditsView = lazyWithRetry(() =>
  loadAccountViews().then((m) => ({ default: m.UsageCreditsView }))
);
const ConnectorsDirectoryView = lazyWithRetry(loadConnectorsDirectoryView);
const MotionVideoStudio = lazyWithRetry(loadMotionVideoStudio);
const VoiceStudio = lazyWithRetry(loadVoiceStudio);

const LazyViewFallback = (
  <div className="h-full flex flex-col items-center justify-center gap-3 p-8 text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
    <div className="relative w-11 h-11 rounded-[20%] bg-white dark:bg-[#1E1E1E] shadow-sm ring-1 ring-black/5 dark:ring-white/10 flex items-center justify-center">
      <img
        src="/sostaai-mark.png"
        alt=""
        width={26}
        height={26}
        referrerPolicy="no-referrer"
        className="w-6 h-6 rounded-[16%] object-contain"
      />
      <span className="zelora-spinner-ring absolute -inset-1 pointer-events-none" aria-hidden="true" />
    </div>
    <span className="text-xs font-medium tracking-wide">Loading…</span>
  </div>
);

type WorkspaceSection =
  | 'chat'
  | 'writing'
  | 'coding'
  | 'file'
  | 'images'
  | 'videos'
  | 'motion-video'
  | 'ai-voice'
  | 'connectors'
  | 'library'
  | 'explore'
  | 'usage'
  | 'subscription'
  | 'billing'
  | 'settings'
  | 'profile';

type WorkspacePane =
  | 'chat'
  | 'media-studio'
  | 'motion-video'
  | 'ai-voice'
  | 'connectors'
  | 'library'
  | 'explore'
  | 'usage'
  | 'billing-plans'
  | 'settings-profile';

function resolveWorkspacePane(sec: WorkspaceSection): WorkspacePane {
  if (sec === 'chat' || sec === 'writing' || sec === 'coding' || sec === 'file') return 'chat';
  if (sec === 'images' || sec === 'videos') return 'media-studio';
  if (sec === 'motion-video') return 'motion-video';
  if (sec === 'ai-voice') return 'ai-voice';
  if (sec === 'connectors') return 'connectors';
  if (sec === 'library') return 'library';
  if (sec === 'explore') return 'explore';
  if (sec === 'usage') return 'usage';
  if (sec === 'subscription' || sec === 'billing') return 'billing-plans';
  return 'settings-profile';
}

const PANE_ORDER: Record<WorkspacePane, number> = {
  chat: 0,
  'media-studio': 1,
  'motion-video': 2,
  'ai-voice': 3,
  connectors: 4,
  library: 5,
  explore: 6,
  usage: 7,
  'billing-plans': 8,
  'settings-profile': 9,
};

const PANE_TRANSITION_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

function KeepAlivePane({
  pane,
  activePane,
  shouldAnimateInitial,
  children,
}: {
  pane: WorkspacePane;
  activePane: WorkspacePane;
  shouldAnimateInitial: boolean;
  children: ReactNode;
}) {
  const active = pane === activePane;
  const directionOffset = PANE_ORDER[pane] < PANE_ORDER[activePane] ? -18 : 18;
  return (
    <motion.div
      aria-hidden={!active}
      initial={shouldAnimateInitial ? { opacity: 0, y: directionOffset, scale: 0.988 } : false}
      animate={
        active
          ? { opacity: 1, y: 0, scale: 1, display: 'flex' }
          : {
              opacity: 0,
              y: directionOffset,
              scale: 0.988,
              transitionEnd: { display: 'none' },
            }
      }
      transition={{ duration: active ? 0.28 : 0.18, ease: PANE_TRANSITION_EASE }}
      style={{
        pointerEvents: active ? 'auto' : 'none',
        zIndex: active ? 2 : 1,
      }}
      className="absolute inset-0 flex flex-col min-h-0 min-w-0 w-full max-w-full overflow-hidden bg-white dark:bg-[#212121] will-change-transform"
    >
      {children}
    </motion.div>
  );
}

interface UserWorkspaceProps {
  user: UserProfile | null;
  firebaseUid?: string | null;
  siteName: string;
  theme: 'dark' | 'light';
  themePreference?: ThemePreference;
  runtimeConfig?: RuntimeConfigMap;
  onToggleTheme: () => void;
  onChangeThemePreference?: (preference: ThemePreference) => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
  onOpenLegal?: (doc: LegalDocType) => void;
  onOpenAdminPortal?: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const GUEST_MODEL_STORAGE_KEY = 'sostaai_guest_model_id';

function isChatGptModel(m: AIModelRecord): boolean {
  return (
    m.providerSlug === 'openai' ||
    /\b(gpt|chatgpt)\b/i.test(m.modelKey) ||
    /\b(gpt|chatgpt)\b/i.test(m.displayName)
  );
}

function findDefaultChatGptModelId(list: AIModelRecord[], preferredId?: string): string {
  const chatCapable = list.filter((m) => isChatCapableModel(m));
  const pool = chatCapable.length > 0 ? chatCapable : list;
  if (preferredId && pool.some((m) => m.id === preferredId)) {
    return preferredId;
  }
  const gptModel = pool.find((m) => isChatGptModel(m));
  if (gptModel) return gptModel.id;
  return pool[0]?.id || 'mdl-or-gpt6-luna';
}

export function UserWorkspace({
  user,
  firebaseUid = null,
  siteName,
  theme,
  themePreference = 'system',
  runtimeConfig,
  onToggleTheme,
  onChangeThemePreference,
  onUserUpdated,
  onLogout,
  onOpenAuth,
  onOpenLegal,
  onOpenAdminPortal,
}: UserWorkspaceProps) {
  const isGuest = !user;
  const isAdmin = user?.role === 'admin';
  const normalizedPlanSlug = (user?.planSlug || 'free').trim().toLowerCase();
  const isFreePlan = Boolean(user) && !isAdmin && normalizedPlanSlug === 'free';
  const isStarterPlan =
    Boolean(user) &&
    !isAdmin &&
    (normalizedPlanSlug === 'starter' || normalizedPlanSlug === 'student-lite');
  const isPremiumUser = isPremiumSubscription(user);
  const canUseImages = isAdmin || (!isFreePlan && (runtimeConfig?.imageStudioEnabled ?? true));
  const canUseVideos = isAdmin || (!isFreePlan && (runtimeConfig?.videoStudioEnabled ?? true));
  const canUseVoice = isAdmin || (runtimeConfig?.voiceChatEnabled ?? true);
  const canUseFiles = isAdmin || (runtimeConfig?.fileUploadEnabled ?? true);
  const canUseGuestChat = runtimeConfig?.guestChatEnabled ?? true;
  const [motionVideoAccess, setMotionVideoAccess] = useState<{
    enabled: boolean;
    planAllowed: boolean;
  } | null>(null);
  const isMotionVideoEnabled = isAdmin || (motionVideoAccess ? motionVideoAccess.enabled : true);
  const canUseMotionVideo =
    isAdmin ||
    (Boolean(user) &&
      (motionVideoAccess
        ? motionVideoAccess.enabled && motionVideoAccess.planAllowed
        : !isFreePlan && !isStarterPlan));
  const [dismissedAnnouncement, setDismissedAnnouncement] = useState<string | null>(null);

  const [section, setSection] = useState<WorkspaceSection>(() => {
    if (typeof window === 'undefined') return 'chat';
    const intent = parseAndroidLaunchIntent(window.location.search);
    if (intent.sharedDraft) return 'chat';
    return intent.view ?? 'chat';
  });
  const activePane = resolveWorkspacePane(section);
  const [initialPane] = useState<WorkspacePane>(activePane);
  const [visitedPanes, setVisitedPanes] = useState<Partial<Record<WorkspacePane, boolean>>>(() => ({
    [activePane]: true,
  }));
  const [lastChatMode, setLastChatMode] = useState<WorkspaceMode>('chat');
  const [lastMediaTab, setLastMediaTab] = useState<'images' | 'videos'>('images');
  const [lastBillingTab, setLastBillingTab] = useState<'subscription' | 'billing'>('subscription');
  const [lastSettingsTab, setLastSettingsTab] = useState<'settings' | 'profile'>('settings');
  const hasSwitchedPane = activePane !== initialPane || Object.keys(visitedPanes).length > 1;

  // Keep every visited menu view alive so switching menus never unmounts or reloads data
  useEffect(() => {
    setVisitedPanes((prev) => (prev[activePane] ? prev : { ...prev, [activePane]: true }));
    if (section === 'chat' || section === 'writing' || section === 'coding' || section === 'file') {
      setLastChatMode(section);
    } else if (section === 'images' || section === 'videos') {
      setLastMediaTab(section);
    } else if (section === 'subscription' || section === 'billing') {
      setLastBillingTab(section);
    } else if (section === 'settings' || section === 'profile') {
      setLastSettingsTab(section);
    }
  }, [activePane, section]);

  // Preload lazy workspace panes during idle time so switching menus is instant and shares the initial module graph
  useEffect(() => {
    return scheduleBackgroundPreload([
      loadAccountViews,
      loadConnectorsDirectoryView,
      loadFlowStudio,
      loadMotionVideoStudio,
    ]);
  }, []);

  // Reset cached private panes cleanly when signing in, signing out, or switching accounts
  const prevAccountIdRef = useRef<string>(user?.id || 'guest');
  useEffect(() => {
    const nextId = user?.id || 'guest';
    if (prevAccountIdRef.current !== nextId) {
      prevAccountIdRef.current = nextId;
      setVisitedPanes({ [resolveWorkspacePane(section)]: true });
    }
  }, [user?.id, section]);
  const [sharedDraft, setSharedDraft] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return parseAndroidLaunchIntent(window.location.search).sharedDraft;
  });
  const [models, setModels] = useState<AIModelRecord[]>([]);
  const [modelsReadyForAccount, setModelsReadyForAccount] = useState<string | null>(null);
  const [publicPlans, setPublicPlans] = useState<SubscriptionPlanRecord[]>([]);
  const [publicBdtRate, setPublicBdtRate] = useState<number>(DEFAULT_MANUAL_BDT_RATE);
  const [publicPromoCampaign, setPublicPromoCampaign] = useState<PromoCampaignConfig | null>(
    runtimeConfig?.promoCampaign ?? null
  );
  const [publicBillingCycle, setPublicBillingCycle] = useState<BillingCycle>('monthly');
  const [selectedModelId, setSelectedModelId] = useState(
    user?.defaultModelId || 'mdl-or-gpt6-luna'
  );
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [motionSessions, setMotionSessions] = useState<MotionChatSession[]>(() =>
    loadSavedMotionSessions()
  );
  const [motionRequest, setMotionRequest] = useState<MotionNavigationRequest>({
    mode: 'new',
    nonce: 0,
  });
  const [activeMotionSessionId, setActiveMotionSessionId] = useState<string | null>(null);
  const [renamingMotionId, setRenamingMotionId] = useState<string | null>(null);
  const [renameMotionDraft, setRenameMotionDraft] = useState('');
  const [mediaSessions, setMediaSessions] = useState<MediaChatSession[]>(() =>
    loadMediaSessions()
  );
  const [mediaRequest, setMediaRequest] = useState<MediaNavigationRequest>({
    mode: 'new',
    nonce: 0,
  });
  const [activeMediaSessionId, setActiveMediaSessionId] = useState<string | null>(null);
  const [renamingMediaId, setRenamingMediaId] = useState<string | null>(null);
  const [renameMediaDraft, setRenameMediaDraft] = useState('');
  const [voiceSessions, setVoiceSessions] = useState<VoiceChatSession[]>(() =>
    loadVoiceSessions()
  );
  const [activeVoiceSessionId, setActiveVoiceSessionId] = useState<string | null>(null);
  const [renamingVoiceId, setRenamingVoiceId] = useState<string | null>(null);
  const [renameVoiceDraft, setRenameVoiceDraft] = useState('');

  useEffect(() => {
    const syncMotion = () => {
      setMotionSessions(loadSavedMotionSessions());
    };
    const syncMedia = () => {
      setMediaSessions(loadMediaSessions());
    };
    const syncVoice = () => {
      setVoiceSessions(loadVoiceSessions());
    };
    window.addEventListener(MOTION_SESSIONS_UPDATED_EVENT, syncMotion);
    window.addEventListener(MEDIA_SESSIONS_UPDATED_EVENT, syncMedia);
    window.addEventListener(VOICE_SESSIONS_UPDATED_EVENT, syncVoice);
    window.addEventListener('storage', syncMotion);
    window.addEventListener('storage', syncMedia);
    window.addEventListener('storage', syncVoice);
    return () => {
      window.removeEventListener(MOTION_SESSIONS_UPDATED_EVENT, syncMotion);
      window.removeEventListener(MEDIA_SESSIONS_UPDATED_EVENT, syncMedia);
      window.removeEventListener(VOICE_SESSIONS_UPDATED_EVENT, syncVoice);
      window.removeEventListener('storage', syncMotion);
      window.removeEventListener('storage', syncMedia);
      window.removeEventListener('storage', syncVoice);
    };
  }, []);
  const { activeSessionIds: activeMotionJobSessionIds } = useMotionJobSync(Boolean(user));
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deletingConvId, setDeletingConvId] = useState<string | null>(null);
  const [confirmDeleteConv, setConfirmDeleteConv] = useState<Conversation | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'pinned' | 'saved'>('all');
  const [librarySearch, setLibrarySearch] = useState('');
  const [exploreSearch, setExploreSearch] = useState('');
  const [exploreFamilyFilter, setExploreFamilyFilter] = useState<string>('all');

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (accountMenuRef.current && target && !accountMenuRef.current.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [accountMenuOpen]);
  const workspaceRootRef = useRef<HTMLDivElement | null>(null);
  const serverConversationsRef = useRef<Conversation[]>([]);
  const cloudConversationsRef = useRef<Conversation[]>([]);
  const deletedConvIdsRef = useRef<Set<string>>(new Set());
  const serverProjectsRef = useRef<ProjectRecord[]>([]);
  const cloudProjectsRef = useRef<ProjectRecord[]>([]);
  const deletedProjectIdsRef = useRef<Set<string>>(new Set());

  const [guestQuota, setGuestQuota] = useState<GuestQuotaState>({
    used: 0,
    remaining: GUEST_FREE_CHAT_LIMIT,
    limit: GUEST_FREE_CHAT_LIMIT,
    allowed: true,
  });

  const userId = user?.id ?? null;
  const currentAccountKey = userId || 'guest';
  const userDefaultModelId = user?.defaultModelId ?? 'mdl-or-gpt6-luna';
  const userDefaultModelIdRef = useRef<string | undefined>(user?.defaultModelId);
  userDefaultModelIdRef.current = user?.defaultModelId;
  const catalogRequestSeqRef = useRef(0);

  useEffect(() => {
    if (runtimeConfig?.promoCampaign) {
      setPublicPromoCampaign(runtimeConfig.promoCampaign);
    }
  }, [runtimeConfig?.promoCampaign]);

  const loadModelsAndCatalog = useCallback(async () => {
    const reqSeq = ++catalogRequestSeqRef.current;
    const targetAccountKey = userId || 'guest';
    try {
      if (userId) {
        const [catalog, res] = await Promise.all([api.getPublicCatalog(), api.getModels()]);
        if (catalogRequestSeqRef.current !== reqSeq) return;
        setPublicPlans(catalog.plans);
        if (typeof catalog.bdtRate === 'number' && Number.isFinite(catalog.bdtRate)) {
          setPublicBdtRate(catalog.bdtRate);
        }
        if (catalog.runtimeConfig?.promoCampaign) {
          setPublicPromoCampaign(catalog.runtimeConfig.promoCampaign);
        }
        setModels(res.models);
        const preferredId = userDefaultModelIdRef.current;
        setSelectedModelId((prev) => {
          const candidate =
            preferredId && res.models.some((m) => m.id === preferredId) ? preferredId : prev;
          return findDefaultChatGptModelId(res.models, candidate);
        });
        setModelsReadyForAccount(targetAccountKey);
      } else {
        const catalog = await api.getPublicCatalog();
        if (catalogRequestSeqRef.current !== reqSeq) return;
        setPublicPlans(catalog.plans);
        if (typeof catalog.bdtRate === 'number' && Number.isFinite(catalog.bdtRate)) {
          setPublicBdtRate(catalog.bdtRate);
        }
        if (catalog.runtimeConfig?.promoCampaign) {
          setPublicPromoCampaign(catalog.runtimeConfig.promoCampaign);
        }
        setModels(catalog.models);
        let savedGuestId: string | undefined;
        try {
          savedGuestId = window.localStorage.getItem(GUEST_MODEL_STORAGE_KEY) || undefined;
        } catch {
          savedGuestId = undefined;
        }
        const preferredId =
          savedGuestId || catalog.runtimeConfig?.defaultNewUserModelId || 'mdl-or-gpt6-luna';
        const guestEligible = catalog.models.filter((m) => isGuestEligibleModel(m));
        const guestDefault = findDefaultChatGptModelId(
          guestEligible.length > 0 ? guestEligible : catalog.models,
          preferredId
        );
        setSelectedModelId(guestDefault);
        setModelsReadyForAccount(targetAccountKey);
      }
    } catch {
      if (catalogRequestSeqRef.current === reqSeq) {
        setModelsReadyForAccount(targetAccountKey);
      }
    }
  }, [userId]);

  const searchQueryRef = useRef(searchQuery);
  const activeProjectIdRef = useRef(activeProjectId);
  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);
  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);

  const syncMergedConversations = useCallback(
    (qOverride?: string, projOverride?: string | null) => {
      const qVal = qOverride !== undefined ? qOverride : searchQueryRef.current;
      const projVal = projOverride !== undefined ? projOverride : activeProjectIdRef.current;
      setConversations(
        reconcileConversations({
          serverConversations: serverConversationsRef.current,
          cloudConversations: cloudConversationsRef.current,
          deletedIds: deletedConvIdsRef.current,
          searchQuery: qVal,
          activeProjectId: projVal,
        })
      );
    },
    []
  );

  const syncMergedProjects = useCallback(() => {
    setProjects(
      reconcileProjects({
        serverProjects: serverProjectsRef.current,
        cloudProjects: cloudProjectsRef.current,
        deletedIds: deletedProjectIdsRef.current,
      })
    );
  }, []);

  const loadConversations = useCallback(
    async (q = '', projId: string | null = activeProjectId) => {
      if (!userId) {
        serverConversationsRef.current = [];
        cloudConversationsRef.current = [];
        deletedConvIdsRef.current.clear();
        setConversations([]);
        return;
      }
      try {
        const res = await api.getConversations({
          q: q || undefined,
          projectId: projId || undefined,
        });
        serverConversationsRef.current = res.conversations.filter(
          (c) => !deletedConvIdsRef.current.has(c.id)
        );
        syncMergedConversations(q, projId);
      } catch {
        syncMergedConversations(q, projId);
      }
    },
    [userId, activeProjectId, syncMergedConversations]
  );

  const loadProjects = useCallback(async () => {
    if (!userId) {
      serverProjectsRef.current = [];
      cloudProjectsRef.current = [];
      deletedProjectIdsRef.current.clear();
      setProjects([]);
      return;
    }
    try {
      const res = await api.getProjects();
      serverProjectsRef.current = res.projects.filter(
        (p) => !deletedProjectIdsRef.current.has(p.id)
      );
      syncMergedProjects();
    } catch {
      syncMergedProjects();
    }
  }, [userId, syncMergedProjects]);

  useEffect(() => {
    deletedConvIdsRef.current.clear();
    deletedProjectIdsRef.current.clear();
    serverConversationsRef.current = [];
    cloudConversationsRef.current = [];
    serverProjectsRef.current = [];
    cloudProjectsRef.current = [];
    setHistoryError(null);
  }, [userId]);

  useEffect(() => {
    void loadModelsAndCatalog();
    void loadConversations();
    void loadProjects();
  }, [loadModelsAndCatalog, loadConversations, loadProjects]);

  // Real-time Firebase Firestore cloud sync for verified Google-authenticated users
  useEffect(() => {
    if (!firebaseUid || !userId) return;
    const unsubProjects = subscribeFirestoreProjects(firebaseUid, (cloudProjects) => {
      cloudProjectsRef.current = cloudProjects;
      syncMergedProjects();
    });

    const unsubConversations = subscribeFirestoreConversations(firebaseUid, (cloudConvs) => {
      cloudConversationsRef.current = cloudConvs;
      // Clear tombstones once Firestore confirms the conversation is gone from cloud
      const cloudIdSet = new Set(cloudConvs.map((c) => c.id));
      for (const deletedId of Array.from(deletedConvIdsRef.current)) {
        if (
          !cloudIdSet.has(deletedId) &&
          !serverConversationsRef.current.some((c) => c.id === deletedId)
        ) {
          deletedConvIdsRef.current.delete(deletedId);
        }
      }
      syncMergedConversations();
    });

    return () => {
      unsubProjects();
      unsubConversations();
    };
  }, [firebaseUid, userId, syncMergedConversations, syncMergedProjects]);

  useEffect(() => {
    if (!userId) {
      setSection((prev) =>
        prev === 'chat' || prev === 'subscription' || prev === 'settings' ? prev : 'chat'
      );
      setActiveConversation(null);
      setActiveProjectId(null);
      setMessages([]);
      api
        .getGuestStatus()
        .then((quota) => setGuestQuota(quota))
        .catch(() => {});
    } else {
      // Preserve user's saved default model ID until loadModelsAndCatalog reconciles against authenticated models
      setSelectedModelId((prev) => userDefaultModelId || prev || 'mdl-or-gpt6-luna');
      // Clear ephemeral guest messages so authenticated chats start a fresh persisted conversation
      setMessages((prev) => (prev.some((m) => m.conversationId === 'guest') ? [] : prev));
    }
  }, [userId, userDefaultModelId]);

  const handleSelectModel = useCallback(
    (nextModelId: string, options?: { persist?: boolean }) => {
      if (!nextModelId) return;
      setSelectedModelId(nextModelId);
      if (options?.persist === false) return;
      if (user) {
        if (user.defaultModelId !== nextModelId) {
          onUserUpdated({ ...user, defaultModelId: nextModelId });
          void api
            .updateProfile({ defaultModelId: nextModelId })
            .then((res) => {
              onUserUpdated(res.user);
            })
            .catch(() => {});
        }
      } else {
        try {
          window.localStorage.setItem(GUEST_MODEL_STORAGE_KEY, nextModelId);
        } catch {
          // ignore storage restriction
        }
      }
    },
    [user, onUserUpdated]
  );

  // Clean up consumed Android TWA shortcut / Share Target query params from URL
  useEffect(() => {
    const intent = parseAndroidLaunchIntent(window.location.search);
    if (!intent.hasIntent) return;
    const cleanUrl = stripAndroidLaunchParams(window.location.href);
    window.history.replaceState({}, '', cleanUrl);
  }, []);

  // Sync AI Motion Video package permissions for signed-in user
  useEffect(() => {
    if (!user?.id) {
      setMotionVideoAccess(null);
      return;
    }
    let cancelled = false;
    api
      .getMotionVideoConfig()
      .then((cfg) => {
        if (!cancelled) {
          setMotionVideoAccess({
            enabled: cfg.enabled,
            planAllowed: cfg.planAllowed !== false,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setMotionVideoAccess(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.planSlug, user?.role]);

  // Redirect away from any studio section disabled via Admin kill-switches or Free plan limits
  useEffect(() => {
    if (section === 'images' && !canUseImages) setSection(isFreePlan ? 'subscription' : 'chat');
    else if (section === 'videos' && !canUseVideos) setSection(isFreePlan ? 'subscription' : 'chat');
    else if (section === 'file' && !canUseFiles) setSection('chat');
  }, [section, canUseImages, canUseVideos, canUseFiles, isFreePlan]);

  useEffect(() => {
    if (!userId) return;
    const timer = setTimeout(() => {
      void loadConversations(searchQuery, activeProjectId);
    }, 160);
    return () => clearTimeout(timer);
  }, [searchQuery, activeProjectId, loadConversations, userId]);

  // Global UX shortcuts: Escape closes menus/drawers, Cmd/Ctrl+K toggles search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmDeleteConv(null);
        setAccountMenuOpen(false);
        setMobileMenuOpen(false);
        setCreatingProject(false);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (!isGuest) {
          e.preventDefault();
          setSidebarOpen(true);
          setSearchOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGuest]);

  // Reset transient sidebar popovers/inputs whenever the mobile drawer closes
  useEffect(() => {
    if (!mobileMenuOpen) {
      setAccountMenuOpen(false);
    }
  }, [mobileMenuOpen]);

  // Synchronously dismiss soft keyboard inside user gesture before opening mobile sidebar
  const openMobileMenu = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setMobileMenuOpen(true);
  }, []);

  const openConversation = async (convId: string) => {
    if (!user) return;
    try {
      const res = await api.getConversation(convId);
      setActiveConversation(res.conversation);
      setMessages(res.messages);
      setSelectedModelId(res.conversation.modelId);
      setSection(res.conversation.mode as WorkspaceSection);
      setMobileMenuOpen(false);
    } catch {
      // Fallback to Firestore cloud conversation if synced from another session
      const cloudConv = conversations.find((c) => c.id === convId);
      if (firebaseUid && cloudConv) {
        setActiveConversation(cloudConv);
        setSelectedModelId(cloudConv.modelId);
        setSection(cloudConv.mode as WorkspaceSection);
        setMobileMenuOpen(false);
        const unsub = subscribeFirestoreMessages(firebaseUid, convId, (cloudMsgs) => {
          setMessages(cloudMsgs);
          unsub();
        });
      }
    }
  };

  const handleNewChat = (mode: WorkspaceMode = 'chat', keepProject = false) => {
    setActiveConversation(null);
    setMessages([]);
    if (!keepProject) {
      setActiveProjectId(null);
    }
    setSection(mode);
    setMobileMenuOpen(false);
  };

  const handleConversationSynced = async (
    conversationId: string,
    newCreditsBalance?: number,
    newQuotaStatus?: UserQuotaStatus,
    usageSummary?: {
      usageLogId?: string;
      providerSlug?: string;
      estimatedCostUsd?: number;
      latencyMs?: number;
      mode?: WorkspaceMode;
    }
  ) => {
    if (!user) return;
    if (typeof newCreditsBalance === 'number' || newQuotaStatus) {
      onUserUpdated({
        ...user,
        ...(typeof newCreditsBalance === 'number' ? { creditsBalance: newCreditsBalance } : {}),
        ...(newQuotaStatus ? { quotaStatus: newQuotaStatus } : {}),
      });
    }
    await loadConversations(searchQuery, activeProjectId);
    await loadProjects();
    try {
      const res = await api.getConversation(conversationId);
      setActiveConversation(res.conversation);
      setMessages(res.messages);
      if (firebaseUid) {
        void saveFirestoreMessages(firebaseUid, res.conversation, res.messages).catch(() => {});
        const lastAssistant = [...res.messages].reverse().find((m) => m.role === 'assistant');
        if (lastAssistant) {
          void saveFirestoreUsageLog(firebaseUid, {
            id: usageSummary?.usageLogId || `log-${lastAssistant.id}`,
            modelId: lastAssistant.modelId || res.conversation.modelId,
            providerSlug: usageSummary?.providerSlug,
            mode: usageSummary?.mode || res.conversation.mode,
            inputTokens: lastAssistant.inputTokens || 0,
            outputTokens: lastAssistant.outputTokens || 0,
            creditsCharged: lastAssistant.creditsCharged || 0,
            estimatedCostUsd: usageSummary?.estimatedCostUsd,
            latencyMs: usageSummary?.latencyMs,
            status: 'success',
          }).catch(() => {});
        }
      }
    } catch {
      // ignore
    }
  };

  const applyOptimisticConversationPatch = useCallback(
    (id: string, patch: Partial<Conversation>) => {
      const nowIso = new Date().toISOString();
      serverConversationsRef.current = serverConversationsRef.current.map((c) =>
        c.id === id ? { ...c, ...patch, updatedAt: nowIso } : c
      );
      cloudConversationsRef.current = cloudConversationsRef.current.map((c) =>
        c.id === id ? { ...c, ...patch, updatedAt: nowIso } : c
      );
      syncMergedConversations();
      setActiveConversation((prev) =>
        prev && prev.id === id ? { ...prev, ...patch, updatedAt: nowIso } : prev
      );
    },
    [syncMergedConversations]
  );

  const handleRenameSubmit = async (id: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    setHistoryError(null);
    const existingConv = conversations.find((c) => c.id === id);
    applyOptimisticConversationPatch(id, { title: trimmed });

    let serverConv: Conversation | null = null;
    try {
      const res = await api.updateConversation(id, { title: trimmed });
      serverConv = res.conversation;
    } catch {
      // Conversation may exist only in Firestore cloud sync; still persist there
    }

    if (firebaseUid) {
      const targetConv = serverConv || (existingConv ? { ...existingConv, title: trimmed } : null);
      if (targetConv) {
        void upsertFirestoreConversation(firebaseUid, targetConv).catch(() => {});
      }
    }
    await loadConversations(searchQuery, activeProjectId);
  };

  const handleToggleSave = async (conv: Conversation) => {
    setHistoryError(null);
    const nextSaved = !conv.isSaved;
    applyOptimisticConversationPatch(conv.id, { isSaved: nextSaved });

    let serverConv: Conversation | null = null;
    try {
      const updated = await api.updateConversation(conv.id, { isSaved: nextSaved });
      serverConv = updated.conversation;
    } catch {
      // Cloud-only conversation fallback
    }

    if (firebaseUid) {
      void upsertFirestoreConversation(
        firebaseUid,
        serverConv || { ...conv, isSaved: nextSaved }
      ).catch(() => {});
    }
    await loadConversations(searchQuery, activeProjectId);
  };

  const handleTogglePin = async (conv: Conversation) => {
    setHistoryError(null);
    const nextPinned = !conv.isPinned;
    applyOptimisticConversationPatch(conv.id, { isPinned: nextPinned });

    let serverConv: Conversation | null = null;
    try {
      const updated = await api.updateConversation(conv.id, { isPinned: nextPinned });
      serverConv = updated.conversation;
    } catch {
      // Cloud-only conversation fallback
    }

    if (firebaseUid) {
      void upsertFirestoreConversation(
        firebaseUid,
        serverConv || { ...conv, isPinned: nextPinned }
      ).catch(() => {});
    }
    await loadConversations(searchQuery, activeProjectId);
  };

  const handleDeleteConversation = async (id: string) => {
    if (deletingConvId === id) return;
    setHistoryError(null);
    setDeletingConvId(id);

    // Tombstone & remove optimistically so neither SQLite reload nor Firestore snapshot resurrects it
    deletedConvIdsRef.current.add(id);
    serverConversationsRef.current = serverConversationsRef.current.filter((c) => c.id !== id);
    cloudConversationsRef.current = cloudConversationsRef.current.filter((c) => c.id !== id);
    syncMergedConversations();

    if (activeConversation?.id === id) {
      setActiveConversation(null);
      setMessages([]);
    }

    try {
      const tasks: Promise<unknown>[] = [api.deleteConversation(id)];
      if (firebaseUid) {
        tasks.push(deleteFirestoreConversation(firebaseUid, id));
      }
      const results = await Promise.allSettled(tasks);
      const serverOk = results[0]?.status === 'fulfilled';
      const cloudOk = !firebaseUid || (results[1]?.status === 'fulfilled' && results[1].value !== false);

      if (!serverOk && !cloudOk) {
        const reason =
          results[0]?.status === 'rejected' && results[0].reason instanceof Error
            ? results[0].reason.message
            : 'Unable to delete chat history right now. Please try again.';
        deletedConvIdsRef.current.delete(id);
        setHistoryError(reason);
        await loadConversations(searchQuery, activeProjectId);
        return;
      }

      await loadConversations(searchQuery, activeProjectId);
      await loadProjects();
    } catch (err) {
      deletedConvIdsRef.current.delete(id);
      setHistoryError(
        err instanceof Error ? err.message : 'Unable to delete chat history right now.'
      );
      await loadConversations(searchQuery, activeProjectId);
    } finally {
      setDeletingConvId((curr) => (curr === id ? null : curr));
    }
  };

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed) return;
    if (!user) {
      onOpenAuth('login', 'Log in to create Projects and organize your chats.');
      return;
    }
    try {
      const res = await api.createProject({ name: trimmed });
      if (firebaseUid) {
        void upsertFirestoreProject(firebaseUid, res.project).catch(() => {});
      }
      setNewProjectName('');
      setCreatingProject(false);
      await loadProjects();
      setActiveProjectId(res.project.id);
      handleNewChat('chat', true);
    } catch {
      // ignore
    }
  };

  const handleDeleteProject = async (id: string) => {
    setHistoryError(null);
    deletedProjectIdsRef.current.add(id);
    serverProjectsRef.current = serverProjectsRef.current.filter((p) => p.id !== id);
    cloudProjectsRef.current = cloudProjectsRef.current.filter((p) => p.id !== id);
    syncMergedProjects();
    if (activeProjectId === id) {
      setActiveProjectId(null);
    }

    try {
      const tasks: Promise<unknown>[] = [api.deleteProject(id)];
      if (firebaseUid) {
        tasks.push(deleteFirestoreProject(firebaseUid, id));
      }
      await Promise.allSettled(tasks);
      await loadProjects();
      await loadConversations(searchQuery, activeProjectId === id ? null : activeProjectId);
    } catch {
      deletedProjectIdsRef.current.delete(id);
      await loadProjects();
    }
  };

  const handleSelectNav = (target: WorkspaceSection) => {
    if (isGuest && target !== 'chat' && target !== 'settings' && target !== 'subscription') {
      const featureLabels: Partial<Record<WorkspaceSection, string>> = {
        images: 'Media Studio (Images & Videos)',
        videos: 'Media Studio (Images & Videos)',
        'motion-video': 'AI Motion Studio',
        'ai-voice': 'Voice Studio',
        library: 'Conversation Library',
        writing: 'AI Writing mode',
        coding: 'Code Studio',
        connectors: 'Plugins',
        subscription: 'Plans & Pricing',
        settings: 'Settings',
        usage: 'Usage & Quotas',
        billing: 'Billing History',
        profile: 'Profile',
      };
      const featureName = featureLabels[target] || 'this feature';
      const limitNum = runtimeConfig?.guestChatLimit ?? GUEST_FREE_CHAT_LIMIT;
      onOpenAuth(
        'login',
        canUseGuestChat
          ? `Log in or sign up for free to use ${featureName}. Guests can try up to ${limitNum} free chats without an account.`
          : `Log in or sign up for free to use ${featureName}.`
      );
      setMobileMenuOpen(false);
      return;
    }

    if (target === 'images' && !canUseImages) return;
    if (target === 'videos' && !canUseVideos) return;
    if (target === 'file' && !canUseFiles) return;

    if (target === 'chat' || target === 'writing' || target === 'coding' || target === 'file') {
      if (activeConversation && activeConversation.mode !== target) {
        setActiveConversation(null);
        setMessages([]);
      }
    }
    if (target === 'motion-video') {
      setMotionRequest({ mode: 'new', nonce: Date.now() });
      setActiveMotionSessionId(null);
    }
    if (target === 'images' || target === 'videos') {
      setMediaRequest({ mode: 'new', nonce: Date.now() });
      setActiveMediaSessionId(null);
    }
    if (target === 'ai-voice') {
      setActiveVoiceSessionId(null);
    }

    setSection(target);
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
  };

  const isChatMode =
    section === 'chat' || section === 'writing' || section === 'coding' || section === 'file';

  const pinnedConversations = conversations.filter((c) => c.isPinned);
  const recentConversations = conversations.filter((c) => !c.isPinned);
  const savedConversations = conversations.filter((c) => c.isSaved);
  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  const renderConversationRow = (conv: Conversation, showBubbleIcon = false) => {
    const isSelected = activeConversation?.id === conv.id && isChatMode;
    return (
      <div
        key={conv.id}
        className={`group flex items-center gap-1 rounded-xl px-3 min-h-[40px] lg:min-h-[36px] py-1.5 text-[14px] lg:text-[13.5px] leading-snug transition-colors ${
          isSelected
            ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
            : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
        }`}
      >
        {renamingId === conv.id ? (
          <input
            type="text"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => void handleRenameSubmit(conv.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleRenameSubmit(conv.id);
              if (e.key === 'Escape') setRenamingId(null);
            }}
            aria-label="Rename conversation title"
            className="flex-1 min-w-0 bg-white dark:bg-[#171717] border border-[#0D0D0D] dark:border-white rounded-lg px-2 py-1 text-[16px] sm:text-xs"
          />
        ) : (
          <>
            <button
              type="button"
              onClick={() => void openConversation(conv.id)}
              className="flex-1 min-w-0 flex items-center gap-3 text-left py-0.5"
            >
              {showBubbleIcon && (
                conv.mode === 'coding' ? (
                  <Code2 className="w-4 h-4 shrink-0 text-sky-500" />
                ) : conv.mode === 'writing' ? (
                  <PenTool className="w-4 h-4 shrink-0 text-violet-500" />
                ) : (
                  <MessageCircle className="w-4 h-4 shrink-0 text-[#F59E0B] stroke-[1.8]" />
                )
              )}
              <span className="truncate">{conv.title}</span>
            </button>
            <div
              className={`items-center gap-0.5 shrink-0 transition-opacity ${
                isSelected || deletingConvId === conv.id
                  ? 'flex opacity-100'
                  : 'hidden lg:flex lg:opacity-0 lg:group-hover:opacity-100 focus-within:flex focus-within:opacity-100'
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleTogglePin(conv);
                }}
                aria-label={conv.isPinned ? `Unpin ${conv.title}` : `Pin ${conv.title}`}
                className="p-1.5 rounded-lg text-[#F59E0B]/80 hover:text-[#F59E0B]"
              >
                {conv.isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenamingId(conv.id);
                  setRenameDraft(conv.title);
                }}
                aria-label={`Rename ${conv.title}`}
                className="p-1.5 rounded-lg text-[#F59E0B]/80 hover:text-[#F59E0B]"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={deletingConvId === conv.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteConv(conv);
                }}
                aria-label={`Delete ${conv.title}`}
                className="p-1.5 rounded-lg text-[#F59E0B]/80 hover:text-red-500 disabled:opacity-50"
              >
                {deletingConvId === conv.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  const sidebarNavButton = (
    id: string,
    label: string,
    Icon: typeof SquarePen,
    onClick: () => void,
    active = false,
    locked = false,
    scope: 'desktop' | 'mobile' = 'desktop',
    badgeClass?: string
  ) => (
    <button
      key={id}
      type="button"
      onClick={onClick}
      className={`relative w-full min-h-[42px] lg:min-h-[38px] flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-[14.5px] lg:text-[14px] leading-snug transition-colors duration-200 active:scale-[0.985] whitespace-nowrap ${
        active
          ? 'text-[#0D0D0D] dark:text-white font-medium'
          : locked
          ? 'text-[#6B6B6B] dark:text-[#8E8E93] hover:bg-[#F2F2F2] dark:hover:bg-[#262626]'
          : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#262626]'
      }`}
    >
      {active && (
        <motion.span
          layoutId={`sidebar-nav-pill-${scope}`}
          transition={NATIVE_SPRING}
          className="absolute inset-0 rounded-xl bg-[#F2F2F2] dark:bg-[#2A2A2A]"
        />
      )}
      <span className="relative z-10 flex items-center gap-3 min-w-0">
        {badgeClass ? (
          <span
            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${badgeClass}`}
          >
            <Icon className="w-3.5 h-3.5 stroke-[2]" />
          </span>
        ) : (
          <Icon
            className={`w-[18px] h-[18px] shrink-0 stroke-[1.8] transition-colors duration-200 ${
              locked ? 'text-[#F59E0B]/60' : 'text-[#F59E0B]'
            }`}
          />
        )}
        <span className="truncate">{label}</span>
      </span>
      {locked && <Lock className="relative z-10 w-3.5 h-3.5 shrink-0 text-[#F59E0B]/70" aria-hidden="true" />}
    </button>
  );

  const isFreshNewChatActive = section === 'chat' && !activeConversation && !activeProjectId;

  const renderSidebarContent = (scope: 'desktop' | 'mobile') =>
    isGuest ? (
    /* Pre-Login Clean Minimal Drawer / Sidebar */
    <div className="flex flex-col h-full bg-white lg:bg-[#F9F9F9] dark:bg-[#171717] lg:border-r lg:border-[#EBEBEB] lg:dark:border-[#262626] text-[#0D0D0D] dark:text-[#ECECEC]">
      <div className="px-4 pt-[max(0.75rem,env(safe-area-inset-top))] lg:pt-2.5 pb-2 flex items-center justify-between gap-2 border-b border-[#EFEFEF] dark:border-[#262626] shrink-0">
        <button
          type="button"
          onClick={() => handleNewChat('chat')}
          className="flex-1 min-h-[40px] flex items-center gap-2.5 text-[14.5px] font-medium text-[#0D0D0D] dark:text-white hover:opacity-80 transition-opacity text-left"
        >
          <img
            src="/sostaai-mark.png"
            alt={siteName}
            referrerPolicy="no-referrer"
            className="w-7 h-7 object-contain shrink-0"
          />
          <span>New chat</span>
        </button>

        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Collapse sidebar"
          className="hidden lg:inline-flex w-8 h-8 rounded-full items-center justify-center text-[#F59E0B] hover:bg-[#EFEFEF] dark:hover:bg-[#262626] transition-colors shrink-0"
        >
          <PanelLeft className="w-[17px] h-[17px]" />
        </button>
      </div>

      <nav
        aria-label="Guest navigation"
        data-testid="sidebar-scroll-container"
        className="flex-1 overflow-y-auto zelora-no-scrollbar scroll-smooth px-2.5 py-2.5 space-y-0.5"
      >
        {onOpenLegal && (
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenLegal('terms');
            }}
            className="w-full min-h-[40px] px-3 rounded-xl text-left text-[14px] text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F4F4F4] dark:hover:bg-[#262626] transition-colors"
          >
            Terms
          </button>
        )}
        {onOpenLegal && (
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenLegal('privacy');
            }}
            className="w-full min-h-[40px] px-3 rounded-xl text-left text-[14px] text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F4F4F4] dark:hover:bg-[#262626] transition-colors"
          >
            Privacy
          </button>
        )}
        <button
          type="button"
          onClick={() => handleSelectNav('settings')}
          className={`w-full min-h-[40px] px-3 rounded-xl text-left text-[14px] transition-colors ${
            section === 'settings'
              ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
              : 'text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F4F4F4] dark:hover:bg-[#262626]'
          }`}
        >
          Settings
        </button>
        <button
          type="button"
          onClick={() => handleSelectNav('subscription')}
          className={`w-full min-h-[40px] px-3 rounded-xl text-left text-[14px] transition-colors ${
            section === 'subscription'
              ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
              : 'text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F4F4F4] dark:hover:bg-[#262626]'
          }`}
        >
          Plans &amp; pricing
        </button>
      </nav>

      {/* Bottom Sticky Pre-Login CTA Block */}
      <div className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3 shrink-0">
        <p className="text-[13px] leading-[1.45] text-[#5C5C5C] dark:text-[#A1A1AA]">
          Save your chat history, share chats, and personalize your experience.
        </p>
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onOpenAuth('login');
          }}
          className="w-full h-11 px-4 rounded-full bg-[#0D0D0D] hover:bg-[#242424] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E5] text-[14px] font-semibold text-white active:scale-[0.985] transition-all"
        >
          Log in or sign up
        </button>
        <PWAInstallButton siteName={siteName} />
      </div>
    </div>
  ) : (
    /* Post-Login Clean Drawer / Sidebar matching ChatGPT mobile proportions */
    <div className="relative flex flex-col h-full bg-white lg:bg-[#F9F9F9] dark:bg-[#171717] lg:border-r lg:border-[#EBEBEB] lg:dark:border-[#262626] text-[#0D0D0D] dark:text-[#ECECEC]">
      {/* Top Sidebar Bar: Brand + Floating Circular Search + Desktop Collapse */}
      <div className="pt-[env(safe-area-inset-top)] lg:pt-0 shrink-0">
        <div className="h-[58px] px-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleNewChat('chat')}
            className="inline-flex items-center gap-2 font-display text-[19px] sm:text-[20px] font-semibold tracking-[-0.02em] text-[#0D0D0D] dark:text-white truncate hover:opacity-80 transition-opacity"
          >
            <img
              src="/sostaai-mark.png"
              alt={siteName}
              width={28}
              height={28}
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-[20%] object-contain shrink-0"
            />
            <span className="truncate">{siteName}</span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen((prev) => !prev)}
              aria-label="Search chats"
              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full inline-flex items-center justify-center transition-all active:scale-95 ${
                searchOpen
                  ? 'bg-[#EFEFEF] dark:bg-[#2E2E2E] text-[#F59E0B]'
                  : 'bg-white dark:bg-[#252525] border border-black/[0.05] dark:border-white/[0.08] shadow-[0_2px_8px_rgba(0,0,0,0.06)] text-[#F59E0B] hover:bg-[#F7F7F7] dark:hover:bg-[#303030]'
              }`}
            >
              <Search className="w-[18px] h-[18px] stroke-[2]" />
            </button>

            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Collapse sidebar"
              className="hidden lg:inline-flex w-8 h-8 rounded-full items-center justify-center text-[#F59E0B] hover:bg-[#EFEFEF] dark:hover:bg-[#262626] transition-colors"
            >
              <PanelLeft className="w-[17px] h-[17px]" />
            </button>
          </div>
        </div>
      </div>

      {/* Expandable Search Input */}
      <AnimatePresence initial={false}>
        {searchOpen && (
          <motion.div
            key="sidebar-search-input"
            variants={expandCollapseVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className="px-3.5 pb-2.5 shrink-0"
          >
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#F59E0B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="search-conversations" className="sr-only">
                Search Conversations
              </label>
              <input
                id="search-conversations"
                type="search"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats..."
                className="w-full pl-9 pr-3 py-2 rounded-full text-[16px] sm:text-xs bg-[#F5F5F5] dark:bg-[#242424] border border-[#E5E5E5] dark:border-[#343434] text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-[#8E8E93] focus:outline-none focus:border-[#0D0D0D] dark:focus:border-white transition-colors"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sticky New Chat Action */}
      <div className="shrink-0 px-3 pt-1 pb-2 bg-white lg:bg-[#F9F9F9] dark:bg-[#171717]">
        <button
          type="button"
          onClick={() => handleNewChat('chat')}
          className="w-full h-9 px-3 rounded-xl bg-white dark:bg-[#212121] hover:bg-[#F2F2F2] dark:hover:bg-[#2A2A2A] border border-[#E5E5E5] dark:border-[#2e2e2e] flex items-center justify-center gap-2 text-[13.5px] font-medium text-[#0D0D0D] dark:text-white shadow-2xs transition active:scale-[0.985]"
        >
          <SquarePen className="w-4 h-4 text-[#F59E0B] stroke-[1.9]" />
          <span>New Chat</span>
        </button>
      </div>

      {/* Scrollable Navigation + Projects + Pinned + Chats */}
      <div
        data-testid="sidebar-scroll-container"
        className="flex-1 min-h-0 overflow-y-auto zelora-no-scrollbar scroll-smooth px-2.5 pb-4"
      >
        <nav aria-label="Workspace navigation" className="space-y-0.5 pt-1">
          <p className="px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E93]">
            Studios
          </p>
          {(canUseImages || canUseVideos) &&
            sidebarNavButton(
              canUseImages ? 'images' : 'videos',
              'Media Studio',
              Sparkles,
              () => handleSelectNav(canUseImages ? 'images' : 'videos'),
              section === 'images' || section === 'videos',
              false,
              scope,
              'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
            )}
          {isMotionVideoEnabled &&
            sidebarNavButton(
              'motion-video',
              'AI Motion Studio',
              Film,
              () => handleSelectNav('motion-video'),
              section === 'motion-video',
              Boolean(user) && !canUseMotionVideo,
              scope,
              'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            )}
          {sidebarNavButton(
            'coding',
            'Code Studio',
            Code2,
            () => handleSelectNav('coding'),
            section === 'coding',
            false,
            scope,
            'bg-sky-500/12 text-sky-600 dark:text-sky-400'
          )}
          {sidebarNavButton(
            'writing',
            'AI Writing',
            PenTool,
            () => handleSelectNav('writing'),
            section === 'writing',
            false,
            scope,
            'bg-violet-500/12 text-violet-600 dark:text-violet-400'
          )}
          {sidebarNavButton(
            'ai-voice',
            'Voice Studio',
            Mic,
            () => handleSelectNav('ai-voice'),
            section === 'ai-voice',
            false,
            scope,
            'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
          )}

          <p className="px-3 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E93]">
            Workspace
          </p>
          {sidebarNavButton(
            'connectors',
            'Plugins',
            Puzzle,
            () => handleSelectNav('connectors'),
            section === 'connectors',
            false,
            scope
          )}
          {sidebarNavButton(
            'library',
            'Library',
            Library,
            () => handleSelectNav('library'),
            section === 'library',
            false,
            scope
          )}
          {sidebarNavButton(
            'explore',
            'Explore',
            LayoutGrid,
            () => handleSelectNav('explore'),
            section === 'explore',
            false,
            scope
          )}
        </nav>

        {/* Responsive Collapsible Projects Section */}
        <div className="mt-4">
          <div className="px-2 pb-1 flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => setProjectsOpen((prev) => !prev)}
              aria-expanded={projectsOpen}
              className="flex-1 min-w-0 inline-flex items-center gap-1.5 px-1.5 py-1 rounded-lg text-[12.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#EFEFEF]/60 dark:hover:bg-[#262626]/70 transition-colors text-left"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 shrink-0 text-[#F59E0B] transition-transform duration-150 ${
                  projectsOpen ? '' : '-rotate-90'
                }`}
              />
              <span className="truncate">Projects</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setProjectsOpen(true);
                setCreatingProject((prev) => {
                  if (prev) setNewProjectName('');
                  return !prev;
                });
              }}
              aria-label={creatingProject ? 'Close new project form' : 'New project'}
              aria-expanded={creatingProject}
              className="p-1.5 rounded-lg text-[#F59E0B] hover:bg-[#EFEFEF] dark:hover:bg-[#262626] transition-colors shrink-0"
            >
              {creatingProject ? (
                <X className="w-3.5 h-3.5" />
              ) : (
                <FolderPlus className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <AnimatePresence initial={false}>
            {projectsOpen && (
              <motion.div
                key="sidebar-projects-body"
                variants={expandCollapseVariants}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                <AnimatePresence initial={false}>
                  {creatingProject && (
                    <motion.form
                      key="sidebar-create-project"
                      variants={expandCollapseVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      onSubmit={handleCreateProject}
                      className="px-2 pb-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          autoFocus
                          value={newProjectName}
                          onChange={(e) => setNewProjectName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setCreatingProject(false);
                              setNewProjectName('');
                            }
                          }}
                          placeholder="Project name..."
                          aria-label="New project name"
                          className="min-w-0 flex-1 px-3 py-1.5 rounded-xl text-[14px] sm:text-xs bg-[#F7F7F7] dark:bg-[#212121] border border-[#F59E0B]/75 dark:border-[#F59E0B]/75 text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none focus:border-[#F59E0B] dark:focus:border-[#F59E0B] transition-colors"
                        />
                        <button
                          type="submit"
                          aria-label="Save project"
                          disabled={!newProjectName.trim()}
                          className="w-7 h-7 rounded-lg inline-flex items-center justify-center bg-[#F59E0B] text-white hover:bg-[#D97706] disabled:opacity-50 shrink-0 transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCreatingProject(false);
                            setNewProjectName('');
                          }}
                          aria-label="Cancel new project"
                          className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#EFEFEF] dark:hover:bg-[#262626] shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </motion.form>
                  )}
                </AnimatePresence>

                {projects.length > 0 ? (
                  <div className="space-y-0.5">
                    {projects.map((proj) => {
                      const isSelected = activeProjectId === proj.id;
                      return (
                        <div
                          key={proj.id}
                          className={`group flex items-center gap-1 rounded-xl px-3 min-h-[38px] lg:min-h-[36px] py-1.5 text-[14px] lg:text-[13.5px] transition-colors ${
                            isSelected
                              ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
                              : 'text-[#1F1F1F] dark:text-[#E5E5E5] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const nextId = isSelected ? null : proj.id;
                              setActiveProjectId(nextId);
                              if (nextId) {
                                setActiveConversation(null);
                                setMessages([]);
                                setSection('chat');
                              }
                              setMobileMenuOpen(false);
                            }}
                            className="flex-1 min-w-0 flex items-center gap-3 text-left"
                          >
                            <Folder className="w-[17px] h-[17px] shrink-0 text-[#F59E0B] stroke-[1.75]" />
                            <span className="truncate">{proj.name}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteProject(proj.id)}
                            aria-label={`Delete project ${proj.name}`}
                            className="opacity-70 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 p-1.5 text-[#F59E0B]/80 hover:text-red-500 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingProject((prev) => {
                        if (prev) setNewProjectName('');
                        return !prev;
                      });
                    }}
                    className="w-full min-h-[38px] lg:min-h-[36px] flex items-center gap-3 px-3 py-1.5 rounded-xl text-[14px] lg:text-[13.5px] text-[#404040] dark:text-[#B4B4B8] hover:bg-[#EFEFEF] dark:hover:bg-[#262626] transition-colors"
                  >
                    <Folder className="w-[17px] h-[17px] shrink-0 text-[#F59E0B] stroke-[1.75]" />
                    <span>{creatingProject ? 'Close project input' : 'New project'}</span>
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Pinned Section with chat-bubble icons matching reference */}
        {pinnedConversations.length > 0 && (
          <div className="mt-5">
            <p className="px-3 pb-1 text-[12.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A]">
              Pinned
            </p>
            <div className="space-y-0.5">
              {pinnedConversations.map((conv) => renderConversationRow(conv, true))}
            </div>
          </div>
        )}

        {/* Chats Section matching reference */}
        <div className="mt-5">
          <div className="px-3 pb-1 flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[#6B6B6B] dark:text-[#9A9A9A]">
              {activeProject ? `Chats in ${activeProject.name}` : 'Chats'}
            </span>
            {activeProject && (
              <button
                type="button"
                onClick={() => setActiveProjectId(null)}
                className="text-[11px] font-medium text-amber-600 dark:text-[#7AB3FF] hover:underline"
              >
                All
              </button>
            )}
          </div>

          {historyError && (
            <div
              role="alert"
              className="mx-2 mb-2 px-2.5 py-2 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 text-[11.5px] text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
            >
              <span className="leading-snug">{historyError}</span>
              <button
                type="button"
                onClick={() => setHistoryError(null)}
                aria-label="Dismiss error"
                className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-500/20 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {(() => {
            const q = searchQuery.trim().toLowerCase();
            const filteredMotionSessions = activeProject
              ? []
              : q
                ? motionSessions.filter((ms) => ms.title.toLowerCase().includes(q))
                : motionSessions;
            const filteredMediaSessions = activeProject
              ? []
              : q
                ? mediaSessions.filter((med) => med.title.toLowerCase().includes(q))
                : mediaSessions;
            const filteredVoiceSessions = activeProject
              ? []
              : q
                ? voiceSessions.filter((vs) => vs.title.toLowerCase().includes(q))
                : voiceSessions;

            type SidebarChatEntry =
              | { kind: 'chat'; conv: Conversation; sortMs: number }
              | { kind: 'motion'; ms: MotionChatSession; sortMs: number }
              | { kind: 'media'; med: MediaChatSession; sortMs: number }
              | { kind: 'voice'; vs: VoiceChatSession; sortMs: number };

            const unifiedEntries: SidebarChatEntry[] = [
              ...recentConversations.map((conv) => ({
                kind: 'chat' as const,
                conv,
                sortMs: Date.parse(conv.updatedAt) || 0,
              })),
              ...filteredMotionSessions.map((ms) => ({
                kind: 'motion' as const,
                ms,
                sortMs: Number(ms.updatedAt) || 0,
              })),
              ...filteredMediaSessions.map((med) => ({
                kind: 'media' as const,
                med,
                sortMs: Number(med.updatedAt) || 0,
              })),
              ...filteredVoiceSessions.map((vs) => ({
                kind: 'voice' as const,
                vs,
                sortMs: Number(vs.updatedAt) || 0,
              })),
            ].sort((a, b) => b.sortMs - a.sortMs);

            if (unifiedEntries.length === 0) {
              return <p className="px-3 py-1 text-xs text-[#8E8E93]">No recent chats yet</p>;
            }

            return (
              <div className="space-y-0.5">
                {unifiedEntries.map((entry) => {
                  if (entry.kind === 'chat') {
                    return renderConversationRow(entry.conv, true);
                  }
                  if (entry.kind === 'voice') {
                    const vs = entry.vs;
                    const isVoiceSelected = section === 'ai-voice' && activeVoiceSessionId === vs.id;
                    return (
                      <div
                        key={vs.id}
                        className={`group flex items-center gap-1 rounded-xl px-3 min-h-[40px] lg:min-h-[36px] py-1.5 text-[14px] lg:text-[13.5px] leading-snug transition-colors ${
                          isVoiceSelected
                            ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
                            : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
                        }`}
                      >
                        {renamingVoiceId === vs.id ? (
                          <input
                            type="text"
                            autoFocus
                            value={renameVoiceDraft}
                            onChange={(e) => setRenameVoiceDraft(e.target.value)}
                            onBlur={() => {
                              if (renameVoiceDraft.trim()) {
                                renameVoiceSession(vs.id, renameVoiceDraft);
                              }
                              setRenamingVoiceId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (renameVoiceDraft.trim()) {
                                  renameVoiceSession(vs.id, renameVoiceDraft);
                                }
                                setRenamingVoiceId(null);
                              }
                              if (e.key === 'Escape') setRenamingVoiceId(null);
                            }}
                            aria-label="Rename voice studio chat"
                            className="flex-1 min-w-0 bg-white dark:bg-[#171717] border border-emerald-500 rounded-lg px-2 py-1 text-[16px] sm:text-xs"
                          />
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveVoiceSessionId(vs.id);
                                setSection('ai-voice');
                                setMobileMenuOpen(false);
                              }}
                              className="flex-1 min-w-0 flex items-center gap-2.5 text-left py-0.5"
                            >
                              <Mic className="w-4 h-4 text-emerald-500 shrink-0" />
                              <span className="truncate flex-1">{vs.title}</span>
                            </button>
                            <div
                              className={`items-center gap-0.5 shrink-0 transition-opacity ${
                                isVoiceSelected
                                  ? 'flex opacity-100'
                                  : 'hidden lg:flex lg:opacity-0 lg:group-hover:opacity-100 focus-within:flex focus-within:opacity-100'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingVoiceId(vs.id);
                                  setRenameVoiceDraft(vs.title);
                                }}
                                aria-label={`Rename ${vs.title}`}
                                className="p-1.5 rounded-lg text-emerald-500/80 hover:text-emerald-500"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteVoiceSession(vs.id);
                                  if (activeVoiceSessionId === vs.id) {
                                    setActiveVoiceSessionId(null);
                                  }
                                }}
                                aria-label={`Delete ${vs.title}`}
                                className="p-1.5 rounded-lg text-emerald-500/80 hover:text-red-500"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }
                  if (entry.kind === 'media') {
                    const med = entry.med;
                    const isMediaSelected =
                      (section === 'images' || section === 'videos') &&
                      activeMediaSessionId === med.id;
                    return (
                      <div
                        key={med.id}
                        className={`group flex items-center gap-1 rounded-xl px-3 min-h-[40px] lg:min-h-[36px] py-1.5 text-[14px] lg:text-[13.5px] leading-snug transition-colors ${
                          isMediaSelected
                            ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
                            : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
                        }`}
                      >
                        {renamingMediaId === med.id ? (
                          <input
                            type="text"
                            autoFocus
                            value={renameMediaDraft}
                            onChange={(e) => setRenameMediaDraft(e.target.value)}
                            onBlur={() => {
                              if (renameMediaDraft.trim()) {
                                setMediaSessions(renameMediaSession(med.id, renameMediaDraft));
                              }
                              setRenamingMediaId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (renameMediaDraft.trim()) {
                                  setMediaSessions(renameMediaSession(med.id, renameMediaDraft));
                                }
                                setRenamingMediaId(null);
                              }
                              if (e.key === 'Escape') setRenamingMediaId(null);
                            }}
                            aria-label="Rename media studio chat"
                            className="flex-1 min-w-0 bg-white dark:bg-[#171717] border border-[#F59E0B] rounded-lg px-2 py-1 text-[16px] sm:text-xs"
                          />
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setMediaRequest({
                                  mode: 'open',
                                  sessionId: med.id,
                                  nonce: Date.now(),
                                });
                                setActiveMediaSessionId(med.id);
                                setSection(med.mode === 'video' ? 'videos' : 'images');
                                setMobileMenuOpen(false);
                              }}
                              className="flex-1 min-w-0 flex items-center gap-2.5 text-left py-0.5"
                            >
                              <Sparkles className="w-4 h-4 text-emerald-500 shrink-0" />
                              <span className="truncate flex-1">{med.title}</span>
                            </button>
                            <div
                              className={`items-center gap-0.5 shrink-0 transition-opacity ${
                                isMediaSelected
                                  ? 'flex opacity-100'
                                  : 'hidden lg:flex lg:opacity-0 lg:group-hover:opacity-100 focus-within:flex focus-within:opacity-100'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingMediaId(med.id);
                                  setRenameMediaDraft(med.title);
                                }}
                                aria-label={`Rename ${med.title}`}
                                className="p-1.5 rounded-lg text-[#F59E0B]/80 hover:text-[#F59E0B]"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMediaSessions(deleteMediaSession(med.id));
                                  if (activeMediaSessionId === med.id) {
                                    setActiveMediaSessionId(null);
                                    setMediaRequest({ mode: 'new', nonce: Date.now() });
                                  }
                                }}
                                aria-label={`Delete ${med.title}`}
                                className="p-1.5 rounded-lg text-[#F59E0B]/80 hover:text-red-500"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }
                  const ms = entry.ms;
                  const isMotionSelected =
                    section === 'motion-video' && activeMotionSessionId === ms.id;
                  return (
                    <div
                      key={ms.id}
                      className={`group flex items-center gap-1 rounded-xl px-3 min-h-[40px] lg:min-h-[36px] py-1.5 text-[14px] lg:text-[13.5px] leading-snug transition-colors ${
                        isMotionSelected
                          ? 'bg-[#EFEFEF] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-white font-medium'
                          : 'text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#EFEFEF] dark:hover:bg-[#262626]'
                      }`}
                    >
                      {renamingMotionId === ms.id ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameMotionDraft}
                          onChange={(e) => setRenameMotionDraft(e.target.value)}
                          onBlur={() => {
                            if (renameMotionDraft.trim()) {
                              setMotionSessions(renameMotionSession(ms.id, renameMotionDraft));
                            }
                            setRenamingMotionId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (renameMotionDraft.trim()) {
                                setMotionSessions(
                                  renameMotionSession(ms.id, renameMotionDraft)
                                );
                              }
                              setRenamingMotionId(null);
                            }
                            if (e.key === 'Escape') setRenamingMotionId(null);
                          }}
                          aria-label="Rename motion video chat"
                          className="flex-1 min-w-0 bg-white dark:bg-[#171717] border border-[#F59E0B] rounded-lg px-2 py-1 text-[16px] sm:text-xs"
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setMotionRequest({
                                mode: 'open',
                                sessionId: ms.id,
                                nonce: Date.now(),
                              });
                              setActiveMotionSessionId(ms.id);
                              setSection('motion-video');
                              setMobileMenuOpen(false);
                            }}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-left py-0.5"
                          >
                            {activeMotionJobSessionIds.includes(ms.id) ? (
                              <Loader2 className="w-4 h-4 animate-spin text-amber-500 shrink-0" />
                            ) : (
                              <Film className="w-4 h-4 text-amber-500 shrink-0" />
                            )}
                            <span className="truncate flex-1">
                              {ms.title.replace(/^(?:🎬|🎥|🎞️|\uFE0F|\s)+/g, '').trim() || ms.title}
                            </span>
                          </button>
                          <div
                            className={`items-center gap-0.5 shrink-0 transition-opacity ${
                              isMotionSelected
                                ? 'flex opacity-100'
                                : 'hidden lg:flex lg:opacity-0 lg:group-hover:opacity-100 focus-within:flex focus-within:opacity-100'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenamingMotionId(ms.id);
                                setRenameMotionDraft(ms.title);
                              }}
                              aria-label={`Rename ${ms.title}`}
                              className="p-1.5 rounded-lg text-[#F59E0B]/80 hover:text-[#F59E0B]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMotionSessions(deleteMotionSession(ms.id));
                                if (activeMotionSessionId === ms.id) {
                                  setActiveMotionSessionId(null);
                                }
                              }}
                              aria-label={`Delete ${ms.title}`}
                              className="p-1.5 rounded-lg text-[#F59E0B]/80 hover:text-red-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      </div>

      {/* Bottom Sticky Footer Bar: compact Royal-Blue Chat Pill & Circular Avatar without occluding scroll items */}
      <div className="relative shrink-0 px-4 pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-[#EBEBEB]/80 dark:border-[#242424] bg-white lg:bg-[#F9F9F9] dark:bg-[#171717]">
        <div ref={accountMenuRef} className="relative flex items-center justify-between gap-2.5">
          {/* Upward Account Popover Menu */}
          <AnimatePresence>
            {accountMenuOpen && (
              <motion.div
                key="account-popover"
                variants={popoverVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="absolute bottom-full left-0 right-0 mb-3 max-h-[min(70vh,calc(var(--app-height,100dvh)-6.5rem))] overflow-y-auto zelora-no-scrollbar scroll-smooth rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-white dark:bg-[#262626] shadow-2xl p-1.5 z-30 space-y-0.5 origin-bottom"
              >
                <div className="px-3 py-2 border-b border-[#EFEFEF] dark:border-[#343434] mb-1">
                  <p className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                    {user.name}
                  </p>
                  <p className="text-[11.5px] text-[#6B6B6B] dark:text-[#A1A1AA] truncate tabular-nums">
                    {user.quotaStatus
                      ? `${user.planName} · ${user.quotaStatus.dailyChatRemaining}/${user.quotaStatus.dailyChatLimit} chats today`
                      : user.planName}
                  </p>
                </div>
                {!isPremiumUser && (
                  <button
                    type="button"
                    onClick={() => handleSelectNav('subscription')}
                    className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-amber-600 dark:text-[#7AB3FF] hover:bg-[#EBF3FF]/70 dark:hover:bg-[#1E314F]/50 transition-colors"
                  >
                    <Sparkles className="w-4 h-4 text-[#F59E0B]" />
                    <span>Upgrade to Plus</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSelectNav('usage')}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <BarChart3 className="w-4 h-4 text-[#F59E0B]" />
                  <span>Usage &amp; Quotas</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('subscription')}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <CreditCard className="w-4 h-4 text-[#F59E0B]" />
                  <span>My Subscription</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('billing')}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <Receipt className="w-4 h-4 text-[#F59E0B]" />
                  <span>Billing History</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('settings')}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <Settings className="w-4 h-4 text-[#F59E0B]" />
                  <span>Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectNav('profile')}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  <UserIcon className="w-4 h-4 text-[#F59E0B]" />
                  <span>Profile</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleTheme();
                    setAccountMenuOpen(false);
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-[#1F1F1F] dark:text-[#ECECEC] hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                >
                  {theme === 'dark' ? (
                    <Sun className="w-4 h-4 text-[#F59E0B]" />
                  ) : (
                    <Moon className="w-4 h-4 text-[#F59E0B]" />
                  )}
                  <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'} mode</span>
                </button>
                <div className="px-1 pt-0.5">
                  <PWAInstallButton siteName={siteName} />
                </div>
                {user.role === 'admin' && onOpenAdminPortal && (
                  <>
                    <div className="my-1 border-t border-[#EBEBEB] dark:border-[#3A3A3A]" />
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setMobileMenuOpen(false);
                        onOpenAdminPortal();
                      }}
                      className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#333333] transition-colors"
                    >
                      <ShieldCheck className="w-4 h-4 text-[#F59E0B]" />
                      <span>Admin Console</span>
                    </button>
                  </>
                )}
                <div className="my-1 border-t border-[#EBEBEB] dark:border-[#3A3A3A]" />
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onLogout();
                  }}
                  className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Log out</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Left: Floating Circular User Initials Avatar (height matched 1:1 with Chat button) */}
          <button
            type="button"
            data-testid="sidebar-profile-btn"
            onClick={() => {
              if (!accountMenuOpen && document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
              }
              setAccountMenuOpen((prev) => !prev);
            }}
            aria-label={`Account menu for ${user.name}`}
            aria-expanded={accountMenuOpen}
            className="w-[44px] h-[44px] lg:w-[42px] lg:h-[42px] aspect-square rounded-full bg-white dark:bg-[#262626] border border-black/[0.06] dark:border-white/[0.1] shadow-[0_3px_12px_rgba(0,0,0,0.09)] inline-flex items-center justify-center active:scale-95 transition-transform shrink-0"
          >
            <span className="w-[34px] h-[34px] lg:w-[32px] lg:h-[32px] aspect-square shrink-0 rounded-full bg-[#10A37F] text-white text-[12px] font-semibold tracking-tight flex items-center justify-center">
              {getInitials(user.name)}
            </span>
          </button>

          {/* Right: Compact Electric Royal Blue Floating "Chat" Pill (height matched 1:1 with Profile icon) */}
          <button
            type="button"
            data-testid="sidebar-chat-cta"
            onClick={() => handleNewChat('chat')}
            aria-label="New chat"
            className={`h-[44px] lg:h-[42px] px-4 rounded-full inline-flex items-center justify-center gap-2 text-[14px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] shadow-[0_4px_14px_rgba(37,99,235,0.32)] active:scale-[0.97] transition-all shrink-0 whitespace-nowrap ${
              isFreshNewChatActive ? 'ring-2 ring-[#2563EB]/25' : ''
            }`}
          >
            <SquarePen className="w-[16px] h-[16px] stroke-[2.1] shrink-0" />
            <span>Chat</span>
          </button>
        </div>
      </div>
    </div>
  );

  // Clean unified header for secondary views (Images, Videos, Library, Explore, Plans, Settings)
  const secondaryHeader = (title: string, onNewAction?: () => void) => (
    <div className="shrink-0 h-[54px] sm:h-[56px] px-3 sm:px-5 border-b border-[#EBEBEB] dark:border-[#2E2E2E] bg-white dark:bg-[#212121] flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={openMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden w-9 h-9 rounded-full bg-white dark:bg-[#2B2B2B] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_6px_rgba(0,0,0,0.08)] inline-flex items-center justify-center text-[#F59E0B] active:scale-95 transition-all shrink-0"
        >
          <svg
            className="w-[17px] h-[17px]"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <line x1="3.5" y1="7" x2="16.5" y2="7" />
            <line x1="3.5" y1="13" x2="11.5" y2="13" />
          </svg>
        </button>
        {!sidebarOpen && (
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Expand sidebar"
            className="hidden lg:inline-flex w-9 h-9 rounded-full items-center justify-center text-[#F59E0B] hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] shrink-0"
          >
            <PanelLeft className="w-[18px] h-[18px]" />
          </button>
        )}
        <span className="font-display text-[14.5px] sm:text-[15px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white truncate">
          {title}
        </span>
      </div>
      {isGuest ? (
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="h-9 px-4 rounded-full text-[13.5px] font-medium bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] whitespace-nowrap"
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('register')}
            className="hidden sm:inline-flex h-9 px-3.5 items-center rounded-full text-[13.5px] font-medium border border-[#D9D9D9] dark:border-[#424242] text-[#0D0D0D] dark:text-white whitespace-nowrap"
          >
            Sign up for free
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (onNewAction ? onNewAction() : handleNewChat('chat'))}
          aria-label="New chat"
          title="New chat"
          className="w-9 h-9 rounded-full bg-white dark:bg-[#2B2B2B] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_6px_rgba(0,0,0,0.08)] inline-flex items-center justify-center text-[#F59E0B] hover:bg-[#F7F7F7] dark:hover:bg-[#353535] active:scale-95 transition-all shrink-0"
        >
          <SquarePen className="w-[17px] h-[17px] stroke-[1.9]" />
        </button>
      )}
    </div>
  );

  return (
    <div
      ref={workspaceRootRef}
      className="h-full w-full max-w-full pt-[env(safe-area-inset-top)] flex overflow-hidden bg-white dark:bg-[#212121] text-[#0D0D0D] dark:text-[#ECECEC]"
    >
      {/* Collapsible Desktop Sidebar with smooth GPU-accelerated slide transition */}
      <AnimatePresence initial={false}>
        {sidebarOpen && (
          <motion.aside
            key="desktop-sidebar"
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="hidden lg:block w-[232px] shrink-0 h-full will-change-transform"
          >
            {renderSidebarContent('desktop')}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Mobile Swipeable Drawer: slide right anywhere on canvas to open, slide left to close */}
      <MobileSwipeDrawer
        open={mobileMenuOpen}
        onOpenChange={setMobileMenuOpen}
        containerRef={workspaceRootRef}
      >
        {renderSidebarContent('mobile')}
      </MobileSwipeDrawer>

      {/* Main Content Area with smooth 0.3s open & close page transitions */}
      <div className="flex-1 flex flex-col min-w-0 max-w-full h-full overflow-hidden">
        {isAdmin && runtimeConfig?.maintenanceMode && (
          <div className="shrink-0 px-4 py-2 bg-amber-500/15 border-b border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Wrench className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-medium">
                Maintenance mode is active — standard users see the maintenance screen.
              </span>
            </div>
            {onOpenAdminPortal && (
              <button
                type="button"
                onClick={onOpenAdminPortal}
                className="shrink-0 underline font-semibold hover:opacity-80"
              >
                Manage in Admin Console
              </button>
            )}
          </div>
        )}

        {runtimeConfig?.announcementEnabled &&
          runtimeConfig.announcementText.trim() &&
          dismissedAnnouncement !== runtimeConfig.announcementText && (
            <div
              role="status"
              className="shrink-0 px-4 py-2 bg-amber-500/10 dark:bg-amber-500/15 border-b border-[#4F6BFF]/20 text-[#1F2A56] dark:text-[#DCE4FF] text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Megaphone className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                <span className="truncate">{runtimeConfig.announcementText}</span>
              </div>
              <button
                type="button"
                onClick={() => setDismissedAnnouncement(runtimeConfig.announcementText)}
                aria-label="Dismiss announcement"
                className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

        <main
          key={user?.id || 'guest'}
          className="relative flex-1 min-h-0 min-w-0 w-full max-w-full overflow-hidden"
        >
          {visitedPanes.chat && (
            <KeepAlivePane
              pane="chat"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              <ChatInterface
                user={user}
                firebaseUid={firebaseUid}
                siteName={siteName}
                mode={lastChatMode}
                models={models}
                modelsReady={modelsReadyForAccount === currentAccountKey}
                selectedModelId={selectedModelId}
                onSelectModel={handleSelectModel}
                conversation={activeConversation}
                messages={messages}
                onMessagesChange={setMessages}
                onConversationSynced={handleConversationSynced}
                onToggleSaveConversation={handleToggleSave}
                onOpenUpgrade={() => setSection('subscription')}
                onNewChat={() => handleNewChat(lastChatMode)}
                isPremiumUser={isPremiumUser}
                guestQuota={guestQuota}
                onGuestQuotaChange={setGuestQuota}
                onOpenAuth={onOpenAuth}
                sidebarOpen={sidebarOpen}
                onOpenSidebar={() => setSidebarOpen(true)}
                onOpenMobileMenu={openMobileMenu}
                activeProjectId={activeProjectId}
                activeProjectName={activeProject?.name ?? null}
                onNavigateSection={(target) => handleSelectNav(target)}
                voiceChatEnabled={canUseVoice}
                voiceServerAvailable={runtimeConfig?.voiceServerAvailable ?? true}
                fileUploadEnabled={canUseFiles}
                imageStudioEnabled={canUseImages}
                videoStudioEnabled={canUseVideos}
                motionVideoEnabled={isGuest || canUseMotionVideo}
                guestChatEnabled={canUseGuestChat}
                providerFamilyVisibility={runtimeConfig?.providerFamilyVisibility}
                providerFamilyBranding={runtimeConfig?.providerFamilyBranding}
                initialDraft={sharedDraft}
                onInitialDraftConsumed={() => setSharedDraft(null)}
              />
            </KeepAlivePane>
          )}

          {visitedPanes['media-studio'] && (canUseImages || canUseVideos) && (
            <KeepAlivePane
              pane="media-studio"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {secondaryHeader('Media Studio', () => {
                setMediaRequest({ mode: 'new', nonce: Date.now() });
                setActiveMediaSessionId(null);
              })}
              <div className="flex-1 min-h-0">
                <Suspense fallback={LazyViewFallback}>
                  <FlowStudio
                    activeTab={lastMediaTab}
                    onTabChange={(tab) => setSection(tab)}
                    imageEnabled={canUseImages}
                    videoEnabled={canUseVideos}
                    user={user}
                    models={models}
                    mediaRequest={mediaRequest}
                    onActiveSessionChange={setActiveMediaSessionId}
                    onCreditsUpdated={(bal, qs) =>
                      user &&
                      onUserUpdated({
                        ...user,
                        creditsBalance: bal,
                        ...(qs ? { quotaStatus: qs } : {}),
                      })
                    }
                    onOpenUpgrade={() => setSection('subscription')}
                    onOpenAuth={onOpenAuth}
                  />
                </Suspense>
              </div>
            </KeepAlivePane>
          )}

          {visitedPanes['motion-video'] && user && (
            <KeepAlivePane
              pane="motion-video"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {secondaryHeader('AI Motion Studio', () => {
                setMotionRequest({ mode: 'new', nonce: Date.now() });
                setActiveMotionSessionId(null);
              })}
              <div className="flex-1 min-h-0">
                <Suspense fallback={LazyViewFallback}>
                  <MotionVideoStudio
                    initialAllowed={canUseMotionVideo}
                    motionRequest={motionRequest}
                    onActiveSessionChange={setActiveMotionSessionId}
                    onOpenUpgrade={() => setSection('subscription')}
                    onBack={() => setSection('chat')}
                  />
                </Suspense>
              </div>
            </KeepAlivePane>
          )}

          {visitedPanes['ai-voice'] && user && (
            <KeepAlivePane
              pane="ai-voice"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {secondaryHeader('Voice Studio', () => {
                setActiveVoiceSessionId(null);
              })}
              <div className="flex-1 min-h-0">
                <Suspense fallback={LazyViewFallback}>
                  <VoiceStudio
                    activeSessionId={activeVoiceSessionId}
                    onActiveSessionChange={setActiveVoiceSessionId}
                    voiceCloningAvailable={runtimeConfig?.voiceCloningAvailable ?? false}
                  />
                </Suspense>
              </div>
            </KeepAlivePane>
          )}

          {visitedPanes.connectors && user && (
            <KeepAlivePane
              pane="connectors"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              <Suspense fallback={LazyViewFallback}>
                <ConnectorsDirectoryView
                  user={user}
                  firebaseUid={firebaseUid}
                  onBack={() => setSection('chat')}
                  onOpenUpgrade={() => setSection('subscription')}
                />
              </Suspense>
            </KeepAlivePane>
          )}

          {visitedPanes.library && user && (
            <KeepAlivePane
              pane="library"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {secondaryHeader('Library')}
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8">
                <div className="max-w-5xl mx-auto">
                  <div className="pb-5 border-b border-[#EBEBEB] dark:border-[#2E2E2E] flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h1 className="font-display text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[#0D0D0D] dark:text-white">
                        Conversation Library
                      </h1>
                      <p className="mt-1 text-[13.5px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Manage, search, and revisit your past AI conversations.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#8E8E93] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          value={librarySearch}
                          onChange={(e) => setLibrarySearch(e.target.value)}
                          placeholder="Search conversations..."
                          className="w-44 sm:w-52 pl-8 pr-3 py-1.5 rounded-full text-xs bg-[#F5F5F5] dark:bg-[#1E1E21] border border-[#E5E5E5] dark:border-[#2E2E32] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div className="flex items-center p-1 rounded-full bg-[#F4F4F4] dark:bg-[#171717]">
                        {(
                          [
                            { id: 'all', label: `All (${conversations.length})` },
                            { id: 'pinned', label: `Pinned (${pinnedConversations.length})` },
                            { id: 'saved', label: `Saved (${savedConversations.length})` },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setLibraryFilter(tab.id)}
                            className={`relative px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                              libraryFilter === tab.id
                                ? 'text-[#0D0D0D] dark:text-white'
                                : 'text-[#6B6B6B] dark:text-[#A1A1AA]'
                            }`}
                          >
                            {libraryFilter === tab.id && (
                              <motion.span
                                layoutId="library-filter-pill"
                                transition={NATIVE_SPRING}
                                className="absolute inset-0 rounded-full bg-white dark:bg-[#2F2F2F] shadow-xs"
                              />
                            )}
                            <span className="relative z-10">{tab.label}</span>
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleNewChat('chat')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 whitespace-nowrap shrink-0 transition"
                      >
                        <SquarePen className="w-3.5 h-3.5" />
                        <span>New chat</span>
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const baseList =
                      libraryFilter === 'saved'
                        ? savedConversations
                        : libraryFilter === 'pinned'
                          ? pinnedConversations
                          : conversations;
                    const q = librarySearch.trim().toLowerCase();
                    const filteredList = q
                      ? baseList.filter((c) => c.title.toLowerCase().includes(q))
                      : baseList;
                    return (
                      <div className="mt-6">
                        {filteredList.length === 0 ? (
                          <div className="rounded-3xl border border-[#EBEBEB] dark:border-[#303030] bg-[#FAFAFA] dark:bg-[#1A1A1A] p-10 text-center text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                            {q
                              ? `No conversations matching "${librarySearch.trim()}".`
                              : libraryFilter === 'saved'
                                ? 'No saved conversations yet. Click Bookmark inside any chat to save it here.'
                                : libraryFilter === 'pinned'
                                  ? 'No pinned conversations yet.'
                                  : 'No conversations found.'}
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {filteredList.map((c) => {
                              const ModeIcon =
                                c.mode === 'coding'
                                  ? Code2
                                  : c.mode === 'writing'
                                    ? PenTool
                                    : MessageCircle;
                              const badgeStyle =
                                c.mode === 'coding'
                                  ? 'bg-sky-500/12 text-sky-600 dark:text-sky-400'
                                  : c.mode === 'writing'
                                    ? 'bg-violet-500/12 text-violet-600 dark:text-violet-400'
                                    : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400';
                              return (
                                <div
                                  key={c.id}
                                  className="rounded-2xl border border-[#EBEBEB] dark:border-[#303030] bg-white dark:bg-[#1B1B1B] hover:border-[#D4D4D8] dark:hover:border-[#44444A] px-4 py-3.5 flex items-center justify-between gap-3 transition-colors"
                                >
                                  <button
                                    type="button"
                                    onClick={() => void openConversation(c.id)}
                                    className="text-left min-w-0 flex-1 flex items-start gap-3"
                                  >
                                    <span
                                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${badgeStyle}`}
                                    >
                                      <ModeIcon className="w-4 h-4" />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <p className="font-medium text-sm text-[#0D0D0D] dark:text-white truncate">
                                        {c.title}
                                      </p>
                                      <p className="mt-1 text-[11.5px] text-[#6B6B6B] dark:text-[#A1A1AA] font-mono tabular-nums truncate">
                                        {c.messageCount ?? 0}{' '}
                                        {(c.messageCount ?? 0) === 1 ? 'message' : 'messages'} ·{' '}
                                        {new Date(c.updatedAt).toLocaleDateString()}
                                      </p>
                                    </div>
                                  </button>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => void handleTogglePin(c)}
                                      aria-label={c.isPinned ? `Unpin ${c.title}` : `Pin ${c.title}`}
                                      className={`p-1.5 rounded-lg border text-xs transition-colors ${
                                        c.isPinned
                                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                          : 'border-transparent text-[#737373] hover:bg-[#F4F4F4] dark:hover:bg-[#2A2A2A] hover:text-[#0D0D0D] dark:hover:text-white'
                                      }`}
                                    >
                                      <Pin className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleSave(c)}
                                      aria-label={c.isSaved ? `Unsave ${c.title}` : `Save ${c.title}`}
                                      className={`p-1.5 rounded-lg border text-xs transition-colors ${
                                        c.isSaved
                                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                          : 'border-transparent text-[#737373] hover:bg-[#F4F4F4] dark:hover:bg-[#2A2A2A] hover:text-[#0D0D0D] dark:hover:text-white'
                                      }`}
                                    >
                                      <Bookmark className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingConvId === c.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setConfirmDeleteConv(c);
                                      }}
                                      aria-label={`Delete ${c.title}`}
                                      className="p-1.5 rounded-lg text-[#737373] hover:bg-red-500/10 hover:text-red-500 transition-colors disabled:opacity-50"
                                    >
                                      {deletingConvId === c.id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Trash2 className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            </KeepAlivePane>
          )}

          {visitedPanes.explore && (
            <KeepAlivePane
              pane="explore"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {secondaryHeader('Explore Models & Studios')}
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8">
                <div className="max-w-5xl mx-auto space-y-8">
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <h1 className="font-display text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[#0D0D0D] dark:text-white">
                        Explore {siteName} Models &amp; Studios
                      </h1>
                      <p className="mt-1 text-[13.5px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Jump directly into chat, image synthesis, video rendering, or switch frontier AI models.
                      </p>
                    </div>
                    {!isPremiumUser && (
                      <button
                        type="button"
                        onClick={() => setSection('subscription')}
                        className="px-4 py-2 rounded-full border border-[#DCDCDC] dark:border-[#3A3A3A] text-xs font-medium hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A]"
                      >
                        View Plans &amp; Pricing
                      </button>
                    )}
                  </div>

                  {/* Quick Studio Launchers */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(canUseImages || canUseVideos) && (
                      <button
                        type="button"
                        onClick={() => setSection(canUseImages ? 'images' : 'videos')}
                        className="zelora-interactive-card text-left rounded-3xl border border-[#E5E5E5] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] hover:border-emerald-500/50 hover:shadow-md p-6 flex flex-col justify-between gap-4"
                      >
                        <div>
                          <div className="flex items-center gap-3">
                            <span className="w-10 h-10 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                              <Sparkles className="w-5 h-5" />
                            </span>
                            <div>
                              <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
                                Media Studio
                              </h2>
                              <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                                Images &amp; Videos
                              </p>
                            </div>
                          </div>
                          <p className="mt-3 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
                            Generate high-res artwork, animate images into cinematic clips, and manage visuals in one unified Media Studio.
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          Enter Studio →
                        </span>
                      </button>
                    )}

                    {isMotionVideoEnabled && (
                      <button
                        type="button"
                        onClick={() => handleSelectNav('motion-video')}
                        className="zelora-interactive-card text-left rounded-3xl border border-[#E5E5E5] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] hover:border-amber-500/50 hover:shadow-md p-6 flex flex-col justify-between gap-4"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-3">
                              <span className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                                <Film className="w-5 h-5" />
                              </span>
                              <div>
                                <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
                                  AI Motion Studio
                                </h2>
                                <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                                  Scene-by-Scene MP4
                                </p>
                              </div>
                            </div>
                            {Boolean(user) && !canUseMotionVideo && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                                <Lock className="w-3.5 h-3.5 text-[#F59E0B]" />
                                <span>Pro+</span>
                              </span>
                            )}
                          </div>
                          <p className="mt-3 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
                            Generate scene-by-scene storyboards, revise scenes interactively, preview smooth HTML5 motion graphics, and export MP4.
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
                          Enter Studio →
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSelectNav('coding')}
                      className="zelora-interactive-card text-left rounded-3xl border border-[#E5E5E5] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B] hover:border-sky-500/50 hover:shadow-md p-6 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center gap-3">
                          <span className="w-10 h-10 rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                            <Code2 className="w-5 h-5" />
                          </span>
                          <div>
                            <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
                              Code Studio
                            </h2>
                            <p className="text-[11px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                              Autonomous App Builder
                            </p>
                          </div>
                        </div>
                        <p className="mt-3 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed">
                          Build full interactive React &amp; Next.js apps with Trio Agent, auto-verified localhost previews, and one-click code export.
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 dark:text-sky-400">
                        Enter Studio →
                      </span>
                    </button>
                  </div>

                  {/* Model Directory with Search, Provider Filter Pills & Official Brand Logos */}
                  {(() => {
                    const exploreFamilies = getVisibleProviderFamilies(models);
                    const q = exploreSearch.trim().toLowerCase();
                    const filteredModels = models.filter((m) => {
                      const fam = classifyModelProviderFamily(m);
                      if (exploreFamilyFilter !== 'all' && fam !== exploreFamilyFilter) {
                        return false;
                      }
                      if (
                        q &&
                        !`${m.displayName} ${m.description} ${m.providerName}`.toLowerCase().includes(q)
                      ) {
                        return false;
                      }
                      return true;
                    });

                    return (
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                          <h2 className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white">
                            Available AI Models ({filteredModels.length})
                          </h2>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-[#8E8E93] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="search"
                                value={exploreSearch}
                                onChange={(e) => setExploreSearch(e.target.value)}
                                placeholder="Search models..."
                                className="w-44 sm:w-56 pl-8 pr-3 py-1.5 rounded-full text-xs bg-[#F5F5F5] dark:bg-[#1E1E21] border border-[#E5E5E5] dark:border-[#2E2E32] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-emerald-500"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setExploreFamilyFilter('all')}
                                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                                  exploreFamilyFilter === 'all'
                                    ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                                    : 'bg-[#F4F4F4] dark:bg-[#1E1E21] text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                                }`}
                              >
                                All
                              </button>
                              {exploreFamilies.map((fam) => (
                                <button
                                  key={fam.id}
                                  type="button"
                                  onClick={() => setExploreFamilyFilter(fam.id)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                                    exploreFamilyFilter === fam.id
                                      ? 'bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D]'
                                      : 'bg-[#F4F4F4] dark:bg-[#1E1E21] text-[#6B6B6B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                                  }`}
                                >
                                  <ProviderBrandLogo family={fam.id} size="sm" />
                                  <span>{fam.shortLabel}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <motion.div
                          variants={staggerContainerVariants}
                          initial="initial"
                          animate="animate"
                          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
                        >
                          {filteredModels.map((m) => {
                            const fam = classifyModelProviderFamily(m) || 'chatgpt';
                            const tags = m.capabilities
                              .filter((c) => ['reasoning', 'coding', 'vision', 'image', 'video'].includes(c))
                              .slice(0, 3);
                            const isPlanLocked = !user
                              ? m.minPlanTier > 0 || m.accessibleOnCurrentPlan === false
                              : m.accessibleOnCurrentPlan === false;
                            const isVideoModel = m.capabilities.includes('video');
                            const isImageModel = m.capabilities.includes('image');
                            const isMediaLocked =
                              (isVideoModel && !canUseVideos) || (isImageModel && !canUseImages);
                            const isLocked = isPlanLocked || isMediaLocked;
                            return (
                              <motion.div
                                key={m.id}
                                variants={staggerItemVariants}
                                className={`zelora-interactive-card rounded-2xl border bg-white dark:bg-[#1B1B1B] p-5 flex flex-col justify-between gap-4 ${
                                  isLocked
                                    ? 'border-[#E5E5E5]/80 dark:border-[#2A2A2E] opacity-90'
                                    : 'border-[#E5E5E5] dark:border-[#323232] hover:border-[#CFCFCF] dark:hover:border-[#4A4A4A] hover:shadow-sm'
                                }`}
                              >
                                <div>
                                  <div className="flex items-start gap-3">
                                    <span className="w-9 h-9 rounded-xl bg-[#F5F5F5] dark:bg-[#242428] border border-[#E5E5E5] dark:border-[#323238] flex items-center justify-center shrink-0">
                                      <ProviderBrandLogo family={fam} size="md" logoUrl={m.logoUrl} />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <h3 className="font-display text-sm font-semibold text-[#0D0D0D] dark:text-white truncate">
                                          {m.displayName}
                                        </h3>
                                        {isLocked && (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/12 border border-amber-500/25 text-[10px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                                            <Lock className="w-2.5 h-2.5" />
                                            <span>
                                              {m.minPlanTier >= 3
                                                ? 'Studio'
                                                : m.minPlanTier === 2
                                                ? 'Pro'
                                                : m.minPlanTier === 1
                                                ? 'Starter'
                                                : 'Upgrade'}
                                            </span>
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-[11px] font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                                        {m.providerName}
                                      </span>
                                    </div>
                                  </div>
                                  {m.description && (
                                    <p className="mt-2.5 text-xs text-[#6B6B6B] dark:text-[#A1A1AA] leading-relaxed line-clamp-2">
                                      {m.description}
                                    </p>
                                  )}
                                  {tags.length > 0 && (
                                    <div className="mt-2.5 flex flex-wrap gap-1">
                                      {tags.map((t) => (
                                        <span
                                          key={t}
                                          className="px-2 py-0.5 rounded-full bg-[#F4F4F5] dark:bg-[#26262B] text-[10px] font-medium capitalize text-[#52525B] dark:text-[#A1A1AA]"
                                        >
                                          {t}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isLocked) {
                                      setSection('subscription');
                                      return;
                                    }
                                    if (isVideoModel) {
                                      setSection('videos');
                                    } else if (isImageModel) {
                                      setSection('images');
                                    } else {
                                      handleSelectModel(m.id);
                                      handleNewChat('chat');
                                    }
                                  }}
                                  className={`w-full py-2 px-3 rounded-full border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                                    isLocked
                                      ? 'border-amber-500/30 bg-amber-500/8 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
                                      : 'border-[#DCDCDC] dark:border-[#3A3A3A] text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2A]'
                                  }`}
                                >
                                  {isLocked ? (
                                    <>
                                      <Lock className="w-3.5 h-3.5 text-[#F59E0B]" />
                                      <span>
                                        {isMediaLocked ? 'Upgrade for Media Studio' : 'Upgrade Plan to Unlock'}
                                      </span>
                                    </>
                                  ) : isVideoModel ? (
                                    'Open Video Studio'
                                  ) : isImageModel ? (
                                    'Open Image Studio'
                                  ) : (
                                    'Start chat'
                                  )}
                                </button>
                              </motion.div>
                            );
                          })}
                        </motion.div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </KeepAlivePane>
          )}

          {visitedPanes.usage && user && (
            <KeepAlivePane
              pane="usage"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {secondaryHeader('Usage & Quotas')}
              <div className="flex-1 min-h-0">
                <Suspense fallback={LazyViewFallback}>
                  <UsageCreditsView user={user} onUserUpdated={onUserUpdated} />
                </Suspense>
              </div>
            </KeepAlivePane>
          )}

          {visitedPanes['billing-plans'] && (
            <KeepAlivePane
              pane="billing-plans"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {user ? (
                <>
                  {secondaryHeader(lastBillingTab === 'billing' ? 'Billing History' : 'Plans & Subscription')}
                  <motion.div
                    key={lastBillingTab}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.24, ease: PANE_TRANSITION_EASE }}
                    className="flex-1 min-h-0"
                  >
                    <Suspense fallback={LazyViewFallback}>
                      <SubscriptionBillingView
                        mode={lastBillingTab}
                        user={user}
                        onUserUpdated={onUserUpdated}
                      />
                    </Suspense>
                  </motion.div>
                </>
              ) : (() => {
                const activePromo = publicPromoCampaign ?? runtimeConfig?.promoCampaign ?? null;
                const promoLive = isPromoCampaignActive(activePromo);
                return (
                <>
                  {secondaryHeader('Plans & Pricing')}
                  <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-10">
                  <div className="max-w-5xl mx-auto">
                    <div className="text-center max-w-xl mx-auto mb-6">
                      <h1 className="font-display text-[22px] sm:text-[26px] font-semibold tracking-[-0.02em] text-[#0D0D0D] dark:text-white">
                        Simple plans for every AI workflow
                      </h1>
                      <p className="mt-2 text-[13.5px] sm:text-sm text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Access fast AI chat, writing, coding, and creative studios from one unified workspace.
                      </p>
                      <div className="mt-4 inline-flex items-center gap-1 p-1 rounded-full border border-[#E5E5E5] dark:border-[#323232] bg-[#FAFAFA] dark:bg-[#1B1B1B]">
                        <button
                          type="button"
                          onClick={() => setPublicBillingCycle('monthly')}
                          className={`px-3.5 py-1 rounded-full text-xs font-medium transition-colors ${
                            publicBillingCycle === 'monthly'
                              ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                              : 'text-[#6B6B6B] dark:text-[#A1A1AA]'
                          }`}
                        >
                          Monthly
                        </button>
                        <button
                          type="button"
                          onClick={() => setPublicBillingCycle('yearly')}
                          className={`px-3.5 py-1 rounded-full text-xs font-medium transition-colors ${
                            publicBillingCycle === 'yearly'
                              ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                              : 'text-[#6B6B6B] dark:text-[#A1A1AA]'
                          }`}
                        >
                          {(runtimeConfig?.yearlyDiscountBadgePercent ?? 20) > 0
                            ? `Yearly (${runtimeConfig?.yearlyDiscountBadgePercent ?? 20}% Off)`
                            : 'Yearly'}
                        </button>
                      </div>
                    </div>

                    {promoLive && activePromo && (
                      <div className="mb-6 rounded-2xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-mono font-semibold shrink-0">
                            <Tag className="w-3 h-3" />
                            {activePromo.badgeText || `${activePromo.discountPercent}% OFF`}
                          </span>
                          <span className="text-xs font-medium text-emerald-950 dark:text-emerald-100 truncate">
                            {activePromo.title}
                          </span>
                        </div>
                        {activePromo.endsAt && (
                          <span className="text-[11px] font-mono text-emerald-800 dark:text-emerald-300 shrink-0">
                            Ends {new Date(activePromo.endsAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    )}

                    {(() => {
                      const guestStudentPlans = publicPlans.filter((p) => p.tierLevel <= 2);
                      const guestProPlans = publicPlans.filter((p) => p.tierLevel >= 3);
                      const splitPublic = guestStudentPlans.length > 0 && guestProPlans.length > 0;

                      const renderPublicCard = (plan: SubscriptionPlanRecord) => {
                        const pricing = calculatePlanEffectivePricing(plan, activePromo);
                        const effectiveCycleUsd =
                          publicBillingCycle === 'yearly'
                            ? pricing.yearlyEffectiveUsd
                            : pricing.monthlyEffectiveUsd;
                        const activeDiscountPct =
                          publicBillingCycle === 'yearly'
                            ? pricing.yearlyDiscountPercent
                            : pricing.monthlyDiscountPercent;
                        const effectiveMonthlyEquivalent =
                          publicBillingCycle === 'yearly'
                            ? pricing.yearlyEffectiveUsd / 12
                            : pricing.monthlyEffectiveUsd;
                        const bdtTotal =
                          effectiveCycleUsd > 0
                            ? calculateManualBdtAmount(effectiveCycleUsd, publicBdtRate)
                            : 0;
                        const bdtMonthly =
                          effectiveMonthlyEquivalent > 0
                            ? calculateManualBdtAmount(effectiveMonthlyEquivalent, publicBdtRate)
                            : 0;
                        const isPopular =
                          plan.slug === 'student-pro' || plan.slug === 'pro' || plan.tierLevel === 2;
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

                        return (
                          <motion.div
                            key={plan.id}
                            variants={staggerItemVariants}
                            className={`zelora-interactive-card rounded-2xl border p-6 flex flex-col justify-between ${
                              isPopular
                                ? 'border-[#4F6BFF] bg-amber-500/[0.03] dark:bg-amber-500/[0.08] ring-1 ring-[#4F6BFF]/25 shadow-md'
                                : 'border-[#E5E5E5] dark:border-[#323232] bg-white dark:bg-[#212121] hover:shadow-sm'
                            }`}
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-500 dark:text-[#8BA1FF]">
                                    {categoryLabel}
                                  </p>
                                  <h2 className="mt-0.5 font-display text-lg font-bold text-[#0D0D0D] dark:text-white">
                                    {plan.name}
                                  </h2>
                                </div>
                                {activeDiscountPct > 0 && pricing.badgeText && (
                                  <span className="text-[10.5px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                                    {pricing.badgeText}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                                {plan.targetAudience}
                              </p>
                              <div className="mt-4 pt-4 border-t border-[#EFEFEF] dark:border-[#2F2F2F]">
                                {effectiveCycleUsd <= 0 ? (
                                  <div className="flex items-baseline gap-1.5">
                                    <span className="font-display text-3xl font-bold tabular-nums text-[#0D0D0D] dark:text-white">
                                      ৳0
                                    </span>
                                    <span className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                                      Free forever
                                    </span>
                                  </div>
                                ) : (
                                  <>
                                    <div className="flex items-baseline gap-1.5 flex-wrap">
                                      <span className="font-display text-3xl font-bold tabular-nums text-[#0D0D0D] dark:text-white">
                                        ৳
                                        {(publicBillingCycle === 'yearly'
                                          ? bdtMonthly
                                          : bdtTotal
                                        ).toLocaleString()}
                                      </span>
                                      <span className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                                        /mo
                                      </span>
                                    </div>
                                    <p className="mt-0.5 text-[11px] font-mono text-[#6B6B6B] dark:text-[#A1A1AA] tabular-nums">
                                      ${formatUsdPrice(effectiveMonthlyEquivalent)} USD/mo
                                      {publicBillingCycle === 'yearly' &&
                                        ` · ৳${bdtTotal.toLocaleString()}/yr`}
                                    </p>
                                  </>
                                )}
                              </div>
                              {(() => {
                                const q = parsePlanQuotaLimits(
                                  plan.quotaLimits,
                                  plan.slug,
                                  plan.tierLevel
                                );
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
                                const hasVideo = q.monthlyVideos > 0 || plan.tierLevel >= 2;
                                return (
                                  <p className="mt-2.5 text-xs font-mono tabular-nums text-[#5C5C5C] dark:text-[#B4B4B4]">
                                    {isNoDailyWeeklyCard
                                      ? 'No daily/weekly limit'
                                      : `${formatCompactTokenCount(dailyCreditCap)}/day · ${formatCompactTokenCount(weeklyCreditCap)}/wk`}{' '}
                                    · {formatCompactTokenCount(plan.monthlyCredits)}/mo credits ·{' '}
                                    {hasVideo ? 'Chat, Code, Image & Video' : 'Chat, Code & Image'}
                                  </p>
                                );
                              })()}
                              <ul className="mt-4 space-y-2.5 text-xs text-[#3D3D3D] dark:text-[#D4D4D8]">
                                {plan.features.map((feat, i) => (
                                  <li key={i} className="flex items-start gap-2">
                                    <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" />
                                    <span>{feat}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                onOpenAuth(
                                  'register',
                                  `Sign in or create an account to purchase ${plan.name}.`
                                )
                              }
                              className={`mt-6 w-full min-h-[44px] py-2.5 px-4 rounded-xl text-xs font-semibold transition-colors ${
                                isPopular
                                  ? 'bg-amber-500 text-white hover:bg-[#3E58E8]'
                                  : plan.monthlyPriceUsd === 0
                                    ? 'border border-[#D9D9D9] dark:border-[#424242] text-[#0D0D0D] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F]'
                                    : 'bg-[#0D0D0D] text-white hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-slate-200'
                              }`}
                            >
                              {plan.monthlyPriceUsd === 0
                                ? 'Start for Free'
                                : `Purchase ${plan.name} · ৳${bdtTotal.toLocaleString()}`}
                            </button>
                          </motion.div>
                        );
                      };

                      if (!splitPublic) {
                        return (
                          <motion.div
                            variants={staggerContainerVariants}
                            initial="initial"
                            animate="animate"
                            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
                          >
                            {publicPlans.map(renderPublicCard)}
                          </motion.div>
                        );
                      }

                      return (
                        <div className="space-y-8">
                          <motion.div
                            variants={staggerContainerVariants}
                            initial="initial"
                            animate="animate"
                            className="grid grid-cols-1 md:grid-cols-3 gap-5"
                          >
                            {guestStudentPlans.map(renderPublicCard)}
                          </motion.div>
                          <div className="space-y-3">
                            <p className="text-xs font-semibold uppercase tracking-wide text-[#6B6B6B] dark:text-[#A1A1AA]">
                              Business &amp; Agency Plans · Full 3-AI Trio Agent
                            </p>
                            <motion.div
                              variants={staggerContainerVariants}
                              initial="initial"
                              animate="animate"
                              className="grid grid-cols-1 md:grid-cols-2 gap-5"
                            >
                              {guestProPlans.map(renderPublicCard)}
                            </motion.div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
                </>
                );
              })()}
            </KeepAlivePane>
          )}

          {visitedPanes['settings-profile'] && (
            <KeepAlivePane
              pane="settings-profile"
              activePane={activePane}
              shouldAnimateInitial={hasSwitchedPane}
            >
              {user ? (
                <>
                  {secondaryHeader(lastSettingsTab === 'profile' ? 'Profile' : 'Settings')}
                  <motion.div
                    key={lastSettingsTab}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.24, ease: PANE_TRANSITION_EASE }}
                    className="flex-1 min-h-0"
                  >
                    <Suspense fallback={LazyViewFallback}>
                      <SettingsProfileView
                        tab={lastSettingsTab}
                        user={user}
                        models={models}
                        theme={theme}
                        themePreference={themePreference}
                        onToggleTheme={onToggleTheme}
                        onChangeThemePreference={onChangeThemePreference}
                        onUserUpdated={onUserUpdated}
                        onAccountDeleted={onLogout}
                        onOpenLegal={onOpenLegal}
                      />
                    </Suspense>
                  </motion.div>
                </>
              ) : (
                <>
                  {secondaryHeader('Settings')}
                  <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-10">
                  <div className="max-w-xl mx-auto space-y-6">
                    <div>
                      <h1 className="font-display text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[#0D0D0D] dark:text-white">
                        Workspace Settings
                      </h1>
                      <p className="mt-1 text-[13.5px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                        Customize your appearance or log in to manage your account and preferences.
                      </p>
                    </div>

                    <div className="rounded-2xl border border-[#EBEBEB] dark:border-[#323232] p-5 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                          Appearance
                        </p>
                        <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA]">
                          {themePreference === 'system'
                            ? `Auto (System · ${theme === 'dark' ? 'Dark' : 'Light'})`
                            : `Manual (${theme === 'dark' ? 'Dark' : 'Light'})`}
                        </p>
                      </div>
                      {onChangeThemePreference ? (
                        <div
                          role="group"
                          aria-label="Theme preference"
                          className="inline-flex items-center p-1 rounded-full border border-[#D9D9D9] dark:border-[#3A3A3A] bg-[#F5F5F5] dark:bg-[#2A2A2A]"
                        >
                          {(['system', 'light', 'dark'] as const).map((mode) => {
                            const active = themePreference === mode;
                            const label =
                              mode === 'system' ? 'Auto' : mode === 'light' ? 'Light' : 'Dark';
                            return (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => onChangeThemePreference(mode)}
                                className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                                  active
                                    ? 'bg-white dark:bg-[#171717] text-[#0D0D0D] dark:text-white shadow-xs'
                                    : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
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
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#D9D9D9] dark:border-[#424242] text-xs font-medium hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors"
                        >
                          {theme === 'dark' ? (
                            <>
                              <Sun className="w-4 h-4" />
                              <span>Switch to Light</span>
                            </>
                          ) : (
                            <>
                              <Moon className="w-4 h-4" />
                              <span>Switch to Dark</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="rounded-2xl border border-[#EBEBEB] dark:border-[#323232] p-5 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                          Guest Trial Allowance
                        </p>
                        <p className="text-xs text-[#6B6B6B] dark:text-[#A1A1AA] tabular-nums">
                          {guestQuota.remaining} of {guestQuota.limit} free guest chats remaining.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenAuth('register')}
                        className="px-4 py-2 rounded-full text-xs font-semibold bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]"
                      >
                        Sign up for free
                      </button>
                    </div>

                    {onOpenLegal && (
                      <div className="rounded-2xl border border-[#EBEBEB] dark:border-[#323232] p-5 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                          Policies &amp; Legal
                        </p>
                        <div className="flex items-center gap-4 text-xs font-medium">
                          <button
                            type="button"
                            onClick={() => onOpenLegal('privacy')}
                            className="text-[#0D0D0D] dark:text-white hover:underline"
                          >
                            Privacy Policy
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenLegal('terms')}
                            className="text-[#0D0D0D] dark:text-white hover:underline"
                          >
                            Terms of Service
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenLegal('refund')}
                            className="text-[#0D0D0D] dark:text-white hover:underline"
                          >
                            Refund Policy
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  </div>
                </>
              )}
            </KeepAlivePane>
          )}
        </main>
      </div>

      {/* Chat History Delete Confirmation Modal */}
      <AnimatePresence>
        {confirmDeleteConv && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!deletingConvId) setConfirmDeleteConv(null);
            }}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-chat-dialog-title"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl border border-[#E5E5E5] dark:border-[#2E2E32] bg-white dark:bg-[#1B1B1E] p-5 shadow-xl space-y-4"
            >
              <div className="space-y-1.5">
                <h2
                  id="delete-chat-dialog-title"
                  className="font-display text-base font-semibold text-[#0D0D0D] dark:text-white"
                >
                  Delete chat?
                </h2>
                <p className="text-xs leading-relaxed text-[#5C5C5C] dark:text-[#A1A1AA]">
                  This will permanently delete{' '}
                  <span className="font-medium text-[#0D0D0D] dark:text-white break-words">
                    &ldquo;{confirmDeleteConv.title}&rdquo;
                  </span>{' '}
                  from your chat history. This action cannot be undone.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(deletingConvId)}
                  onClick={() => setConfirmDeleteConv(null)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E5E5E5] dark:border-[#343438] text-xs font-medium text-[#0D0D0D] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#27272B] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-delete-chat-btn"
                  disabled={Boolean(deletingConvId)}
                  onClick={async () => {
                    const targetId = confirmDeleteConv.id;
                    setConfirmDeleteConv(null);
                    await handleDeleteConversation(targetId);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Delete</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
