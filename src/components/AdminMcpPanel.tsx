import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { McpConnectorType, McpGlobalConfig, McpServerRecord } from '../../shared/types';
import { api } from '../lib/api';

interface AdminMcpPanelProps {
  onSaved?: (message: string, opts?: { silent?: boolean }) => void;
}

interface PlanSummary {
  id: string;
  slug: string;
  name: string;
  tierLevel: number;
  isActive: boolean;
}

function ServerTypeIcon({ type }: { type: McpConnectorType }) {
  switch (type) {
    case 'builtin_web':
      return <Globe className="w-4 h-4" />;
    case 'builtin_context7':
      return <BookOpen className="w-4 h-4" />;
    case 'builtin_github':
      return (
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.16 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.62 1.59.23 2.76.11 3.05.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.26 5.67.42.36.79 1.07.79 2.15 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
        </svg>
      );
    default:
      return <Plug className="w-4 h-4" />;
  }
}

export function AdminMcpPanel({ onSaved }: AdminMcpPanelProps) {
  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [config, setConfig] = useState<McpGlobalConfig>({
    enabled: true,
    allowCustomUserServers: true,
    allowedPlanSlugs: [],
    maxCustomServersPerUser: 5,
    maxToolCallsPerTurn: 6,
  });
  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [customUserServerCount, setCustomUserServerCount] = useState(0);

  // Add global server form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newEndpointUrl, setNewEndpointUrl] = useState('');
  const [newAuthHeaderName, setNewAuthHeaderName] = useState('Authorization');
  const [newAuthHeaderValue, setNewAuthHeaderValue] = useState('');
  const [newAllowedPlans, setNewAllowedPlans] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  // Per-row busy states
  const [testingId, setTestingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Per-row inline editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editEndpointUrl, setEditEndpointUrl] = useState('');
  const [editAuthHeaderName, setEditAuthHeaderName] = useState('Authorization');
  const [editAuthHeaderValue, setEditAuthHeaderValue] = useState('');
  const [editClearAuth, setEditClearAuth] = useState(false);
  const [savingEditId, setSavingEditId] = useState<string | null>(null);
  const [policyEditSeq, setPolicyEditSeq] = useState(0);

  const latestPolicyRef = useRef<McpGlobalConfig>(config);
  latestPolicyRef.current = config;
  const latestPolicySeqRef = useRef(0);
  const hasPendingPolicySaveRef = useRef(false);
  const policyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const markPolicyEdited = useCallback(() => {
    hasPendingPolicySaveRef.current = true;
    latestPolicySeqRef.current += 1;
    setPolicyEditSeq(latestPolicySeqRef.current);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (policyTimerRef.current) {
      clearTimeout(policyTimerRef.current);
      policyTimerRef.current = null;
    }
    hasPendingPolicySaveRef.current = false;
    try {
      const data = await api.adminGetMcp();
      setConfig(data.config);
      setServers(data.servers);
      setPlans(data.plans);
      setCustomUserServerCount(data.customUserServerCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load MCP settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const persistPolicy = useCallback(
    async (snapshot: McpGlobalConfig, opts?: { auto?: boolean; unmounting?: boolean }) => {
      const targetSeq = latestPolicySeqRef.current;
      if (!opts?.unmounting) {
        setSavingConfig(true);
        setError(null);
        if (!opts?.auto) setNotice(null);
      }
      try {
        const res = await api.adminSaveMcpConfig(snapshot);
        if (latestPolicySeqRef.current === targetSeq) {
          hasPendingPolicySaveRef.current = false;
        }
        const msg = opts?.auto
          ? 'MCP global policy auto-saved.'
          : 'MCP global policy saved successfully.';
        if (!opts?.unmounting) {
          if (latestPolicySeqRef.current === targetSeq) {
            setConfig(res.config);
          }
          setNotice(msg);
          window.setTimeout(() => setNotice(null), 2500);
        }
        onSavedRef.current?.(msg, { silent: Boolean(opts?.auto) });
      } catch (err) {
        if (!opts?.unmounting) {
          setError(err instanceof Error ? err.message : 'Failed to save MCP policy.');
        }
      } finally {
        if (!opts?.unmounting) {
          setSavingConfig(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (policyEditSeq === 0 || !hasPendingPolicySaveRef.current) return;
    if (policyTimerRef.current) {
      clearTimeout(policyTimerRef.current);
    }
    policyTimerRef.current = setTimeout(() => {
      policyTimerRef.current = null;
      void persistPolicy(latestPolicyRef.current, { auto: true });
    }, 320);
    return () => {
      if (policyTimerRef.current) {
        clearTimeout(policyTimerRef.current);
        policyTimerRef.current = null;
      }
    };
  }, [policyEditSeq, persistPolicy]);

  useEffect(() => {
    return () => {
      if (policyTimerRef.current) {
        clearTimeout(policyTimerRef.current);
        policyTimerRef.current = null;
      }
      if (hasPendingPolicySaveRef.current) {
        hasPendingPolicySaveRef.current = false;
        void persistPolicy(latestPolicyRef.current, { auto: true, unmounting: true });
      }
    };
  }, [persistPolicy]);

  const handleSavePolicy = async () => {
    if (policyTimerRef.current) {
      clearTimeout(policyTimerRef.current);
      policyTimerRef.current = null;
    }
    await persistPolicy(latestPolicyRef.current, { auto: false });
  };

  const toggleGlobalPlanSlug = (slug: string) => {
    setConfig((prev) => {
      const exists = prev.allowedPlanSlugs.includes(slug);
      return {
        ...prev,
        allowedPlanSlugs: exists
          ? prev.allowedPlanSlugs.filter((s) => s !== slug)
          : [...prev.allowedPlanSlugs, slug],
      };
    });
    markPolicyEdited();
  };

  const handleCreateGlobalServer = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newEndpointUrl.trim()) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminCreateMcpServer({
        name: newName.trim(),
        description: newDescription.trim(),
        endpointUrl: newEndpointUrl.trim(),
        authHeaderName: newAuthHeaderValue.trim() ? newAuthHeaderName.trim() || 'Authorization' : null,
        authHeaderValue: newAuthHeaderValue.trim() || null,
        allowedPlanSlugs: newAllowedPlans,
        isEnabled: true,
        isVerified: true,
      });
      setServers((prev) => [...prev, res.server]);
      setShowAddForm(false);
      setNewName('');
      setNewDescription('');
      setNewEndpointUrl('');
      setNewAuthHeaderName('Authorization');
      setNewAuthHeaderValue('');
      setNewAllowedPlans([]);
      if (res.discoveryOk) {
        const msg = `Added "${res.server.name}" (${res.server.discoveredTools.length} tools discovered).`;
        setNotice(msg);
        onSaved?.(msg);
      } else {
        setError(
          `Saved "${res.server.name}", but tool discovery failed: ${res.discoveryError || 'check endpoint/auth'}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create global MCP server.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleServer = async (srv: McpServerRecord) => {
    setTogglingId(srv.id);
    setError(null);
    try {
      const res = await api.adminUpdateMcpServer(srv.id, { isEnabled: !srv.enabled });
      setServers((prev) => prev.map((item) => (item.id === srv.id ? res.server : item)));
      onSaved?.(
        `${srv.name} ${res.server.enabled ? 'enabled' : 'disabled'}.`,
        { silent: true }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update MCP server.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleToggleServerPlan = async (srv: McpServerRecord, slug: string) => {
    const exists = srv.allowedPlanSlugs.includes(slug);
    const nextSlugs = exists
      ? srv.allowedPlanSlugs.filter((s) => s !== slug)
      : [...srv.allowedPlanSlugs, slug];
    setTogglingId(srv.id);
    setError(null);
    try {
      const res = await api.adminUpdateMcpServer(srv.id, { allowedPlanSlugs: nextSlugs });
      setServers((prev) => prev.map((item) => (item.id === srv.id ? res.server : item)));
      onSaved?.(`Updated plan access for ${srv.name}.`, { silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update connector plan access.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleTestServer = async (srv: McpServerRecord) => {
    setTestingId(srv.id);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminTestMcpServer(srv.id);
      setServers((prev) => prev.map((item) => (item.id === srv.id ? res.server : item)));
      if (res.ok) {
        setNotice(`${srv.name}: ${res.detail}`);
      } else {
        setError(`${srv.name}: ${res.error || res.detail}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteServer = async (srv: McpServerRecord) => {
    setDeletingId(srv.id);
    setError(null);
    try {
      await api.adminDeleteMcpServer(srv.id);
      setServers((prev) => prev.filter((item) => item.id !== srv.id));
      setConfirmDeleteId(null);
      const msg = `Removed "${srv.name}".`;
      setNotice(msg);
      onSaved?.(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete MCP server.');
    } finally {
      setDeletingId(null);
    }
  };

  const startEditingServer = (srv: McpServerRecord) => {
    setEditingId(srv.id);
    setEditName(srv.name);
    setEditDescription(srv.description || '');
    setEditEndpointUrl(srv.endpointUrl || '');
    setEditAuthHeaderName(srv.authHeaderName || 'Authorization');
    setEditAuthHeaderValue('');
    setEditClearAuth(false);
    setError(null);
    setNotice(null);
  };

  const handleSaveEditedServer = async (srv: McpServerRecord, e: FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) return;
    setSavingEditId(srv.id);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminUpdateMcpServer(srv.id, {
        name: editName.trim(),
        description: editDescription.trim(),
        ...(srv.connectorType === 'remote_http' && editEndpointUrl.trim()
          ? { endpointUrl: editEndpointUrl.trim() }
          : {}),
        ...(editClearAuth
          ? { clearAuthHeader: true }
          : editAuthHeaderValue.trim()
          ? {
              authHeaderName: editAuthHeaderName.trim() || 'Authorization',
              authHeaderValue: editAuthHeaderValue.trim(),
            }
          : {}),
      });
      setServers((prev) => prev.map((item) => (item.id === srv.id ? res.server : item)));
      setEditingId(null);
      setEditAuthHeaderValue('');
      setEditClearAuth(false);
      if (res.server.lastStatus === 'error' && res.server.lastError) {
        setError(`Saved "${res.server.name}", but discovery reported: ${res.server.lastError}`);
      } else {
        const msg = `Updated "${res.server.name}".`;
        setNotice(msg);
        onSaved?.(msg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update MCP server.');
    } finally {
      setSavingEditId(null);
    }
  };

  const totalDiscoveredTools = servers
    .filter((s) => s.enabled)
    .reduce((acc, s) => acc + s.discoveredTools.length, 0);
  const activeGlobalCount = servers.filter((s) => s.enabled).length;

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-10 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading MCP Control Center...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <Plug className="w-5 h-5 text-[#4F6BFF]" />
            <span>MCP Connectors &amp; Tool Hub</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Manage verified official connectors, custom remote HTTPS MCP servers, and package-level permissions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5BFF] text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Global MCP</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">MCP Engine</p>
          <p className={`mt-1 text-lg font-bold ${config.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
            {config.enabled ? 'Active' : 'Disabled'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Global Connectors</p>
          <p className="mt-1 text-lg font-bold text-slate-950 dark:text-white tabular-nums">
            {activeGlobalCount} / {servers.length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Live Global Tools</p>
          <p className="mt-1 text-lg font-bold text-slate-950 dark:text-white tabular-nums">
            {totalDiscoveredTools}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">User Custom MCPs</p>
          <p className="mt-1 text-lg font-bold text-slate-950 dark:text-white tabular-nums">
            {customUserServerCount}
          </p>
        </div>
      </div>

      {/* Add Global Server Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateGlobalServer}
          className="rounded-xl border border-[#4F6BFF] bg-white dark:bg-[#10131C] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Register Global Remote HTTPS MCP Server
            </h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Connector Name
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Stripe Docs MCP"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Streamable HTTP / SSE Endpoint (HTTPS only)
              </label>
              <input
                type="url"
                required
                value={newEndpointUrl}
                onChange={(e) => setNewEndpointUrl(e.target.value)}
                placeholder="https://mcp.example.com/mcp"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#0B0E17] text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Description
              </label>
              <input
                type="text"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="What tools this MCP server provides to users"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Auth Header Name (optional)
              </label>
              <input
                type="text"
                value={newAuthHeaderName}
                onChange={(e) => setNewAuthHeaderName(e.target.value)}
                placeholder="Authorization"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#0B0E17] text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Auth Header Value (encrypted via AES-256-GCM)
              </label>
              <input
                type="password"
                value={newAuthHeaderValue}
                onChange={(e) => setNewAuthHeaderValue(e.target.value)}
                placeholder="Bearer sk-..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#0B0E17] text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Allowed Subscription Plans (leave all unchecked to allow every plan)
            </label>
            <div className="flex flex-wrap gap-2">
              {plans.map((p) => {
                const checked = newAllowedPlans.includes(p.slug);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setNewAllowedPlans((prev) =>
                        checked ? prev.filter((s) => s !== p.slug) : [...prev, p.slug]
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                      checked
                        ? 'border-[#4F6BFF] bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                        : 'border-slate-300 dark:border-[#252C40] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5BFF] text-white text-xs font-semibold disabled:opacity-50"
            >
              {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{creating ? 'Connecting...' : 'Add & Discover Tools'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Global Policy Card */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-[#1E2436] pb-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
              Global MCP Policy &amp; Safety Limits
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Control who can use MCP tools, whether users can bring their own HTTPS endpoints, and tool-call caps.
            </p>
          </div>
          <button
            type="button"
            disabled={savingConfig}
            onClick={handleSavePolicy}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5BFF] text-white text-xs font-semibold disabled:opacity-50"
          >
            {savingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Policy</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 dark:border-[#1E2436] p-3.5 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Enable MCP Connectors Globally
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Master switch for all MCP tool execution in Chat and Code Studio.
              </p>
            </div>
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => {
                setConfig((prev) => ({ ...prev, enabled: e.target.checked }));
                markPolicyEdited();
              }}
              className="mt-1 h-4 w-4 accent-[#4F6BFF]"
            />
          </label>

          <label className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 dark:border-[#1E2436] p-3.5 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                Allow Custom User MCP Servers
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Let users add their own public HTTPS MCP servers (SSRF-protected &amp; encrypted).
              </p>
            </div>
            <input
              type="checkbox"
              checked={config.allowCustomUserServers}
              onChange={(e) => {
                setConfig((prev) => ({ ...prev, allowCustomUserServers: e.target.checked }));
                markPolicyEdited();
              }}
              className="mt-1 h-4 w-4 accent-[#4F6BFF]"
            />
          </label>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Max Custom MCP Servers per User (0–25)
            </label>
            <input
              type="number"
              min={0}
              max={25}
              value={config.maxCustomServersPerUser}
              onChange={(e) => {
                setConfig((prev) => ({
                  ...prev,
                  maxCustomServersPerUser: Math.max(0, Math.min(25, Number(e.target.value) || 0)),
                }));
                markPolicyEdited();
              }}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-white tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Max MCP Tool Calls per Turn (1–16)
            </label>
            <input
              type="number"
              min={1}
              max={16}
              value={config.maxToolCallsPerTurn}
              onChange={(e) => {
                setConfig((prev) => ({
                  ...prev,
                  maxToolCallsPerTurn: Math.max(1, Math.min(16, Number(e.target.value) || 1)),
                }));
                markPolicyEdited();
              }}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#0B0E17] text-xs text-slate-900 dark:text-white tabular-nums"
            />
          </div>
        </div>

        <div>
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            Plan Access ({config.allowedPlanSlugs.length === 0 ? 'All plans allowed' : `${config.allowedPlanSlugs.length} selected`})
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setConfig((prev) => ({ ...prev, allowedPlanSlugs: [] }));
                markPolicyEdited();
              }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                config.allowedPlanSlugs.length === 0
                  ? 'border-[#4F6BFF] bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                  : 'border-slate-300 dark:border-[#252C40] text-slate-600 dark:text-slate-300'
              }`}
            >
              All Plans
            </button>
            {plans.map((p) => {
              const selected = config.allowedPlanSlugs.includes(p.slug);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggleGlobalPlanSlug(p.slug)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    selected
                      ? 'border-[#4F6BFF] bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                      : 'border-slate-300 dark:border-[#252C40] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Global Connectors List */}
      <div className="space-y-3">
        <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
          Global MCP Connectors ({servers.length})
        </h3>
        <div className="grid grid-cols-1 gap-3">
          {servers.map((srv) => {
            const isBuiltin = srv.connectorType !== 'remote_http';
            return (
              <div
                key={srv.id}
                className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        srv.enabled
                          ? 'bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                          : 'bg-slate-100 dark:bg-[#181D2C] text-slate-400'
                      }`}
                    >
                      <ServerTypeIcon type={srv.connectorType} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-semibold text-slate-950 dark:text-white">
                          {srv.name}
                        </h4>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>{isBuiltin ? 'Built-in Verified' : 'Global Connector'}</span>
                        </span>
                        {srv.hasAuthHeader && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <KeyRound className="w-3 h-3" />
                            <span>Auth encrypted</span>
                          </span>
                        )}
                      </div>
                      {srv.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {srv.description}
                        </p>
                      )}
                      {srv.endpointUrl && (
                        <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-1 break-all">
                          {srv.endpointUrl}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      disabled={testingId === srv.id}
                      onClick={() => handleTestServer(srv)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C] disabled:opacity-50"
                    >
                      {testingId === srv.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Test</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        editingId === srv.id ? setEditingId(null) : startEditingServer(srv)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171C2C]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{editingId === srv.id ? 'Close' : 'Edit'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={togglingId === srv.id}
                      onClick={() => handleToggleServer(srv)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        srv.enabled
                          ? 'bg-emerald-600/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/20'
                          : 'bg-slate-100 dark:bg-[#181D2C] text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-[#22293D]'
                      }`}
                    >
                      {srv.enabled ? 'Enabled' : 'Disabled'}
                    </button>

                    {!isBuiltin && (
                      confirmDeleteId === srv.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === srv.id}
                            onClick={() => handleDeleteServer(srv)}
                            className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-xs text-slate-500 hover:underline"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(srv.id)}
                          aria-label={`Delete ${srv.name}`}
                          className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {editingId === srv.id && (
                  <form
                    onSubmit={(e) => handleSaveEditedServer(srv, e)}
                    className="rounded-lg border border-slate-200 dark:border-[#242B3E] bg-slate-50/70 dark:bg-[#0B0E17] p-3.5 space-y-3"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Connector Name
                        </label>
                        <input
                          type="text"
                          required
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#10131C] text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                      {srv.connectorType === 'remote_http' ? (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Endpoint URL (HTTPS)
                          </label>
                          <input
                            type="url"
                            required
                            value={editEndpointUrl}
                            onChange={(e) => setEditEndpointUrl(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#10131C] text-xs font-mono text-slate-900 dark:text-white"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Description
                          </label>
                          <input
                            type="text"
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#10131C] text-xs text-slate-900 dark:text-white"
                          />
                        </div>
                      )}
                      {srv.connectorType === 'remote_http' && (
                        <div className="md:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Description
                          </label>
                          <input
                            type="text"
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#10131C] text-xs text-slate-900 dark:text-white"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Auth Header Name
                        </label>
                        <input
                          type="text"
                          value={editAuthHeaderName}
                          disabled={editClearAuth}
                          onChange={(e) => setEditAuthHeaderName(e.target.value)}
                          placeholder="Authorization"
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#10131C] text-xs font-mono text-slate-900 dark:text-white disabled:opacity-50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          {srv.hasAuthHeader ? 'New Auth Token / Key (leave blank to keep)' : 'Auth Token / API Key (optional)'}
                        </label>
                        <input
                          type="password"
                          value={editAuthHeaderValue}
                          disabled={editClearAuth}
                          onChange={(e) => setEditAuthHeaderValue(e.target.value)}
                          placeholder={srv.hasAuthHeader ? '•••••••• (keep existing)' : 'Bearer ...'}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] bg-white dark:bg-[#10131C] text-xs font-mono text-slate-900 dark:text-white disabled:opacity-50"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {srv.hasAuthHeader ? (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editClearAuth}
                            onChange={(e) => setEditClearAuth(e.target.checked)}
                            className="accent-red-600"
                          />
                          <span>Remove stored auth token</span>
                        </label>
                      ) : (
                        <span />
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#252C40] text-xs font-medium text-slate-600 dark:text-slate-300"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingEditId === srv.id}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3F5BFF] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          {savingEditId === srv.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          <span>Save Changes</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Tools & Status Row */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-[#1A2030]">
                  <span
                    className={`text-[11px] font-medium ${
                      srv.lastStatus === 'connected' || srv.lastStatus === 'ready'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : srv.lastStatus === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {srv.lastStatus === 'connected' || srv.lastStatus === 'ready'
                      ? `Healthy (${srv.discoveredTools.length} tools)`
                      : srv.lastStatus === 'error'
                      ? `Error: ${srv.lastError || 'Check endpoint'}`
                      : 'Untested'}
                  </span>
                  {srv.discoveredTools.slice(0, 6).map((t) => (
                    <span
                      key={t.name}
                      title={t.description}
                      className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#171C2C] text-[10.5px] font-mono text-slate-700 dark:text-slate-300"
                    >
                      {t.name}
                    </span>
                  ))}
                  {srv.discoveredTools.length > 6 && (
                    <span className="text-[11px] text-slate-400">
                      +{srv.discoveredTools.length - 6} more
                    </span>
                  )}
                </div>

                {/* Per-server Plan Filter */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                    Plans ({srv.allowedPlanSlugs.length === 0 ? 'All' : srv.allowedPlanSlugs.length}):
                  </span>
                  {plans.map((p) => {
                    const active = srv.allowedPlanSlugs.includes(p.slug);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={togglingId === srv.id}
                        onClick={() => handleToggleServerPlan(srv, p.slug)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                          active
                            ? 'border-[#4F6BFF] bg-[#4F6BFF]/12 text-[#3B5BFF] dark:text-[#8BA1FF]'
                            : 'border-slate-200 dark:border-[#242B3E] text-slate-500 dark:text-slate-400 hover:border-slate-300'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
