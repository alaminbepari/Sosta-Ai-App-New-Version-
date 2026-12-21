import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Loader2,
  Lock,
  Plug,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { McpServerRecord, McpWorkspaceStatus } from '../../shared/types';
import { api } from '../lib/api';
import {
  BrandConnectorLogo,
  VerifiedSealIcon,
  resolveConnectorIconKey,
} from './ConnectorBrandIcons';

interface McpToolsPopoverProps {
  status: McpWorkspaceStatus | null;
  loading: boolean;
  selectedIds: string[];
  onToggleServer: (serverId: string) => void;
  onRefresh: () => Promise<void> | void;
  onOpenUpgrade: () => void;
  onBrowseAll?: () => void;
  disabled?: boolean;
}

const PREVIEW_POPULAR_ICONS = ['gdrive', 'gmail', 'slack', 'canva', 'notion', 'supabase'] as const;

export function McpToolsPopover({
  status,
  loading,
  selectedIds,
  onToggleServer,
  onRefresh,
  onOpenUpgrade,
  onBrowseAll,
  disabled = false,
}: McpToolsPopoverProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelPos, setPanelPos] = useState<{ bottom: number; left: number; width: number } | null>(
    null
  );

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [description, setDescription] = useState('');
  const [authHeaderName, setAuthHeaderName] = useState('Authorization');
  const [authHeaderValue, setAuthHeaderValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activeServers = (status?.servers || []).filter(
    (s) => s.enabled && selectedIds.includes(s.id)
  );
  // Before initial status finishes loading, reflect default selectedIds gracefully
  const fallbackActiveWeb =
    !status && selectedIds.length === 1 && selectedIds.includes('mcp-builtin-web');
  const fallbackIcons: string[] = !status
    ? selectedIds
        .map((id) =>
          id === 'mcp-builtin-web'
            ? 'web'
            : id === 'mcp-builtin-context7'
            ? 'context7'
            : id === 'mcp-builtin-github'
            ? 'github'
            : ''
        )
        .filter(Boolean)
    : [];
  const activeCount = status ? activeServers.length : selectedIds.length;
  const activeToolCount = activeServers.reduce(
    (sum, s) => sum + (s.discoveredTools?.length || 0),
    0
  );
  const isOnlyWebActive =
    (activeServers.length === 1 && activeServers[0].connectorType === 'builtin_web') ||
    fallbackActiveWeb;

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const maxWidth = vw < 640 ? 286 : 356;
      const width = Math.min(maxWidth, vw - margin * 2);
      const rawLeft = rect.left;
      const left = Math.max(margin, Math.min(rawLeft, vw - width - margin));
      const bottom = Math.max(margin, vh - rect.top + 10);
      setPanelPos({ bottom, left, width });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const handleAddServer = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !endpointUrl.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.createMcpServer({
        name: name.trim(),
        description: description.trim(),
        endpointUrl: endpointUrl.trim(),
        authHeaderName: authHeaderValue.trim() ? authHeaderName.trim() || 'Authorization' : null,
        authHeaderValue: authHeaderValue.trim() || null,
      });
      await onRefresh();
      if (!selectedIds.includes(res.server.id)) {
        onToggleServer(res.server.id);
      }
      setName('');
      setEndpointUrl('');
      setDescription('');
      setAuthHeaderValue('');
      setShowAddForm(false);
      setFeedback({
        type: res.discoveryOk ? 'ok' : 'err',
        text: res.discoveryOk
          ? `Connected "${res.server.name}" (${res.server.discoveredTools.length} tools ready).`
          : `Saved "${res.server.name}", but tool discovery returned: ${res.discoveryError || 'check URL/auth'}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to add MCP server.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (server: McpServerRecord) => {
    setTestingId(server.id);
    setFeedback(null);
    try {
      const res = await api.testMcpServer(server.id);
      await onRefresh();
      setFeedback({
        type: res.ok ? 'ok' : 'err',
        text: res.ok ? `${server.name}: ${res.detail}` : `${server.name}: ${res.error || res.detail}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (server: McpServerRecord) => {
    setDeletingId(server.id);
    setFeedback(null);
    try {
      await api.deleteMcpServer(server.id);
      if (selectedIds.includes(server.id)) {
        onToggleServer(server.id);
      }
      setConfirmDeleteId(null);
      await onRefresh();
      setFeedback({ type: 'ok', text: `Removed "${server.name}".` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to delete MCP server.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const officialServers = (status?.servers || []).filter((s) => s.scope === 'global');
  const customServers = (status?.servers || []).filter((s) => s.scope === 'user');

  const renderServerRow = (srv: McpServerRecord) => {
    const isActive = selectedIds.includes(srv.id) && srv.enabled;
    const isExpanded = expandedId === srv.id;
    const isCustom = srv.scope === 'user';
    const isTesting = testingId === srv.id;
    const isDefaultAuto =
      srv.connectorType === 'builtin_web' || srv.connectorType === 'builtin_context7';
    const iconKey = resolveConnectorIconKey(srv.name, srv.connectorType);

    return (
      <div
        key={srv.id}
        className={`rounded-2xl border transition-all duration-150 ${
          isActive
            ? 'border-[#2563EB]/35 bg-[#F2F7FF] dark:bg-[#192438]/85 shadow-[0_2px_10px_rgba(37,99,235,0.08)]'
            : 'border-black/[0.06] dark:border-white/[0.07] bg-white/90 dark:bg-[#222226] hover:border-black/[0.12] dark:hover:border-white/[0.13] hover:bg-white dark:hover:bg-[#26262B]'
        }`}
      >
        <div className="flex items-center gap-2 px-2.5 py-1.5">
          <div className="w-7 h-7 rounded-lg border border-black/[0.06] dark:border-white/[0.08] bg-[#F5F5F7] dark:bg-[#18181B] flex items-center justify-center shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <BrandConnectorLogo iconKey={iconKey} size="xs" />
          </div>

          <button
            type="button"
            onClick={() => setExpandedId(isExpanded ? null : srv.id)}
            className="flex-1 min-w-0 text-left"
          >
            <div className="flex items-center gap-1">
              <span className="text-[12.5px] font-semibold text-[#0D0D0D] dark:text-[#F4F4F6] truncate">
                {srv.name}
              </span>
              {!isCustom && <VerifiedSealIcon className="w-3 h-3" />}
            </div>
            <div className="flex items-center gap-1 text-[10.5px] text-[#6E6E73] dark:text-[#A1A1AA]">
              <span className="tabular-nums">{srv.discoveredTools.length} tools</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">
                {srv.lastStatus === 'error'
                  ? 'Connection error'
                  : isDefaultAuto
                  ? 'Auto default'
                  : isCustom
                  ? 'Connected'
                  : 'Built-in'}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setExpandedId(isExpanded ? null : srv.id)}
            aria-label={`Inspect ${srv.name} tools`}
            className="p-1.5 rounded-lg text-[#8A8A90] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                isExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={isActive}
            aria-label={`Toggle ${srv.name}`}
            disabled={!srv.enabled}
            onClick={() => onToggleServer(srv.id)}
            className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
              isActive ? 'bg-[#2563EB]' : 'bg-[#D4D4D8] dark:bg-[#4B4B52]'
            }`}
          >
            <span
              className={`inline-block h-[16px] w-[16px] transform rounded-full bg-white shadow-xs transition-transform ${
                isActive ? 'translate-x-[19px]' : 'translate-x-[3px]'
              }`}
            />
          </button>
        </div>

        {isExpanded && (
          <div className="px-3 pb-3 pt-2 border-t border-black/[0.06] dark:border-white/[0.07] space-y-2">
            {srv.description && (
              <p className="text-[11.5px] text-[#636366] dark:text-[#A8A8B0] leading-relaxed">
                {srv.description}
              </p>
            )}
            {srv.endpointUrl && (
              <p className="text-[10.5px] font-mono text-[#737378] dark:text-[#8E8E96] truncate">
                {srv.endpointUrl}
              </p>
            )}
            {srv.discoveredTools.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {srv.discoveredTools.slice(0, 8).map((tool) => (
                  <span
                    key={tool.name}
                    title={tool.description}
                    className="px-2 py-0.5 rounded-md bg-black/[0.045] dark:bg-white/[0.07] text-[10.5px] font-mono text-[#3A3A3E] dark:text-[#D4D4DC]"
                  >
                    {tool.name}
                  </span>
                ))}
                {srv.discoveredTools.length > 8 && (
                  <span className="px-1.5 py-0.5 text-[10.5px] text-[#737378]">
                    +{srv.discoveredTools.length - 8} more
                  </span>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                No tools discovered yet. Click Test to probe server.
              </p>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={isTesting}
                onClick={() => handleTest(srv)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-black/[0.05] dark:bg-white/[0.08] text-[#1C1C1E] dark:text-[#E5E5EA] hover:bg-black/[0.09] dark:hover:bg-white/[0.12] disabled:opacity-50 transition-colors"
              >
                {isTesting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                <span>Test</span>
              </button>

              {isCustom && (
                <div className="flex items-center gap-1.5">
                  {confirmDeleteId === srv.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 rounded-lg text-[11px] text-[#6E6E73] dark:text-[#A1A1AA] hover:underline"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === srv.id}
                        onClick={() => handleDelete(srv)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {deletingId === srv.id ? 'Removing...' : 'Confirm'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(srv.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  // Visual icon list for the composer trigger button (up to 2 crisp icons)
  const triggerIconKeys: string[] =
    activeServers.length > 0
      ? activeServers.slice(0, 2).map((s) => resolveConnectorIconKey(s.name, s.connectorType))
      : fallbackIcons.slice(0, 2);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          activeCount > 0
            ? `Connectors (${activeCount} active)`
            : 'Open Connectors'
        }
        title={
          isOnlyWebActive
            ? 'Web Search & Fetch active — click to manage connectors'
            : activeCount > 0
            ? `${activeCount} connectors active — click to manage`
            : 'Connect live tools & apps'
        }
        className={`h-9 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-medium transition-all duration-150 active:scale-95 shrink-0 disabled:opacity-40 ${
          activeCount > 0
            ? 'pl-1.5 pr-2.5 bg-[#F2F6FF] dark:bg-[#1B2B46] text-[#1D4ED8] dark:text-[#93BCFF] border border-[#2563EB]/25 hover:bg-[#E7F0FF] dark:hover:bg-[#223556]'
            : open
            ? 'px-2.5 bg-[#EFEFEF] dark:bg-[#3F3F3F] text-[#0D0D0D] dark:text-white'
            : 'px-2.5 text-[#4A4A4A] dark:text-[#D4D4D8] hover:bg-[#F2F2F2] dark:hover:bg-[#3D3D3D]'
        }`}
      >
        {triggerIconKeys.length > 0 ? (
          <span className="flex items-center -space-x-1.5 shrink-0">
            {triggerIconKeys.map((key, idx) => (
              <span
                key={`${key}-${idx}`}
                className="w-[22px] h-[22px] rounded-full bg-white dark:bg-[#242428] ring-1 ring-black/[0.08] dark:ring-white/[0.14] flex items-center justify-center shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
              >
                <BrandConnectorLogo iconKey={key} size="xs" />
              </span>
            ))}
          </span>
        ) : (
          <Plug className="w-4 h-4 shrink-0" />
        )}

        {isOnlyWebActive ? (
          <span className="hidden @[420px]:inline text-[12px] font-semibold tracking-[-0.01em] whitespace-nowrap">
            Web
          </span>
        ) : activeCount > 0 ? (
          <span className="text-[11.5px] font-semibold tabular-nums whitespace-nowrap">
            {activeCount}
          </span>
        ) : (
          <span className="hidden @[440px]:inline text-[12px] whitespace-nowrap">
            Tools
          </span>
        )}
      </button>

      {open &&
        panelPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Workspace Connectors"
            style={{
              position: 'fixed',
              bottom: `${panelPos.bottom}px`,
              left: `${panelPos.left}px`,
              width: `${panelPos.width}px`,
              maxHeight: 'min(54vh, 360px)',
            }}
            className="z-50 flex flex-col rounded-[20px] border border-black/[0.08] dark:border-white/[0.1] bg-[#FBFBFD]/95 dark:bg-[#18181B]/95 backdrop-blur-2xl shadow-[0_24px_64px_rgba(0,0,0,0.34)] overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-gradient-to-r from-[#2563EB]/[0.07] via-emerald-500/[0.04] to-transparent dark:from-[#2563EB]/[0.14] dark:via-emerald-500/[0.06] dark:to-transparent border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#2563EB]/15 to-emerald-500/15 border border-[#2563EB]/25 flex items-center justify-center shrink-0">
                  <Plug className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#7AB3FF]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white truncate">
                    Connectors
                  </h3>
                  <p className="text-[11px] text-[#6E6E73] dark:text-[#9A9AA2] tabular-nums truncate">
                    {activeCount > 0
                      ? status
                        ? `${activeCount} active · ${activeToolCount} live tools`
                        : `${activeCount} active`
                      : 'Turn on tools for live search & app actions'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onRefresh()}
                  aria-label="Refresh connectors"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#6E6E73] dark:text-[#A1A1AA] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close connectors panel"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#6E6E73] dark:text-[#A1A1AA] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-2 space-y-2">
              {feedback && (
                <div
                  className={`flex items-start gap-2 rounded-xl px-3 py-2 text-[11.5px] ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/25'
                      : 'bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/25'
                  }`}
                >
                  {feedback.type === 'ok' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  )}
                  <span className="leading-snug">{feedback.text}</span>
                </div>
              )}

              {loading && !status ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#6E6E73] dark:text-[#A1A1AA]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading connectors...</span>
                </div>
              ) : !status || !status.enabled ? (
                <div className="py-6 px-3 text-center space-y-1.5">
                  <Lock className="w-5 h-5 mx-auto text-[#8A8A90]" />
                  <p className="text-[13px] font-medium text-[#0D0D0D] dark:text-white">
                    Connectors Paused
                  </p>
                  <p className="text-[11.5px] text-[#6E6E73] dark:text-[#A1A1AA]">
                    Tool integrations are currently disabled by the workspace administrator.
                  </p>
                </div>
              ) : !status.planAllowed ? (
                <div className="rounded-2xl border border-[#2563EB]/20 bg-white dark:bg-[#252528] p-4 text-center space-y-2.5">
                  <Sparkles className="w-5 h-5 mx-auto text-[#2563EB] dark:text-[#7AB3FF]" />
                  <div>
                    <p className="text-[13.5px] font-semibold text-[#0D0D0D] dark:text-white">
                      Unlock Live Connectors
                    </p>
                    <p className="mt-1 text-[11.5px] text-[#636366] dark:text-[#A1A1AA] leading-relaxed">
                      Upgrade to connect live web search, Context7 docs, GitHub, Slack, Notion, and custom MCP servers.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenUpgrade();
                    }}
                    className="w-full py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
                  >
                    Upgrade Plan
                  </button>
                </div>
              ) : (
                <>
                  {officialServers.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="px-1 text-[10px] uppercase tracking-[0.06em] font-semibold text-[#6E6E73] dark:text-[#8E8E98]">
                        Ready to use
                      </p>
                      <div className="space-y-1.5">{officialServers.map(renderServerRow)}</div>
                    </div>
                  )}

                  {(customServers.length > 0 || status.allowCustomUserServers) && (
                    <div className="space-y-2 pt-0.5">
                      <div className="flex items-center justify-between px-1">
                        <p className="text-[10.5px] uppercase tracking-[0.06em] font-semibold text-[#6E6E73] dark:text-[#8E8E98] tabular-nums">
                          Connected Apps ({customServers.length}/{status.maxCustomServersPerUser})
                        </p>
                        {status.allowCustomUserServers && !showAddForm && (
                          <button
                            type="button"
                            onClick={() => {
                              setFeedback(null);
                              setShowAddForm(true);
                            }}
                            className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#2563EB] dark:text-[#7AB3FF] hover:underline"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Custom URL</span>
                          </button>
                        )}
                      </div>

                      {customServers.length > 0 && (
                        <div className="space-y-1.5">{customServers.map(renderServerRow)}</div>
                      )}

                      {showAddForm && status.allowCustomUserServers && (
                        <form
                          onSubmit={handleAddServer}
                          className="rounded-2xl border border-[#2563EB]/30 bg-white dark:bg-[#24262E] p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[12px] font-semibold text-[#0D0D0D] dark:text-white">
                              Connect Remote HTTPS MCP
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowAddForm(false)}
                              className="text-[11px] text-[#6E6E73] dark:text-[#A1A1AA] hover:underline"
                            >
                              Cancel
                            </button>
                          </div>

                          <input
                            type="text"
                            required
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="Connector name (e.g. Notion, Supabase)"
                            className="w-full px-2.5 py-2 rounded-xl border border-[#DCDCE0] dark:border-[#3A3E4A] bg-[#FAFAFB] dark:bg-[#191B22] text-[12.5px] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#2563EB]"
                          />
                          <input
                            type="url"
                            required
                            value={endpointUrl}
                            onChange={(e) => setEndpointUrl(e.target.value)}
                            placeholder="https://mcp.example.com/mcp"
                            className="w-full px-2.5 py-2 rounded-xl border border-[#DCDCE0] dark:border-[#3A3E4A] bg-[#FAFAFB] dark:bg-[#191B22] text-[12px] font-mono text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#2563EB]"
                          />
                          <input
                            type="text"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="Short description (optional)"
                            className="w-full px-2.5 py-1.5 rounded-xl border border-[#DCDCE0] dark:border-[#3A3E4A] bg-[#FAFAFB] dark:bg-[#191B22] text-[12px] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-[#2563EB]"
                          />
                          <div className="grid grid-cols-5 gap-1.5">
                            <input
                              type="text"
                              value={authHeaderName}
                              onChange={(e) => setAuthHeaderName(e.target.value)}
                              placeholder="Header"
                              aria-label="Auth header name"
                              className="col-span-2 px-2 py-1.5 rounded-xl border border-[#DCDCE0] dark:border-[#3A3E4A] bg-[#FAFAFB] dark:bg-[#191B22] text-[11.5px] font-mono text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#2563EB]"
                            />
                            <input
                              type="password"
                              value={authHeaderValue}
                              onChange={(e) => setAuthHeaderValue(e.target.value)}
                              placeholder="Bearer token (optional)"
                              aria-label="Auth header value"
                              className="col-span-3 px-2 py-1.5 rounded-xl border border-[#DCDCE0] dark:border-[#3A3E4A] bg-[#FAFAFB] dark:bg-[#191B22] text-[11.5px] font-mono text-[#0D0D0D] dark:text-white focus:outline-none focus:border-[#2563EB]"
                            />
                          </div>

                          <div className="flex items-center gap-1.5 text-[10.5px] text-[#6E6E73] dark:text-[#9CA3AF]">
                            <KeyRound className="w-3 h-3 shrink-0" />
                            <span>Public HTTPS only · AES-256 encrypted on server</span>
                          </div>

                          <button
                            type="submit"
                            disabled={submitting}
                            className="w-full py-2 rounded-xl bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E7] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
                          >
                            {submitting ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>Connecting...</span>
                              </>
                            ) : (
                              <>
                                <Plug className="w-3.5 h-3.5" />
                                <span>Connect &amp; Enable</span>
                              </>
                            )}
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Visual Popular Connectors Footer Directory Link */}
            {onBrowseAll && (
              <div className="p-2 border-t border-black/[0.06] dark:border-white/[0.07] shrink-0 bg-white/70 dark:bg-white/[0.02]">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onBrowseAll();
                  }}
                  className="w-full px-2.5 py-2 rounded-xl border border-[#2563EB]/20 bg-gradient-to-r from-[#2563EB]/[0.07] to-indigo-500/[0.07] hover:from-[#2563EB]/[0.14] hover:to-indigo-500/[0.14] dark:from-[#2563EB]/[0.14] dark:to-indigo-500/[0.12] dark:hover:from-[#2563EB]/[0.22] dark:hover:to-indigo-500/[0.2] transition-all flex items-center justify-between gap-2 text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex items-center -space-x-1.5 shrink-0">
                      {PREVIEW_POPULAR_ICONS.map((iconKey) => (
                        <span
                          key={iconKey}
                          className="w-6 h-6 rounded-full bg-white dark:bg-[#1E1E21] ring-1 ring-black/[0.08] dark:ring-white/[0.12] flex items-center justify-center shadow-[0_1px_2px_rgba(0,0,0,0.05)]"
                        >
                          <BrandConnectorLogo iconKey={iconKey} size="xs" />
                        </span>
                      ))}
                    </div>
                    <span className="text-[12.5px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                      Browse plugins &amp; connectors
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#7A7A80] shrink-0" />
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
