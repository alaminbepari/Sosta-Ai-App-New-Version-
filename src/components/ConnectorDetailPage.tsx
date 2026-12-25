import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  Plug,
  RefreshCw,
  Share,
  Trash2,
} from 'lucide-react';
import type { McpServerRecord } from '../../shared/types';
import { api } from '../lib/api';
import {
  BrandConnectorLogo,
  VerifiedSealIcon,
  resolveConnectorIconKey,
} from './ConnectorBrandIcons';

export interface ConnectorCatalogItem {
  presetId: string;
  name: string;
  description: string;
  author: string;
  authorUrl: string;
  category: string;
  displayCategory: string;
  capabilities: string;
  signInRequired: boolean;
  addedDate: string;
  docsUrl: string;
  supportUrl: string;
  privacyUrl: string;
  estimatedToolsCount: number;
  sampleTools: Array<{ name: string; description: string }>;
  interactive?: boolean;
  verified?: boolean;
  builtinId?: string;
  defaultAuto?: boolean;
  defaultEndpointUrl: string;
  authHint: string;
  requiresCustomUrl?: boolean;
  iconKey: string;
}

interface ConnectorDetailPageProps {
  preset: ConnectorCatalogItem | null;
  server: McpServerRecord | null;
  isActiveInChat: boolean;
  allowCustomUserServers: boolean;
  onBack: () => void;
  onReturnToChat: () => void;
  onToggleActive: (serverId: string) => void;
  onEnableServerId: (serverId: string) => void;
  onRefreshServers: () => Promise<McpServerRecord[]>;
  onOpenCustomFallback: (preset: ConnectorCatalogItem) => void;
}

export function ConnectorDetailPage({
  preset,
  server,
  isActiveInChat,
  allowCustomUserServers,
  onBack,
  onReturnToChat,
  onToggleActive,
  onEnableServerId,
  onRefreshServers,
  onOpenCustomFallback,
}: ConnectorDetailPageProps) {
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [sharedCopied, setSharedCopied] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err' | 'info';
    text: string;
    showCustomFallback?: boolean;
    popupFallbackUrl?: string;
  } | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  // Listen for same-origin postMessage from /auth/mcp/callback popup
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;

      const data = event.data as
        | { type?: string; serverId?: string; serverName?: string; toolCount?: number; error?: string }
        | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'MCP_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await onRefreshServers();
        if (data.serverId) {
          onEnableServerId(data.serverId);
        }
        setFeedback({
          type: 'ok',
          text: `${data.serverName || preset?.name || 'Connector'} connected automatically${
            typeof data.toolCount === 'number' && data.toolCount > 0
              ? ` (${data.toolCount} live tools ready)`
              : ''
          }.`,
        });
      } else if (data.type === 'MCP_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setFeedback({
          type: 'err',
          text: data.error || 'Authorization was cancelled or failed. Please try again.',
          showCustomFallback: Boolean(preset && allowCustomUserServers),
        });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [allowCustomUserServers, onEnableServerId, onRefreshServers, preset]);

  const displayName = preset?.name || server?.name || 'Connector';
  const displayDesc = preset?.description || server?.description || '';
  const displayUrl = server?.endpointUrl || preset?.defaultEndpointUrl || '';
  const iconKey =
    preset?.iconKey || (server ? resolveConnectorIconKey(server.name, server.connectorType) : 'custom');
  const isConnected = Boolean(server && server.enabled);
  const isBuiltin = Boolean(server && server.scope === 'global');

  const liveTools = server?.discoveredTools || [];
  const visibleTools = liveTools.length > 0 ? liveTools : preset?.sampleTools || [];
  const toolsCount =
    liveTools.length > 0 ? liveTools.length : preset?.estimatedToolsCount ?? visibleTools.length;

  const handleCopyUrl = async () => {
    if (!displayUrl) return;
    try {
      await navigator.clipboard.writeText(displayUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleShare = async () => {
    const shareText = displayUrl
      ? `${displayName} MCP Connector — ${displayUrl}`
      : `${displayName} Connector on SostaAI`;
    try {
      await navigator.clipboard.writeText(shareText);
      setSharedCopied(true);
      setTimeout(() => setSharedCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleOneClickConnect = async () => {
    setFeedback(null);

    // 1) Already connected (including Built-in connectors like Web Search, Context7, GitHub)
    if (server && server.enabled) {
      if (!isActiveInChat) {
        onEnableServerId(server.id);
        setFeedback({
          type: 'ok',
          text: `${displayName} is now active in your Chat & Code Studio.`,
        });
      } else {
        onReturnToChat();
      }
      return;
    }

    if (!preset) return;

    // 2) Connector has no public official remote MCP endpoint URL yet -> route cleanly to Custom Connect
    if (!preset.defaultEndpointUrl) {
      if (allowCustomUserServers) {
        onOpenCustomFallback(preset);
      } else {
        setFeedback({
          type: 'info',
          text: `${preset.name} requires a workspace MCP bridge URL. Ask your administrator to enable custom connections.`,
        });
      }
      return;
    }

    // 3) Official Remote MCP Server -> Run real 1-click MCP OAuth 2.1 auto-discovery & popup sign-in!
    setConnecting(true);
    const knownIdsBefore = new Set<string>(server ? [server.id] : []);
    try {
      const res = await api.startMcpOAuthConnect({
        presetId: preset.presetId,
        name: preset.name,
        description: preset.description,
        endpointUrl: preset.defaultEndpointUrl,
      });

      if (res.mode === 'connected') {
        await onRefreshServers();
        onEnableServerId(res.server.id);
        setConnecting(false);
        setFeedback({
          type: 'ok',
          text: `${res.server.name} connected automatically (${res.server.discoveredTools.length} live tools ready).`,
        });
        return;
      }

      if (res.mode === 'manual_required') {
        setConnecting(false);
        setFeedback({
          type: 'info',
          text: res.reason,
          showCustomFallback: allowCustomUserServers,
        });
        return;
      }

      // Open the provider's official OAuth sign-in page directly in a popup (iframe-safe)
      const popup = window.open(
        res.authorizeUrl,
        'sostaai_mcp_oauth',
        'width=600,height=720,noopener=no,noreferrer=no'
      );

      if (!popup) {
        let safeFallbackUrl: string | undefined;
        try {
          const parsed = new URL(res.authorizeUrl);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            safeFallbackUrl = parsed.toString();
          }
        } catch {
          safeFallbackUrl = undefined;
        }
        setConnecting(false);
        setFeedback({
          type: 'err',
          text: safeFallbackUrl
            ? 'Popups were blocked by your browser. Use the button below to open authorization in a new tab.'
            : 'Popups were blocked by your browser. Please allow popups for this site and click Connect again.',
          popupFallbackUrl: safeFallbackUrl,
        });
        return;
      }

      popupRef.current = popup;
      stopPolling();

      // Poll popup.closed in case user closes window manually or provider COOP severs window.opener
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          const freshServers = await onRefreshServers();
          const matched = freshServers.find(
            (s) =>
              !knownIdsBefore.has(s.id) &&
              (s.endpointUrl.toLowerCase() === preset.defaultEndpointUrl.toLowerCase() ||
                s.name.trim().toLowerCase() === preset.name.trim().toLowerCase())
          );
          if (matched) {
            onEnableServerId(matched.id);
            setFeedback({
              type: 'ok',
              text: `${matched.name} connected and enabled in Chat.`,
            });
          }
        } catch {
          // Ignore transient poll errors on manual close
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to start connection flow.',
        showCustomFallback: allowCustomUserServers,
      });
    }
  };

  const handleTest = async () => {
    if (!server) return;
    setTesting(true);
    setFeedback(null);
    try {
      const res = await api.testMcpServer(server.id);
      await onRefreshServers();
      setFeedback({
        type: res.ok ? 'ok' : 'err',
        text: res.ok ? `${displayName}: ${res.detail}` : `${displayName}: ${res.error || res.detail}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!server || server.scope !== 'user') return;
    setDisconnecting(true);
    setFeedback(null);
    try {
      await api.deleteMcpServer(server.id);
      if (isActiveInChat) {
        onToggleActive(server.id);
      }
      await onRefreshServers();
      setFeedback({ type: 'ok', text: `Disconnected ${displayName}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to disconnect connector.',
      });
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#F5F5F3] dark:bg-[#171717] text-[#0D0D0D] dark:text-[#F4F4F6]">
      {/* Top App Bar matching Screenshot 2 */}
      <header className="shrink-0 h-[62px] px-4 sm:px-6 flex items-center justify-between gap-3 bg-[#F5F5F3]/95 dark:bg-[#171717]/95 backdrop-blur-md sticky top-0 z-20">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Plugins"
            className="w-10 h-10 rounded-full bg-white dark:bg-[#242427] border border-black/[0.06] dark:border-white/[0.09] shadow-[0_1px_3px_rgba(0,0,0,0.05)] inline-flex items-center justify-center text-[#111111] dark:text-white hover:bg-[#FAFAFA] dark:hover:bg-[#2C2C30] transition-colors shrink-0"
          >
            <ArrowLeft className="w-[19px] h-[19px] stroke-[1.9]" />
          </button>
          <h1 className="font-display text-[18px] sm:text-[19px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white truncate">
            Connector details
          </h1>
        </div>

        <button
          type="button"
          onClick={handleShare}
          aria-label="Share connector details"
          title={sharedCopied ? 'Copied!' : 'Copy connector details'}
          className="w-10 h-10 rounded-full bg-white dark:bg-[#242427] border border-black/[0.06] dark:border-white/[0.09] shadow-[0_1px_3px_rgba(0,0,0,0.05)] inline-flex items-center justify-center text-[#111111] dark:text-white hover:bg-[#FAFAFA] dark:hover:bg-[#2C2C30] transition-colors shrink-0"
        >
          {sharedCopied ? (
            <Check className="w-[18px] h-[18px] text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Share className="w-[18px] h-[18px] stroke-[1.8]" />
          )}
        </button>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 pt-2 pb-28">
        <div className="max-w-2xl mx-auto space-y-5">
          {/* Connector Identity Header Card */}
          <div className="rounded-[22px] border border-black/[0.055] dark:border-white/[0.07] bg-white dark:bg-[#222224] p-5 flex items-start gap-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <div className="w-14 h-14 rounded-[16px] border border-black/[0.06] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#2B2B2F] flex items-center justify-center shrink-0">
              <BrandConnectorLogo iconKey={iconKey} size="md" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="font-display text-[19px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
                  {displayName}
                </h2>
                {(preset?.verified || isBuiltin) && <VerifiedSealIcon className="w-[17px] h-[17px]" />}
              </div>
              {displayDesc && (
                <p className="mt-1 text-[14px] leading-[1.48] text-[#636366] dark:text-[#A8A8B0]">
                  {displayDesc}
                </p>
              )}
              {isConnected && (
                <div className="mt-2.5 flex items-center gap-2 text-[12.5px] font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{isActiveInChat ? 'Connected · Active in Chat' : 'Connected · Ready'}</span>
                </div>
              )}
            </div>
          </div>

          {/* Live Feedback Banner */}
          {feedback && (
            <div
              className={`rounded-[18px] px-4 py-3.5 text-[13px] space-y-2.5 border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/25'
                  : feedback.type === 'err'
                  ? 'bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/25'
                  : 'bg-white dark:bg-[#222224] text-[#3A3A3E] dark:text-[#D4D4DC] border-black/[0.08] dark:border-white/[0.1]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {feedback.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                )}
                <span className="leading-relaxed">{feedback.text}</span>
              </div>
              {feedback.popupFallbackUrl && (
                <div className="pl-6">
                  <a
                    href={feedback.popupFallbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Authorization Link</span>
                  </a>
                </div>
              )}
              {feedback.showCustomFallback && preset && (
                <div className="pl-6">
                  <button
                    type="button"
                    onClick={() => onOpenCustomFallback(preset)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0D0D0D] dark:bg-white text-white dark:text-[#0D0D0D] text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    <Plug className="w-3.5 h-3.5" />
                    <span>Connect with Token / Custom URL</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Connected Quick Controls (only shown once connected) */}
          {isConnected && server && (
            <div className="rounded-[20px] border border-black/[0.055] dark:border-white/[0.07] bg-white dark:bg-[#222224] divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[15px] font-medium text-[#0D0D0D] dark:text-white">
                    Enable in Chat &amp; Code Studio
                  </p>
                  <p className="text-[12.5px] text-[#6E6E73] dark:text-[#A1A1AA] mt-0.5">
                    Allow AI models to call {displayName} tools automatically
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isActiveInChat}
                  aria-label={`Enable ${displayName} in chat`}
                  onClick={() => onToggleActive(server.id)}
                  className={`relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full transition-colors ${
                    isActiveInChat ? 'bg-[#2563EB]' : 'bg-[#D6D6DA] dark:bg-[#46464C]'
                  }`}
                >
                  <span
                    className={`inline-block h-[20px] w-[20px] transform rounded-full bg-white shadow-xs transition-transform ${
                      isActiveInChat ? 'translate-x-[23px]' : 'translate-x-[3px]'
                    }`}
                  />
                </button>
              </div>

              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={testing}
                  onClick={handleTest}
                  className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#1C1C1E] dark:text-[#E5E5EA] hover:opacity-75 disabled:opacity-50 transition-opacity"
                >
                  {testing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  <span>Refresh &amp; test tools</span>
                </button>

                {server.scope === 'user' && (
                  <button
                    type="button"
                    disabled={disconnecting}
                    onClick={handleDisconnect}
                    className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-red-600 dark:text-red-400 hover:opacity-75 disabled:opacity-50 transition-opacity"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{disconnecting ? 'Disconnecting...' : 'Disconnect'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Grouped "Details" Card — Faithful to Screenshot 2 */}
          <div>
            <h3 className="px-1.5 mb-2 text-[14px] font-medium text-[#55555A] dark:text-[#A1A1AA]">
              Details
            </h3>

            <div className="rounded-[20px] border border-black/[0.055] dark:border-white/[0.07] bg-white dark:bg-[#222224] divide-y divide-black/[0.06] dark:divide-white/[0.07] overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              {/* Author */}
              <div className="px-4 py-4 flex items-center justify-between gap-4">
                <span className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">Author</span>
                {preset?.authorUrl ? (
                  <a
                    href={preset.authorUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[15px] text-[#525258] dark:text-[#B4B4BC] hover:text-[#0D0D0D] dark:hover:text-white transition-colors"
                  >
                    <span>{preset.author}</span>
                    <ExternalLink className="w-4 h-4 opacity-75" />
                  </a>
                ) : (
                  <span className="text-[15px] text-[#525258] dark:text-[#B4B4BC]">
                    {preset?.author || 'Custom Server'}
                  </span>
                )}
              </div>

              {/* Categories */}
              <div className="px-4 py-4">
                <div className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">Categories</div>
                <div className="mt-1 text-[14.5px] text-[#525258] dark:text-[#A8A8B0]">
                  {preset?.displayCategory || 'Custom MCP'}
                </div>
              </div>

              {/* Capabilities */}
              <div className="px-4 py-4 flex items-center justify-between gap-4">
                <span className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">
                  Capabilities
                </span>
                <span className="text-[15px] text-[#525258] dark:text-[#B4B4BC]">
                  {preset?.capabilities || 'Live tools'}
                </span>
              </div>

              {/* Sign-in */}
              <div className="px-4 py-4 flex items-center justify-between gap-4">
                <span className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">Sign-in</span>
                <span className="text-[15px] text-[#525258] dark:text-[#B4B4BC]">
                  {preset ? (preset.signInRequired ? 'Required' : 'Not required') : 'Optional'}
                </span>
              </div>

              {/* Connector URL */}
              {displayUrl && (
                <div className="px-4 py-4 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">
                      Connector URL
                    </div>
                    <div className="mt-1 text-[13.5px] text-[#636366] dark:text-[#A1A1AA] truncate font-mono">
                      {displayUrl}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    aria-label="Copy connector URL"
                    className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-[#525258] dark:text-[#A8A8B0] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors shrink-0"
                  >
                    {copiedUrl ? (
                      <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-[18px] h-[18px]" />
                    )}
                  </button>
                </div>
              )}

              {/* Added */}
              <div className="px-4 py-4 flex items-center justify-between gap-4">
                <span className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">Added</span>
                <span className="text-[15px] text-[#525258] dark:text-[#B4B4BC]">
                  {preset?.addedDate || 'March 2026'}
                </span>
              </div>

              {/* Documentation */}
              {preset?.docsUrl && (
                <a
                  href={preset.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-4 flex items-center justify-between gap-4 hover:bg-[#FAFAFB] dark:hover:bg-[#29292D] transition-colors"
                >
                  <span className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">
                    Documentation
                  </span>
                  <ExternalLink className="w-[18px] h-[18px] text-[#6E6E73] dark:text-[#9A9AA2] shrink-0" />
                </a>
              )}

              {/* Support */}
              {preset?.supportUrl && (
                <a
                  href={preset.supportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-4 flex items-center justify-between gap-4 hover:bg-[#FAFAFB] dark:hover:bg-[#29292D] transition-colors"
                >
                  <span className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">Support</span>
                  <ExternalLink className="w-[18px] h-[18px] text-[#6E6E73] dark:text-[#9A9AA2] shrink-0" />
                </a>
              )}

              {/* Privacy policy */}
              {preset?.privacyUrl && (
                <a
                  href={preset.privacyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-4 flex items-center justify-between gap-4 hover:bg-[#FAFAFB] dark:hover:bg-[#29292D] transition-colors"
                >
                  <span className="text-[15.5px] text-[#0D0D0D] dark:text-[#F4F4F6]">
                    Privacy policy
                  </span>
                  <ExternalLink className="w-[18px] h-[18px] text-[#6E6E73] dark:text-[#9A9AA2] shrink-0" />
                </a>
              )}
            </div>
          </div>

          {/* Separate Expandable "Tools" Card matching Screenshot 2 */}
          <div className="rounded-[20px] border border-black/[0.055] dark:border-white/[0.07] bg-white dark:bg-[#222224] overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
            <button
              type="button"
              onClick={() => setToolsExpanded((prev) => !prev)}
              aria-expanded={toolsExpanded}
              className="w-full px-4 py-4 flex items-center justify-between gap-4 hover:bg-[#FAFAFB] dark:hover:bg-[#29292D] transition-colors text-left"
            >
              <span className="text-[15.5px] font-medium text-[#0D0D0D] dark:text-[#F4F4F6]">
                Tools
              </span>
              <span className="inline-flex items-center gap-1.5 text-[15px] text-[#636366] dark:text-[#A1A1AA] tabular-nums">
                <span>{toolsCount}</span>
                {toolsExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </span>
            </button>

            {toolsExpanded && (
              <div className="px-4 pb-4 pt-2 border-t border-black/[0.06] dark:border-white/[0.07] space-y-2">
                {visibleTools.length > 0 ? (
                  visibleTools.map((tool) => (
                    <div
                      key={tool.name}
                      className="rounded-xl bg-[#F5F5F7] dark:bg-[#2B2B2F] px-3 py-2.5"
                    >
                      <p className="text-xs font-mono font-semibold text-[#0D0D0D] dark:text-white">
                        {tool.name}
                      </p>
                      {tool.description && (
                        <p className="mt-0.5 text-[12px] text-[#636366] dark:text-[#A1A1AA] leading-snug">
                          {tool.description}
                        </p>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-[12.5px] text-[#6E6E73] dark:text-[#A1A1AA]">
                    All live tools will be automatically discovered once you connect your {displayName} account.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sticky Bottom Full-Width Primary CTA matching Screenshot 2 */}
      <div className="shrink-0 px-4 sm:px-6 py-3.5 bg-gradient-to-t from-[#F5F5F3] via-[#F5F5F3]/95 to-transparent dark:from-[#171717] dark:via-[#171717]/95 border-t border-black/[0.05] dark:border-white/[0.06]">
        <div className="max-w-2xl mx-auto">
          <button
            type="button"
            disabled={connecting}
            onClick={handleOneClickConnect}
            className="w-full h-[52px] rounded-full bg-[#0D0D0D] hover:bg-[#232325] dark:bg-white dark:hover:bg-[#E6E6EA] text-white dark:text-[#0D0D0D] text-[15.5px] font-semibold inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition-all disabled:opacity-60"
          >
            {connecting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Connecting to {displayName}...</span>
              </>
            ) : isConnected && isActiveInChat ? (
              <span>Open in Chat</span>
            ) : isConnected ? (
              <span>Enable in Chat</span>
            ) : (
              <span>Connect</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
