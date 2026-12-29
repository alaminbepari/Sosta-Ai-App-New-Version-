import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  canvasSplitVariants,
  composerActionVariants,
  pageRouteVariants,
  popoverVariants,
  staggerContainerVariants,
  staggerItemVariants,
} from '../lib/motionConfig';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  AudioLines,
  BookOpen,
  Bookmark,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Film,
  FolderArchive,
  Globe,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Mic,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Plus,
  Sparkles,
  Square,
  SquarePen,
  X,
} from 'lucide-react';
import { isChatCapableModel, isGuestEligibleModel, isSafeHttpUrl } from '../../shared/billingLogic';
import { detectUnifiedChatIntent } from '../../shared/unifiedChatIntent';
import {
  loadSavedThinkingPreference,
  saveThinkingPreference,
  THINKING_LEVEL_OPTIONS,
  type UserThinkingPreference,
} from '../../shared/smartReasoning';
import { CreatingImageCard } from './CreatingImageCard';
import type {
  AgentStageEvent,
  AgentStepEvent,
  CodingAgentMode,
  LiveBrowserFrame,
} from '../../shared/agentPipeline';
import type {
  AIModelRecord,
  AttachmentPayload,
  ChatMessage,
  Conversation,
  GeneratedMediaItem,
  GroundingSource,
  McpWorkspaceStatus,
  UserProfile,
  UserSkillRecord,
  WorkspaceMode,
} from '../../shared/types';
import { MAX_ACTIVE_SKILLS_PER_CHAT } from '../../shared/skillParser';
import { api, authFetch, streamChatRequest, streamGuestChatRequest } from '../lib/api';
import {
  detectSpeechLocale,
  splitSpeechSentences,
  stripMarkdownForSpeech,
} from '../lib/voiceUtils';
import { ChatFileArtifactCard } from './ChatFileArtifactCard';
import {
  extractArtifactsFromMessage,
  extractCodingProgressFiles,
  stripCodeBlocksForCodingChat,
} from '../lib/artifactParser';
import { parseClarifyResponse } from '../../shared/clarifyProtocol';
import { CodingProgressCard } from './CodingProgressCard';
import { AgentTimelineCard } from './AgentTimelineCard';
import {
  triggerProjectZipDownload,
  triggerSingleFileDownload,
} from '../lib/artifactExportUtils';
import {
  computeAutoScrollStateAfterScroll,
  computeScrollTopOnContainerResize,
  isNearBottomScroll,
  shouldAutoScrollOnStreamUpdate,
  shouldSmoothAnimateResize,
} from '../lib/viewportUtils';
import {
  AI_PROVIDER_FAMILIES,
  classifyModelProviderFamily,
  DEFAULT_PROVIDER_FAMILY,
  filterModelsByProviderFamily,
  getProviderFamilyMeta,
  getVisibleProviderFamilies,
  resolveDefaultModelForFamily,
  resolveEconomicalModelForFamily,
  type AIProviderFamilyId,
  type ProviderFamilyBrandingMap,
  type ProviderFamilyVisibilityMap,
} from '../lib/providerFamilyUtils';
import { lazyWithRetry } from '../lib/lazyWithRetry';
import { SmoothStreamBuffer } from '../lib/smoothStreamBuffer';
import { ChatMessageRow } from './ChatMessageRow';
import { InlineDictationBar } from './InlineDictationBar';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ModelSelectorDropdown } from './ModelSelectorDropdown';
import { McpToolsPopover } from './McpToolsPopover';
import {
  notifyTaskCompletedWhenAway,
  notifyUser,
  requestNotificationPermission,
} from './NotificationCenter';
import { SkillsManagerModal } from './SkillsManagerModal';
import { CodingAgentModeDropdown } from './CodingAgentModeDropdown';
import { ProviderBrandLogo } from './ProviderBrandLogo';
import { ProviderSelectorDropdown } from './ProviderSelectorDropdown';
import { ThinkingStatusIndicator } from './ThinkingStatusIndicator';
import { loadUserMcpSelection, saveUserMcpSelection } from '../lib/mcpPreferences';
import {
  broadcastSkillsUpdated,
  loadUserActiveSkillIds,
  saveUserActiveSkillIds,
} from '../lib/skillPreferences';
import {
  deleteFirestoreSkill,
  subscribeFirestoreSkills,
  upsertFirestoreSkill,
} from '../lib/firestoreSync';
import type { UserQuotaStatus } from '../../shared/quotaPolicy';

const CodingArtifactCanvas = lazyWithRetry(() =>
  import('./CodingArtifactCanvas').then((m) => ({ default: m.CodingArtifactCanvas }))
);
const WritingDocumentCanvas = lazyWithRetry(() =>
  import('./WritingDocumentCanvas').then((m) => ({ default: m.WritingDocumentCanvas }))
);
const PromptLibraryModal = lazyWithRetry(() =>
  import('./PromptLibraryModal').then((m) => ({ default: m.PromptLibraryModal }))
);
const MyAssistantsModal = lazyWithRetry(() =>
  import('./MyAssistantsModal').then((m) => ({ default: m.MyAssistantsModal }))
);
const LiveBrowserPane = lazyWithRetry(() =>
  import('./LiveBrowserPane').then((m) => ({ default: m.LiveBrowserPane }))
);
const VoiceChatOverlay = lazyWithRetry(() =>
  import('./VoiceChatOverlay').then((m) => ({ default: m.VoiceChatOverlay }))
);

export interface GuestQuotaState {
  used: number;
  remaining: number;
  limit: number;
  allowed: boolean;
}

interface ChatInterfaceProps {
  user: UserProfile | null;
  firebaseUid?: string | null;
  siteName: string;
  mode: WorkspaceMode;
  models: AIModelRecord[];
  modelsReady?: boolean;
  selectedModelId: string;
  onSelectModel: (modelId: string, options?: { persist?: boolean }) => void;
  conversation: Conversation | null;
  messages: ChatMessage[];
  onMessagesChange: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onConversationSynced: (
    conversationId: string,
    newCreditsBalance?: number,
    quotaStatus?: UserQuotaStatus,
    usageSummary?: {
      usageLogId?: string;
      providerSlug?: string;
      estimatedCostUsd?: number;
      latencyMs?: number;
      mode?: WorkspaceMode;
    }
  ) => void;
  onToggleSaveConversation: (conversation: Conversation) => void;
  onOpenUpgrade: () => void;
  onNewChat?: () => void;
  isPremiumUser?: boolean;
  guestQuota: GuestQuotaState;
  onGuestQuotaChange: (quota: GuestQuotaState) => void;
  onOpenAuth: (mode?: 'login' | 'register', reason?: string) => void;
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  onOpenMobileMenu: () => void;
  activeProjectId?: string | null;
  activeProjectName?: string | null;
  onNavigateSection?: (
    target:
      | 'chat'
      | 'writing'
      | 'coding'
      | 'file'
      | 'images'
      | 'videos'
      | 'motion-video'
      | 'connectors'
  ) => void;
  voiceChatEnabled?: boolean;
  voiceServerAvailable?: boolean;
  fileUploadEnabled?: boolean;
  imageStudioEnabled?: boolean;
  videoStudioEnabled?: boolean;
  motionVideoEnabled?: boolean;
  guestChatEnabled?: boolean;
  providerFamilyVisibility?: ProviderFamilyVisibilityMap;
  providerFamilyBranding?: ProviderFamilyBrandingMap;
  initialDraft?: string | null;
  onInitialDraftConsumed?: () => void;
}

const MODE_HEADINGS: Record<WorkspaceMode, { heading: string; placeholder: string }> = {
  chat: {
    heading: 'What can I help with?',
    placeholder: 'Ask SostaAI',
  },
  writing: {
    heading: 'What would you like to write?',
    placeholder: 'Write or refine...',
  },
  coding: {
    heading: 'What are we building today?',
    placeholder: 'Describe an app, UI, or component to build in Canvas...',
  },
  file: {
    heading: 'Upload a file to analyze',
    placeholder: 'Ask about your file...',
  },
};

const QUICK_STARTERS: Record<WorkspaceMode, Array<{ label: string; prompt: string }>> = {
  chat: [
    {
      label: 'Landing Page বানাও',
      prompt: 'Build a modern, responsive SaaS landing page in React + Tailwind with a hero section, features grid, pricing cards, and dark mode.',
    },
    {
      label: 'Motion Reel বানাও',
      prompt: 'Create a 10s high-contrast vertical motion reel explaining how AI saves 10 hours a week for students and freelancers.',
    },
    {
      label: 'CV / Cover Letter লেখো',
      prompt: 'Write a clean, ATS-friendly software developer CV and tailored cover letter with measurable impact bullet points.',
    },
    {
      label: 'Facebook Ad Copy',
      prompt: 'একটি ই-কমার্স প্রোডাক্টের জন্য হাই-কনভার্টিং Facebook Ad কপি লিখে দাও (হুক, বেনিফিট, ও কল-টু-অ্যাকশন সহ)।',
    },
  ],
  writing: [
    { label: 'Product launch post', prompt: 'Write an engaging LinkedIn announcement for launching a new AI workspace.' },
    { label: 'Polish my draft', prompt: 'Rewrite the following paragraph to be clearer, sharper, and more persuasive:' },
    { label: 'Executive memo', prompt: 'Draft a 1-page executive summary proposing a migration to cloud infrastructure.' },
  ],
  coding: [
    { label: 'Next.js SaaS Page', prompt: 'Build an interactive Next.js TSX landing page using Tailwind CSS and lucide-react icons with a hero, monthly/yearly pricing toggle, and FAQ accordion.' },
    { label: 'React Analytics App', prompt: 'Create a sleek React TSX financial analytics dashboard with interactive filter tabs, KPI cards, and a Recharts revenue chart.' },
    { label: 'HTML Landing Page', prompt: 'Build a modern, interactive SaaS landing page in a single self-contained HTML file with Tailwind CSS, pricing toggle, and smooth animations.' },
    { label: 'React Pomodoro Timer', prompt: 'Build a clean React TSX Pomodoro timer and task manager with start/pause/reset controls, session progress ring, and lucide-react icons.' },
  ],
  file: [
    { label: 'Key takeaways', prompt: 'Summarize the key takeaways and action items from the attached document.' },
    { label: 'Extract structured data', prompt: 'Extract all dates, amounts, and key terms from this file into a clean table.' },
    { label: 'Find risks & gaps', prompt: 'Review this document and highlight any ambiguities, risks, or missing details.' },
  ],
};

export function ChatInterface({
  user,
  firebaseUid = null,
  siteName,
  mode,
  models,
  modelsReady = true,
  selectedModelId,
  onSelectModel,
  conversation,
  messages,
  onMessagesChange,
  onConversationSynced,
  onToggleSaveConversation,
  onOpenUpgrade,
  onNewChat,
  isPremiumUser = false,
  guestQuota,
  onGuestQuotaChange,
  onOpenAuth,
  sidebarOpen,
  onOpenSidebar,
  onOpenMobileMenu,
  activeProjectId = null,
  activeProjectName = null,
  onNavigateSection,
  voiceChatEnabled = true,
  voiceServerAvailable = true,
  fileUploadEnabled = true,
  imageStudioEnabled = true,
  videoStudioEnabled = true,
  motionVideoEnabled = true,
  guestChatEnabled = true,
  providerFamilyVisibility,
  providerFamilyBranding,
  initialDraft = null,
  onInitialDraftConsumed,
}: ChatInterfaceProps) {
  const isGuest = !user;
  const chatModels = useMemo(() => models.filter((m) => isChatCapableModel(m)), [models]);
  const activeModel = useMemo(
    () =>
      chatModels.find((m) => m.id === selectedModelId) ||
      chatModels.find((m) => m.id === 'mdl-or-gpt6-luna') ||
      chatModels[0] ||
      null,
    [chatModels, selectedModelId]
  );

  const [selectedProviderFamily, setSelectedProviderFamily] = useState<AIProviderFamilyId>(() => {
    if (activeModel) {
      return classifyModelProviderFamily(activeModel) || DEFAULT_PROVIDER_FAMILY;
    }
    return DEFAULT_PROVIDER_FAMILY;
  });
  const [isAutoModelMode, setIsAutoModelMode] = useState(true);
  const lastSyncedModelIdRef = useRef<string | null>(null);

  const visibleProviderFamilies =
    chatModels.length === 0
      ? AI_PROVIDER_FAMILIES
      : getVisibleProviderFamilies(chatModels, providerFamilyVisibility, providerFamilyBranding);
  const firstVisibleFamilyId = visibleProviderFamilies[0]?.id || null;
  const isSelectedFamilyVisible = visibleProviderFamilies.some(
    (f) => f.id === selectedProviderFamily
  );

  const activeModelId = activeModel?.id || null;
  const detectedActiveFamily = activeModel ? classifyModelProviderFamily(activeModel) : null;
  const familyMismatchPending = Boolean(
    modelsReady &&
      lastSyncedModelIdRef.current === null &&
      detectedActiveFamily &&
      detectedActiveFamily !== selectedProviderFamily
  );
  const familyVisibilityRedirectPending = Boolean(
    modelsReady &&
      chatModels.length > 0 &&
      firstVisibleFamilyId &&
      !isSelectedFamilyVisible
  );
  const isProviderDropdownLoading =
    !modelsReady || familyMismatchPending || familyVisibilityRedirectPending;

  useEffect(() => {
    if (!modelsReady || !activeModelId) return;
    if (lastSyncedModelIdRef.current === activeModelId) return;
    lastSyncedModelIdRef.current = activeModelId;
    if (detectedActiveFamily) {
      setSelectedProviderFamily((prev) =>
        prev === detectedActiveFamily ? prev : detectedActiveFamily
      );
    }
  }, [modelsReady, activeModelId, detectedActiveFamily]);

  useEffect(() => {
    if (!modelsReady || chatModels.length === 0 || !firstVisibleFamilyId || isSelectedFamilyVisible) {
      return;
    }
    if (familyMismatchPending) return;
    setSelectedProviderFamily(firstVisibleFamilyId);
    const fallbackModel = resolveDefaultModelForFamily(chatModels, firstVisibleFamilyId);
    if (fallbackModel && fallbackModel.id !== activeModelId) {
      lastSyncedModelIdRef.current = fallbackModel.id;
      onSelectModel(fallbackModel.id, { persist: false });
    }
  }, [
    modelsReady,
    chatModels,
    firstVisibleFamilyId,
    isSelectedFamilyVisible,
    familyMismatchPending,
    activeModelId,
    onSelectModel,
  ]);

  const familyModels = filterModelsByProviderFamily(chatModels, selectedProviderFamily);
  const activeFamilyMeta = getProviderFamilyMeta(selectedProviderFamily, providerFamilyBranding);
  const modelCountsByFamily = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const fam of visibleProviderFamilies) {
      counts[fam.id] = filterModelsByProviderFamily(chatModels, fam.id).length;
    }
    return counts;
  }, [chatModels, visibleProviderFamilies]);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);
  const [extractingFiles, setExtractingFiles] = useState(false);

  const hasImageAttachment = attachments.some((a) => a.kind === 'image');
  const autoResolvedModel = useMemo(
    () =>
      resolveEconomicalModelForFamily(chatModels, selectedProviderFamily, {
        isGuest,
        requireVision: hasImageAttachment,
      }),
    [chatModels, selectedProviderFamily, isGuest, hasImageAttachment]
  );
  const autoResolvedModelId = autoResolvedModel?.id || null;

  useEffect(() => {
    if (!modelsReady || !isAutoModelMode || !autoResolvedModelId) return;
    if (familyMismatchPending) return;
    if (autoResolvedModelId !== activeModelId) {
      lastSyncedModelIdRef.current = autoResolvedModelId;
      onSelectModel(autoResolvedModelId, { persist: false });
    }
  }, [
    modelsReady,
    isAutoModelMode,
    autoResolvedModelId,
    familyMismatchPending,
    activeModelId,
    onSelectModel,
  ]);

  // If a user is logged out (guest), never allow a paid model to remain active; snap back to Auto
  useEffect(() => {
    if (!modelsReady || !isGuest || !activeModel) return;
    if (!isGuestEligibleModel(activeModel) || activeModel.accessibleOnCurrentPlan === false) {
      setIsAutoModelMode(true);
      const guestFallback =
        (autoResolvedModel && isGuestEligibleModel(autoResolvedModel) ? autoResolvedModel : null) ||
        chatModels.find((m) => isGuestEligibleModel(m)) ||
        null;
      if (guestFallback && guestFallback.id !== activeModelId) {
        lastSyncedModelIdRef.current = guestFallback.id;
        onSelectModel(guestFallback.id, { persist: false });
      }
    }
  }, [modelsReady, isGuest, activeModel, activeModelId, autoResolvedModel, chatModels, onSelectModel]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [thinkingContext, setThinkingContext] = useState<{
    prompt: string;
    hasAttachments: boolean;
    isRegenerating: boolean;
  }>({ prompt: '', hasAttachments: false, isRegenerating: false });
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  // ChatGPT-style multi-option attach popover & Voice Chat states
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const [voiceChatOpen, setVoiceChatOpen] = useState(false);
  const [latestVoiceReply, setLatestVoiceReply] = useState<{ id: number; text: string } | null>(
    null
  );
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  // Mode-specific controls
  const [codingAgentMode, setCodingAgentMode] = useState<CodingAgentMode>('single');
  const [reasoningEffort, setReasoningEffort] = useState<UserThinkingPreference>(() =>
    loadSavedThinkingPreference()
  );
  const [thinkingMenuOpen, setThinkingMenuOpen] = useState(false);
  const [agentStages, setAgentStages] = useState<AgentStageEvent[]>([]);
  const [agentSteps, setAgentSteps] = useState<AgentStepEvent[]>([]);
  const streamStartedAtRef = useRef<number>(Date.now());
  const [streamingMedia, setStreamingMedia] = useState<GeneratedMediaItem[]>([]);
  const [streamingReasoning, setStreamingReasoning] = useState('');
  const [streamingReasoningOpen, setStreamingReasoningOpen] = useState(true);
  const [streamingGrounding, setStreamingGrounding] = useState<GroundingSource[]>([]);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [liveBrowserFrames, setLiveBrowserFrames] = useState<LiveBrowserFrame[]>([]);
  const [liveBrowserIndex, setLiveBrowserIndex] = useState(0);
  const [liveBrowserOpen, setLiveBrowserOpen] = useState(false);
  const [canvasExpanded, setCanvasExpanded] = useState(false);
  const [canvasWidthPct, setCanvasWidthPct] = useState(58);
  const [isResizingCanvas, setIsResizingCanvas] = useState(false);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [requestedCodeFocus, setRequestedCodeFocus] = useState<{
    artifactId: string;
    filePath?: string;
    nonce: number;
  } | null>(null);
  const [cardMenuArtifactId, setCardMenuArtifactId] = useState<string | null>(null);
  const [cardCopiedArtifactId, setCardCopiedArtifactId] = useState<string | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  // MCP (Model Context Protocol) Connectors state (OFF by default on Free plan; Web + Context7 ON for paid plans)
  const effectiveMcpPlanSlug = user?.role === 'admin' ? 'admin' : user?.planSlug;
  const [mcpStatus, setMcpStatus] = useState<McpWorkspaceStatus | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>(() =>
    !isGuest && user?.id ? loadUserMcpSelection(user.id, effectiveMcpPlanSlug) : []
  );

  const mcpUserId = !isGuest && user?.id ? user.id : null;

  const refreshMcpServers = useCallback(async () => {
    if (isGuest) {
      setMcpStatus(null);
      return;
    }
    setMcpLoading(true);
    try {
      const data = await api.getMcpServers();
      setMcpStatus(data);
      if (data.enabled && data.planAllowed) {
        const validIds = new Set(data.servers.filter((s) => s.enabled).map((s) => s.id));
        setSelectedMcpIds((prev) => {
          const cleaned = prev.filter((id) => validIds.has(id));
          if (cleaned.length !== prev.length && mcpUserId) {
            saveUserMcpSelection(mcpUserId, cleaned, false);
          }
          return cleaned;
        });
      } else {
        setSelectedMcpIds([]);
      }
    } catch {
      // Non-fatal: keep UI responsive even if MCP fetch fails transiently
    } finally {
      setMcpLoading(false);
    }
  }, [isGuest, mcpUserId]);

  useEffect(() => {
    if (isGuest || !mcpUserId) {
      setSelectedMcpIds([]);
      setMcpStatus(null);
      return;
    }
    setSelectedMcpIds(loadUserMcpSelection(mcpUserId, effectiveMcpPlanSlug));
    refreshMcpServers();
  }, [isGuest, mcpUserId, effectiveMcpPlanSlug, refreshMcpServers]);

  const handleToggleMcpServer = useCallback(
    (serverId: string) => {
      setSelectedMcpIds((prev) => {
        const next = prev.includes(serverId)
          ? prev.filter((id) => id !== serverId)
          : [...prev, serverId];
        if (mcpUserId) {
          saveUserMcpSelection(mcpUserId, next, false);
        }
        return next;
      });
    },
    [mcpUserId]
  );

  useEffect(() => {
    if (isGuest) return;
    const handleMcpExternalUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ selectedIds?: string[] }>).detail;
      if (detail && Array.isArray(detail.selectedIds)) {
        setSelectedMcpIds(detail.selectedIds.filter((v): v is string => typeof v === 'string'));
      }
      void refreshMcpServers();
    };
    window.addEventListener('sostaai:mcp-updated', handleMcpExternalUpdate);
    return () => window.removeEventListener('sostaai:mcp-updated', handleMcpExternalUpdate);
  }, [isGuest, refreshMcpServers]);

  // Custom Skills (GPT / Gemini / Claude compatible)
  const [userSkills, setUserSkills] = useState<UserSkillRecord[]>([]);
  const userSkillsRef = useRef<UserSkillRecord[]>([]);
  userSkillsRef.current = userSkills;
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>(() =>
    !isGuest && user?.id ? loadUserActiveSkillIds(user.id) : []
  );
  const [skillsModalOpen, setSkillsModalOpen] = useState(false);
  const [skillsModalMode, setSkillsModalMode] = useState<'create' | 'import' | 'edit'>('create');
  const [editingSkill, setEditingSkill] = useState<UserSkillRecord | null>(null);

  const refreshSkills = useCallback(async () => {
    if (isGuest || !mcpUserId) {
      setUserSkills([]);
      return;
    }
    setSkillsLoading(true);
    try {
      const data = await api.getSkills();
      setUserSkills(data.skills);
      const validIds = new Set(data.skills.filter((s) => s.isEnabled).map((s) => s.id));
      setSelectedSkillIds((prev) => {
        const cleaned = prev.filter((id) => validIds.has(id));
        if (cleaned.length !== prev.length) {
          saveUserActiveSkillIds(mcpUserId, cleaned, false);
        }
        return cleaned;
      });
    } catch {
      // Non-fatal: keep composer usable even if skills fetch fails transiently
    } finally {
      setSkillsLoading(false);
    }
  }, [isGuest, mcpUserId]);

  useEffect(() => {
    if (isGuest || !mcpUserId) {
      setSelectedSkillIds([]);
      setUserSkills([]);
      return;
    }
    setSelectedSkillIds(loadUserActiveSkillIds(mcpUserId));
    void refreshSkills();
  }, [isGuest, mcpUserId, refreshSkills]);

  useEffect(() => {
    if (isGuest) return;
    const handleSkillsExternalUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ selectedSkillIds?: string[] }>).detail;
      if (detail && Array.isArray(detail.selectedSkillIds)) {
        setSelectedSkillIds(
          detail.selectedSkillIds.filter((v): v is string => typeof v === 'string')
        );
      }
      void refreshSkills();
    };
    window.addEventListener('sostaai:skills-updated', handleSkillsExternalUpdate);
    return () => window.removeEventListener('sostaai:skills-updated', handleSkillsExternalUpdate);
  }, [isGuest, refreshSkills]);

  useEffect(() => {
    if (isGuest || !mcpUserId || !firebaseUid) return;
    const unsub = subscribeFirestoreSkills(firebaseUid, (cloudSkills) => {
      if (cloudSkills.length === 0) return;
      const localMap = new Map(userSkillsRef.current.map((s) => [s.id, s]));
      const needsSqlSync = cloudSkills.some((cs) => {
        const local = localMap.get(cs.id);
        return !local || cs.updatedAt > local.updatedAt;
      });
      if (!needsSqlSync) return;
      void api
        .syncSkillsFromCloud(cloudSkills)
        .then((res) => {
          setUserSkills(res.skills);
        })
        .catch(() => {});
    });
    return () => unsub();
  }, [isGuest, mcpUserId, firebaseUid]);

  const handleToggleSkill = useCallback(
    (skillId: string) => {
      if (!mcpUserId) return;
      setSelectedSkillIds((prev) => {
        let next: string[];
        if (prev.includes(skillId)) {
          next = prev.filter((id) => id !== skillId);
        } else {
          if (prev.length >= MAX_ACTIVE_SKILLS_PER_CHAT) return prev;
          next = [...prev, skillId];
        }
        saveUserActiveSkillIds(mcpUserId, next);
        return next;
      });
    },
    [mcpUserId]
  );

  const handleSkillSaved = useCallback(
    (saved: UserSkillRecord, options?: { autoEnable?: boolean }) => {
      setUserSkills((prev) => {
        const exists = prev.some((s) => s.id === saved.id);
        return exists
          ? prev.map((s) => (s.id === saved.id ? saved : s))
          : [saved, ...prev];
      });
      let broadcasted = false;
      if (options?.autoEnable && mcpUserId && saved.isEnabled) {
        setSelectedSkillIds((prev) => {
          if (prev.includes(saved.id) || prev.length >= MAX_ACTIVE_SKILLS_PER_CHAT) return prev;
          const next = [...prev, saved.id];
          saveUserActiveSkillIds(mcpUserId, next, true);
          broadcasted = true;
          return next;
        });
      }
      if (!broadcasted) {
        broadcastSkillsUpdated();
      }
      if (firebaseUid) {
        void upsertFirestoreSkill(firebaseUid, saved).catch(() => {});
      }
    },
    [mcpUserId, firebaseUid]
  );

  const handleDeleteSkill = useCallback(
    async (skill: UserSkillRecord) => {
      await api.deleteSkill(skill.id);
      setUserSkills((prev) => prev.filter((s) => s.id !== skill.id));
      if (mcpUserId) {
        setSelectedSkillIds((prev) => {
          const next = prev.filter((id) => id !== skill.id);
          saveUserActiveSkillIds(mcpUserId, next, true);
          return next;
        });
      } else {
        broadcastSkillsUpdated();
      }
      if (firebaseUid) {
        void deleteFirestoreSkill(firebaseUid, skill.id).catch(() => {});
      }
    },
    [mcpUserId, firebaseUid]
  );

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const thinkingMenuRef = useRef<HTMLDivElement | null>(null);
  const voiceChatOpenRef = useRef(false);
  const voiceReplyCounterRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesContentRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isNearBottomRef = useRef(true);
  const isProgrammaticScrollRef = useRef(false);
  const lastKnownScrollTopRef = useRef(0);
  const scrollAnimRafRef = useRef<number | null>(null);
  const programmaticResetRafRef = useRef<number | null>(null);
  const prevMsgCountRef = useRef(messages.length);
  const streamPendingTextRef = useRef<string | null>(null);
  const streamRafRef = useRef<number | null>(null);
  const smoothStreamRef = useRef(new SmoothStreamBuffer());

  const [branchState, setBranchState] = useState<{
    versions: ChatMessage[];
    activeIdx: number;
  } | null>(null);
  const [writingCanvas, setWritingCanvas] = useState<{ title: string; content: string } | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [promptLibraryOpen, setPromptLibraryOpen] = useState(false);
  const [assistantsModalOpen, setAssistantsModalOpen] = useState(false);
  const [activeAssistant, setActiveAssistant] = useState<{
    id: string;
    name: string;
    description: string;
    systemPrompt: string;
    icon: string;
    modelId: string | null;
  } | null>(null);

  const readAloudAudioRef = useRef<HTMLAudioElement | null>(null);
  const readAloudCacheRef = useRef<Map<string, string>>(new Map());
  const readAloudSessionRef = useRef(0);

  const stopReadAloud = useCallback(() => {
    readAloudSessionRef.current += 1;
    if (readAloudAudioRef.current) {
      readAloudAudioRef.current.onended = null;
      readAloudAudioRef.current.onerror = null;
      readAloudAudioRef.current.pause();
      readAloudAudioRef.current.removeAttribute('src');
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopReadAloud();
    };
  }, [stopReadAloud]);

  const handleReadAloud = useCallback(
    async (msg: ChatMessage) => {
      const wasSpeakingSame = speakingMsgId === msg.id;
      stopReadAloud();
      if (wasSpeakingSame) return;

      const plain =
        stripMarkdownForSpeech(msg.content) ||
        msg.content
          .replace(/```[\s\S]*?```/g, ' Code block. ')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/[#*_~>\[\]()]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      if (!plain) return;

      const session = readAloudSessionRef.current;
      setSpeakingMsgId(msg.id);

      // Unlock audio playback synchronously inside user click gesture before any async fetch
      const audio = readAloudAudioRef.current ?? new Audio();
      readAloudAudioRef.current = audio;
      audio.muted = false;
      audio.volume = 1;
      audio.src =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      void audio.play().catch(() => {});

      const playAudioUrl = (audioUrl: string): Promise<void> =>
        new Promise((resolve, reject) => {
          if (readAloudSessionRef.current !== session) {
            resolve();
            return;
          }
          audio.onended = () => {
            if (readAloudSessionRef.current === session) {
              setSpeakingMsgId(null);
            }
            resolve();
          };
          audio.onerror = () => {
            reject(new Error('Audio playback error'));
          };
          audio.src = audioUrl;
          audio.currentTime = 0;
          audio.play().catch(reject);
        });

      const speakBrowserFallback = (): boolean => {
        if (
          readAloudSessionRef.current !== session ||
          typeof window === 'undefined' ||
          !('speechSynthesis' in window)
        ) {
          if (readAloudSessionRef.current === session) setSpeakingMsgId(null);
          return false;
        }
        const synth = window.speechSynthesis;
        const targetLocale = detectSpeechLocale(plain, 'en-US');
        const voices = synth.getVoices();
        const matchedVoice =
          voices.find((v) => v.lang.toLowerCase() === targetLocale.toLowerCase()) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(targetLocale.slice(0, 2))) ||
          null;
        if (!matchedVoice && targetLocale.startsWith('bn')) {
          setSpeakingMsgId(null);
          return false;
        }
        const chunks = splitSpeechSentences(plain.slice(0, 3500), 180);
        if (chunks.length === 0) {
          setSpeakingMsgId(null);
          return false;
        }
        const speakIdx = (idx: number) => {
          if (readAloudSessionRef.current !== session) return;
          if (idx >= chunks.length) {
            setSpeakingMsgId(null);
            return;
          }
          const utter = new SpeechSynthesisUtterance(chunks[idx]);
          utter.lang = targetLocale;
          if (matchedVoice) utter.voice = matchedVoice;
          utter.rate = 1.0;
          utter.onend = () => speakIdx(idx + 1);
          utter.onerror = () => speakIdx(idx + 1);
          synth.speak(utter);
        };
        speakIdx(0);
        return true;
      };

      try {
        let audioDataUrl = readAloudCacheRef.current.get(msg.id);
        if (!audioDataUrl) {
          const res = await api.generateMotionSceneTts({
            text: plain.slice(0, 1200),
            emotion: 'auto',
          });
          if (readAloudSessionRef.current !== session) return;
          audioDataUrl = res.audioDataUrl;
          if (audioDataUrl) {
            readAloudCacheRef.current.set(msg.id, audioDataUrl);
          }
        }
        if (audioDataUrl) {
          await playAudioUrl(audioDataUrl);
          return;
        }
      } catch (err) {
        const usedBrowser = speakBrowserFallback();
        if (!usedBrowser && readAloudSessionRef.current === session) {
          setSpeakingMsgId(null);
          notifyUser({
            type: 'warning',
            title: 'Voice Playback',
            message:
              err instanceof Error
                ? err.message
                : 'Unable to play voiceover right now. Please try again.',
          });
        }
        return;
      }

      if (!speakBrowserFallback() && readAloudSessionRef.current === session) {
        setSpeakingMsgId(null);
      }
    },
    [speakingMsgId, stopReadAloud]
  );

  const handleShareConversation = useCallback(async () => {
    if (!conversation?.id) return;
    try {
      const res = await authFetch(`/api/conversations/${encodeURIComponent(conversation.id)}/share`, {
        method: 'POST',
        credentials: 'include',
      });
      const d = (await res.json()) as { shareUrl?: string };
      if (res.ok && d.shareUrl) {
        const fullUrl = `${window.location.origin}${d.shareUrl}`;
        await navigator.clipboard.writeText(fullUrl).catch(() => {});
        setShareCopied(true);
        notifyUser({
          title: 'Share link copied',
          message: 'Anyone with the link can view this conversation.',
          type: 'success',
        });
        setTimeout(() => setShareCopied(false), 2200);
      }
    } catch {
      // Non-fatal
    }
  }, [conversation?.id]);

  const slashCommands = useMemo(
    () => [
      { cmd: '/research', label: 'Deep Research', prefix: 'Do deep research on: ' },
      { cmd: '/python', label: 'Run Python Sandbox', prefix: 'Calculate using Python: ' },
      { cmd: '/compare', label: 'Compare Models', prefix: 'Compare models on: ' },
      { cmd: '/summarize', label: 'Summarize', prefix: 'Summarize clearly in bullet points: ' },
      { cmd: '/bangla', label: 'Bangla Translate', prefix: 'Translate and explain in natural Bengali: ' },
      { cmd: '/fix', label: 'Debug & Fix Code', prefix: 'Review, debug, and fix this code: ' },
    ],
    []
  );
  const matchingSlashCommands = useMemo(() => {
    const trimmed = input.trim();
    if (!trimmed.startsWith('/') || trimmed.includes(' ') || trimmed.includes('\n')) return [];
    const q = trimmed.toLowerCase();
    return slashCommands.filter((c) => c.cmd.startsWith(q));
  }, [input, slashCommands]);

  const cancelStreamTextFlush = useCallback(() => {
    if (streamRafRef.current !== null) {
      cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = null;
    }
    streamPendingTextRef.current = null;
    smoothStreamRef.current.reset();
  }, []);

  const scheduleStreamTextFlush = useCallback((nextText: string) => {
    streamPendingTextRef.current = nextText;
    const buf = smoothStreamRef.current;
    const currentTarget = buf.getFullTarget();
    if (!nextText.startsWith(currentTarget)) {
      buf.reset();
      buf.push(nextText);
    } else if (nextText.length > currentTarget.length) {
      buf.push(nextText.slice(currentTarget.length));
    }

    if (streamRafRef.current !== null) return;
    const tick = () => {
      const nextDisplay = buf.step();
      setStreamingText(nextDisplay);
      if (buf.hasPending()) {
        streamRafRef.current = requestAnimationFrame(tick);
      } else {
        streamRafRef.current = null;
      }
    };
    streamRafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && isStreaming) {
        abortRef.current?.abort();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        onNewChat?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStreaming, onNewChat]);

  useEffect(() => () => cancelStreamTextFlush(), [cancelStreamTextFlush]);

  // Apply shared text/URL received via Android TWA Web Share Target
  useEffect(() => {
    if (!initialDraft) return;
    setInput((prev) => (prev.trim() ? `${prev}\n\n${initialDraft}` : initialDraft));
    onInitialDraftConsumed?.();
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, [initialDraft, onInitialDraftConsumed]);

  const cancelActiveScrollAnimation = useCallback(() => {
    if (scrollAnimRafRef.current !== null) {
      cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = null;
    }
    if (programmaticResetRafRef.current !== null) {
      cancelAnimationFrame(programmaticResetRafRef.current);
      programmaticResetRafRef.current = null;
    }
    isProgrammaticScrollRef.current = false;
  }, []);

  const scrollToBottom = useCallback(
    (behavior: 'auto' | 'smooth' = 'auto') => {
      const el = scrollContainerRef.current;
      if (!el) return;

      isNearBottomRef.current = true;
      setShowScrollToBottom(false);

      const getMaxScrollTop = () => Math.max(0, el.scrollHeight - el.clientHeight);
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      cancelActiveScrollAnimation();

      if (behavior === 'auto' || prefersReducedMotion) {
        isProgrammaticScrollRef.current = true;
        const target = getMaxScrollTop();
        el.scrollTop = target;
        lastKnownScrollTopRef.current = el.scrollTop;
        programmaticResetRafRef.current = requestAnimationFrame(() => {
          programmaticResetRafRef.current = null;
          if (scrollContainerRef.current && isNearBottomRef.current) {
            const settledTarget = Math.max(
              0,
              scrollContainerRef.current.scrollHeight - scrollContainerRef.current.clientHeight
            );
            if (Math.abs(settledTarget - scrollContainerRef.current.scrollTop) > 1) {
              scrollContainerRef.current.scrollTop = settledTarget;
              lastKnownScrollTopRef.current = scrollContainerRef.current.scrollTop;
            }
          }
          isProgrammaticScrollRef.current = false;
        });
        return;
      }

      const startScrollTop = el.scrollTop;
      const initialTarget = getMaxScrollTop();
      if (Math.abs(initialTarget - startScrollTop) < 4) {
        isProgrammaticScrollRef.current = true;
        el.scrollTop = initialTarget;
        lastKnownScrollTopRef.current = el.scrollTop;
        programmaticResetRafRef.current = requestAnimationFrame(() => {
          programmaticResetRafRef.current = null;
          isProgrammaticScrollRef.current = false;
        });
        return;
      }

      isProgrammaticScrollRef.current = true;
      const startTime = performance.now();
      const durationMs = 220;

      const step = (now: number) => {
        const container = scrollContainerRef.current;
        if (!container) {
          scrollAnimRafRef.current = null;
          isProgrammaticScrollRef.current = false;
          return;
        }
        const liveTarget = Math.max(0, container.scrollHeight - container.clientHeight);
        const progress = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        container.scrollTop = startScrollTop + (liveTarget - startScrollTop) * eased;
        lastKnownScrollTopRef.current = container.scrollTop;

        if (progress < 1) {
          scrollAnimRafRef.current = requestAnimationFrame(step);
        } else {
          scrollAnimRafRef.current = null;
          container.scrollTop = liveTarget;
          lastKnownScrollTopRef.current = container.scrollTop;
          programmaticResetRafRef.current = requestAnimationFrame(() => {
            programmaticResetRafRef.current = null;
            isProgrammaticScrollRef.current = false;
          });
        }
      };

      scrollAnimRafRef.current = requestAnimationFrame(step);
    },
    [cancelActiveScrollAnimation]
  );

  const activeConvIdRef = useRef<string | null>(conversation?.id ?? null);
  const streamingTargetConvIdRef = useRef<string | null | undefined>(undefined);
  activeConvIdRef.current = conversation?.id ?? null;

  // Abort any in-flight stream from a different conversation when switching chats
  useEffect(() => {
    const nextConvId = conversation?.id ?? null;
    if (
      abortRef.current &&
      streamingTargetConvIdRef.current !== undefined &&
      streamingTargetConvIdRef.current !== nextConvId
    ) {
      abortRef.current.abort();
      abortRef.current = null;
      streamingTargetConvIdRef.current = undefined;
      cancelStreamTextFlush();
      setIsStreaming(false);
      setStreamingText('');
      setStreamingReasoning('');
      setStreamingMedia([]);
      setStreamingGrounding([]);
      setAgentSteps([]);
    }
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    requestAnimationFrame(() => {
      scrollToBottom('auto');
    });
  }, [conversation?.id, scrollToBottom, cancelStreamTextFlush]);

  // Abort active stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      streamingTargetConvIdRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const prevCount = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    const lastMsg = messages[messages.length - 1];
    const isNewUserMessage = messages.length > prevCount && lastMsg?.role === 'user';

    if (
      shouldAutoScrollOnStreamUpdate({
        wasNearBottom: isNearBottomRef.current,
        isNewUserMessage,
      })
    ) {
      if (isNewUserMessage) {
        scrollToBottom('smooth');
      } else {
        scrollToBottom('auto');
      }
    }
  }, [messages.length, streamingText, isStreaming, messages, scrollToBottom]);

  // Keep latest chat messages cleanly anchored above the mobile keyboard when viewport
  // shrinks AND smoothly aligned above the composer when content grows or keyboard dismisses.
  const hasMessagesView = messages.length > 0 || isStreaming;
  useEffect(() => {
    if (!hasMessagesView) {
      setShowScrollToBottom(false);
      isNearBottomRef.current = true;
      lastKnownScrollTopRef.current = 0;
      return;
    }
    const el = scrollContainerRef.current;
    if (!el) return;

    let prevClientHeight = el.clientHeight;
    lastKnownScrollTopRef.current = el.scrollTop;
    isNearBottomRef.current = isNearBottomScroll(el.scrollTop, el.clientHeight, el.scrollHeight, 80);
    let resizeRafId: number | null = null;

    const updateScrollButtonState = () => {
      if (isProgrammaticScrollRef.current || isNearBottomRef.current) {
        setShowScrollToBottom(false);
        return;
      }
      const hasOverflow = el.scrollHeight - el.clientHeight > 64;
      const nearBottom = isNearBottomScroll(el.scrollTop, el.clientHeight, el.scrollHeight, 80);
      setShowScrollToBottom(hasOverflow && !nearBottom);
    };

    const animateResizeScrollTo = (targetScrollTop: number, durationMs = 230) => {
      cancelActiveScrollAnimation();
      const startScrollTop = el.scrollTop;
      const distance = targetScrollTop - startScrollTop;
      if (Math.abs(distance) < 2) {
        el.scrollTop = targetScrollTop;
        lastKnownScrollTopRef.current = el.scrollTop;
        updateScrollButtonState();
        return;
      }

      isProgrammaticScrollRef.current = true;
      const startTime = performance.now();

      const step = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - progress, 3);
        const liveTarget = isNearBottomRef.current
          ? Math.max(0, el.scrollHeight - el.clientHeight)
          : targetScrollTop;
        el.scrollTop = startScrollTop + (liveTarget - startScrollTop) * eased;
        lastKnownScrollTopRef.current = el.scrollTop;

        if (progress < 1) {
          scrollAnimRafRef.current = requestAnimationFrame(step);
        } else {
          scrollAnimRafRef.current = null;
          el.scrollTop = liveTarget;
          lastKnownScrollTopRef.current = el.scrollTop;
          programmaticResetRafRef.current = requestAnimationFrame(() => {
            programmaticResetRafRef.current = null;
            isProgrammaticScrollRef.current = false;
            updateScrollButtonState();
          });
        }
      };

      scrollAnimRafRef.current = requestAnimationFrame(step);
    };

    const syncScrollForContainerResize = () => {
      const nextClientHeight = el.clientHeight;
      const nextScrollHeight = el.scrollHeight;
      if (nextClientHeight <= 0) return;

      if (nextClientHeight !== prevClientHeight) {
        const deltaHeight = prevClientHeight - nextClientHeight;
        const nextScrollTop = computeScrollTopOnContainerResize({
          prevScrollTop: lastKnownScrollTopRef.current,
          prevClientHeight,
          nextClientHeight,
          nextScrollHeight,
          wasNearBottom: isNearBottomRef.current,
        });

        prevClientHeight = nextClientHeight;
        const currentScrollTop = el.scrollTop;
        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

        if (
          shouldSmoothAnimateResize({
            deltaHeight,
            scrollDiff: nextScrollTop - currentScrollTop,
            prefersReducedMotion,
          })
        ) {
          animateResizeScrollTo(nextScrollTop, 230);
        } else {
          cancelActiveScrollAnimation();
          isProgrammaticScrollRef.current = true;
          el.scrollTop = nextScrollTop;
          lastKnownScrollTopRef.current = el.scrollTop;
          programmaticResetRafRef.current = requestAnimationFrame(() => {
            programmaticResetRafRef.current = null;
            isProgrammaticScrollRef.current = false;
            updateScrollButtonState();
          });
        }
      } else if (isNearBottomRef.current && scrollAnimRafRef.current === null) {
        // Content grew inside the message list while pinned to bottom — keep flush above composer
        const target = Math.max(0, nextScrollHeight - nextClientHeight);
        if (Math.abs(target - el.scrollTop) > 1) {
          isProgrammaticScrollRef.current = true;
          el.scrollTop = target;
          lastKnownScrollTopRef.current = el.scrollTop;
          if (programmaticResetRafRef.current !== null) {
            cancelAnimationFrame(programmaticResetRafRef.current);
          }
          programmaticResetRafRef.current = requestAnimationFrame(() => {
            programmaticResetRafRef.current = null;
            isProgrammaticScrollRef.current = false;
          });
        }
        setShowScrollToBottom(false);
      } else {
        updateScrollButtonState();
      }
    };

    const handleScroll = () => {
      // If the container height changed before ResizeObserver ran (Android Chrome),
      // handle the resize first using the true pre-clamp lastKnownScrollTop.
      if (el.clientHeight !== prevClientHeight) {
        syncScrollForContainerResize();
        return;
      }
      if (isProgrammaticScrollRef.current) {
        lastKnownScrollTopRef.current = el.scrollTop;
        return;
      }
      const nextPinned = computeAutoScrollStateAfterScroll({
        scrollTop: el.scrollTop,
        prevScrollTop: lastKnownScrollTopRef.current,
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        isProgrammaticScroll: false,
        wasAutoScrollPinned: isNearBottomRef.current,
        thresholdPx: 80,
      });
      lastKnownScrollTopRef.current = el.scrollTop;
      isNearBottomRef.current = nextPinned;
      updateScrollButtonState();
    };

    const handleUserScrollInterrupt = () => {
      if (scrollAnimRafRef.current !== null) {
        cancelActiveScrollAnimation();
      }
    };

    const handleViewportResize = () => {
      syncScrollForContainerResize();
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        syncScrollForContainerResize();
      });
    };

    updateScrollButtonState();
    el.addEventListener('scroll', handleScroll, { passive: true });
    el.addEventListener('touchstart', handleUserScrollInterrupt, { passive: true });
    el.addEventListener('wheel', handleUserScrollInterrupt, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncScrollForContainerResize);
      observer.observe(el);
      if (messagesContentRef.current) {
        observer.observe(messagesContentRef.current);
      }
    }
    const vv = window.visualViewport;
    vv?.addEventListener('resize', handleViewportResize);

    return () => {
      cancelActiveScrollAnimation();
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      el.removeEventListener('scroll', handleScroll);
      el.removeEventListener('touchstart', handleUserScrollInterrupt);
      el.removeEventListener('wheel', handleUserScrollInterrupt);
      observer?.disconnect();
      vv?.removeEventListener('resize', handleViewportResize);
    };
  }, [hasMessagesView, cancelActiveScrollAnimation]);

  // Auto-resize composer textarea cleanly from exact single-row 40px up to 160px
  // without allowing long placeholder text to inflate the empty composer on mobile.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!input) {
      el.style.height = '40px';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.max(40, Math.min(el.scrollHeight, 160))}px`;
  }, [input, mode]);

  // Clear stale error messages when switching between guest and authenticated user
  useEffect(() => {
    setError(null);
  }, [user?.id]);

  // Keep ref in sync for async streaming callbacks
  useEffect(() => {
    voiceChatOpenRef.current = voiceChatOpen;
  }, [voiceChatOpen]);

  // Close attach & thinking popovers on outside click or Escape
  useEffect(() => {
    if (!attachMenuOpen && !thinkingMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (attachMenuOpen && attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
      if (thinkingMenuOpen && thinkingMenuRef.current && !thinkingMenuRef.current.contains(e.target as Node)) {
        setThinkingMenuOpen(false);
      }
    };
    const handleEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAttachMenuOpen(false);
        setThinkingMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [attachMenuOpen, thinkingMenuOpen]);

  const notifyVoiceReply = (rawText: string) => {
    if (!voiceChatOpenRef.current) return;
    voiceReplyCounterRef.current += 1;
    setLatestVoiceReply({ id: voiceReplyCounterRef.current, text: rawText });
  };

  const getModeOptions = (): Record<string, string> | undefined => undefined;

  const handleModelChange = (nextModelId: string) => {
    const nextModel = chatModels.find((m) => m.id === nextModelId);
    if (isGuest && nextModel && (!isGuestEligibleModel(nextModel) || nextModel.accessibleOnCurrentPlan === false)) {
      onOpenAuth(
        'login',
        `Log in or upgrade your plan to unlock ${nextModel.displayName}. Guest trial includes Auto & Free models.`
      );
      return;
    }
    setIsAutoModelMode(false);
    lastSyncedModelIdRef.current = nextModelId;
    if (nextModel) {
      const detectedFamily = classifyModelProviderFamily(nextModel);
      if (detectedFamily) {
        setSelectedProviderFamily(detectedFamily);
      }
    }
    onSelectModel(nextModelId);
  };

  const handleSelectAutoModel = () => {
    setIsAutoModelMode(true);
    const economicalModel = resolveEconomicalModelForFamily(chatModels, selectedProviderFamily, {
      isGuest,
      requireVision: hasImageAttachment,
    });
    if (economicalModel) {
      lastSyncedModelIdRef.current = economicalModel.id;
      if (economicalModel.id !== activeModel?.id) {
        onSelectModel(economicalModel.id);
      }
    }
  };

  const handleProviderFamilyChange = (nextFamily: AIProviderFamilyId) => {
    setSelectedProviderFamily(nextFamily);
    setIsAutoModelMode(true);
    const nextModel = resolveEconomicalModelForFamily(chatModels, nextFamily, {
      isGuest,
      requireVision: hasImageAttachment,
    });
    if (nextModel) {
      lastSyncedModelIdRef.current = nextModel.id;
      if (nextModel.id !== activeModel?.id) {
        onSelectModel(nextModel.id);
      }
    }
  };

  const triggerFilePicker = (kind: 'all' | 'image') => {
    setAttachMenuOpen(false);
    if (isGuest) {
      onOpenAuth('login', 'Log in or sign up for free to upload files and images.');
      return;
    }
    if (kind === 'image') {
      imageInputRef.current?.click();
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleStartDictation = () => {
    if (isStreaming) return;
    setAttachMenuOpen(false);
    setError(null);
    setIsDictating(true);
  };

  const handleDictationTranscribed = (transcript: string) => {
    setIsDictating(false);
    const cleaned = typeof transcript === 'string' ? transcript.trim() : '';
    if (!cleaned) return;
    setInput((prev) => {
      const base = typeof prev === 'string' ? prev.trim() : '';
      return base ? `${base} ${cleaned}` : cleaned;
    });
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 40);
  };

  const handleOpenVoiceChat = () => {
    setAttachMenuOpen(false);
    setIsDictating(false);
    setError(null);
    if (isGuest) {
      if (!guestChatEnabled) {
        onOpenAuth(
          'login',
          `Guest trial chats are currently paused. Log in or sign up for free to talk with ${siteName}.`
        );
        return;
      }
      if (!guestQuota.allowed || guestQuota.remaining <= 0) {
        onOpenAuth(
          'register',
          `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to continue with Live Voice.`
        );
        return;
      }
    }
    setVoiceChatOpen(true);
    voiceChatOpenRef.current = true;
  };

  const handleCloseVoiceChat = () => {
    voiceChatOpenRef.current = false;
    setVoiceChatOpen(false);
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const raw = String(reader.result || '');
        resolve(raw.includes(',') ? raw.split(',')[1] : raw);
      };
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}.`));
      reader.readAsDataURL(file);
    });

  const processSelectedFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    setExtractingFiles(true);

    const parsedList: AttachmentPayload[] = [];
    const errors: string[] = [];

    try {
      for (const file of files.slice(0, 5 - attachments.length)) {
        const lowerName = file.name.toLowerCase();
        const isImage = file.type.startsWith('image/');
        const isAudio =
          file.type.startsWith('audio/') ||
          /\.(mp3|wav|m4a|ogg|webm|aac|flac)$/i.test(lowerName);
        const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
        const isDocx =
          file.type ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          lowerName.endsWith('.docx');

        try {
          if (isImage) {
            const base64 = await readFileAsBase64(file);
            parsedList.push({
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: file.type || 'image/png',
              sizeBytes: file.size,
              kind: 'image',
              dataBase64: base64,
            });
          } else if (isAudio) {
            const base64 = await readFileAsBase64(file);
            const resolvedAudioMime =
              file.type ||
              (lowerName.endsWith('.wav')
                ? 'audio/wav'
                : lowerName.endsWith('.ogg')
                  ? 'audio/ogg'
                  : lowerName.endsWith('.m4a')
                    ? 'audio/mp4'
                    : lowerName.endsWith('.webm')
                      ? 'audio/webm'
                      : lowerName.endsWith('.flac')
                        ? 'audio/flac'
                        : 'audio/mpeg');
            parsedList.push({
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: resolvedAudioMime,
              sizeBytes: file.size,
              kind: 'audio',
              dataBase64: base64,
            });
          } else if (isPdf) {
            const base64 = await readFileAsBase64(file);
            let extractedText = '';
            let pageCount: number | null = null;
            try {
              const extracted = await api.extractFileText({
                fileName: file.name,
                mimeType: 'application/pdf',
                dataBase64: base64,
              });
              extractedText = extracted.text || '';
              pageCount = extracted.pageCount ?? null;
            } catch {
              // Keep native base64 PDF payload even if text layer extraction fails (e.g. scanned PDF)
            }
            parsedList.push({
              id: crypto.randomUUID(),
              name: pageCount ? `${file.name} (${pageCount}p)` : file.name,
              mimeType: 'application/pdf',
              sizeBytes: file.size,
              kind: 'pdf',
              dataBase64: base64,
              ...(extractedText ? { textContent: extractedText } : {}),
            });
          } else if (isDocx) {
            const base64 = await readFileAsBase64(file);
            const resolvedMime =
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
            const extracted = await api.extractFileText({
              fileName: file.name,
              mimeType: resolvedMime,
              dataBase64: base64,
            });
            parsedList.push({
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: resolvedMime,
              sizeBytes: file.size,
              kind: 'text',
              textContent: extracted.text,
            });
          } else {
            const text = await file.text();
            parsedList.push({
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: file.type || 'text/plain',
              sizeBytes: file.size,
              kind: 'text',
              textContent: text.slice(0, 45000),
            });
          }
        } catch (fileErr) {
          errors.push(
            fileErr instanceof Error
              ? `${file.name}: ${fileErr.message}`
              : `Could not read ${file.name}.`
          );
        }
      }

      if (parsedList.length > 0) {
        setAttachments((prev) => [...prev, ...parsedList]);
      }
      if (errors.length > 0) {
        setError(errors.join(' '));
      }
    } finally {
      setExtractingFiles(false);
    }
  };

  const handleFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await processSelectedFiles(files);
  };

  const handleComposerPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0 && !isStreaming) {
      e.preventDefault();
      void processSelectedFiles(pastedFiles);
    }
  };

  const handleComposerDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (isStreaming) return;
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      if (!isDraggingFiles) setIsDraggingFiles(true);
    }
  };

  const handleComposerDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingFiles(false);
    }
  };

  const handleComposerDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (isStreaming) return;
    const dropped = Array.from(e.dataTransfer?.files ?? []);
    if (dropped.length > 0) {
      void processSelectedFiles(dropped);
    }
  };

  const executeGuestStream = async (opts: {
    content: string;
    regenerate?: boolean;
    isVoiceMode?: boolean;
  }) => {
    if (isStreaming) return;
    setError(null);

    if (!guestQuota.allowed || guestQuota.remaining <= 0) {
      onOpenAuth(
        'register',
        `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to keep chatting with ${siteName}.`
      );
      return;
    }

    if (
      !isAutoModelMode &&
      activeModel &&
      (!isGuestEligibleModel(activeModel) || activeModel.accessibleOnCurrentPlan === false)
    ) {
      onOpenAuth(
        'login',
        `Log in or upgrade your plan to unlock ${activeModel.displayName}. Guest trial includes Auto & Free models.`
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    cancelStreamTextFlush();
    setThinkingContext({
      prompt: opts.content,
      hasAttachments: false,
      isRegenerating: Boolean(opts.regenerate),
    });
    streamStartedAtRef.current = Date.now();
    setThinkingMenuOpen(false);
    setIsStreaming(true);
    setStreamingText('');
    setAgentStages([]);
    setAgentSteps([]);
    setStreamingMedia([]);
    setStreamingReasoning('');
    setStreamingReasoningOpen(true);
    setStreamingGrounding([]);

    const historySnapshot = (
      opts.regenerate && messages.length > 0 && messages[messages.length - 1].role === 'assistant'
        ? messages.slice(0, -1)
        : messages
    )
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

    if (opts.regenerate) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg && lastMsg.role === 'assistant') {
        setBranchState((prev) => {
          const existing = prev?.versions ?? [lastMsg];
          const deduped = existing.some((v) => v.id === lastMsg.id)
            ? existing
            : [...existing, lastMsg];
          return { versions: deduped, activeIdx: deduped.length - 1 };
        });
      }
      onMessagesChange((prev) => {
        const lastIdx = prev.length - 1;
        if (lastIdx >= 0 && prev[lastIdx].role === 'assistant') {
          return prev.slice(0, lastIdx);
        }
        return prev;
      });
    } else {
      setBranchState(null);
      onMessagesChange((prev) => [
        ...prev,
        {
          id: 'guest-user-' + Date.now(),
          conversationId: 'guest',
          role: 'user',
          content:
            activeAssistant && !opts.regenerate
              ? `[Custom Assistant: ${activeAssistant.name} — ${activeAssistant.systemPrompt}]\n\n${opts.content}`
              : opts.content,
          modelId: activeModel?.id || 'mdl-or-gpt6-luna',
          attachments: [],
          inputTokens: 0,
          outputTokens: 0,
          creditsCharged: 0,
          createdAt: new Date().toISOString(),
        },
      ]);
    }

    let accumulated = '';
    let accumulatedReasoning = '';
    let collectedSteps: AgentStepEvent[] = [];
    let collectedGrounding: GroundingSource[] = [];

    try {
      await streamGuestChatRequest(
        {
          content:
            activeAssistant && !opts.regenerate
              ? `[Custom Assistant: ${activeAssistant.name} — ${activeAssistant.systemPrompt}]\n\n${opts.content}`
              : opts.content,
          modelId: activeModel?.id,
          autoMode: isAutoModelMode,
          mode: mode === 'writing' || mode === 'coding' ? mode : 'chat',
          agentMode: mode === 'coding' ? codingAgentMode : 'single',
          agentEnabled: mode === 'coding' ? true : undefined,
          reasoningEffort,
          isVoiceMode: opts.isVoiceMode,
          history: opts.regenerate ? historySnapshot.slice(0, -1) : historySnapshot,
        },
        {
          onAgentStage: (ev) => {
            setAgentStages((prev) => {
              const filtered = prev.filter((item) => item.stage !== ev.stage);
              return [...filtered, ev];
            });
          },
          onAgentStep: (step) => {
            if (step.browserFrame) {
              const frame = step.browserFrame;
              setLiveBrowserFrames((prev) => {
                const next = [...prev, frame];
                setLiveBrowserIndex(next.length - 1);
                return next;
              });
            }
            setAgentSteps((prev) => {
              const idx = prev.findIndex((item) => item.id === step.id);
              const next = idx === -1 ? [...prev, step] : prev.map((item, i) => (i === idx ? step : item));
              collectedSteps = next;
              return next;
            });
          },
          onReasoning: (delta) => {
            accumulatedReasoning += delta;
            setStreamingReasoning(accumulatedReasoning);
          },
          onGrounding: (sources) => {
            const seen = new Set(collectedGrounding.map((s) => s.url));
            const merged = [...collectedGrounding];
            for (const s of sources) {
              if (s?.url && !seen.has(s.url)) {
                seen.add(s.url);
                merged.push(s);
              }
            }
            collectedGrounding = merged;
            setStreamingGrounding(merged);
          },
          onChunk: (delta) => {
            accumulated += delta;
            scheduleStreamTextFlush(accumulated);
          },
          onDone: (summary) => {
            cancelStreamTextFlush();
            const rawSteps =
              summary.agentSteps && summary.agentSteps.length > 0
                ? summary.agentSteps
                : collectedSteps;
            const finalSteps: AgentStepEvent[] = rawSteps;
            const finalReasoning = (summary.reasoningText || accumulatedReasoning).trim() || undefined;
            const finalGrounding =
              summary.groundingSources && summary.groundingSources.length > 0
                ? summary.groundingSources
                : collectedGrounding.length > 0
                  ? collectedGrounding
                  : undefined;
            onMessagesChange((prev) => [
              ...prev,
              {
                id: summary.assistantMessageId,
                conversationId: 'guest',
                role: 'assistant',
                content: accumulated,
                modelId: activeModel?.id || 'mdl-or-gpt6-luna',
                attachments: [],
                inputTokens: summary.inputTokens,
                outputTokens: summary.outputTokens,
                creditsCharged: 0,
                agentSteps: finalSteps,
                reasoningText: finalReasoning,
                groundingSources: finalGrounding,
                createdAt: new Date().toISOString(),
              },
            ]);
            onGuestQuotaChange({
              used: summary.used,
              remaining: summary.remaining,
              limit: summary.limit,
              allowed: summary.allowed,
            });
            setStreamingText('');
            setStreamingReasoning('');
            setStreamingGrounding([]);
            setIsStreaming(false);
            notifyVoiceReply(accumulated);
            const preview = accumulated.trim().replace(/\s+/g, ' ').slice(0, 140);
            void notifyTaskCompletedWhenAway({
              title: `${siteName} — Task completed`,
              body: preview || 'Your response is ready.',
              tag: 'sosta-task-guest',
            });
          },
          onLimitReached: (msg, quota) => {
            cancelStreamTextFlush();
            // Roll back the unsent optimistic user message on hard limit
            if (!opts.regenerate) {
              onMessagesChange((prev) => prev.slice(0, -1));
            }
            onGuestQuotaChange({
              used: quota.used,
              remaining: quota.remaining,
              limit: quota.limit,
              allowed: false,
            });
            setStreamingText('');
            setStreamingReasoning('');
            setStreamingGrounding([]);
            setIsStreaming(false);
            onOpenAuth('register', msg);
          },
          onError: (msg) => {
            cancelStreamTextFlush();
            setError(msg);
            setIsStreaming(false);
            setStreamingText('');
            setStreamingReasoning('');
            setStreamingGrounding([]);
            void notifyTaskCompletedWhenAway({
              title: `${siteName} — Task failed`,
              body: msg || 'Something went wrong while completing your task.',
              tag: 'sosta-task-error',
            });
          },
        },
        controller.signal
      );
    } catch (err) {
      cancelStreamTextFlush();
      if ((err as Error)?.name === 'AbortError') {
        if (accumulated.trim()) {
          onMessagesChange((prev) => [
            ...prev,
            {
              id: 'guest-aborted-' + Date.now(),
              conversationId: 'guest',
              role: 'assistant',
              content: accumulated,
              modelId: activeModel?.id || 'mdl-or-gpt6-luna',
              attachments: [],
              inputTokens: 0,
              outputTokens: 0,
              creditsCharged: 0,
              createdAt: new Date().toISOString(),
            },
          ]);
        }
      } else {
        setError(err instanceof Error ? err.message : 'Streaming connection interrupted.');
      }
      setStreamingText('');
      setIsStreaming(false);
    } finally {
      abortRef.current = null;
      streamingTargetConvIdRef.current = undefined;
      setIsStreaming(false);
      setStreamingText('');
    }
  };

  const executeAuthenticatedStream = async (opts: {
    content: string;
    attachmentsToSend?: AttachmentPayload[];
    replaceFromMessageId?: string;
    regenerate?: boolean;
    isVoiceMode?: boolean;
  }) => {
    if (!user || !activeModel || isStreaming) return;
    setError(null);

    if (activeModel.accessibleOnCurrentPlan === false) {
      setError(
        `Your ${user.planName} plan does not include ${activeModel.displayName}. Upgrade your plan or switch models.`
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    streamingTargetConvIdRef.current = conversation?.id ?? null;
    cancelStreamTextFlush();
    setThinkingContext({
      prompt: opts.content,
      hasAttachments: Boolean(opts.attachmentsToSend && opts.attachmentsToSend.length > 0),
      isRegenerating: Boolean(opts.regenerate),
    });
    streamStartedAtRef.current = Date.now();
    setThinkingMenuOpen(false);
    setIsStreaming(true);
    setStreamingText('');
    setAgentStages([]);
    setAgentSteps([]);
    setStreamingMedia([]);
    setStreamingReasoning('');
    setStreamingReasoningOpen(true);
    setStreamingGrounding([]);

    const optimisticUserId = 'temp-user-' + Date.now();
    if (opts.replaceFromMessageId) {
      onMessagesChange((prev) => {
        const idx = prev.findIndex((m) => m.id === opts.replaceFromMessageId);
        const kept = idx === -1 ? prev : prev.slice(0, idx);
        return [
          ...kept,
          {
            id: optimisticUserId,
            conversationId: conversation?.id || 'pending',
            role: 'user',
            content:
            activeAssistant && !opts.regenerate
              ? `[Custom Assistant: ${activeAssistant.name} — ${activeAssistant.systemPrompt}]\n\n${opts.content}`
              : opts.content,
            modelId: activeModel.id,
            attachments: opts.attachmentsToSend ?? [],
            inputTokens: 0,
            outputTokens: 0,
            creditsCharged: 0,
            createdAt: new Date().toISOString(),
          },
        ];
      });
    } else if (opts.regenerate) {
      onMessagesChange((prev) => {
        const lastIdx = prev.length - 1;
        if (lastIdx >= 0 && prev[lastIdx].role === 'assistant') {
          return prev.slice(0, lastIdx);
        }
        return prev;
      });
    } else {
      onMessagesChange((prev) => [
        ...prev,
        {
          id: optimisticUserId,
          conversationId: conversation?.id || 'pending',
          role: 'user',
          content:
            activeAssistant && !opts.regenerate
              ? `[Custom Assistant: ${activeAssistant.name} — ${activeAssistant.systemPrompt}]\n\n${opts.content}`
              : opts.content,
          modelId: activeModel.id,
          attachments: opts.attachmentsToSend ?? [],
          inputTokens: 0,
          outputTokens: 0,
          creditsCharged: 0,
          createdAt: new Date().toISOString(),
        },
      ]);
    }

    let resolvedConvId = conversation?.id || '';
    let serverAccepted = false;
    let accumulated = '';
    let accumulatedReasoning = '';
    let collectedSteps: AgentStepEvent[] = [];
    let collectedMedia: GeneratedMediaItem[] = [];
    let collectedGrounding: GroundingSource[] = [];

    const rollbackUnsentOptimistic = () => {
      if (!serverAccepted && !opts.regenerate && !opts.replaceFromMessageId) {
        onMessagesChange((prev) => prev.filter((m) => m.id !== optimisticUserId));
        if (!opts.isVoiceMode) {
          setInput((curr) => (curr.trim() ? curr : opts.content));
        }
      }
    };

    try {
      await streamChatRequest(
        {
          conversationId: conversation?.id,
          projectId: conversation ? undefined : activeProjectId,
          modelId: activeModel.id,
          autoMode: isAutoModelMode,
          mode,
          agentMode: mode === 'coding' ? codingAgentMode : 'single',
          agentEnabled: mode === 'coding' ? true : undefined,
          reasoningEffort,
          mcpServerIds:
            !isGuest &&
            (mcpStatus !== null
              ? mcpStatus.enabled && mcpStatus.planAllowed
              : effectiveMcpPlanSlug !== 'free') &&
            selectedMcpIds.length > 0
              ? selectedMcpIds
              : undefined,
          skillIds: !isGuest && selectedSkillIds.length > 0 ? selectedSkillIds : undefined,
          content:
            activeAssistant && !opts.regenerate
              ? `[Custom Assistant: ${activeAssistant.name} — ${activeAssistant.systemPrompt}]\n\n${opts.content}`
              : opts.content,
          modeOptions: getModeOptions(),
          attachments: opts.attachmentsToSend,
          idempotencyKey: 'chat-' + crypto.randomUUID(),
          replaceFromMessageId: opts.replaceFromMessageId,
          regenerate: opts.regenerate,
          isVoiceMode: opts.isVoiceMode,
        },
        {
          onMeta: (meta) => {
            serverAccepted = true;
            resolvedConvId = meta.conversationId;
            streamingTargetConvIdRef.current = meta.conversationId;
          },
          onAgentStage: (ev) => {
            serverAccepted = true;
            setAgentStages((prev) => {
              const filtered = prev.filter((item) => item.stage !== ev.stage);
              return [...filtered, ev];
            });
          },
          onAgentStep: (step) => {
            serverAccepted = true;
            if (step.browserFrame) {
              const frame = step.browserFrame;
              setLiveBrowserFrames((prev) => {
                const next = [...prev, frame];
                setLiveBrowserIndex(next.length - 1);
                return next;
              });
            }
            setAgentSteps((prev) => {
              const idx = prev.findIndex((item) => item.id === step.id);
              const next = idx === -1 ? [...prev, step] : prev.map((item, i) => (i === idx ? step : item));
              collectedSteps = next;
              return next;
            });
          },
          onMedia: (media) => {
            serverAccepted = true;
            collectedMedia = [...collectedMedia, media];
            setStreamingMedia(collectedMedia);
          },
          onReasoning: (delta) => {
            serverAccepted = true;
            accumulatedReasoning += delta;
            setStreamingReasoning(accumulatedReasoning);
          },
          onGrounding: (sources) => {
            serverAccepted = true;
            const seen = new Set(collectedGrounding.map((s) => s.url));
            const merged = [...collectedGrounding];
            for (const s of sources) {
              if (s?.url && !seen.has(s.url)) {
                seen.add(s.url);
                merged.push(s);
              }
            }
            collectedGrounding = merged;
            setStreamingGrounding(merged);
          },
          onChunk: (delta) => {
            serverAccepted = true;
            accumulated += delta;
            scheduleStreamTextFlush(accumulated);
          },
          onDone: (summary) => {
            cancelStreamTextFlush();
            serverAccepted = true;
            resolvedConvId = summary.conversationId;
            streamingTargetConvIdRef.current = summary.conversationId;
            const currentConvId = activeConvIdRef.current;
            if (currentConvId !== null && currentConvId !== summary.conversationId) {
              setStreamingText('');
              setStreamingMedia([]);
              setStreamingReasoning('');
              setStreamingGrounding([]);
              setIsStreaming(false);
              return;
            }
            const rawSteps =
              summary.agentSteps && summary.agentSteps.length > 0
                ? summary.agentSteps
                : collectedSteps;
            const finalSteps: AgentStepEvent[] = rawSteps;
            const finalMedia =
              summary.generatedMedia && summary.generatedMedia.length > 0
                ? summary.generatedMedia
                : collectedMedia;
            const finalReasoning = (summary.reasoningText || accumulatedReasoning).trim() || undefined;
            const finalGrounding =
              summary.groundingSources && summary.groundingSources.length > 0
                ? summary.groundingSources
                : collectedGrounding.length > 0
                  ? collectedGrounding
                  : undefined;
            const newAssistantMsg: ChatMessage = {
              id: summary.assistantMessageId,
              conversationId: summary.conversationId,
              role: 'assistant',
              content: accumulated,
              modelId: activeModel.id,
              attachments: [],
              inputTokens: summary.inputTokens,
              outputTokens: summary.outputTokens,
              creditsCharged: summary.creditsUsed,
              agentSteps: finalSteps,
              generatedMedia: finalMedia,
              reasoningText: finalReasoning,
              groundingSources: finalGrounding,
              createdAt: new Date().toISOString(),
            };
            onMessagesChange((prev) => [...prev, newAssistantMsg]);
            if (opts.regenerate) {
              setBranchState((prev) => {
                if (!prev) return null;
                const nextVersions = [...prev.versions, newAssistantMsg];
                return { versions: nextVersions, activeIdx: nextVersions.length - 1 };
              });
            }
            setStreamingText('');
            setStreamingMedia([]);
            setStreamingReasoning('');
            setStreamingGrounding([]);
            setIsStreaming(false);
            onConversationSynced(
              summary.conversationId,
              summary.creditsBalance,
              summary.quotaStatus,
              {
                usageLogId: summary.usageLogId,
                providerSlug: summary.providerSlug,
                estimatedCostUsd: summary.estimatedCostUsd,
                latencyMs: summary.latencyMs,
                mode,
              }
            );
            notifyVoiceReply(accumulated);
            const preview = accumulated.trim().replace(/\s+/g, ' ').slice(0, 140);
            void notifyTaskCompletedWhenAway({
              title: `${siteName} — Task completed`,
              body: preview || 'Your response is ready.',
              tag: `sosta-task-${summary.conversationId || 'auth'}`,
            });
          },
          onError: (msg) => {
            cancelStreamTextFlush();
            rollbackUnsentOptimistic();
            setError(msg);
            setIsStreaming(false);
            setStreamingText('');
            setStreamingReasoning('');
            setStreamingGrounding([]);
            void notifyTaskCompletedWhenAway({
              title: `${siteName} — Task failed`,
              body: msg || 'Something went wrong while completing your task.',
              tag: 'sosta-task-error',
            });
          },
        },
        controller.signal
      );
    } catch (err) {
      cancelStreamTextFlush();
      if ((err as Error)?.name === 'AbortError') {
        if (accumulated.trim()) {
          onMessagesChange((prev) => [
            ...prev,
            {
              id: 'aborted-' + Date.now(),
              conversationId: resolvedConvId || 'pending',
              role: 'assistant',
              content: accumulated + '\n\n*[Generation stopped]*',
              modelId: activeModel.id,
              attachments: [],
              inputTokens: 0,
              outputTokens: 0,
              creditsCharged: 0,
              createdAt: new Date().toISOString(),
            },
          ]);
        } else {
          rollbackUnsentOptimistic();
        }
        if (resolvedConvId) {
          onConversationSynced(resolvedConvId);
        }
      } else {
        rollbackUnsentOptimistic();
        setError(err instanceof Error ? err.message : 'Streaming connection interrupted.');
      }
      setStreamingText('');
      setIsStreaming(false);
    } finally {
      abortRef.current = null;
      streamingTargetConvIdRef.current = undefined;
      setIsStreaming(false);
      setStreamingText('');
    }
  };

  const submitVoicePrompt = (spokenText: string) => {
    const trimmed = typeof spokenText === 'string' ? spokenText.trim() : '';
    if (!trimmed || isStreaming) return;
    if (isGuest) {
      if (!guestQuota.allowed || guestQuota.remaining <= 0) {
        handleCloseVoiceChat();
        onOpenAuth(
          'register',
          `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to continue.`
        );
        return;
      }
      void executeGuestStream({ content: trimmed, isVoiceMode: true });
      return;
    }
    void executeAuthenticatedStream({ content: trimmed, isVoiceMode: true });
  };

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;
    if (isDictating) {
      setIsDictating(false);
    }
    void requestNotificationPermission();

    if (isGuest) {
      if (!guestChatEnabled) {
        onOpenAuth(
          'login',
          `Guest trial chats are currently paused. Log in or sign up for free to chat with ${siteName}.`
        );
        return;
      }
      if (!guestQuota.allowed || guestQuota.remaining <= 0) {
        onOpenAuth(
          'register',
          `You've used all ${guestQuota.limit} free guest chats. Log in or sign up for free to continue.`
        );
        return;
      }
      setInput('');
      void executeGuestStream({ content: trimmed });
      return;
    }

    const promptText =
      trimmed || `Analyze the attached file(s): ${attachments.map((a) => a.name).join(', ')}`;
    const filesToSend = [...attachments];
    setInput('');
    setAttachments([]);
    void executeAuthenticatedStream({ content: promptText, attachmentsToSend: filesToSend });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleCopyMessage = useCallback(async (msg: ChatMessage) => {
    let copiedOk = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(msg.content);
        copiedOk = true;
      }
    } catch {
      // Fallback below
    }
    if (!copiedOk) {
      try {
        const ta = document.createElement('textarea');
        ta.value = msg.content;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copiedOk = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        // ignore
      }
    }
    if (copiedOk) {
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1800);
    }
  }, []);

  const handleStartEditMessage = useCallback((msg: ChatMessage) => {
    setEditingMessageId(msg.id);
    setEditDraft(msg.content);
  }, []);

  const handleCancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
  }, []);

  const handleMessageFeedback = useCallback(
    (msg: ChatMessage, rating: 'like' | 'dislike') => {
      const nextRating: 'like' | 'dislike' | null = msg.feedback === rating ? null : rating;
      onMessagesChange((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, feedback: nextRating } : m))
      );
      if (!isGuest && msg.id && !msg.id.startsWith('guest-') && !msg.id.startsWith('aborted-')) {
        void api.submitMessageFeedback(msg.id, nextRating).catch(() => {});
      }
    },
    [isGuest, onMessagesChange]
  );

  const handleRegenerate = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    if (isGuest) {
      void executeGuestStream({ content: lastUser.content, regenerate: true });
    } else {
      void executeAuthenticatedStream({ content: lastUser.content, regenerate: true });
    }
  };

  const handleSaveEdit = (msg: ChatMessage) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    setEditingMessageId(null);
    setEditDraft('');
    if (!isGuest) {
      void executeAuthenticatedStream({ content: trimmed, replaceFromMessageId: msg.id });
    }
  };

  const regenerateRef = useRef(handleRegenerate);
  regenerateRef.current = handleRegenerate;
  const saveEditRef = useRef(handleSaveEdit);
  saveEditRef.current = handleSaveEdit;

  const stableRegenerate = useCallback(() => {
    regenerateRef.current();
  }, []);

  const stableSaveEdit = useCallback((msg: ChatMessage) => {
    saveEditRef.current(msg);
  }, []);

  const clarifyReplyRef = useRef<(replyText: string) => void>(() => {});
  const stableClarifyReply = useCallback((replyText: string) => {
    clarifyReplyRef.current(replyText);
  }, []);

  const modeMeta = MODE_HEADINGS[mode];
  const hasDraft = Boolean(input.trim() || attachments.length > 0);
  const isEmpty = messages.length === 0 && !isStreaming;

  const supportsUnifiedCanvas = mode === 'coding' || mode === 'chat';

  const codingArtifacts = useMemo(() => {
    if (!supportsUnifiedCanvas) return [];
    const list = messages.flatMap((msg) =>
      msg.role === 'assistant'
        ? extractArtifactsFromMessage({ messageId: msg.id, content: msg.content, isStreaming: false })
        : []
    );
    if (isStreaming && streamingText) {
      list.push(
        ...extractArtifactsFromMessage({
          messageId: 'streaming-artifact',
          content: streamingText,
          isStreaming: true,
        })
      );
    }
    return mode === 'coding' ? list : list.filter((art) => art.isPreviewable);
  }, [supportsUnifiedCanvas, mode, messages, isStreaming, streamingText]);

  const lastArtifactIdRef = useRef<string | null>(null);
  const lastArtifactConvIdRef = useRef<string | null>(null);
  useEffect(() => {
    const convId = conversation?.id ?? null;
    const convChanged = convId !== lastArtifactConvIdRef.current;
    if (convChanged) {
      lastArtifactConvIdRef.current = convId;
      setCanvasOpen(false);
      setCanvasExpanded(false);
      if (!supportsUnifiedCanvas || codingArtifacts.length === 0) {
        lastArtifactIdRef.current = null;
        return;
      }
      const latest = codingArtifacts[codingArtifacts.length - 1];
      lastArtifactIdRef.current = latest?.id ?? null;
      if (latest) {
        setSelectedArtifactId(latest.id);
      }
      return;
    }

    if (!supportsUnifiedCanvas || codingArtifacts.length === 0) {
      setCanvasOpen(false);
      setCanvasExpanded(false);
      if (!supportsUnifiedCanvas) lastArtifactIdRef.current = null;
      return;
    }
    const latest = codingArtifacts[codingArtifacts.length - 1];
    if (latest && latest.id !== lastArtifactIdRef.current) {
      lastArtifactIdRef.current = latest.id;
      setSelectedArtifactId(latest.id);
      if (isStreaming && mode === 'coding') {
        setCanvasOpen(true);
      }
    }
  }, [conversation?.id, supportsUnifiedCanvas, codingArtifacts, isStreaming, mode]);

  const showArtifactCanvas = supportsUnifiedCanvas && canvasOpen && codingArtifacts.length > 0;

  const activePlaceholder =
    mode === 'chat'
      ? 'Ask anything, create apps or media...'
      : modeMeta.placeholder;

  useEffect(() => {
    if (!isResizingCanvas) return;
    const handlePointerMove = (ev: MouseEvent) => {
      const el = splitContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const nextCanvasPct = ((rect.right - ev.clientX) / rect.width) * 100;
      setCanvasWidthPct(Math.max(32, Math.min(78, Math.round(nextCanvasPct * 10) / 10)));
    };
    const handlePointerUp = () => {
      setIsResizingCanvas(false);
    };
    window.addEventListener('mousemove', handlePointerMove);
    window.addEventListener('mouseup', handlePointerUp);
    return () => {
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('mouseup', handlePointerUp);
    };
  }, [isResizingCanvas]);

  const handleCanvasQuickAction = (actionPrompt: string) => {
    if (isStreaming) return;
    if (isGuest) {
      if (!guestQuota.allowed || guestQuota.remaining <= 0) {
        onOpenAuth('register', 'You have used all free guest chats. Sign up to refine artifacts further.');
        return;
      }
      void executeGuestStream({ content: actionPrompt });
    } else {
      void executeAuthenticatedStream({ content: actionPrompt });
    }
  };
  clarifyReplyRef.current = handleCanvasQuickAction;

  const composerElement = (
    <div className="w-full max-w-3xl mx-auto">
      {(attachments.length > 0 || extractingFiles) && (
        <div className="mb-2.5 flex flex-wrap gap-2 px-1">
          {extractingFiles && (
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-3 py-1.5 text-xs text-[#5C5C5C] dark:text-[#A1A1AA]">
              <Sparkles className="w-3.5 h-3.5 animate-pulse text-amber-500" />
              <span>Reading document...</span>
            </div>
          )}
          {attachments.map((att) => (
            <div
              key={att.id}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-3 py-1.5 text-xs text-[#262626] dark:text-[#E5E5E5]"
            >
              {att.kind === 'image' ? (
                <ImageIcon className="w-3.5 h-3.5 text-amber-500" />
              ) : att.kind === 'audio' ? (
                <AudioLines className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-[#7C5CFF]" />
              )}
              <span className="max-w-[160px] truncate">{att.name}</span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                aria-label={`Remove ${att.name}`}
                className="text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        onDragOver={handleComposerDragOver}
        onDragLeave={handleComposerDragLeave}
        onDrop={handleComposerDrop}
        className={`@container relative z-20 rounded-[24px] border bg-white dark:bg-[#2B2B2B] shadow-[0_2px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_4px_18px_rgba(0,0,0,0.28)] px-2.5 sm:px-3 pt-2 pb-2 transition-all duration-200 focus-within:shadow-[0_6px_24px_rgba(0,0,0,0.09)] dark:focus-within:shadow-[0_6px_24px_rgba(0,0,0,0.34)] ${
          isDraggingFiles
            ? 'border-amber-500 ring-2 ring-amber-500/25'
            : selectedProviderFamily === 'claude'
              ? 'border-[#D97757]/30 hover:border-[#D97757]/50 focus-within:border-[#D97757]/70'
              : selectedProviderFamily === 'gemini'
                ? 'border-blue-500/25 hover:border-blue-500/45 focus-within:border-blue-500/65'
                : 'border-[#E6E6E8] dark:border-[#3D3D3D] hover:border-[#D4D4D8] dark:hover:border-[#4F4F4F] focus-within:border-[#C7C7CC] dark:focus-within:border-[#606060]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,audio/*,.mp3,.wav,.m4a,.ogg,.webm,.aac,.flac,.pdf,.docx,.txt,.md,.json,.csv,.ts,.tsx,.js,.jsx,.py,.sql,.html,.css,.xml"
          onChange={handleFileSelect}
          className="hidden"
        />
        <input
          ref={imageInputRef}
          type="file"
          multiple
          accept="image/*"
          onChange={handleFileSelect}
          className="hidden"
        />

        {isDictating ? (
          <InlineDictationBar
            onTranscribed={handleDictationTranscribed}
            onCancel={() => setIsDictating(false)}
            onError={(msg) => setError(msg)}
            voiceServerAvailable={voiceServerAvailable}
          />
        ) : (
          <div className="relative flex flex-col gap-1.5">
            {matchingSlashCommands.length > 0 && (
              <div className="absolute bottom-full left-0 mb-2 w-72 rounded-xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] shadow-xl p-1 z-40">
                {matchingSlashCommands.map((item) => (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => {
                      setInput(item.prefix);
                      textareaRef.current?.focus();
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left text-xs hover:bg-[#F3F4F6] dark:hover:bg-[#333333]"
                  >
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {item.cmd}
                    </span>
                    <span className="text-[#6B7280] dark:text-[#9CA3AF]">{item.label}</span>
                  </button>
                ))}
              </div>
            )}
            <label htmlFor="chat-composer" className="sr-only">
              {activePlaceholder}
            </label>
            <textarea
              ref={textareaRef}
              id="chat-composer"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handleComposerPaste}
              disabled={isStreaming}
              placeholder={activePlaceholder}
              className={`w-full min-w-0 max-h-40 resize-none bg-transparent pt-1 pb-0.5 px-1.5 text-[16px] sm:text-[14.5px] leading-6 text-[#0D0D0D] dark:text-[#ECECEC] placeholder:text-[#8E8E93] dark:placeholder:text-[#9A9A9A] placeholder:whitespace-nowrap placeholder:overflow-hidden placeholder:text-ellipsis focus:outline-none ${
                !input ? 'h-9 overflow-hidden' : ''
              }`}
            />

            {/* Bottom Composer Toolbar: Compact single-row layout across mobile & desktop */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {/* ChatGPT-style Multi-Option Attach (+) Menu */}
                <div ref={attachMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setAttachMenuOpen((prev) => !prev)}
                    disabled={isStreaming}
                    aria-label={attachMenuOpen ? 'Close attachment and tool options' : 'Add photos, files, or tools'}
                    aria-expanded={attachMenuOpen}
                    aria-haspopup="menu"
                      className={`w-9 h-9 rounded-full inline-flex items-center justify-center transition-all duration-150 active:scale-95 disabled:opacity-40 ${
                      attachMenuOpen
                        ? 'bg-amber-500/15 text-amber-500'
                        : 'text-amber-500 hover:bg-amber-500/10'
                    }`}
                  >
                    <Plus
                      className={`w-[20px] h-[20px] stroke-[1.9] transition-transform duration-200 ${
                        attachMenuOpen ? 'rotate-45' : ''
                      }`}
                    />
                  </button>

                  <AnimatePresence>
                    {attachMenuOpen && (
                      <motion.div
                        key="attach-menu-popover"
                        role="menu"
                        aria-label="Attachment and tool options"
                        variants={popoverVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        className="absolute bottom-full left-0 mb-2.5 w-60 rounded-2xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-white dark:bg-[#262626] shadow-[0_12px_36px_rgba(0,0,0,0.14)] p-1.5 z-40 origin-bottom-left"
                      >
                        {fileUploadEnabled && (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => triggerFilePicker('all')}
                              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                            >
                              <Paperclip className="w-4 h-4 text-amber-500 shrink-0" />
                              <span>Add photos &amp; files</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => triggerFilePicker('image')}
                              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                            >
                              <ImageIcon className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                              <span>Upload image</span>
                            </button>
                            <div className="my-1.5 border-t border-[#EBEBEB] dark:border-[#383838]" />
                          </>
                        )}

                        {imageStudioEnabled && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              onNavigateSection?.('images');
                            }}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                          >
                            <Sparkles className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                            <span>Create image</span>
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            onNavigateSection?.('coding');
                          }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                        >
                          <Code2 className="w-4 h-4 text-[#5C5C5C] dark:text-[#A1A1AA] shrink-0" />
                          <span>Code Studio</span>
                        </button>

                        <div className="my-1.5 border-t border-[#EBEBEB] dark:border-[#383838]" />

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            setPromptLibraryOpen(true);
                          }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                        >
                          <BookOpen className="w-4 h-4 text-amber-500 shrink-0" />
                          <span>Prompt Library</span>
                        </button>

                        {!isGuest && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              setAssistantsModalOpen(true);
                            }}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F3F3F3] dark:hover:bg-[#333333] transition-colors text-left"
                          >
                            <Bot className="w-4 h-4 text-[#4F6BFF] shrink-0" />
                            <span>
                              {activeAssistant ? `Assistant: ${activeAssistant.name}` : 'My Assistants'}
                            </span>
                          </button>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* MCP Live Connectors Selector (Chat & Code Studio) */}
                {!isGuest && (mcpStatus === null || mcpStatus.enabled) && (
                  <McpToolsPopover
                    status={mcpStatus}
                    loading={mcpLoading}
                    selectedIds={selectedMcpIds}
                    onToggleServer={handleToggleMcpServer}
                    onRefresh={refreshMcpServers}
                    onOpenUpgrade={onOpenUpgrade}
                    onBrowseAll={() => onNavigateSection?.('connectors')}
                    disabled={isStreaming}
                  />
                )}

                {/* Compact Trio Agent / Single AI Dropdown beside Connector (Code Studio only) */}
                {mode === 'coding' && (
                  <CodingAgentModeDropdown
                    mode={codingAgentMode}
                    onChange={setCodingAgentMode}
                    disabled={isStreaming}
                  />
                )}

                {/* Smart Auto Reasoning & Thinking Level Selector (default Off -> Auto; optional Medium / High / Max) */}
                <div ref={thinkingMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setThinkingMenuOpen((prev) => !prev)}
                    disabled={isStreaming}
                    aria-expanded={thinkingMenuOpen}
                    aria-haspopup="menu"
                    aria-pressed={reasoningEffort !== 'off'}
                    aria-label={
                      reasoningEffort === 'off'
                        ? 'Thinking off (Smart Auto Reasoning active)'
                        : `Thinking level: ${reasoningEffort === 'xhigh' ? 'Max' : reasoningEffort}`
                    }
                    title={
                      reasoningEffort === 'off'
                        ? 'Thinking: Off (Smart Auto Reasoning active — click to choose Medium, High, or Max)'
                        : `Thinking: ${
                            reasoningEffort === 'xhigh'
                              ? 'Max'
                              : reasoningEffort === 'high'
                                ? 'High'
                                : 'Medium'
                          } (click to change or turn off)`
                    }
                    className={`w-8 h-8 rounded-full inline-flex items-center justify-center shrink-0 transition-all active:scale-95 disabled:opacity-40 ${
                      reasoningEffort === 'off'
                        ? 'bg-[#F4F4F5] dark:bg-[#2F2F2F] text-[#52525B] dark:text-[#A1A1AA] border border-[#E4E4E7] dark:border-[#3F3F46] hover:bg-[#EAEAEB] dark:hover:bg-[#383838]'
                        : reasoningEffort === 'xhigh'
                          ? 'bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/70 shadow-xs'
                          : reasoningEffort === 'high'
                            ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/50'
                            : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 hover:bg-amber-500/15'
                    }`}
                  >
                    <Brain className="w-4 h-4 shrink-0" />
                  </button>

                  <AnimatePresence>
                    {thinkingMenuOpen && (
                      <motion.div
                        key="thinking-menu-popover"
                        role="menu"
                        aria-label="Thinking level options"
                        variants={popoverVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        className="absolute bottom-full left-0 mb-2 w-64 rounded-2xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-white dark:bg-[#232323] shadow-[0_12px_32px_rgba(0,0,0,0.22)] p-2.5 z-40 origin-bottom-left space-y-2"
                      >
                        <div className="flex items-center justify-between px-0.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8E8E93]">
                            Thinking Mode
                          </span>
                          <span
                            className={`text-[10px] font-medium px-1.5 py-0.5 rounded-md ${
                              reasoningEffort === 'off'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            {reasoningEffort === 'off'
                              ? 'Smart Auto'
                              : THINKING_LEVEL_OPTIONS.find((o) => o.id === reasoningEffort)?.label || 'Med'}
                          </span>
                        </div>

                        <div className="grid grid-cols-5 gap-1 rounded-xl bg-[#F3F4F6] dark:bg-[#171717] p-1">
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={reasoningEffort === 'off'}
                            onClick={() => {
                              setReasoningEffort('off');
                              saveThinkingPreference('off');
                              setThinkingMenuOpen(false);
                            }}
                            className={`py-1.5 rounded-lg text-[11px] font-medium transition-all ${
                              reasoningEffort === 'off'
                                ? 'bg-white dark:bg-[#2E2E2E] text-[#0D0D0D] dark:text-white shadow-sm'
                                : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#0D0D0D] dark:hover:text-white'
                            }`}
                          >
                            Auto
                          </button>
                          {THINKING_LEVEL_OPTIONS.map((opt) => {
                            const isSelected = reasoningEffort === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={isSelected}
                                onClick={() => {
                                  setReasoningEffort(opt.id);
                                  saveThinkingPreference(opt.id);
                                  setThinkingMenuOpen(false);
                                }}
                                className={`py-1.5 rounded-lg text-[11px] font-medium transition-all ${
                                  isSelected
                                    ? 'bg-amber-500 text-neutral-950 font-semibold shadow-sm'
                                    : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#0D0D0D] dark:hover:text-white'
                                }`}
                              >
                                {opt.shortLabel}
                              </button>
                            );
                          })}
                        </div>

                        <p className="px-0.5 text-[11px] text-[#6B7280] dark:text-[#9CA3AF] leading-snug">
                          {reasoningEffort === 'off'
                            ? 'Fast on normal chat; auto-thinks on complex tasks.'
                            : THINKING_LEVEL_OPTIONS.find((o) => o.id === reasoningEffort)?.description}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Inline Model Switcher (filtered strictly by top-bar AI provider selection) */}
                <div className="min-w-0 shrink">
                  <ModelSelectorDropdown
                    models={familyModels}
                    selectedModelId={activeModel?.id || ''}
                    onSelectModel={handleModelChange}
                    onLockedModelSelect={(lockedModel) => {
                      if (isGuest) {
                        onOpenAuth(
                          'login',
                          `Log in or upgrade your plan to unlock ${lockedModel.displayName}. Guest trial includes Auto & Free models.`
                        );
                      } else {
                        onOpenUpgrade();
                      }
                    }}
                    isGuest={isGuest}
                    variant="composer"
                    placement="top"
                    leadingIcon={
                      <ProviderBrandLogo
                        family={selectedProviderFamily}
                        logoUrl={!isAutoModelMode ? activeModel?.logoUrl : undefined}
                        size="sm"
                      />
                    }
                    label={`Select ${activeFamilyMeta.label} model`}
                    emptyText={
                      chatModels.length === 0
                        ? 'Loading models...'
                        : `No ${activeFamilyMeta.label} models`
                    }
                    testId="composer-model-selector"
                    autoOption={{
                      enabled: familyModels.length > 0,
                      isSelected: isAutoModelMode,
                      resolvedModel: autoResolvedModel,
                      onSelectAuto: handleSelectAutoModel,
                    }}
                  />
                </div>
              </div>

              <div className="order-3 flex items-center gap-1.5 shrink-0">
                {/* ChatGPT-style Voice Dictation Mic Button (Auto-detects any spoken language) */}
                {voiceChatEnabled && (
                  <button
                    type="button"
                    onClick={handleStartDictation}
                    disabled={isStreaming}
                    aria-label="Voice dictation"
                    title="Dictate in any language"
                    className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center text-amber-500 hover:bg-amber-500/10 active:scale-95 transition-all disabled:opacity-40"
                  >
                    <Mic className="w-[19px] h-[19px] stroke-[1.9]" />
                  </button>
                )}

                {/* Rightmost Circular Primary Action: Smooth animated swap between Stop / Send / Live Voice */}
                <AnimatePresence mode="popLayout" initial={false}>
                  {isStreaming ? (
                    <motion.button
                      key="action-stop"
                      data-testid="composer-stop-btn"
                      variants={composerActionVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      type="button"
                      onClick={handleStop}
                      aria-label="Stop generating"
                      className="h-9 px-3 rounded-full shrink-0 inline-flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-semibold active:scale-95 transition-colors duration-150"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Stop</span>
                    </motion.button>
                  ) : hasDraft ? (
                    <motion.button
                      key="action-send"
                      variants={composerActionVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      type="button"
                      onClick={handleSend}
                      aria-label="Send message"
                      className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center bg-amber-500 hover:bg-amber-400 text-neutral-950 shadow-[0_2px_10px_rgba(37,99,235,0.3)] active:scale-95 transition-colors duration-150"
                    >
                      <ArrowUp className="w-[18px] h-[18px] stroke-[2.3]" />
                    </motion.button>
                  ) : null}
                </AnimatePresence>
              </div>
            </div>
          </div>
        )}
      </div>

      <p className="mt-2 text-center text-[11.5px] sm:text-xs text-[#737373] dark:text-[#9A9A9A]">
        {isGuest ? (
          !guestChatEnabled ? (
            <span>
              Guest trial chats are currently paused ·{' '}
              <button
                type="button"
                onClick={() => onOpenAuth('login', 'Log in or sign up for free to start chatting.')}
                className="underline font-medium text-[#0D0D0D] dark:text-white"
              >
                Log in or sign up
              </button>
            </span>
          ) : guestQuota.remaining > 0 ? (
            <span className="tabular-nums">
              {guestQuota.remaining} of {guestQuota.limit} free guest chats remaining ·{' '}
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="underline hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
              >
                Sign up for free
              </button>
            </span>
          ) : (
            <span>
              You&apos;ve reached the {guestQuota.limit}-chat guest limit ·{' '}
              <button
                type="button"
                onClick={() => onOpenAuth('login', 'Log in or sign up for free to continue chatting.')}
                className="underline font-medium text-[#0D0D0D] dark:text-white"
              >
                Log in or sign up to continue
              </button>
            </span>
          )
        ) : (
          <span className="hidden sm:inline">{user.planName} Plan</span>
        )}
      </p>
    </div>
  );

  return (
    <div className="flex flex-col h-full min-h-0 w-full max-w-full overflow-hidden bg-white dark:bg-[#212121]">
      {/* Clean Minimal Top Bar permanently pinned at the top of the locked app shell */}
      <header
        data-testid="chat-header"
        className={`shrink-0 z-20 min-h-[54px] sm:min-h-[56px] px-3 sm:px-5 flex items-center justify-between gap-1.5 sm:gap-2 bg-white/95 dark:bg-[#212121]/95 backdrop-blur-md transition-colors ${
          !isEmpty
            ? 'border-b border-[#EFEFEF] dark:border-[#2E2E2E]'
            : 'border-b border-transparent'
        }`}
      >
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
          {/* Mobile circular two-line menu button */}
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden w-9 h-9 rounded-full bg-white dark:bg-[#2B2B2B] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_6px_rgba(0,0,0,0.08)] inline-flex items-center justify-center text-[#0D0D0D] dark:text-white active:scale-95 transition-all shrink-0"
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

          {/* Desktop re-open sidebar button when collapsed */}
          {!sidebarOpen && (
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="Expand sidebar"
              className="hidden lg:inline-flex w-9 h-9 rounded-full text-[#0D0D0D] dark:text-white hover:bg-[#F4F4F4] dark:hover:bg-[#2F2F2F] items-center justify-center transition-colors shrink-0"
            >
              <PanelLeft className="w-[18px] h-[18px]" />
            </button>
          )}

          {/* Top-Bar AI Provider Switcher (Admin-enabled providers with official logos) */}
          <div className="min-w-0 flex-initial max-w-[190px] sm:max-w-[260px] md:max-w-[300px]">
            <ProviderSelectorDropdown
              selectedFamily={selectedProviderFamily}
              onSelectFamily={handleProviderFamilyChange}
              modelCountsByFamily={modelCountsByFamily}
              visibleFamilies={visibleProviderFamilies}
              loading={isProviderDropdownLoading}
            />
          </div>

          {/* Post-login Get Plus soft-blue pill (hidden for premium package users) */}
          {!isGuest && !isPremiumUser && (
            <button
              type="button"
              onClick={onOpenUpgrade}
              className="inline-flex items-center gap-1 h-8 px-2.5 sm:px-3 rounded-full bg-[#EBF3FF] hover:bg-[#DCEBFF] dark:bg-[#1E314F] dark:hover:bg-[#253C60] text-amber-600 dark:text-[#7AB3FF] text-[12px] sm:text-[12.5px] font-semibold transition-colors whitespace-nowrap shrink-0 active:scale-[0.98]"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Get Plus</span>
            </button>
          )}
        </div>

        {/* Right Top Actions: Live Browser + Canvas Toggle + Guest Log in */}
        <div className="flex items-center gap-2 shrink-0">
          {liveBrowserFrames.length > 0 && (
            <button
              type="button"
              onClick={() => setLiveBrowserOpen((prev) => !prev)}
              title={liveBrowserOpen ? 'Hide Live Browser' : 'Open Live Browser'}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full border text-xs font-medium transition-colors shrink-0 ${
                liveBrowserOpen
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-[#E5E5E5] dark:border-[#3A3A3A] text-[#5C5C5C] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Browser</span>
            </button>
          )}
          {supportsUnifiedCanvas && codingArtifacts.length > 0 && (
            <button
              type="button"
              data-testid="header-canvas-toggle"
              onClick={() => setCanvasOpen((prev) => !prev)}
              aria-label={canvasOpen ? 'Hide Canvas' : `Open Canvas (${codingArtifacts.length})`}
              title={canvasOpen ? 'Hide Canvas' : `Open Canvas (${codingArtifacts.length})`}
              className={`relative inline-flex items-center justify-center w-8 h-8 rounded-full border transition-colors shrink-0 ${
                canvasOpen
                  ? 'border-[#4F6BFF]/40 bg-amber-500/10 text-amber-600 dark:text-[#8FB0FF]'
                  : 'border-[#E5E5E5] dark:border-[#3A3A3A] text-[#5C5C5C] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F]'
              }`}
            >
              {canvasOpen ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelRightOpen className="w-4 h-4" />
              )}
              {!canvasOpen && codingArtifacts.length > 1 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9.5px] font-bold flex items-center justify-center leading-none">
                  {codingArtifacts.length}
                </span>
              )}
            </button>
          )}
          {isGuest ? (
            <>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="h-9 px-4 rounded-full text-[13.5px] font-semibold bg-amber-500 text-neutral-950 hover:bg-amber-400 active:scale-[0.98] transition-all whitespace-nowrap"
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="hidden sm:inline-flex h-9 px-3.5 items-center rounded-full text-[13.5px] font-medium border border-[#D9D9D9] dark:border-[#424242] bg-white dark:bg-transparent text-[#0D0D0D] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors whitespace-nowrap"
              >
                Sign up for free
              </button>
            </>
          ) : (
            <>
              {conversation && (
                <button
                  type="button"
                  onClick={() => onToggleSaveConversation(conversation)}
                  aria-label={
                    conversation.isSaved ? 'Remove from saved conversations' : 'Save conversation'
                  }
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    conversation.isSaved
                      ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white bg-[#F4F4F4] dark:bg-[#2F2F2F]'
                      : 'border-[#E5E5E5] dark:border-[#3A3A3A] text-[#5C5C5C] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F]'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#F59E0B]" />
                  <span className="hidden sm:inline">{conversation.isSaved ? 'Saved' : 'Save'}</span>
                </button>
              )}
              {onNewChat && (
                <button
                  type="button"
                  onClick={onNewChat}
                  aria-label="New chat"
                  title="New chat"
                  className="w-9 h-9 rounded-full bg-white dark:bg-[#2B2B2B] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_6px_rgba(0,0,0,0.08)] inline-flex items-center justify-center text-[#0D0D0D] dark:text-white hover:bg-[#F7F7F7] dark:hover:bg-[#353535] active:scale-95 transition-all shrink-0"
                >
                  <SquarePen className="w-[17px] h-[17px] stroke-[1.9]" />
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {/* Main Chat Canvas: Mobile thumb-zone bottom composer + Desktop balanced center canvas */}
      {isEmpty ? (
        <motion.div
          key={`empty-${mode}-${isGuest ? 'guest' : 'auth'}`}
          variants={pageRouteVariants}
          initial="initial"
          animate="animate"
          className="flex-1 min-h-0 min-w-0 w-full max-w-full overflow-y-auto overflow-x-hidden flex flex-col lg:items-center lg:justify-center px-3.5 sm:px-6 lg:pb-16"
        >
          {/* Upper Canvas: centered heading on mobile pre-login & all desktop modes */}
          <div className="flex-1 lg:flex-none flex flex-col items-center justify-center w-full max-w-3xl mx-auto">
            <div className="relative flex flex-col items-center w-full">
              {/* Subtle ambient radial glow behind centered hero */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-[360px] sm:w-[480px] h-[180px] rounded-full bg-emerald-500/8 dark:bg-emerald-500/10 blur-3xl"
              />

              {activeProjectName && (
                <p className="relative mb-2 text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                  Project · {activeProjectName}
                </p>
              )}

              <h1
                className={`relative font-display text-[26px] sm:text-[32px] lg:text-[34px] font-semibold tracking-[-0.025em] leading-tight text-[#0D0D0D] dark:text-white text-center text-balance ${
                  mode === 'chat' ? 'mb-4 sm:mb-5' : 'mb-5 lg:mb-6'
                }`}
              >
                {modeMeta.heading}
              </h1>

              {mode === 'chat' &&
                (() => {
                  const quickActions = [
                    ...(imageStudioEnabled
                      ? [
                          {
                            key: 'images',
                            label: 'Create Image',
                            section: 'images' as const,
                            hoverBorder: 'hover:border-emerald-500/40',
                            icon: <ImageIcon className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-500 shrink-0" />,
                          },
                        ]
                      : []),
                    ...(videoStudioEnabled
                      ? [
                          {
                            key: 'videos',
                            label: 'Create Video',
                            section: 'videos' as const,
                            hoverBorder: 'hover:border-rose-500/40',
                            icon: <Clapperboard className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-rose-500 shrink-0" />,
                          },
                        ]
                      : []),
                    ...(motionVideoEnabled
                      ? [
                          {
                            key: 'motion-video',
                            label: 'Motion Studio',
                            section: 'motion-video' as const,
                            hoverBorder: 'hover:border-amber-500/40',
                            icon: <Film className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-amber-500 shrink-0" />,
                          },
                        ]
                      : []),
                    {
                      key: 'coding',
                      label: 'Build App',
                      section: 'coding' as const,
                      hoverBorder: 'hover:border-sky-500/40',
                      icon: <Code2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-sky-500 shrink-0" />,
                    },
                    {
                      key: 'writing',
                      label: 'Write & Edit',
                      section: 'writing' as const,
                      hoverBorder: 'hover:border-violet-500/40',
                      icon: <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-violet-500 shrink-0" />,
                    },
                  ];
                  const isOdd = quickActions.length % 2 === 1;
                  return (
                    <div
                      data-testid="home-quick-actions"
                      className="relative grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-center gap-2 sm:gap-2.5 w-full max-w-[360px] sm:max-w-none mx-auto mb-6 lg:mb-7"
                    >
                      {quickActions.map((action, idx) => (
                        <button
                          key={action.key}
                          type="button"
                          onClick={() => onNavigateSection?.(action.section)}
                          className={`h-10 sm:h-9 px-3 sm:px-3.5 w-full sm:w-auto rounded-xl sm:rounded-full border border-[#E4E4E7] dark:border-[#323236] bg-white/95 dark:bg-[#1E1E21]/95 hover:bg-[#F5F5F7] dark:hover:bg-[#28282C] ${action.hoverBorder} inline-flex items-center justify-center gap-2 text-[13px] sm:text-[12.5px] font-medium text-[#18181B] dark:text-[#F4F4F6] shadow-2xs active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-all whitespace-nowrap shrink-0 ${
                            isOdd && idx === quickActions.length - 1 ? 'col-span-2 sm:col-span-1' : ''
                          }`}
                        >
                          {action.icon}
                          <span>{action.label}</span>
                        </button>
                      ))}
                    </div>
                  );
                })()}
            </div>

            {error && (
              <div
                role="alert"
                className="w-full mb-4 rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label="Dismiss error"
                  className="p-0.5 hover:opacity-75"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Centered Composer */}
          <div className="zelora-safe-bottom shrink-0 w-full max-w-3xl mx-auto pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pb-0">
            {composerElement}

            {/* Subtle Desktop Quick Starters for specialized modes (coding, writing, file) */}
            {mode !== 'chat' && (
              <motion.div
                variants={staggerContainerVariants}
                initial="initial"
                animate="animate"
                className="hidden lg:flex mt-5 flex-wrap items-center justify-center gap-2 max-w-2xl mx-auto"
              >
                {QUICK_STARTERS[mode].map((starter) => (
                  <motion.button
                    key={starter.label}
                    variants={staggerItemVariants}
                    type="button"
                    onClick={() => {
                      setInput(starter.prompt);
                      textareaRef.current?.focus();
                    }}
                    className="px-3.5 py-1.5 rounded-full border border-[#E5E5E5] dark:border-[#383838] bg-white dark:bg-[#262626] text-xs font-medium text-[#404040] dark:text-[#D4D4D8] hover:border-[#BDBDBD] dark:hover:border-[#525252] hover:bg-[#F7F7F7] dark:hover:bg-[#303030] hover:-translate-y-[1px] active:scale-[0.98] transition-all duration-150"
                  >
                    {starter.label}
                  </motion.button>
                ))}
              </motion.div>
            )}

            {mode === 'file' && (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => triggerFilePicker('all')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-[#E5E5E5] dark:border-[#3A3A3A] text-xs font-medium text-[#3D3D3D] dark:text-[#D4D4D8] hover:bg-[#F5F5F5] dark:hover:bg-[#2F2F2F] transition-colors"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Choose PDF, DOCX, text, or image files</span>
                </button>
              </div>
            )}
          </div>
        </motion.div>
      ) : (
        <div
          ref={splitContainerRef}
          style={
            {
              ['--chat-pane-width' as string]: `${100 - canvasWidthPct}%`,
              ['--canvas-pane-width' as string]: `${canvasWidthPct}%`,
            }
          }
          className={`flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden ${
            isResizingCanvas ? 'select-none' : ''
          }`}
        >
          <div
            className={`${
              showArtifactCanvas && canvasExpanded
                ? 'hidden'
                : showArtifactCanvas
                ? 'hidden lg:flex lg:w-[var(--chat-pane-width)]'
                : writingCanvas
                ? 'hidden lg:flex lg:w-[54%]'
                : 'flex-1 w-full'
            } flex flex-col min-h-0 min-w-0 overflow-hidden ${
              isResizingCanvas ? '' : 'transition-[width] duration-200 ease-out'
            }`}
          >
          <div
            ref={scrollContainerRef}
            data-testid="chat-message-scroller"
            className="flex-1 min-h-0 min-w-0 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain [-webkit-overflow-scrolling:touch] px-3.5 sm:px-6 pt-3.5 pb-8"
          >
            <div ref={messagesContentRef} className="w-full max-w-3xl min-w-0 mx-auto space-y-5 sm:space-y-6">
              {messages.map((msg, idx) => {
                const isLastAssistant = msg.role !== 'user' && idx === messages.length - 1;
                const isEditingThis = editingMessageId === msg.id;
                const rawMsgArtifacts =
                  supportsUnifiedCanvas && msg.role === 'assistant'
                    ? extractArtifactsFromMessage({ messageId: msg.id, content: msg.content })
                    : [];
                const msgArtifacts =
                  mode === 'coding'
                    ? rawMsgArtifacts
                    : rawMsgArtifacts.filter((art) => art.isPreviewable);
                const primaryArtifact = msgArtifacts[0] || null;
                const hasCodingAgentActivity = Boolean(
                  msg.role === 'assistant' &&
                    msg.agentSteps?.some((s) =>
                      ['write_file', 'edit_file', 'verify_preview', 'read_file'].includes(
                        s.toolName || ''
                      )
                    )
                );
                const isCodingMessage =
                  mode === 'coding' || msgArtifacts.length > 0 || hasCodingAgentActivity;
                const msgProgressFiles =
                  isCodingMessage && supportsUnifiedCanvas && msg.role === 'assistant'
                    ? extractCodingProgressFiles(msg.content, false)
                    : [];
                const codingFallbackSummary = primaryArtifact
                  ? `Built **${primaryArtifact.title}** (${
                      primaryArtifact.framework === 'nextjs'
                        ? 'Next.js App Router'
                        : primaryArtifact.framework.toUpperCase()
                    }) with ${primaryArtifact.files.length} runnable file${
                      primaryArtifact.files.length > 1 ? 's' : ''
                    } including \`${primaryArtifact.entryFilePath}\`. Your live preview is running in the Browser Canvas and ready for 1-click ZIP download.`
                  : '';
                return (
                  <div key={msg.id} className="space-y-2">
                    {isCodingMessage &&
                      msg.role === 'assistant' &&
                      (msgProgressFiles.length > 0 || primaryArtifact || (msg.agentSteps && msg.agentSteps.length > 0)) && (
                        <CodingProgressCard
                          isStreaming={false}
                          artifact={primaryArtifact}
                          streamedFiles={msgProgressFiles}
                          agentSteps={msg.agentSteps}
                          onOpenFile={(filePath) => {
                            if (!primaryArtifact) return;
                            setSelectedArtifactId(primaryArtifact.id);
                            setCanvasOpen(true);
                            setRequestedCodeFocus({
                              artifactId: primaryArtifact.id,
                              filePath,
                              nonce: Date.now(),
                            });
                          }}
                          onOpenPreview={() => {
                            if (!primaryArtifact) return;
                            setSelectedArtifactId(primaryArtifact.id);
                            setCanvasOpen(true);
                          }}
                        />
                      )}
                    {!isCodingMessage &&
                      msg.role === 'assistant' &&
                      msg.agentSteps &&
                      msg.agentSteps.length > 0 && (
                        <AgentTimelineCard steps={msg.agentSteps} isStreaming={false} />
                      )}
                    <ChatMessageRow
                      msg={msg}
                      isLastAssistant={isLastAssistant}
                      isGuest={isGuest}
                      isStreaming={isStreaming}
                      isCopied={copiedId === msg.id}
                      isEditing={isEditingThis}
                      collapseCodeBlocks={showArtifactCanvas}
                      hideCodeBlocks={isCodingMessage}
                      codingFallbackSummary={codingFallbackSummary}
                      editDraft={isEditingThis ? editDraft : ''}
                      onEditDraftChange={setEditDraft}
                      onStartEdit={handleStartEditMessage}
                      onCancelEdit={handleCancelEditMessage}
                      onSaveEdit={stableSaveEdit}
                      onCopy={handleCopyMessage}
                      onRegenerate={stableRegenerate}
                      onFeedback={handleMessageFeedback}
                      onShare={!isGuest && conversation?.id ? handleShareConversation : undefined}
                      isShared={shareCopied}
                      onReadAloud={handleReadAloud}
                      isSpeaking={speakingMsgId === msg.id}
                      providerFamily={selectedProviderFamily}
                      onClarifyReply={stableClarifyReply}
                    />
                    {isLastAssistant &&
                      !isStreaming &&
                      !parseClarifyResponse(msg.content, false).clarify &&
                      (msg.content.trim().length >= 220 ||
                        /\n[-*#]|\n\d+\.|```/.test(msg.content)) && (
                      <div className="flex flex-wrap items-center gap-1.5 pl-1 pt-0.5">
                        {(/[\u0980-\u09FF]/.test(msg.content)
                          ? [
                              { label: 'আরও বিস্তারিত বলো', prompt: 'এটি আরও বিস্তারিতভাবে বুঝিয়ে বলো।' },
                              { label: 'সহজ উদাহরণ দাও', prompt: 'এটির একটি সহজ বাস্তব উদাহরণ দাও।' },
                              { label: 'পয়েন্ট আকারে দাও', prompt: 'সংক্ষেপে মূল পয়েন্টগুলো বুলেট আকারে সাজিয়ে দাও।' },
                            ]
                          : [
                              { label: 'Explain in detail', prompt: 'Explain this in more detail.' },
                              { label: 'Give an example', prompt: 'Give a practical real-world example of this.' },
                              { label: 'Summarize bullets', prompt: 'Summarize the key takeaways in bullet points.' },
                            ]
                        ).map((chip) => (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() => handleCanvasQuickAction(chip.prompt)}
                            className="px-2.5 py-1 rounded-full border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#222224] hover:bg-[#F0F0F2] dark:hover:bg-[#2D2D32] text-[11.5px] font-medium text-[#52525B] dark:text-[#D4D4D8] transition-colors"
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {msg.role === 'assistant' && !isStreaming && msg.content.length > 180 && msgArtifacts.length === 0 && (
                      <div className="pl-1">
                        <button
                          type="button"
                          onClick={() =>
                            setWritingCanvas({
                              title: conversation?.title || 'Document Canvas',
                              content: msg.content,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Open in Canvas</span>
                        </button>
                      </div>
                    )}
                    {isLastAssistant && !isStreaming && branchState && branchState.versions.length > 1 && (
                      <div className="inline-flex items-center gap-1 pl-1 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                        <button
                          type="button"
                          disabled={branchState.activeIdx <= 0}
                          onClick={() => {
                            const nextIdx = Math.max(0, branchState.activeIdx - 1);
                            const target = branchState.versions[nextIdx];
                            if (!target) return;
                            setBranchState({ ...branchState, activeIdx: nextIdx });
                            onMessagesChange((prev) => [...prev.slice(0, -1), target]);
                          }}
                          className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                          aria-label="Previous response version"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="font-mono text-[11px]">
                          {branchState.activeIdx + 1} / {branchState.versions.length}
                        </span>
                        <button
                          type="button"
                          disabled={branchState.activeIdx >= branchState.versions.length - 1}
                          onClick={() => {
                            const nextIdx = Math.min(branchState.versions.length - 1, branchState.activeIdx + 1);
                            const target = branchState.versions[nextIdx];
                            if (!target) return;
                            setBranchState({ ...branchState, activeIdx: nextIdx });
                            onMessagesChange((prev) => [...prev.slice(0, -1), target]);
                          }}
                          className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                          aria-label="Next response version"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {msgArtifacts.length > 0 && (
                      <div className="flex flex-wrap gap-2 pl-1">
                        {msgArtifacts.map((art) => {
                          const isActive = showArtifactCanvas && selectedArtifactId === art.id;
                          const isNext = art.framework === 'nextjs' || art.files.length > 1;
                          const isMenuOpen = cardMenuArtifactId === art.id;
                          const isCardCopied = cardCopiedArtifactId === art.id;
                          return (
                            <div
                              key={art.id}
                              className={`relative inline-flex items-center gap-1.5 rounded-2xl border p-1.5 transition-all max-w-full ${
                                isActive
                                  ? 'border-[#4F6BFF] bg-amber-500/[0.06] dark:bg-amber-500/10'
                                  : 'border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#242424] hover:border-[#4F6BFF]/50'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setCardMenuArtifactId(null);
                                  setSelectedArtifactId(art.id);
                                  setCanvasOpen(true);
                                }}
                                className="inline-flex items-center gap-2.5 px-2 py-0.5 text-left min-w-0"
                              >
                                <span className="w-8 h-8 rounded-xl bg-white dark:bg-[#1A1A1A] border border-[#E5E5E5] dark:border-[#383838] flex items-center justify-center shrink-0">
                                  <Eye className="w-4 h-4 text-amber-500" />
                                </span>
                                <span className="min-w-0">
                                  <span className="block text-xs font-semibold text-[#18181B] dark:text-[#ECECEC] truncate max-w-[160px] sm:max-w-[210px]">
                                    {art.title}
                                  </span>
                                  <span className="block text-[10.5px] text-[#6B6B6B] dark:text-[#A1A1AA] truncate">
                                    {isNext
                                      ? `Next.js App · ${art.files.length} files`
                                      : `${art.framework.toUpperCase()} · ${art.fileName}`}
                                  </span>
                                </span>
                              </button>

                              {/* Lipika AI-style split [ Copy | ▾ ] with Download ZIP inside dropdown */}
                              <div className="relative inline-flex items-stretch rounded-xl border border-[#E4E4E7] dark:border-[#363636] bg-white dark:bg-[#1A1A1A] shrink-0">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setCardMenuArtifactId(null);
                                    try {
                                      await navigator.clipboard.writeText(art.code);
                                      setCardCopiedArtifactId(art.id);
                                      setTimeout(() => setCardCopiedArtifactId(null), 1800);
                                    } catch {
                                      // Ignore clipboard error
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-l-xl hover:bg-[#F5F5F5] dark:hover:bg-[#2B2B2B] text-[11px] font-medium text-[#18181B] dark:text-[#ECECEC] transition-colors"
                                >
                                  {isCardCopied ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                                      <span>Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCardMenuArtifactId((prev) =>
                                      prev === art.id ? null : art.id
                                    )
                                  }
                                  aria-label={`Export options for ${art.title}`}
                                  aria-expanded={isMenuOpen}
                                  className="px-1.5 py-1.5 rounded-r-xl border-l border-[#E4E4E7] dark:border-[#363636] hover:bg-[#F5F5F5] dark:hover:bg-[#2B2B2B] text-[#5C5C5C] dark:text-[#A1A1AA] transition-colors flex items-center"
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>

                                {isMenuOpen && (
                                  <div
                                    role="menu"
                                    className="absolute right-0 bottom-full mb-1.5 z-40 w-52 rounded-xl border border-[#E5E5E5] dark:border-[#363636] bg-white dark:bg-[#222222] shadow-xl p-1.5"
                                  >
                                    {isNext && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setCardMenuArtifactId(null);
                                          triggerProjectZipDownload(art);
                                        }}
                                        className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E] flex items-center gap-2 text-xs font-semibold text-[#0D0D0D] dark:text-white"
                                      >
                                        <FolderArchive className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                        <span>Download ZIP ({art.files.length} files)</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setCardMenuArtifactId(null);
                                        triggerSingleFileDownload(art.fileName, art.code);
                                      }}
                                      className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E] flex items-center gap-2 text-xs text-[#18181B] dark:text-[#ECECEC]"
                                    >
                                      <Download className="w-3.5 h-3.5 shrink-0" />
                                      <span className="truncate">
                                        Download {art.fileName.split('/').pop()}
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {isStreaming && (
                <article className="w-full min-w-0 max-w-full space-y-3">
                  {streamingMedia.length > 0 && (
                    <div className="space-y-2.5">
                      {streamingMedia.map((media) => (
                        <ChatFileArtifactCard key={media.id} media={media} />
                      ))}
                    </div>
                  )}

                  {mode === 'coding' ||
                  (mode === 'chat' &&
                    (extractArtifactsFromMessage({
                      messageId: 'streaming-artifact',
                      content: streamingText,
                      isStreaming: true,
                    }).some((art) => art.isPreviewable) ||
                      agentSteps.some((s) =>
                        ['write_file', 'edit_file', 'verify_preview', 'read_file'].includes(s.toolName || '')
                      ) ||
                      agentStages.some((s) => ['architect', 'builder', 'reviewer'].includes(s.stage)))) ? (
                    <>
                      <CodingProgressCard
                        isStreaming
                        artifact={codingArtifacts[codingArtifacts.length - 1] || null}
                        streamedFiles={extractCodingProgressFiles(streamingText, true)}
                        agentStages={agentStages}
                        agentSteps={agentSteps}
                      />
                      {(() => {
                        const liveProse = stripCodeBlocksForCodingChat(streamingText);
                        return liveProse ? (
                          <motion.div
                            key="streaming-coding-prose"
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                            className="w-full min-w-0 max-w-full font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] text-[16px] leading-[1.7] text-[#0D0D0D] dark:text-[#ECECEC]"
                          >
                            <MarkdownRenderer content={liveProse} isStreaming />
                          </motion.div>
                        ) : null;
                      })()}
                      <ThinkingStatusIndicator
                        mode={mode}
                        prompt={thinkingContext.prompt}
                        hasAttachments={thinkingContext.hasAttachments}
                        isRegenerating={thinkingContext.isRegenerating}
                        isStreamingTokens={Boolean(streamingText)}
                        onStop={handleStop}
                      />
                    </>
                  ) : (
                    <>
                      {(agentSteps.length > 0 || reasoningEffort !== 'off' || mode === 'writing') && (
                        <AgentTimelineCard
                          steps={agentSteps}
                          isStreaming
                          startedAt={streamStartedAtRef.current}
                          isGeneratingTokens={Boolean(streamingText)}
                        />
                      )}
                      {streamingReasoning && (
                        <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#222222] overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setStreamingReasoningOpen((prev) => !prev)}
                            aria-expanded={streamingReasoningOpen}
                            className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:bg-[#F2F2F2] dark:hover:bg-[#2B2B2B] transition-colors"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Brain className="w-3.5 h-3.5 text-amber-500 animate-pulse shrink-0" />
                              <span>{streamingText ? 'Thought process' : 'Thinking...'}</span>
                            </span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                streamingReasoningOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                          {streamingReasoningOpen && (
                            <div className="px-3.5 pb-3 pt-1 text-[13px] leading-relaxed text-[#52525B] dark:text-[#A1A1AA] whitespace-pre-wrap break-words border-t border-[#ECECEC] dark:border-[#303030] max-h-60 overflow-y-auto">
                              {streamingReasoning}
                            </div>
                          )}
                        </div>
                      )}
                      <AnimatePresence mode="wait" initial={false}>
                      {streamingText ? (
                        <motion.div
                          key="streaming-content"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                          className="w-full min-w-0 max-w-full"
                        >
                          <div className="w-full min-w-0 max-w-full font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] text-[16px] leading-[1.7] text-[#0D0D0D] dark:text-[#ECECEC]">
                            <MarkdownRenderer
                              content={streamingText}
                              collapseCodeBlocks={showArtifactCanvas}
                              isStreaming
                            />
                          </div>
                          {streamingGrounding.filter((s) => s?.url && isSafeHttpUrl(s.url)).length > 0 && (
                            <div className="mt-3 pt-2.5 border-t border-[#EFEFEF] dark:border-[#2E2E2E]">
                              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF] mb-1.5">
                                <Globe className="w-3.5 h-3.5 text-amber-500" />
                                <span>Sources</span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {streamingGrounding
                                  .filter((s) => s?.url && isSafeHttpUrl(s.url))
                                  .map((src, idx) => (
                                    <a
                                      key={`${src.url}-${idx}`}
                                      href={src.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 max-w-[240px] px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#363636] bg-[#FAFAFA] dark:bg-[#242424] hover:border-amber-500/60 text-[11.5px] text-[#27272A] dark:text-[#D4D4D8] transition-colors"
                                    >
                                      <span className="truncate">{src.title || src.url}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                                    </a>
                                  ))}
                              </div>
                            </div>
                          )}
                          <ThinkingStatusIndicator
                            mode={mode}
                            prompt={thinkingContext.prompt}
                            hasAttachments={thinkingContext.hasAttachments}
                            isRegenerating={thinkingContext.isRegenerating}
                            isStreamingTokens
                            onStop={handleStop}
                          />
                        </motion.div>
                      ) : (() => {
                        const streamingIntent = detectUnifiedChatIntent({
                          prompt: thinkingContext.prompt,
                          mode,
                        });
                        if (streamingIntent.kind === 'image' && streamingMedia.length === 0) {
                          return (
                            <CreatingImageCard
                              key="creating-image-card"
                              aspectRatio={streamingIntent.imageAspectRatio}
                            />
                          );
                        }
                        return (
                          <ThinkingStatusIndicator
                            key="waiting-status"
                            mode={mode}
                            prompt={thinkingContext.prompt}
                            hasAttachments={thinkingContext.hasAttachments}
                            isRegenerating={thinkingContext.isRegenerating}
                            onStop={handleStop}
                          />
                        );
                      })()}
                    </AnimatePresence>
                    </>
                  )}
                </article>
              )}

              <div ref={scrollEndRef} />
            </div>
          </div>

          {error && (
            <div className="shrink-0 px-4 sm:px-6 pb-2">
              <div
                role="alert"
                className="max-w-3xl mx-auto rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!isGuest &&
                  !error.toLowerCase().includes('openrouter') &&
                  !error.toLowerCase().includes('api key') &&
                  (error.toLowerCase().includes('upgrade') ||
                    error.toLowerCase().includes('insufficient credits')) ? (
                    <button
                      type="button"
                      onClick={onOpenUpgrade}
                      className="underline font-medium whitespace-nowrap"
                    >
                      View Plans
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    aria-label="Dismiss error"
                    className="p-0.5 hover:opacity-75"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bottom Floating Pill Composer permanently anchored above keyboard/safe-area */}
          <div
            data-testid="chat-composer-dock"
            className="zelora-safe-bottom relative shrink-0 w-full max-w-full px-3 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1.5 bg-white dark:bg-[#212121]"
          >
            <AnimatePresence>
              {showScrollToBottom && (
                <motion.button
                  key="scroll-to-bottom-btn"
                  type="button"
                  data-testid="scroll-to-bottom-btn"
                  aria-label="Scroll to latest message"
                  initial={{ opacity: 0, y: 10, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.9 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  onClick={() => scrollToBottom('smooth')}
                  className="absolute -top-11 left-1/2 -translate-x-1/2 z-20 w-9 h-9 rounded-full bg-white dark:bg-[#2E2E2E] border border-[#E5E5E5] dark:border-[#424242] shadow-[0_4px_14px_rgba(0,0,0,0.12)] inline-flex items-center justify-center text-[#0D0D0D] dark:text-[#ECECEC] hover:bg-[#F5F5F5] dark:hover:bg-[#383838] active:scale-95 transition-colors"
                >
                  <ArrowDown className="w-4 h-4 stroke-[2.2]" />
                </motion.button>
              )}
            </AnimatePresence>
            {composerElement}
          </div>
          </div>

          {showArtifactCanvas && !canvasExpanded && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize artifact canvas"
              title="Drag to resize canvas (double-click to reset)"
              onMouseDown={() => setIsResizingCanvas(true)}
              onDoubleClick={() => setCanvasWidthPct(58)}
              className={`hidden lg:flex w-2 shrink-0 cursor-col-resize items-center justify-center group border-x transition-colors ${
                isResizingCanvas
                  ? 'bg-amber-500/20 border-[#4F6BFF]/40'
                  : 'bg-[#F3F3F4] dark:bg-[#191919] border-[#E6E6E6] dark:border-[#2B2B2B] hover:bg-amber-500/15'
              }`}
            >
              <GripVertical className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-amber-500 transition-colors" />
            </div>
          )}

          <AnimatePresence>
            {showArtifactCanvas && (
              <motion.div
                key="coding-artifact-canvas-pane"
                variants={canvasSplitVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className={`${
                  canvasExpanded
                    ? 'flex-1 w-full'
                    : 'flex-1 lg:flex-none lg:w-[var(--canvas-pane-width)]'
                } min-h-0 h-full overflow-hidden flex flex-col ${
                  isResizingCanvas ? '' : 'transition-[width] duration-200 ease-out'
                }`}
              >
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center bg-[#FAFAFB] dark:bg-[#19191B] text-xs font-medium text-[#6B6B6B] dark:text-[#A1A1AA]">
                      Loading Code Studio Canvas…
                    </div>
                  }
                >
                  <CodingArtifactCanvas
                    artifacts={codingArtifacts}
                    activeArtifactId={selectedArtifactId}
                    onSelectArtifact={setSelectedArtifactId}
                    requestedCodeFocus={requestedCodeFocus}
                    isStreaming={isStreaming}
                    isResizing={isResizingCanvas}
                    isExpanded={canvasExpanded}
                    onToggleExpand={() => setCanvasExpanded((prev) => !prev)}
                    onClose={() => {
                      setCanvasExpanded(false);
                      setCanvasOpen(false);
                    }}
                    onQuickAction={handleCanvasQuickAction}
                  />
                </Suspense>
              </motion.div>
            )}
            {!showArtifactCanvas && writingCanvas && (
              <motion.div
                key="writing-document-canvas-pane"
                variants={canvasSplitVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="flex-1 lg:flex-none lg:w-[46%] min-h-0 h-full overflow-hidden flex flex-col"
              >
                <Suspense fallback={null}>
                  <WritingDocumentCanvas
                    title={writingCanvas.title}
                    content={writingCanvas.content}
                    modelId={activeModel?.id}
                    onChangeContent={(next) =>
                      setWritingCanvas((prev) => (prev ? { ...prev, content: next } : null))
                    }
                    onClose={() => setWritingCanvas(null)}
                  />
                </Suspense>
              </motion.div>
            )}
            {!showArtifactCanvas && !writingCanvas && liveBrowserOpen && liveBrowserFrames.length > 0 && (
              <motion.div
                key="live-browser-pane"
                variants={canvasSplitVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="flex-1 lg:flex-none lg:w-[48%] min-h-0 h-full overflow-hidden flex flex-col"
              >
                <Suspense fallback={null}>
                  <LiveBrowserPane
                    frames={liveBrowserFrames}
                    activeIndex={liveBrowserIndex}
                    onSelectIndex={setLiveBrowserIndex}
                    isLive={isStreaming}
                    onClose={() => setLiveBrowserOpen(false)}
                  />
                </Suspense>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Full-Screen ChatGPT-Style Live Voice Listener (loaded on demand) */}
      {voiceChatOpen && (
        <Suspense fallback={null}>
          <VoiceChatOverlay
            open={voiceChatOpen}
            modelName={activeModel?.displayName || siteName}
            siteName={siteName}
            isStreaming={isStreaming}
            streamingText={streamingText}
            latestReply={latestVoiceReply}
            voiceServerAvailable={voiceServerAvailable}
            onSendVoicePrompt={submitVoicePrompt}
            onStopStreaming={handleStop}
            onNewChat={onNewChat}
            onClose={handleCloseVoiceChat}
          />
        </Suspense>
      )}

      {!isGuest && (
        <SkillsManagerModal
          open={skillsModalOpen}
          initialMode={skillsModalMode}
          editingSkill={editingSkill}
          onClose={() => {
            setSkillsModalOpen(false);
            setEditingSkill(null);
          }}
          onSkillSaved={handleSkillSaved}
        />
      )}

      {promptLibraryOpen && (
        <Suspense fallback={null}>
          <PromptLibraryModal
            open={promptLibraryOpen}
            onClose={() => setPromptLibraryOpen(false)}
            onSelectPrompt={(template) => {
              setInput(template);
              setTimeout(() => textareaRef.current?.focus(), 40);
            }}
          />
        </Suspense>
      )}

      {assistantsModalOpen && !isGuest && (
        <Suspense fallback={null}>
          <MyAssistantsModal
            open={assistantsModalOpen}
            activeAssistantId={activeAssistant?.id ?? null}
            onClose={() => setAssistantsModalOpen(false)}
            onSelectAssistant={(a) => setActiveAssistant(a)}
          />
        </Suspense>
      )}
    </div>
  );
}
