import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { renderVsCodeHighlightedCode } from '../lib/vsCodeHighlighter';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileJson,
  FileText,
  FolderArchive,
  FolderOpen,
  GitCompare,
  Globe,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  PanelLeft,
  Plus,
  RotateCw,
  Search,
  Share2,
  Smartphone,
  Sparkles,
  Tablet,
  Terminal,
  Wand2,
  X,
} from 'lucide-react';
import {
  buildArtifactSrcDoc,
  type ArtifactProjectFile,
  type ParsedCodingArtifact,
} from '../lib/artifactParser';
import {
  triggerProjectZipDownload,
  triggerSingleFileDownload,
} from '../lib/artifactExportUtils';
import { createPreviewSession } from '../lib/api';

export { triggerProjectZipDownload, triggerSingleFileDownload };

interface ConsoleEntry {
  id: number;
  level: 'log' | 'warn' | 'error';
  message: string;
}

interface PreviewRuntimeState {
  sessionId: string;
  url: string;
  routes: string[];
  compileError?: string;
  compileTimeMs?: number;
}

interface BrowserTab {
  id: string;
  title: string;
  viewMode: 'preview' | 'code' | 'newtab';
  artifactId: string | null;
  customUrl?: string;
  routeHistory: string[];
  routeHistoryIndex: number;
}

interface CodingArtifactCanvasProps {
  artifacts: ParsedCodingArtifact[];
  activeArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  requestedCodeFocus?: { artifactId: string; filePath?: string; nonce: number } | null;
  isStreaming: boolean;
  isResizing?: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
  onQuickAction: (prompt: string) => void;
}

type ViewportPreset = 'desktop' | 'tablet' | 'mobile';

const VIEWPORT_OPTIONS: Array<{
  id: ViewportPreset;
  label: string;
  hint: string;
}> = [
  { id: 'desktop', label: 'Desktop', hint: 'Full width' },
  { id: 'tablet', label: 'Tablet', hint: '768px' },
  { id: 'mobile', label: 'Mobile', hint: '390px' },
];

function ViewportIcon({
  preset,
  className = 'w-3.5 h-3.5',
}: {
  preset: ViewportPreset;
  className?: string;
}) {
  if (preset === 'mobile') return <Smartphone className={className} />;
  if (preset === 'tablet') return <Tablet className={className} />;
  return <Monitor className={className} />;
}

function formatByteSize(text: string): string {
  const bytes = new Blob([text]).size;
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fileIconForPath(filePath: string) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.json')) {
    return <FileJson className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (lower.endsWith('.md') || lower === '.gitignore') {
    return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
  }
  if (lower.endsWith('.css')) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  }
  return <FileCode2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
}

function normalizeCustomBrowserUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (/^(?:javascript|data|vbscript|file):/i.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(?:localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  if (trimmed.startsWith('/')) {
    return `${window.location.origin}${trimmed}`;
  }
  return null;
}

export function CodingArtifactCanvas({
  artifacts,
  activeArtifactId,
  onSelectArtifact,
  requestedCodeFocus = null,
  isStreaming,
  isResizing = false,
  isExpanded,
  onToggleExpand,
  onClose,
  onQuickAction,
}: CodingArtifactCanvasProps) {
  const requestedArtifact = useMemo(() => {
    if (artifacts.length === 0) return null;
    return artifacts.find((a) => a.id === activeArtifactId) || artifacts[artifacts.length - 1];
  }, [artifacts, activeArtifactId]);

  const [browserTabs, setBrowserTabs] = useState<BrowserTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [viewport, setViewport] = useState<ViewportPreset>('desktop');
  const [copied, setCopied] = useState(false);
  const [previewLinkCopied, setPreviewLinkCopied] = useState(false);
  const [refreshSeed, setRefreshSeed] = useState(0);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [autoFixEnabled, setAutoFixEnabled] = useState(false);
  const [consoleEntries, setConsoleEntries] = useState<ConsoleEntry[]>([]);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [codeSearchOpen, setCodeSearchOpen] = useState(false);
  const [codeSearchQuery, setCodeSearchQuery] = useState('');
  const [codeSearchMatchIdx, setCodeSearchMatchIdx] = useState(0);
  const [showDiffView, setShowDiffView] = useState(false);
  const [previousFileContents, setPreviousFileContents] = useState<Record<string, string>>({});

  // Dropdown menus
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [viewportMenuOpen, setViewportMenuOpen] = useState(false);
  const [mobileFileMenuOpen, setMobileFileMenuOpen] = useState(false);
  const [routeMenuOpen, setRouteMenuOpen] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(true);

  const [selectedFilePath, setSelectedFilePath] = useState<string>('');
  const [editedFilesMap, setEditedFilesMap] = useState<Record<string, string>>({});

  // Real localhost runtime preview state keyed by artifactId
  const [previewSessions, setPreviewSessions] = useState<Record<string, PreviewRuntimeState>>({});
  const [isBundlingPreview, setIsBundlingPreview] = useState(false);
  const [fallbackSrcDocs, setFallbackSrcDocs] = useState<Record<string, string>>({});
  const [addressBarInput, setAddressBarInput] = useState('localhost:3100');
  const [newTabCustomUrlInput, setNewTabCustomUrlInput] = useState('http://localhost:3000');
  const [newTabUrlError, setNewTabUrlError] = useState<string | null>(null);
  const [rebuildNonce, setRebuildNonce] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const codeEditorRef = useRef<HTMLTextAreaElement | null>(null);
  const codeHighlightRef = useRef<HTMLPreElement | null>(null);
  const codeGutterRef = useRef<HTMLDivElement | null>(null);
  const codeSearchInputRef = useRef<HTMLInputElement | null>(null);
  const lastSeenFilesRef = useRef<Record<string, string>>({});
  const lastAutoFixedErrorRef = useRef<string | null>(null);
  const consoleIdRef = useRef(0);
  const tabCounterRef = useRef(1);
  const wasStreamingRef = useRef(isStreaming);
  const lastSyncedArtifactIdRef = useRef<string | null>(null);
  const browserTabsRef = useRef<BrowserTab[]>(browserTabs);
  browserTabsRef.current = browserTabs;
  const sessionIdByArtifactRef = useRef<Record<string, string>>({});
  const expiredRebuildCountRef = useRef<Record<string, number>>({});

  // Jump cleanly to Code tab + requested file when user clicks a file pill inside CodingProgressCard
  useEffect(() => {
    if (!requestedCodeFocus) return;
    const { artifactId, filePath } = requestedCodeFocus;
    const targetArt = artifacts.find((a) => a.id === artifactId);
    if (!targetArt) return;

    lastSyncedArtifactIdRef.current = artifactId;
    const currentTabs = browserTabsRef.current;
    const existingTab = currentTabs.find(
      (t) => t.artifactId === artifactId && !t.customUrl
    );
    if (existingTab) {
      const updated = currentTabs.map((t) =>
        t.id === existingTab.id ? { ...t, viewMode: 'code' as const } : t
      );
      browserTabsRef.current = updated;
      setBrowserTabs(updated);
      setActiveTabId(existingTab.id);
    } else {
      const nextId = `btab-${tabCounterRef.current++}`;
      const newTab: BrowserTab = {
        id: nextId,
        title: targetArt.title,
        viewMode: 'code',
        artifactId,
        routeHistory: ['/'],
        routeHistoryIndex: 0,
      };
      const updated = [...currentTabs, newTab];
      browserTabsRef.current = updated;
      setBrowserTabs(updated);
      setActiveTabId(nextId);
    }
    if (filePath) {
      setSelectedFilePath(filePath);
    }
    setExplorerOpen(true);
  }, [requestedCodeFocus?.nonce]);

  // Sync or open browser tab when requestedArtifact changes, upgrading streaming tab in-place
  useEffect(() => {
    if (!requestedArtifact) return;
    const currentTabs = browserTabsRef.current;

    if (requestedArtifact.id.startsWith('streaming-artifact-')) {
      const existingStreamTab = currentTabs.find(
        (t) => t.artifactId && t.artifactId.startsWith('streaming-artifact-')
      );
      if (existingStreamTab) {
        if (existingStreamTab.title !== requestedArtifact.title) {
          const updated = currentTabs.map((t) =>
            t.id === existingStreamTab.id ? { ...t, title: requestedArtifact.title } : t
          );
          browserTabsRef.current = updated;
          setBrowserTabs(updated);
        }
        return;
      }
    }

    if (!requestedArtifact.id.startsWith('streaming-artifact-')) {
      const streamTab = currentTabs.find(
        (t) => t.artifactId && t.artifactId.startsWith('streaming-artifact-')
      );
      if (streamTab) {
        lastSyncedArtifactIdRef.current = requestedArtifact.id;
        const updated = currentTabs.map((t) =>
          t.id === streamTab.id
            ? { ...t, title: requestedArtifact.title, artifactId: requestedArtifact.id }
            : t
        );
        browserTabsRef.current = updated;
        setBrowserTabs(updated);
        setActiveTabId(streamTab.id);
        return;
      }
    }

    if (lastSyncedArtifactIdRef.current === requestedArtifact.id && currentTabs.length > 0) {
      return;
    }
    lastSyncedArtifactIdRef.current = requestedArtifact.id;

    const existing = currentTabs.find(
      (t) => t.artifactId === requestedArtifact.id && !t.customUrl
    );
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }

    const nextId = `btab-${tabCounterRef.current++}`;
    const newTab: BrowserTab = {
      id: nextId,
      title: requestedArtifact.title,
      viewMode: requestedArtifact.isPreviewable ? 'preview' : 'code',
      artifactId: requestedArtifact.id,
      routeHistory: ['/'],
      routeHistoryIndex: 0,
    };
    const updated = [...currentTabs, newTab];
    browserTabsRef.current = updated;
    setBrowserTabs(updated);
    setActiveTabId(nextId);
  }, [requestedArtifact?.id, requestedArtifact?.title, requestedArtifact?.isPreviewable]);

  const activeTab = useMemo(() => {
    if (browserTabs.length === 0) return null;
    return browserTabs.find((t) => t.id === activeTabId) || browserTabs[0];
  }, [browserTabs, activeTabId]);

  const tabArtifact = useMemo(() => {
    if (activeTab?.artifactId) {
      return artifacts.find((a) => a.id === activeTab.artifactId) || requestedArtifact;
    }
    return requestedArtifact;
  }, [activeTab?.artifactId, artifacts, requestedArtifact]);

  // Smooth streaming flow: stream in Code view for the active artifact tab, auto-reveal Browser when ready
  useEffect(() => {
    if (!tabArtifact || !activeTab) return;
    if (activeTab.viewMode === 'newtab' || activeTab.customUrl) {
      wasStreamingRef.current = isStreaming;
      return;
    }
    if (isStreaming) {
      if (!wasStreamingRef.current) {
        setBrowserTabs((prev) =>
          prev.map((t) => (t.id === activeTab.id ? { ...t, viewMode: 'code' } : t))
        );
      }
    } else if (wasStreamingRef.current) {
      const nextMode = tabArtifact.isPreviewable ? 'preview' : 'code';
      setBrowserTabs((prev) =>
        prev.map((t) => (t.id === activeTab.id ? { ...t, viewMode: nextMode } : t))
      );
      setRuntimeError(null);
    }
    wasStreamingRef.current = isStreaming;
  }, [tabArtifact?.id, tabArtifact?.isPreviewable, isStreaming, activeTab?.id]);

  const anyMenuOpen =
    copyMenuOpen || viewportMenuOpen || mobileFileMenuOpen || routeMenuOpen || refineOpen;

  const closeAllMenus = () => {
    setCopyMenuOpen(false);
    setViewportMenuOpen(false);
    setMobileFileMenuOpen(false);
    setRouteMenuOpen(false);
    setRefineOpen(false);
  };

  useEffect(() => {
    if (!anyMenuOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        closeAllMenus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [anyMenuOpen]);

  const projectFiles: ArtifactProjectFile[] = useMemo(() => {
    if (!tabArtifact) return [];
    const baseFiles =
      tabArtifact.files.length > 0
        ? tabArtifact.files
        : [
            {
              path: tabArtifact.entryFilePath || tabArtifact.fileName || 'app/page.tsx',
              language: tabArtifact.language,
              content: tabArtifact.code,
            },
          ];
    return baseFiles.map((f) => {
      const editKey = `${tabArtifact.id}::${f.path}`;
      return typeof editedFilesMap[editKey] === 'string'
        ? { ...f, content: editedFilesMap[editKey] }
        : f;
    });
  }, [tabArtifact, editedFilesMap]);

  useEffect(() => {
    if (!tabArtifact || projectFiles.length === 0) return;
    const stillExists = projectFiles.some((f) => f.path === selectedFilePath);
    if (!stillExists) {
      setSelectedFilePath(
        tabArtifact.entryFilePath ||
          projectFiles.find((f) => !f.isScaffold)?.path ||
          projectFiles[0].path
      );
    }
  }, [tabArtifact?.id, projectFiles, selectedFilePath]);

  const activeFile = useMemo(() => {
    if (projectFiles.length === 0) return null;
    return projectFiles.find((f) => f.path === selectedFilePath) || projectFiles[0];
  }, [projectFiles, selectedFilePath]);

  useEffect(() => {
    if (isStreaming && activeTab?.viewMode === 'code' && codeEditorRef.current) {
      codeEditorRef.current.scrollTop = codeEditorRef.current.scrollHeight;
    }
  }, [isStreaming, activeTab?.viewMode, activeFile?.content]);

  // Listen to bridge messages strictly from the active preview iframe
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      if (!ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'sostaai-artifact-error' && typeof ev.data.message === 'string') {
        setRuntimeError(ev.data.message);
      } else if (
        ev.data.type === 'sostaai-artifact-console' &&
        typeof ev.data.message === 'string'
      ) {
        const level =
          ev.data.level === 'error' || ev.data.level === 'warn' ? ev.data.level : 'log';
        consoleIdRef.current += 1;
        setConsoleEntries((prev) => [
          ...prev.slice(-49),
          { id: consoleIdRef.current, level, message: ev.data.message },
        ]);
      } else if (ev.data.type === 'sostaai-preview-navigate' && typeof ev.data.route === 'string') {
        const nextRoute = ev.data.route;
        const targetTabId = activeTab?.id || activeTabId;
        setBrowserTabs((prev) =>
          prev.map((t) => {
            if (t.id !== targetTabId) return t;
            const sliced = t.routeHistory.slice(0, t.routeHistoryIndex + 1);
            if (sliced[sliced.length - 1] === nextRoute) return t;
            const updated = [...sliced, nextRoute];
            return { ...t, routeHistory: updated, routeHistoryIndex: updated.length - 1 };
          })
        );
      } else if (ev.data.type === 'sostaai-preview-expired' && tabArtifact?.id) {
        const attempts = expiredRebuildCountRef.current[tabArtifact.id] || 0;
        if (attempts < 2) {
          expiredRebuildCountRef.current[tabArtifact.id] = attempts + 1;
          setRebuildNonce((n) => n + 1);
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [activeTab?.id, activeTabId, tabArtifact?.id]);

  const hasAnyLocalEdits = useMemo(() => {
    if (!tabArtifact) return false;
    return tabArtifact.files.some((f) => {
      const editKey = `${tabArtifact.id}::${f.path}`;
      return typeof editedFilesMap[editKey] === 'string' && editedFilesMap[editKey] !== f.content;
    });
  }, [tabArtifact, editedFilesMap]);

  const activeFileEdited = useMemo(() => {
    if (!tabArtifact || !activeFile) return false;
    const orig = tabArtifact.files.find((f) => f.path === activeFile.path);
    const editKey = `${tabArtifact.id}::${activeFile.path}`;
    return Boolean(
      orig && typeof editedFilesMap[editKey] === 'string' && editedFilesMap[editKey] !== orig.content
    );
  }, [tabArtifact, activeFile, editedFilesMap]);

  const currentPreviewSession = tabArtifact ? previewSessions[tabArtifact.id] || null : null;
  const currentFallbackSrcDoc = tabArtifact ? fallbackSrcDocs[tabArtifact.id] || '' : '';
  const currentRoute = activeTab?.routeHistory[activeTab.routeHistoryIndex] || '/';

  // Keep Antigravity address bar synced with active tab URL or route
  useEffect(() => {
    if (!activeTab) return;
    if (activeTab.viewMode === 'newtab') {
      setAddressBarInput('newtab');
      return;
    }
    if (activeTab.customUrl) {
      setAddressBarInput(activeTab.customUrl.replace(/^https?:\/\//i, '').replace(/\/$/, ''));
      return;
    }
    if (currentPreviewSession?.url) {
      const cleanUrl = currentPreviewSession.url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
      const suffix = currentRoute === '/' ? '' : currentRoute;
      setAddressBarInput(`${cleanUrl}${suffix}`);
    } else {
      setAddressBarInput(`localhost:3100${currentRoute === '/' ? '' : currentRoute}`);
    }
  }, [activeTab, currentPreviewSession?.url, currentRoute]);

  const filesFingerprint = useMemo(
    () =>
      projectFiles
        .map((f) => `${f.path}:${f.content.length}:${f.content}`)
        .join('\n--file--\n'),
    [projectFiles]
  );

  // Track previous file contents for Diff View whenever AI updates files
  useEffect(() => {
    if (!tabArtifact) return;
    const prevUpdates: Record<string, string> = {};
    for (const f of tabArtifact.files) {
      const key = `${tabArtifact.id}::${f.path}`;
      const prior = lastSeenFilesRef.current[key];
      if (typeof prior === 'string' && prior !== f.content) {
        prevUpdates[key] = prior;
      }
      lastSeenFilesRef.current[key] = f.content;
    }
    if (Object.keys(prevUpdates).length > 0) {
      setPreviousFileContents((prev) => ({ ...prev, ...prevUpdates }));
    }
  }, [tabArtifact, filesFingerprint]);

  // Auto-Fix runtime/compile error once per unique error when Auto-Fix is enabled
  useEffect(() => {
    if (!autoFixEnabled || !runtimeError || isStreaming) return;
    if (lastAutoFixedErrorRef.current === runtimeError) return;
    lastAutoFixedErrorRef.current = runtimeError;
    onQuickAction(`Fix this runtime/compile error in my Next.js project: ${runtimeError}`);
  }, [autoFixEnabled, runtimeError, isStreaming, onQuickAction]);

  const activeCodeText = activeFile?.content ?? tabArtifact?.code ?? '';
  const activeFileKey = tabArtifact && activeFile ? `${tabArtifact.id}::${activeFile.path}` : '';
  const previousActiveContent = activeFileKey ? previousFileContents[activeFileKey] : undefined;
  const hasActiveDiff =
    typeof previousActiveContent === 'string' && previousActiveContent !== activeCodeText;

  const diffLines = useMemo(() => {
    if (!showDiffView || typeof previousActiveContent !== 'string') return [];
    const oldLines = previousActiveContent.split('\n');
    const newLines = activeCodeText.split('\n');
    const out: Array<{ type: 'same' | 'del' | 'add'; text: string }> = [];
    const maxLen = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < maxLen; i++) {
      const o = oldLines[i];
      const n = newLines[i];
      if (o === n && typeof o === 'string') {
        out.push({ type: 'same', text: o });
      } else {
        if (typeof o === 'string') out.push({ type: 'del', text: o });
        if (typeof n === 'string') out.push({ type: 'add', text: n });
      }
    }
    return out;
  }, [showDiffView, previousActiveContent, activeCodeText]);

  const searchMatches = useMemo(() => {
    const q = codeSearchQuery.trim().toLowerCase();
    if (!q) return [] as number[];
    const lower = activeCodeText.toLowerCase();
    const indices: number[] = [];
    let pos = 0;
    while (pos < lower.length) {
      const found = lower.indexOf(q, pos);
      if (found === -1) break;
      indices.push(found);
      pos = found + q.length;
    }
    return indices;
  }, [codeSearchQuery, activeCodeText]);

  const jumpToSearchMatch = (idx: number) => {
    if (searchMatches.length === 0 || !codeEditorRef.current) return;
    const safeIdx = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
    setCodeSearchMatchIdx(safeIdx);
    const start = searchMatches[safeIdx];
    const end = start + codeSearchQuery.trim().length;
    const ta = codeEditorRef.current;
    ta.focus();
    ta.setSelectionRange(start, end);
    const lineNum = activeCodeText.slice(0, start).split('\n').length - 1;
    ta.scrollTop = Math.max(0, lineNum * 22 - 80);
    if (codeHighlightRef.current) codeHighlightRef.current.scrollTop = ta.scrollTop;
    if (codeGutterRef.current) codeGutterRef.current.scrollTop = ta.scrollTop;
  };

  // Compile/serve active artifact project onto dedicated localhost runtime
  useEffect(() => {
    if (!tabArtifact || !tabArtifact.isPreviewable || activeTab?.customUrl || activeTab?.viewMode === 'newtab') {
      return;
    }
    if (isStreaming) {
      return;
    }

    let cancelled = false;
    const delay = hasAnyLocalEdits ? 400 : 0;

    const timer = window.setTimeout(async () => {
      setIsBundlingPreview(true);
      setConsoleEntries([]);
      setRuntimeError(null);

      try {
        const stableSessionId =
          sessionIdByArtifactRef.current[tabArtifact.id] ||
          `app-${tabArtifact.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(-14)}`;

        const data: PreviewRuntimeState = await createPreviewSession({
          sessionId: stableSessionId,
          title: tabArtifact.title,
          kind: tabArtifact.kind,
          framework: tabArtifact.framework,
          entryFilePath: tabArtifact.entryFilePath,
          files: projectFiles,
        });
        if (cancelled) return;

        sessionIdByArtifactRef.current[tabArtifact.id] = data.sessionId;
        setPreviewSessions((prev) => ({ ...prev, [tabArtifact.id]: data }));
        setFallbackSrcDocs((prev) => {
          const next = { ...prev };
          delete next[tabArtifact.id];
          return next;
        });
        if (data.compileError) {
          setRuntimeError(data.compileError);
        }
        setRefreshSeed((n) => n + 1);
      } catch {
        if (cancelled) return;
        const entry =
          projectFiles.find((f) => f.path === tabArtifact.entryFilePath) || projectFiles[0];
        const fallbackDoc =
          !hasAnyLocalEdits && tabArtifact.combinedHtml
            ? tabArtifact.combinedHtml
            : buildArtifactSrcDoc({
                kind: tabArtifact.kind,
                code: entry?.content || tabArtifact.code,
                files: projectFiles,
              });
        setFallbackSrcDocs((prev) => ({ ...prev, [tabArtifact.id]: fallbackDoc }));
      } finally {
        if (!cancelled) {
          setIsBundlingPreview(false);
        }
      }
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    tabArtifact?.id,
    tabArtifact?.isPreviewable,
    activeTab?.customUrl,
    activeTab?.viewMode,
    isStreaming,
    hasAnyLocalEdits,
    filesFingerprint,
    rebuildNonce,
  ]);

  if (!tabArtifact || !activeTab) {
    return null;
  }

  const lineCount = activeCodeText.split('\n').length;
  const sizeLabel = formatByteSize(activeCodeText);
  const isNextProject = tabArtifact.framework === 'nextjs' || projectFiles.length > 1;

  const canGoBack = activeTab.routeHistoryIndex > 0;
  const canGoForward = activeTab.routeHistoryIndex < activeTab.routeHistory.length - 1;
  const availableRoutes =
    currentPreviewSession?.routes && currentPreviewSession.routes.length > 0
      ? currentPreviewSession.routes
      : ['/'];

  const handleOpenNewTab = () => {
    closeAllMenus();
    const id = `btab-${tabCounterRef.current++}`;
    const newTab: BrowserTab = {
      id,
      title: 'New Tab',
      viewMode: 'newtab',
      artifactId: null,
      routeHistory: ['/'],
      routeHistoryIndex: 0,
    };
    setBrowserTabs((prev) => [...prev, newTab]);
    setActiveTabId(id);
    setNewTabUrlError(null);
  };

  const handleCloseBrowserTab = (tabId: string) => {
    const current = browserTabsRef.current;
    if (current.length <= 1) return;
    const idx = current.findIndex((t) => t.id === tabId);
    const filtered = current.filter((t) => t.id !== tabId);
    setBrowserTabs(filtered);
    if (activeTabId === tabId && filtered.length > 0) {
      const nextFocus = filtered[Math.max(0, idx - 1)] || filtered[0];
      setActiveTabId(nextFocus.id);
      if (nextFocus.artifactId) {
        lastSyncedArtifactIdRef.current = nextFocus.artifactId;
        onSelectArtifact(nextFocus.artifactId);
      }
    }
  };

  const handleSelectBrowserTab = (targetTab: BrowserTab) => {
    closeAllMenus();
    setActiveTabId(targetTab.id);
    if (targetTab.artifactId) {
      lastSyncedArtifactIdRef.current = targetTab.artifactId;
      onSelectArtifact(targetTab.artifactId);
    }
  };

  const toggleActiveTabViewMode = () => {
    closeAllMenus();
    if (!tabArtifact.isPreviewable || activeTab.customUrl || activeTab.viewMode === 'newtab') {
      return;
    }
    const nextMode = activeTab.viewMode === 'code' ? 'preview' : 'code';
    setBrowserTabs((prev) =>
      prev.map((t) => (t.id === activeTab.id ? { ...t, viewMode: nextMode } : t))
    );
  };

  const launchArtifactInCurrentTab = (art: ParsedCodingArtifact, mode: 'preview' | 'code' = 'preview') => {
    setNewTabUrlError(null);
    lastSyncedArtifactIdRef.current = art.id;
    onSelectArtifact(art.id);
    setBrowserTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              title: art.title,
              viewMode: art.isPreviewable ? mode : 'code',
              artifactId: art.id,
              customUrl: undefined,
              routeHistory: ['/'],
              routeHistoryIndex: 0,
            }
          : t
      )
    );
  };

  const launchCustomUrlInCurrentTab = (rawUrl: string) => {
    const normalized = normalizeCustomBrowserUrl(rawUrl);
    if (!normalized) {
      setNewTabUrlError('Enter a valid localhost or web URL (e.g. localhost:3000 or https://...)');
      return;
    }
    setNewTabUrlError(null);
    let niceTitle = normalized.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    if (niceTitle.length > 28) niceTitle = `${niceTitle.slice(0, 26)}…`;

    setBrowserTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              title: niceTitle,
              viewMode: 'preview',
              artifactId: null,
              customUrl: normalized,
              routeHistory: [normalized],
              routeHistoryIndex: 0,
            }
          : t
      )
    );
    setRefreshSeed((n) => n + 1);
  };

  const navigateBrowserRoute = (targetRoute: string, recordHistory = true) => {
    const clean = targetRoute.startsWith('/') ? targetRoute : `/${targetRoute}`;
    if (recordHistory) {
      setBrowserTabs((prev) =>
        prev.map((t) => {
          if (t.id !== activeTab.id) return t;
          const sliced = t.routeHistory.slice(0, t.routeHistoryIndex + 1);
          if (sliced[sliced.length - 1] === clean) return t;
          const updated = [...sliced, clean];
          return { ...t, routeHistory: updated, routeHistoryIndex: updated.length - 1 };
        })
      );
    }
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'sostaai-canvas-navigate', route: clean },
      '*'
    );
  };

  const handleBrowserBack = () => {
    if (!canGoBack) return;
    const prevIdx = activeTab.routeHistoryIndex - 1;
    const target = activeTab.routeHistory[prevIdx];
    setBrowserTabs((prev) =>
      prev.map((t) => (t.id === activeTab.id ? { ...t, routeHistoryIndex: prevIdx } : t))
    );
    if (!activeTab.customUrl) {
      navigateBrowserRoute(target, false);
    }
  };

  const handleBrowserForward = () => {
    if (!canGoForward) return;
    const nextIdx = activeTab.routeHistoryIndex + 1;
    const target = activeTab.routeHistory[nextIdx];
    setBrowserTabs((prev) =>
      prev.map((t) => (t.id === activeTab.id ? { ...t, routeHistoryIndex: nextIdx } : t))
    );
    if (!activeTab.customUrl) {
      navigateBrowserRoute(target, false);
    }
  };

  const handleAddressSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    const raw = addressBarInput.trim();
    if (!raw || raw === 'newtab') return;

    // If user typed a different localhost port or external http URL, open it directly in this browser tab!
    const isCurrentArtifactSession =
      currentPreviewSession?.url &&
      raw.includes(currentPreviewSession.sessionId);

    if (!isCurrentArtifactSession && /^(?:https?:\/\/|localhost:|127\.0\.0\.1:)/i.test(raw)) {
      launchCustomUrlInCurrentTab(raw);
      return;
    }

    if (activeTab.customUrl) {
      launchCustomUrlInCurrentTab(raw);
      return;
    }

    const hashIdx = raw.indexOf('#');
    if (hashIdx >= 0) {
      navigateBrowserRoute(raw.slice(hashIdx + 1) || '/');
      return;
    }
    if (raw.startsWith('/')) {
      navigateBrowserRoute(raw);
      return;
    }
    try {
      const parsed = new URL(raw.startsWith('http') ? raw : `http://${raw}`);
      const afterSession = parsed.pathname.replace(/^\/(?:preview-site\/)?p\/[^/]+/, '') || '/';
      navigateBrowserRoute(afterSession);
    } catch {
      navigateBrowserRoute(`/${raw.replace(/^\/+/, '')}`);
    }
  };

  const handleReloadPreview = () => {
    setRuntimeError(null);
    setConsoleEntries([]);
    if (tabArtifact?.id) {
      expiredRebuildCountRef.current[tabArtifact.id] = 0;
    }
    setRefreshSeed((n) => n + 1);
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked fallback ignored
    }
  };

  const handleCopyAllFiles = async () => {
    const bundleText = projectFiles
      .map((f) => `// ===== ${f.path} =====\n${f.content}`)
      .join('\n\n');
    await handleCopyText(bundleText);
    setCopyMenuOpen(false);
  };

  const liveIframeSrc = activeTab.customUrl
    ? activeTab.customUrl
    : currentPreviewSession?.url
    ? `${currentPreviewSession.url}?v=${refreshSeed}`
    : undefined;

  const externalPreviewHref = activeTab.customUrl
    ? activeTab.customUrl
    : currentPreviewSession?.url
    ? `${currentPreviewSession.url}?v=${refreshSeed}${currentRoute === '/' ? '' : `#${currentRoute}`}`
    : undefined;

  let isDifferentOrigin = false;
  if (liveIframeSrc && typeof window !== 'undefined') {
    try {
      isDifferentOrigin = new URL(liveIframeSrc, window.location.origin).origin !== window.location.origin;
    } catch {
      isDifferentOrigin = false;
    }
  }
  const iframeSandbox = isDifferentOrigin
    ? 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups'
    : 'allow-scripts allow-forms allow-modals allow-popups';

  return (
    <section
      data-testid="coding-artifact-canvas"
      aria-label="Artifact Browser Canvas"
      className="relative flex flex-col h-full min-h-0 w-full max-w-full overflow-hidden bg-white dark:bg-[#1E1F22] border-l border-[#E6E6E6] dark:border-[#2B2D31]"
    >
      {/* Click-outside backdrop above iframe whenever a dropdown menu is open */}
      {anyMenuOpen && (
        <div
          className="fixed inset-0 z-20"
          aria-hidden="true"
          onClick={closeAllMenus}
        />
      )}

      {/* ANTIGRAVITY ROW 1: Smooth Pill Multi-Tab Strip + [+] New Tab + Expand / Close */}
      <div className="relative z-30 shrink-0 h-11 px-2 sm:px-3 bg-[#F3F4F6]/95 dark:bg-[#12141A]/95 backdrop-blur-md border-b border-slate-200/80 dark:border-white/[0.07] flex items-center justify-between gap-2 select-none">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto zelora-no-scrollbar py-1">
          {/* Mobile Back to Chat */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to chat"
            className="lg:hidden inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#1D2028] text-[11px] font-semibold text-slate-800 dark:text-white shadow-2xs hover:bg-slate-50 dark:hover:bg-[#252934] active:scale-95 transition-all shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chat</span>
          </button>

          {browserTabs.map((btab) => {
            const isActive = btab.id === activeTab.id;
            const label =
              btab.viewMode === 'newtab'
                ? 'New Tab'
                : btab.customUrl
                ? btab.title
                : artifacts.find((a) => a.id === btab.artifactId)?.title || btab.title;

            return (
              <div
                key={btab.id}
                className={`group relative inline-flex items-center gap-1.5 h-7.5 pl-2.5 pr-1.5 rounded-full text-[12px] font-medium transition-all duration-150 min-w-0 max-w-[195px] sm:max-w-[235px] shrink-0 ${
                  isActive
                    ? 'bg-white dark:bg-[#1E212B] text-slate-900 dark:text-white shadow-xs border border-slate-200/90 dark:border-white/[0.1]'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.06] border border-transparent'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectBrowserTab(btab)}
                  className="inline-flex items-center gap-2 min-w-0 flex-1 text-left"
                >
                  {btab.viewMode === 'code' ? (
                    <Code2 className="w-3.5 h-3.5 text-[#4F6BFF] shrink-0" />
                  ) : btab.viewMode === 'newtab' ? (
                    <Globe className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
                  ) : (
                    <img
                      src="/sostaai-mark.png"
                      alt=""
                      width={14}
                      height={14}
                      referrerPolicy="no-referrer"
                      className="w-3.5 h-3.5 rounded-[20%] object-contain shrink-0"
                    />
                  )}
                  <span className="truncate">{label}</span>
                </button>

                {browserTabs.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseBrowserTab(btab.id);
                    }}
                    title="Close tab"
                    aria-label={`Close ${label} tab`}
                    className={`p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/15 shrink-0 transition-opacity ${
                      isActive ? 'opacity-75 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          {/* Antigravity / Chrome '+' New Tab Button */}
          <button
            type="button"
            onClick={handleOpenNewTab}
            title="New tab (compare versions, code, or open any localhost URL)"
            aria-label="Open new browser tab"
            className="w-7 h-7 inline-flex items-center justify-center rounded-full text-slate-600 dark:text-slate-400 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white active:scale-95 transition-all shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Far-right Corner Window Actions ([ ⛶ ] [ X ]) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleExpand}
            title={isExpanded ? 'Restore split view' : 'Expand fullscreen'}
            aria-label={isExpanded ? 'Restore split view' : 'Expand fullscreen'}
            className="hidden lg:inline-flex w-7 h-7 items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white active:scale-95 transition-all"
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close canvas"
            aria-label="Close artifact canvas"
            className="w-7 h-7 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white active:scale-95 transition-all"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ANTIGRAVITY ROW 2: Nav Arrows + Sleek Pill Address Bar + Code Toggle + Responsive + [Copy | ▾] + Open External */}
      <div className="relative z-30 shrink-0 px-2 sm:px-3 h-11 border-b border-[#E5E7EB] dark:border-[#2B2D31] bg-white/95 dark:bg-[#1B1D22]/95 backdrop-blur-md flex items-center gap-1.5 sm:gap-2">
        {(isBundlingPreview || isStreaming) && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#4F6BFF]/15">
            <div className="h-full w-1/3 bg-[#4F6BFF] animate-[pulse_1.1s_ease-in-out_infinite] rounded-full" />
          </div>
        )}
        {activeTab.viewMode !== 'code' ? (
          <>
            {/* Navigation Arrows + Reload */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                disabled={!canGoBack}
                onClick={handleBrowserBack}
                title="Back"
                aria-label="Browser back"
                className="w-7 h-7 inline-flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#A1A1AA] hover:bg-[#F1F3F4] dark:hover:bg-[#2C2E33] disabled:opacity-30 transition-all active:scale-95"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canGoForward}
                onClick={handleBrowserForward}
                title="Forward"
                aria-label="Browser forward"
                className="w-7 h-7 inline-flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#A1A1AA] hover:bg-[#F1F3F4] dark:hover:bg-[#2C2E33] disabled:opacity-30 transition-all active:scale-95"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleReloadPreview}
                title="Reload"
                aria-label="Reload preview"
                className="w-7 h-7 inline-flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#A1A1AA] hover:bg-[#F1F3F4] dark:hover:bg-[#2C2E33] transition-all active:scale-95"
              >
                <RotateCw
                  className={`w-3.5 h-3.5 ${isBundlingPreview ? 'animate-spin text-[#4F6BFF]' : ''}`}
                />
              </button>
            </div>

            {/* Antigravity Full-Width Pill Address Bar */}
            <form
              onSubmit={handleAddressSubmit}
              className="flex-1 min-w-0 h-8 rounded-full bg-[#F1F3F4]/90 dark:bg-[#111318] border border-slate-200/80 dark:border-white/[0.08] focus-within:border-[#4F6BFF] focus-within:ring-2 focus-within:ring-[#4F6BFF]/20 focus-within:bg-white dark:focus-within:bg-[#111318] px-3 flex items-center gap-2 transition-all shadow-2xs"
            >
              {isBundlingPreview || isStreaming ? (
                <Loader2 className="w-3.5 h-3.5 text-[#4F6BFF] animate-spin shrink-0" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}

              <input
                type="text"
                aria-label="Localhost preview URL"
                placeholder="localhost:3000 or /route"
                value={addressBarInput}
                onChange={(e) => setAddressBarInput(e.target.value)}
                className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[12.5px] font-mono font-medium text-[#202124] dark:text-[#E8EAED] focus:outline-none truncate"
              />

              {!isBundlingPreview && !isStreaming && currentPreviewSession?.url && (
                <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 text-[9.5px] font-semibold tracking-wide shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  LIVE
                </span>
              )}

              {!activeTab.customUrl && activeTab.viewMode === 'preview' && availableRoutes.length > 1 && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setRouteMenuOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/80 dark:bg-[#26282C] text-[10.5px] font-mono text-[#3C4043] dark:text-[#D4D4D8] border border-[#E2E4E8] dark:border-[#34363C]"
                    title="Switch App Router page"
                  >
                    <span>{currentRoute}</span>
                    <ChevronDown className="w-2.5 h-2.5" />
                  </button>
                  {routeMenuOpen && (
                    <div
                      role="menu"
                      className="absolute right-0 top-full mt-1.5 z-40 w-44 max-w-[calc(100vw-24px)] rounded-xl border border-[#E5E5E5] dark:border-[#363636] bg-white dark:bg-[#222222] shadow-xl p-1"
                    >
                      {availableRoutes.map((rt) => (
                        <button
                          key={rt}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setRouteMenuOpen(false);
                            navigateBrowserRoute(rt);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-mono ${
                            currentRoute === rt
                              ? 'bg-[#4F6BFF]/10 text-[#4F6BFF] font-semibold'
                              : 'text-[#18181B] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E]'
                          }`}
                        >
                          {rt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </form>
          </>
        ) : (
          /* Code Mode Header Bar on Row 2 */
          <div className="flex-1 min-w-0 flex items-center gap-2 text-xs text-[#5F6368] dark:text-[#9AA0A6]">
            {projectFiles.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setExplorerOpen((prev) => !prev)}
                  title={explorerOpen ? 'Hide project files' : 'Show project files'}
                  aria-label={explorerOpen ? 'Hide project files' : 'Show project files'}
                  className="hidden md:inline-flex p-1.5 rounded-lg hover:bg-[#F1F3F4] dark:hover:bg-[#2C2E33] text-[#3C4043] dark:text-[#E4E4E7] transition-colors shrink-0"
                >
                  <PanelLeft className="w-3.5 h-3.5" />
                </button>

                {/* Mobile File Switcher Dropdown */}
                <div className="relative md:hidden min-w-0 max-w-full">
                  <button
                    type="button"
                    onClick={() => setMobileFileMenuOpen((prev) => !prev)}
                    aria-label="Select project file"
                    aria-expanded={mobileFileMenuOpen}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F1F3F4] dark:bg-[#121316] text-[#202124] dark:text-[#E8EAED] max-w-full text-[11.5px] font-mono transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#4F6BFF] shrink-0" />
                    <span className="truncate">
                      {activeFile?.path || tabArtifact.fileName}
                    </span>
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                  </button>

                  {mobileFileMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Project file list"
                      className="absolute left-0 top-full mt-1.5 z-40 w-64 max-w-[calc(100vw-24px)] max-h-72 overflow-y-auto rounded-xl border border-[#E5E5E5] dark:border-[#363636] bg-white dark:bg-[#222222] shadow-2xl p-1.5 space-y-0.5"
                    >
                      {projectFiles.map((file) => {
                        const isSelected = activeFile?.path === file.path;
                        return (
                          <button
                            key={file.path}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setSelectedFilePath(file.path);
                              setMobileFileMenuOpen(false);
                            }}
                            className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 text-xs font-mono transition-colors ${
                              isSelected
                                ? 'bg-[#4F6BFF]/10 text-[#4F6BFF] font-semibold'
                                : 'text-[#18181B] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E]'
                            }`}
                          >
                            {fileIconForPath(file.path)}
                            <span className="truncate">{file.path}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}

            <span
              className={`${
                projectFiles.length > 1 ? 'hidden md:inline' : 'inline'
              } font-mono text-[12px] font-medium text-[#202124] dark:text-[#E8EAED] truncate`}
            >
              {activeFile?.path || tabArtifact.fileName}
            </span>

            {isStreaming && (
              <span className="inline-flex items-center gap-1 text-[#4F6BFF] text-[11px] shrink-0">
                <Sparkles className="w-3 h-3 animate-pulse" />
                <span>Writing...</span>
              </span>
            )}

            {activeFileEdited && activeFile && (
              <button
                type="button"
                onClick={() =>
                  setEditedFilesMap((prev) => {
                    const next = { ...prev };
                    delete next[`${tabArtifact.id}::${activeFile.path}`];
                    return next;
                  })
                }
                className="text-amber-600 dark:text-amber-300 text-[11px] hover:underline shrink-0 ml-1"
              >
                Reset file
              </button>
            )}
          </div>
        )}

        {/* Right Toolbar Actions (Switch Browser/Code + Responsive Dropdown + [Copy | ▾] + Open External) */}
        <div className="flex items-center gap-1 shrink-0">
          {!activeTab.customUrl && activeTab.viewMode !== 'newtab' && tabArtifact.isPreviewable && (
            <button
              type="button"
              onClick={toggleActiveTabViewMode}
              title={activeTab.viewMode === 'code' ? 'Switch to Browser Preview' : 'View Project Code'}
              aria-label={activeTab.viewMode === 'code' ? 'Switch to Browser Preview' : 'View Project Code'}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11.5px] font-medium transition-colors shrink-0 ${
                activeTab.viewMode === 'code'
                  ? 'border-[#4F6BFF]/40 bg-[#4F6BFF]/10 text-[#4F6BFF]'
                  : 'border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#26282C] text-[#202124] dark:text-[#E8EAED] hover:bg-[#F1F3F4] dark:hover:bg-[#313338]'
              }`}
            >
              {activeTab.viewMode === 'code' ? (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Preview</span>
                </>
              ) : (
                <>
                  <Code2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Code</span>
                </>
              )}
            </button>
          )}

          {/* Responsive Viewport Dropdown */}
          {activeTab.viewMode === 'preview' && (
            <div className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => {
                  setCopyMenuOpen(false);
                  setRefineOpen(false);
                  setRouteMenuOpen(false);
                  setViewportMenuOpen((prev) => !prev);
                }}
                title="Responsive viewport check"
                aria-label="Responsive viewport options"
                aria-expanded={viewportMenuOpen}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[#5F6368] dark:text-[#A1A1AA] hover:bg-[#F1F3F4] dark:hover:bg-[#2C2E33] hover:text-[#202124] dark:hover:text-white transition-colors"
              >
                <ViewportIcon preset={viewport} />
                <ChevronDown className="w-3 h-3 opacity-75" />
              </button>

              {viewportMenuOpen && (
                <div
                  role="menu"
                  aria-label="Viewport size selector"
                  className="absolute right-0 top-full mt-1.5 z-40 w-44 rounded-xl border border-[#E5E5E5] dark:border-[#363636] bg-white dark:bg-[#222222] shadow-xl p-1.5"
                >
                  <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E93]">
                    Responsive Check
                  </p>
                  {VIEWPORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setViewport(opt.id);
                        setViewportMenuOpen(false);
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                        viewport === opt.id
                          ? 'bg-[#4F6BFF]/10 text-[#2563EB] dark:text-[#8FB0FF] font-semibold'
                          : 'text-[#18181B] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <ViewportIcon preset={opt.id} />
                        <span>{opt.label}</span>
                      </span>
                      <span className="text-[10px] opacity-70">{opt.hint}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Shareable Live Preview Link */}
          {activeTab.viewMode === 'preview' && !activeTab.customUrl && currentPreviewSession?.url && (
            <button
              type="button"
              onClick={() => {
                const suffix = currentRoute === '/' ? '' : currentRoute;
                const fullPreviewUrl = `${currentPreviewSession.url.replace(/\/$/, '')}${suffix}`;
                void navigator.clipboard.writeText(fullPreviewUrl).catch(() => {});
                setPreviewLinkCopied(true);
                setTimeout(() => setPreviewLinkCopied(false), 2000);
              }}
              title="Copy shareable live preview link"
              aria-label="Copy shareable live preview link"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#26282C] hover:bg-[#F1F3F4] dark:hover:bg-[#313338] text-[11.5px] font-medium text-[#202124] dark:text-[#E8EAED] transition-colors shrink-0"
            >
              {previewLinkCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span className="hidden sm:inline">Shared</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Share</span>
                </>
              )}
            </button>
          )}

          {/* Split [ Copy | ▾ ] with Download ZIP & File Export inside dropdown */}
          {activeTab.viewMode !== 'newtab' && !activeTab.customUrl && (
            <div className="relative inline-flex items-stretch rounded-lg border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#26282C]">
              <button
                type="button"
                onClick={() => {
                  closeAllMenus();
                  void handleCopyText(activeCodeText);
                }}
                title="Copy active code"
                aria-label="Copy artifact code"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-l-lg hover:bg-[#F1F3F4] dark:hover:bg-[#313338] text-[11.5px] font-medium text-[#202124] dark:text-[#E8EAED] transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span className="hidden sm:inline">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Copy</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setViewportMenuOpen(false);
                  setRefineOpen(false);
                  setRouteMenuOpen(false);
                  setCopyMenuOpen((prev) => !prev);
                }}
                title="Download ZIP & export options"
                aria-label="Copy and download options"
                aria-expanded={copyMenuOpen}
                className="px-1.5 py-1 rounded-r-lg border-l border-[#E2E4E8] dark:border-[#32343A] hover:bg-[#F1F3F4] dark:hover:bg-[#313338] text-[#5F6368] dark:text-[#A1A1AA] transition-colors flex items-center"
              >
                <ChevronDown className="w-3 h-3" />
              </button>

              {copyMenuOpen && (
                <div
                  role="menu"
                  aria-label="Download and export actions"
                  className="absolute right-0 top-full mt-1.5 z-40 w-60 max-w-[calc(100vw-24px)] rounded-xl border border-[#E5E5E5] dark:border-[#363636] bg-white dark:bg-[#222222] shadow-xl p-1.5"
                >
                  {isNextProject && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        triggerProjectZipDownload(tabArtifact, projectFiles);
                        setCopyMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E] flex items-start gap-2.5 transition-colors"
                    >
                      <FolderArchive className="w-4 h-4 text-[#4F6BFF] shrink-0 mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-[#0D0D0D] dark:text-white">
                          Download Project (.zip)
                        </span>
                        <span className="block text-[10.5px] text-[#6B6B6B] dark:text-[#A1A1AA]">
                          Full Next.js app ({projectFiles.length} files)
                        </span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      triggerSingleFileDownload(
                        activeFile?.path || tabArtifact.fileName,
                        activeCodeText
                      );
                      setCopyMenuOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E] flex items-center gap-2.5 text-xs text-[#18181B] dark:text-[#ECECEC] transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      Download {(activeFile?.path || tabArtifact.fileName).split('/').pop()}
                    </span>
                  </button>

                  {projectFiles.length > 1 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleCopyAllFiles()}
                      className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E] flex items-center gap-2.5 text-xs text-[#18181B] dark:text-[#ECECEC] transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                      <span>Copy All Files ({projectFiles.length})</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Open Live Localhost URL in New Tab (corner icon matching Antigravity) */}
          {activeTab.viewMode === 'preview' && externalPreviewHref && (
            <a
              href={externalPreviewHref}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in new browser tab"
              aria-label="Open localhost preview in new tab"
              className="p-1.5 rounded-lg text-[#5F6368] dark:text-[#A1A1AA] hover:bg-[#F1F3F4] dark:hover:bg-[#2C2E33] hover:text-[#202124] dark:hover:text-white transition-colors shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* Main Content Stage: New Tab Launcher / Browser Viewport / Code IDE */}
      <div className="relative flex-1 min-h-0 overflow-hidden flex flex-col">
        {activeTab.viewMode === 'newtab' ? (
          <div className="flex-1 overflow-y-auto p-5 sm:p-8 bg-[#F8F9FA] dark:bg-[#141518]">
            <div className="max-w-lg mx-auto space-y-6">
              <div className="text-center space-y-1.5">
                <div className="mx-auto w-11 h-11 rounded-[20%] bg-white dark:bg-[#1E1F22] border border-[#E2E4E8] dark:border-[#2C2E33] shadow-xs flex items-center justify-center">
                  <img
                    src="/sostaai-mark.png"
                    alt=""
                    width={26}
                    height={26}
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded-[16%] object-contain"
                  />
                </div>
                <h3 className="text-sm font-semibold text-[#18181B] dark:text-white">
                  Open Task or Localhost App in Tab
                </h3>
                <p className="text-xs text-[#6B7280] dark:text-[#9AA0A6]">
                  Open another project version, inspect code alongside preview, or load a localhost server.
                </p>
              </div>

              {/* Custom Localhost / Web URL Launcher */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  launchCustomUrlInCurrentTab(newTabCustomUrlInput);
                }}
                className="rounded-2xl border border-[#E2E4E8] dark:border-[#2C2E33] bg-white dark:bg-[#1E1F22] p-4 space-y-2.5 shadow-2xs"
              >
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#9AA0A6]">
                  Open Localhost or URL
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newTabCustomUrlInput}
                    onChange={(e) => setNewTabCustomUrlInput(e.target.value)}
                    placeholder="http://localhost:3000"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#DFE2E7] dark:border-[#32343A] bg-[#F8F9FA] dark:bg-[#121316] text-[16px] sm:text-xs font-mono text-[#18181B] dark:text-[#ECECEC] focus:outline-none focus:border-[#4F6BFF]"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold shrink-0 hover:opacity-90 transition-opacity"
                  >
                    Open
                  </button>
                </div>
                {newTabUrlError && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">{newTabUrlError}</p>
                )}
              </form>

              {/* Open Any Generated Version / Project in This Tab */}
              {artifacts.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#9AA0A6] px-1">
                    Project Artifacts ({artifacts.length})
                  </p>
                  <div className="space-y-2">
                    {[...artifacts].reverse().map((art, revIdx) => {
                      const versionNum = artifacts.length - revIdx;
                      return (
                        <div
                          key={art.id}
                          className="rounded-xl border border-[#E2E4E8] dark:border-[#2C2E33] bg-white dark:bg-[#1E1F22] p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#18181B] dark:text-white truncate">
                              v{versionNum} · {art.title}
                            </p>
                            <p className="text-[10.5px] font-mono text-[#6B7280] dark:text-[#9AA0A6] truncate">
                              {art.framework.toUpperCase()} · {art.files.length} file{art.files.length > 1 ? 's' : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {art.isPreviewable && (
                              <button
                                type="button"
                                onClick={() => launchArtifactInCurrentTab(art, 'preview')}
                                className="px-2.5 py-1 rounded-lg bg-[#4F6BFF]/10 text-[#4F6BFF] text-[11px] font-semibold hover:bg-[#4F6BFF]/15 transition-colors"
                              >
                                Browser
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => launchArtifactInCurrentTab(art, 'code')}
                              className="px-2.5 py-1 rounded-lg border border-[#E2E4E8] dark:border-[#34363C] text-[11px] font-medium text-[#18181B] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2C2E33] transition-colors"
                            >
                              Code
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : activeTab.viewMode === 'preview' && (tabArtifact.isPreviewable || Boolean(activeTab.customUrl)) ? (
          <div className="relative flex-1 min-h-0 p-1.5 sm:p-2.5 flex flex-col items-center justify-center bg-[#F1F3F4] dark:bg-[#111214] overflow-hidden">
            {isStreaming && !activeTab.customUrl && (
              <div className="mb-2 px-3 py-1 rounded-full bg-[#4F6BFF]/10 text-[#4F6BFF] text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0">
                <Sparkles className="w-3 h-3 animate-pulse" />
                <span>Writing project files — localhost server will launch automatically...</span>
              </div>
            )}
            <div
              className={`relative flex-1 w-full bg-white rounded-xl border border-[#E2E4E9] dark:border-[#2C2E33] shadow-xs overflow-hidden transition-[max-width] duration-200 ${
                viewport === 'mobile'
                  ? 'max-w-[390px]'
                  : viewport === 'tablet'
                  ? 'max-w-[768px]'
                  : 'max-w-full'
              }`}
            >
              {isResizing && <div className="absolute inset-0 z-20 cursor-col-resize" />}
              {liveIframeSrc ? (
                <iframe
                  ref={iframeRef}
                  key={`${activeTab.id}-${currentPreviewSession?.sessionId || activeTab.customUrl}-${refreshSeed}`}
                  title={activeTab.title}
                  sandbox={iframeSandbox}
                  src={liveIframeSrc}
                  onLoad={() => {
                    if (!activeTab.customUrl && currentRoute && currentRoute !== '/') {
                      iframeRef.current?.contentWindow?.postMessage(
                        { type: 'sostaai-canvas-navigate', route: currentRoute },
                        '*'
                      );
                    }
                  }}
                  className="w-full h-full border-0 bg-white"
                />
              ) : (
                <iframe
                  ref={iframeRef}
                  key={`${activeTab.id}-srcdoc-${refreshSeed}`}
                  title={activeTab.title}
                  sandbox="allow-scripts allow-modals"
                  srcDoc={currentFallbackSrcDoc}
                  className="w-full h-full border-0 bg-white"
                />
              )}
            </div>

            {runtimeError && !activeTab.customUrl && (
              <div className="mt-2 w-full rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span className="truncate font-mono">{runtimeError}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAutoFixEnabled((v) => !v)}
                    className={`px-2 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors ${
                      autoFixEnabled
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-400/40 bg-transparent text-amber-800 dark:text-amber-200'
                    }`}
                    title="Automatically ask AI to fix runtime errors"
                  >
                    Auto-Fix {autoFixEnabled ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() =>
                      onQuickAction(
                        `Fix this runtime/compile error in my Next.js project: ${runtimeError}`
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold whitespace-nowrap shrink-0"
                  >
                    Fix with AI
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex bg-[#1E1E1E] text-[#D4D4D4] overflow-hidden">
            {/* Desktop File Explorer Sidebar (VS Code Dark+) */}
            {projectFiles.length > 1 && explorerOpen && (
              <aside
                aria-label="Project files"
                className="hidden md:flex w-52 shrink-0 border-r border-[#2D2D2D] bg-[#252526] flex-col min-h-0"
              >
                <div className="px-3 py-2 border-b border-[#2D2D2D] flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-[#CCCCCC]">
                  <span className="inline-flex items-center gap-1.5">
                    <FolderOpen className="w-3.5 h-3.5 text-[#75BEFF]" />
                    <span>Explorer ({projectFiles.length})</span>
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto py-1.5 px-1.5 space-y-0.5">
                  {projectFiles.map((file) => {
                    const isSelected = activeFile?.path === file.path;
                    const editKey = `${tabArtifact.id}::${file.path}`;
                    const orig = tabArtifact.files.find((x) => x.path === file.path);
                    const isDirty = Boolean(
                      orig &&
                        typeof editedFilesMap[editKey] === 'string' &&
                        editedFilesMap[editKey] !== orig.content
                    );
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => setSelectedFilePath(file.path)}
                        className={`w-full px-2 py-1.5 rounded text-left flex items-center justify-between gap-1.5 text-[11.5px] font-mono transition-colors ${
                          isSelected
                            ? 'bg-[#37373D] text-white font-medium'
                            : 'text-[#CCCCCC] hover:bg-[#2A2D2E] hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          {fileIconForPath(file.path)}
                          <span className="truncate">{file.path}</span>
                        </span>
                        {isDirty && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                            title="Edited"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </aside>
            )}

            {/* VS Code Dark+ Source Code Editor with Line Numbers, Search, Diff & Syntax Highlighting */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#1E1E1E] relative overflow-hidden">
              {/* Compact Editor Mini-Bar (Search & Diff toggles) */}
              <div className="h-8 px-2.5 border-b border-[#2B2B2B] bg-[#252526] flex items-center justify-between gap-2 shrink-0 text-[11px]">
                <span className="text-[#9CDCFE] font-mono truncate">
                  {activeFile?.path || tabArtifact.fileName}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {hasActiveDiff && (
                    <button
                      type="button"
                      onClick={() => setShowDiffView((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border transition-colors ${
                        showDiffView
                          ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                          : 'border-[#3C3C3C] text-[#CCCCCC] hover:bg-[#323233]'
                      }`}
                      title="Compare with previous AI version"
                    >
                      <GitCompare className="w-3 h-3" />
                      <span>Diff</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowDiffView(false);
                      setCodeSearchOpen((v) => {
                        const next = !v;
                        if (next) {
                          setTimeout(() => codeSearchInputRef.current?.focus(), 30);
                        }
                        return next;
                      });
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border transition-colors ${
                      codeSearchOpen
                        ? 'border-[#4F6BFF]/50 bg-[#4F6BFF]/20 text-[#9CDCFE]'
                        : 'border-[#3C3C3C] text-[#CCCCCC] hover:bg-[#323233]'
                    }`}
                    title="Find in file (Ctrl+F)"
                  >
                    <Search className="w-3 h-3" />
                    <span className="hidden sm:inline">Find</span>
                  </button>
                </div>
              </div>

              {codeSearchOpen && !showDiffView && (
                <div className="px-2.5 py-1.5 border-b border-[#2B2B2B] bg-[#252526] flex items-center gap-1.5 shrink-0">
                  <Search className="w-3.5 h-3.5 text-[#858585] shrink-0" />
                  <input
                    ref={codeSearchInputRef}
                    type="text"
                    value={codeSearchQuery}
                    onChange={(e) => {
                      setCodeSearchQuery(e.target.value);
                      setCodeSearchMatchIdx(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        jumpToSearchMatch(e.shiftKey ? codeSearchMatchIdx - 1 : codeSearchMatchIdx + 1);
                      } else if (e.key === 'Escape') {
                        setCodeSearchOpen(false);
                      }
                    }}
                    placeholder="Find in file..."
                    className="flex-1 min-w-0 bg-[#1E1E1E] border border-[#3C3C3C] rounded px-2 py-0.5 text-xs text-[#D4D4D4] focus:outline-none focus:border-[#4F6BFF]"
                  />
                  <span className="text-[10.5px] text-[#9E9E9E] tabular-nums shrink-0">
                    {codeSearchQuery
                      ? searchMatches.length > 0
                        ? `${(codeSearchMatchIdx % searchMatches.length) + 1}/${searchMatches.length}`
                        : '0 results'
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpToSearchMatch(codeSearchMatchIdx + 1)}
                    className="px-1.5 py-0.5 rounded bg-[#323233] hover:bg-[#3E3E40] text-[10.5px] text-[#D4D4D4]"
                  >
                    Next
                  </button>
                  <button
                    type="button"
                    onClick={() => setCodeSearchOpen(false)}
                    aria-label="Close find bar"
                    className="p-0.5 text-[#9E9E9E] hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {showDiffView && hasActiveDiff ? (
                <div className="flex-1 overflow-auto p-3 font-mono text-[12.5px] leading-[20px]">
                  {diffLines.map((line, i) => (
                    <div
                      key={i}
                      className={`px-2 whitespace-pre ${
                        line.type === 'add'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : line.type === 'del'
                            ? 'bg-rose-500/15 text-rose-300 line-through opacity-80'
                            : 'text-[#9E9E9E]'
                      }`}
                    >
                      <span className="inline-block w-4 select-none opacity-70">
                        {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                      </span>
                      {line.text || ' '}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex-1 min-w-0 min-h-0 flex relative overflow-hidden">
                  {/* Line Numbers Gutter */}
                  <div
                    ref={codeGutterRef}
                    aria-hidden="true"
                    className="shrink-0 w-12 py-3.5 pr-3 pl-2 text-right text-[12px] leading-[22px] text-[#858585] bg-[#1E1E1E] border-r border-[#2B2B2B] select-none overflow-hidden"
                    style={{ fontFamily: "'Inter', 'Noto Serif Bengali', system-ui, sans-serif" }}
                  >
                    {activeCodeText.split('\n').map((_, idx) => (
                      <div key={idx}>{idx + 1}</div>
                    ))}
                  </div>

                  {/* Synchronized Highlight Layer + Transparent Editable Textarea */}
                  <div className="flex-1 min-w-0 relative overflow-hidden">
                    <pre
                      ref={codeHighlightRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 m-0 p-3.5 text-[13.5px] leading-[22px] tracking-normal text-[#D4D4D4] whitespace-pre overflow-hidden"
                      style={{
                        fontFamily: "'Inter', 'Noto Serif Bengali', system-ui, sans-serif",
                        tabSize: 2,
                      }}
                    >
                      {renderVsCodeHighlightedCode(activeCodeText)}
                      {'\n'}
                    </pre>
                    <textarea
                      ref={codeEditorRef}
                      aria-label="Artifact source code editor"
                      spellCheck={false}
                      wrap="off"
                      value={activeCodeText}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
                          e.preventDefault();
                          setCodeSearchOpen(true);
                          setTimeout(() => codeSearchInputRef.current?.focus(), 30);
                          return;
                        }
                        if (e.key === 'Tab') {
                          e.preventDefault();
                          const ta = e.currentTarget;
                          const start = ta.selectionStart;
                          const end = ta.selectionEnd;
                          const nextVal =
                            activeCodeText.slice(0, start) + '  ' + activeCodeText.slice(end);
                          const targetPath =
                            activeFile?.path || tabArtifact.entryFilePath || tabArtifact.fileName;
                          setEditedFilesMap((prev) => ({
                            ...prev,
                            [`${tabArtifact.id}::${targetPath}`]: nextVal,
                          }));
                          requestAnimationFrame(() => {
                            ta.selectionStart = ta.selectionEnd = start + 2;
                          });
                        }
                      }}
                      onScroll={(e) => {
                        const target = e.currentTarget;
                        if (codeHighlightRef.current) {
                          codeHighlightRef.current.scrollTop = target.scrollTop;
                          codeHighlightRef.current.scrollLeft = target.scrollLeft;
                        }
                        if (codeGutterRef.current) {
                          codeGutterRef.current.scrollTop = target.scrollTop;
                        }
                      }}
                      onChange={(e) => {
                        const targetPath =
                          activeFile?.path || tabArtifact.entryFilePath || tabArtifact.fileName;
                        setEditedFilesMap((prev) => ({
                          ...prev,
                          [`${tabArtifact.id}::${targetPath}`]: e.target.value,
                        }));
                      }}
                      className="relative z-10 w-full h-full resize-none bg-transparent p-3.5 text-[13.5px] leading-[22px] tracking-normal text-transparent caret-[#AEAFAD] selection:bg-[#264F78]/60 focus:outline-none overflow-auto whitespace-pre"
                      style={{
                        fontFamily: "'Inter', 'Noto Serif Bengali', system-ui, sans-serif",
                        tabSize: 2,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Collapsible Live Console Drawer */}
        {consoleOpen && (
          <div className="shrink-0 h-36 border-t border-[#E6E6E6] dark:border-[#2B2D31] bg-[#0B0E14] text-slate-200 flex flex-col">
            <div className="px-3 py-1.5 border-b border-white/10 flex items-center justify-between text-[11px] font-mono">
              <span className="text-slate-400">Console ({consoleEntries.length})</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConsoleEntries([])}
                  className="text-slate-400 hover:text-white"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleOpen(false)}
                  className="text-slate-400 hover:text-white"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1 font-mono text-[11px]">
              {consoleEntries.length === 0 ? (
                <p className="text-slate-500">No console logs or errors recorded.</p>
              ) : (
                consoleEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className={
                      entry.level === 'error'
                        ? 'text-red-400'
                        : entry.level === 'warn'
                        ? 'text-amber-300'
                        : 'text-slate-300'
                    }
                  >
                    [{entry.level}] {entry.message}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Minimal Bottom Status Bar */}
      <div className="relative z-30 shrink-0 px-2.5 sm:px-3.5 h-8 border-t border-[#E5E7EB] dark:border-[#2B2D31] bg-white dark:bg-[#1E1F22] flex items-center justify-between gap-2 text-[10.5px] sm:text-[11px] font-mono text-[#6B6B6B] dark:text-[#9AA0A6]">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <span className="truncate text-[#3F3F46] dark:text-[#D4D4D8] max-w-[110px] sm:max-w-[220px]">
            {activeTab.customUrl
              ? activeTab.customUrl
              : activeTab.viewMode === 'newtab'
              ? 'newtab'
              : activeFile?.path || tabArtifact.fileName}
          </span>

          <button
            type="button"
            onClick={() => setConsoleOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] transition-colors shrink-0 ${
              runtimeError || consoleEntries.some((c) => c.level === 'error')
                ? 'border-amber-400/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : consoleOpen
                ? 'border-[#4F6BFF]/40 bg-[#4F6BFF]/10 text-[#4F6BFF]'
                : 'border-transparent hover:border-[#E5E5E5] dark:hover:border-[#363636]'
            }`}
          >
            <Terminal className="w-3 h-3" />
            <span className="hidden sm:inline">
              {consoleEntries.length > 0 ? consoleEntries.length : 'Console'}
            </span>
          </button>

          {!activeTab.customUrl && activeTab.viewMode !== 'newtab' && (
            <div className="hidden md:flex items-center gap-1 shrink-0">
              {[
                {
                  label: 'Add Animations',
                  prompt: 'Add smooth micro-interactions and subtle animations to the current project.',
                },
                {
                  label: 'Mobile UI',
                  prompt: 'Improve mobile responsiveness and touch spacing across the current project.',
                },
                {
                  label: 'Validation',
                  prompt: 'Add clean input validation and helpful error states to forms in the project.',
                },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => onQuickAction(chip.prompt)}
                  className="px-2 py-0.5 rounded-full border border-[#E5E5E5] dark:border-[#343434] hover:bg-[#F5F5F5] dark:hover:bg-[#2A2A2A] font-sans text-[10.5px] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  + {chip.label}
                </button>
              ))}
            </div>
          )}

          {!activeTab.customUrl && activeTab.viewMode !== 'newtab' && (
            <div className="relative shrink-0">
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => {
                  setCopyMenuOpen(false);
                  setViewportMenuOpen(false);
                  setRouteMenuOpen(false);
                  setRefineOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#E5E5E5] dark:border-[#343434] hover:bg-[#F5F5F5] dark:hover:bg-[#2A2A2A] font-sans font-medium text-[10.5px] sm:text-[11px] text-[#18181B] dark:text-[#ECECEC] disabled:opacity-50 transition-colors"
              >
                <Wand2 className="w-3 h-3 text-[#4F6BFF]" />
                <span>Refine</span>
              </button>

              {refineOpen && (
                <div className="absolute bottom-8 left-0 z-40 w-44 max-w-[calc(100vw-24px)] rounded-xl border border-[#E5E5E5] dark:border-[#343434] bg-white dark:bg-[#222222] shadow-lg p-1.5 font-sans">
                  {[
                    {
                      label: 'Polish UI & Spacing',
                      prompt:
                        'Polish the visual design, typography, spacing, and micro-interactions of the current Next.js project while keeping all files complete.',
                    },
                    {
                      label: 'Make Responsive',
                      prompt:
                        'Ensure the current Next.js project looks clean and works smoothly across mobile, tablet, and desktop viewports.',
                    },
                    {
                      label: 'Fix Bugs',
                      prompt:
                        'Audit the current Next.js project for bugs, broken imports, or edge cases and output complete fixed files.',
                    },
                    {
                      label: 'Add Dark Mode',
                      prompt:
                        'Add a clean working light/dark mode toggle to the current Next.js project.',
                    },
                  ].map((act) => (
                    <button
                      key={act.label}
                      type="button"
                      onClick={() => {
                        setRefineOpen(false);
                        onQuickAction(act.prompt);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-[#18181B] dark:text-[#ECECEC] hover:bg-[#F4F4F5] dark:hover:bg-[#2E2E2E] transition-colors"
                    >
                      {act.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 truncate">
          {!activeTab.customUrl && activeTab.viewMode !== 'newtab' && (
            <span className="truncate">
              {activeFile?.language || tabArtifact.language} · {lineCount} lines · {sizeLabel}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
