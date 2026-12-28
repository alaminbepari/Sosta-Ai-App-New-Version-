import React, { useEffect, useRef, useState } from 'react';
import { authFetch } from '../lib/api';
import {
  Brain,
  Code2,
  Columns2,
  Database,
  FileEdit,
  Globe,
  Loader2,
  Pin,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AIModelRecord,
  CodeExecutionResult,
  DeepResearchRun,
  ProjectKnowledgeDoc,
  UserCustomInstructions,
  UserMemoryRecord,
} from '../../shared/types';
import { MarkdownRenderer } from './MarkdownRenderer';

export type PowerSuiteTab =
  | 'memory'
  | 'knowledge'
  | 'sandbox'
  | 'research'
  | 'compare'
  | 'canvas';

interface PowerSuiteModalProps {
  open: boolean;
  initialTab?: PowerSuiteTab;
  models: AIModelRecord[];
  selectedModelId: string;
  activeProjectId?: string | null;
  activeProjectName?: string | null;
  conversationId?: string | null;
  onClose: () => void;
}

export const PowerSuiteModal: React.FC<PowerSuiteModalProps> = ({
  open,
  initialTab = 'memory',
  models,
  selectedModelId,
  activeProjectId,
  activeProjectName,
  conversationId,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<PowerSuiteTab>(initialTab);
  useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);
  const [error, setError] = useState<string | null>(null);

  // Memory & Custom Instructions
  const [instructions, setInstructions] = useState<UserCustomInstructions | null>(null);
  const [memories, setMemories] = useState<UserMemoryRecord[]>([]);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Project Knowledge RAG
  const [docs, setDocs] = useState<ProjectKnowledgeDoc[]>([]);
  const [docName, setDocName] = useState('');
  const [docContent, setDocContent] = useState('');
  const [ragLoading, setRagLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Code Sandbox
  const [sandboxLang, setSandboxLang] = useState<'python' | 'javascript'>('python');
  const [sandboxCode, setSandboxCode] = useState(
    'import math\nvalues = [round(math.sqrt(x), 3) for x in range(1, 8)]\nprint("Results:", values)'
  );
  const [sandboxRunning, setSandboxRunning] = useState(false);
  const [sandboxResult, setSandboxResult] = useState<CodeExecutionResult | null>(null);

  // Deep Research
  const [researchQuery, setResearchQuery] = useState('');
  const [researchRunning, setResearchRunning] = useState(false);
  const [researchStage, setResearchStage] = useState('');
  const [researchQueries, setResearchQueries] = useState<string[]>([]);
  const [researchMarkdown, setResearchMarkdown] = useState('');
  const [researchRun, setResearchRun] = useState<DeepResearchRun | null>(null);

  // Multi-Model Compare
  const [compareModelIds, setCompareModelIds] = useState<string[]>([]);
  const [comparePrompt, setComparePrompt] = useState('');
  const [compareSynthesize, setCompareSynthesize] = useState(true);
  const [compareRunning, setCompareRunning] = useState(false);
  const [compareResults, setCompareResults] = useState<
    Array<{
      modelId: string;
      displayName: string;
      providerSlug: string;
      text: string;
      error: string | null;
      latencyMs: number;
    }>
  >([]);
  const [compareSynthesis, setCompareSynthesis] = useState<string | null>(null);

  // Writing Canvas
  const [canvasDoc, setCanvasDoc] = useState(
    '# Draft Document\n\nPaste or write your article, email, or proposal here. Highlight any sentence or paragraph below and click an AI quick-edit action to refine it inline.'
  );
  const [selectedPassage, setSelectedPassage] = useState('');
  const [canvasInstruction, setCanvasInstruction] = useState('');
  const [canvasEditing, setCanvasEditing] = useState(false);
  const canvasTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setError(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (compareModelIds.length === 0 && models.length >= 2) {
      setCompareModelIds(models.slice(0, Math.min(3, models.length)).map((m) => m.id));
    }
  }, [models, compareModelIds.length]);

  useEffect(() => {
    if (!open) return;
    if (activeTab === 'memory') {
      void loadMemoryData();
    } else if (activeTab === 'knowledge' && activeProjectId) {
      void loadKnowledgeDocs();
    }
  }, [open, activeTab, activeProjectId]);

  if (!open) return null;

  async function loadMemoryData() {
    setMemoryLoading(true);
    setError(null);
    try {
      const [prefRes, memRes] = await Promise.all([
        authFetch('/api/memory/instructions', { credentials: 'include' }),
        authFetch('/api/memory/items', { credentials: 'include' }),
      ]);
      if (prefRes.ok) {
        const d = (await prefRes.json()) as { instructions: UserCustomInstructions };
        setInstructions(d.instructions);
      }
      if (memRes.ok) {
        const d = (await memRes.json()) as { memories: UserMemoryRecord[] };
        setMemories(d.memories);
      }
    } catch {
      setError('Failed to load memory settings.');
    } finally {
      setMemoryLoading(false);
    }
  }

  async function savePreferences() {
    if (!instructions) return;
    setSavingPrefs(true);
    setError(null);
    try {
      const res = await authFetch('/api/memory/instructions', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(instructions),
      });
      if (!res.ok) throw new Error('Save failed');
      const d = (await res.json()) as { instructions: UserCustomInstructions };
      setInstructions(d.instructions);
    } catch {
      setError('Failed to save custom instructions.');
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleAddMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newMemoryText.trim()) return;
    setError(null);
    try {
      const res = await authFetch('/api/memory/items', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: newMemoryText.trim(), category: 'manual' }),
      });
      if (!res.ok) throw new Error('Failed to add memory');
      const d = (await res.json()) as { memory: UserMemoryRecord };
      setMemories((prev) => [d.memory, ...prev.filter((m) => m.id !== d.memory.id)]);
      setNewMemoryText('');
    } catch {
      setError('Could not save memory item.');
    }
  }

  async function handleTogglePin(mem: UserMemoryRecord) {
    const res = await authFetch(`/api/memory/items/${mem.id}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isPinned: !mem.isPinned }),
    });
    if (res.ok) {
      setMemories((prev) =>
        prev.map((m) => (m.id === mem.id ? { ...m, isPinned: !m.isPinned } : m))
      );
    }
  }

  async function handleDeleteMemory(id: string) {
    const res = await authFetch(`/api/memory/items/${id}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (res.ok) {
      setMemories((prev) => prev.filter((m) => m.id !== id));
    }
  }

  async function loadKnowledgeDocs() {
    if (!activeProjectId) return;
    setRagLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/projects/${activeProjectId}/knowledge`, {
        credentials: 'include',
      });
      if (res.ok) {
        const d = (await res.json()) as { docs: ProjectKnowledgeDoc[] };
        setDocs(d.docs);
      }
    } catch {
      setError('Failed to load project knowledge documents.');
    } finally {
      setRagLoading(false);
    }
  }

  async function handleIngestDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProjectId || !docName.trim() || !docContent.trim()) return;
    setRagLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/projects/${activeProjectId}/knowledge`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: docName.trim(),
          content: docContent,
        }),
      });
      const d = (await res.json()) as { doc?: ProjectKnowledgeDoc; error?: string };
      if (!res.ok || !d.doc) throw new Error(d.error || 'Upload failed');
      setDocs((prev) => [d.doc!, ...prev]);
      setDocName('');
      setDocContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to index document.');
    } finally {
      setRagLoading(false);
    }
  }

  async function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setDocName(file.name);
    setDocContent(text.slice(0, 1_400_000));
  }

  async function handleDeleteDoc(docId: string) {
    if (!activeProjectId) return;
    const res = await authFetch(`/api/projects/${activeProjectId}/knowledge/${docId}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (res.ok) {
      setDocs((prev) => prev.filter((d) => d.id !== docId));
    }
  }

  async function handleRunSandbox() {
    if (!sandboxCode.trim()) return;
    setSandboxRunning(true);
    setError(null);
    try {
      const res = await authFetch('/api/code/execute', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: sandboxLang,
          code: sandboxCode,
          conversationId,
        }),
      });
      const d = (await res.json()) as { result?: CodeExecutionResult; error?: string };
      if (!res.ok || !d.result) throw new Error(d.error || 'Execution failed');
      setSandboxResult(d.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code execution failed.');
    } finally {
      setSandboxRunning(false);
    }
  }

  async function handleStartResearch(e: React.FormEvent) {
    e.preventDefault();
    if (!researchQuery.trim()) return;
    setResearchRunning(true);
    setResearchMarkdown('');
    setResearchQueries([]);
    setResearchRun(null);
    setResearchStage('Starting Deep Research…');
    setError(null);

    try {
      const res = await authFetch('/api/research/stream', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: researchQuery.trim(),
          modelId: selectedModelId,
          conversationId,
        }),
      });
      if (!res.ok || !res.body) {
        throw new Error('Failed to start Deep Research.');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const rawEvent of parts) {
          const lines = rawEvent.split('\n');
          const eventLine = lines.find((l) => l.startsWith('event:'));
          const dataLine = lines.find((l) => l.startsWith('data:'));
          if (!eventLine || !dataLine) continue;
          const evName = eventLine.replace('event:', '').trim();
          const payload = JSON.parse(dataLine.replace('data:', '').trim()) as Record<string, unknown>;
          if (evName === 'progress') {
            setResearchStage(String(payload.detail || 'Researching…'));
            if (Array.isArray(payload.queries)) {
              setResearchQueries(payload.queries as string[]);
            }
          } else if (evName === 'chunk') {
            setResearchMarkdown((prev) => prev + String(payload.text || ''));
          } else if (evName === 'done') {
            setResearchRun(payload.run as DeepResearchRun);
            setResearchStage('Completed');
          } else if (evName === 'error') {
            setError(String(payload.error || 'Research failed'));
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deep Research failed.');
    } finally {
      setResearchRunning(false);
    }
  }

  async function handleRunCompare(e: React.FormEvent) {
    e.preventDefault();
    if (!comparePrompt.trim() || compareModelIds.length < 2) return;
    setCompareRunning(true);
    setError(null);
    try {
      const res = await authFetch('/api/chat/compare', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: comparePrompt.trim(),
          modelIds: compareModelIds,
          synthesize: compareSynthesize,
        }),
      });
      const d = (await res.json()) as {
        results?: typeof compareResults;
        synthesis?: string | null;
        error?: string;
      };
      if (!res.ok || !d.results) throw new Error(d.error || 'Comparison failed');
      setCompareResults(d.results);
      setCompareSynthesis(d.synthesis ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model comparison failed.');
    } finally {
      setCompareRunning(false);
    }
  }

  function handleCanvasSelect() {
    const el = canvasTextareaRef.current;
    if (!el) return;
    const sel = el.value.slice(el.selectionStart, el.selectionEnd).trim();
    if (sel) setSelectedPassage(sel);
  }

  async function handleCanvasInlineEdit(instructionText: string) {
    const target = selectedPassage.trim() || canvasDoc.trim();
    if (!target || !instructionText.trim()) return;
    setCanvasEditing(true);
    setError(null);
    try {
      const res = await authFetch('/api/writing/inline-edit', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullDocument: canvasDoc,
          selectedText: target,
          instruction: instructionText,
          modelId: selectedModelId,
        }),
      });
      const d = (await res.json()) as { revisedText?: string; error?: string };
      if (!res.ok || !d.revisedText) throw new Error(d.error || 'Edit failed');
      if (selectedPassage && canvasDoc.includes(selectedPassage)) {
        setCanvasDoc((prev) => prev.replace(selectedPassage, d.revisedText!));
        setSelectedPassage(d.revisedText);
      } else {
        setCanvasDoc(d.revisedText);
      }
      setCanvasInstruction('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inline edit failed.');
    } finally {
      setCanvasEditing(false);
    }
  }

  const tabs: Array<{ id: PowerSuiteTab; label: string; icon: React.ReactNode }> = [
    { id: 'memory', label: 'Memory & Rules', icon: <Brain className="w-3.5 h-3.5" /> },
    { id: 'knowledge', label: 'Project RAG', icon: <Database className="w-3.5 h-3.5" /> },
    { id: 'sandbox', label: 'Code Sandbox', icon: <Code2 className="w-3.5 h-3.5" /> },
    { id: 'research', label: 'Deep Research', icon: <Globe className="w-3.5 h-3.5" /> },
    { id: 'compare', label: 'Model Arena', icon: <Columns2 className="w-3.5 h-3.5" /> },
    { id: 'canvas', label: 'Writing Canvas', icon: <FileEdit className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-5">
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 bg-zinc-900/70">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold">AI Power Suite — 100% Unlocked</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-zinc-800 overflow-x-auto bg-zinc-900/40">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                activeTab === t.id
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/70'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === 'memory' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-3 rounded-xl border border-zinc-800 p-3.5 bg-zinc-900/40">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Custom Instructions & Engine Flags
                </h3>
                {memoryLoading && !instructions ? (
                  <div className="text-xs text-zinc-400">Loading…</div>
                ) : (
                  instructions && (
                    <>
                      <div>
                        <label className="block text-xs text-zinc-300 mb-1">
                          What should AI know about you?
                        </label>
                        <textarea
                          rows={3}
                          value={instructions.aboutUser}
                          onChange={(e) =>
                            setInstructions({ ...instructions, aboutUser: e.target.value })
                          }
                          placeholder="e.g. Full-stack developer in Dhaka using TypeScript, React, Python..."
                          className="w-full rounded-lg bg-zinc-950 border border-zinc-800 p-2 text-xs text-zinc-100"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-zinc-300 mb-1">
                          How should AI respond?
                        </label>
                        <textarea
                          rows={3}
                          value={instructions.responseStyle}
                          onChange={(e) =>
                            setInstructions({ ...instructions, responseStyle: e.target.value })
                          }
                          placeholder="e.g. Be concise, provide production-ready code, explain trade-offs..."
                          className="w-full rounded-lg bg-zinc-950 border border-zinc-800 p-2 text-xs text-zinc-100"
                        />
                      </div>
                      <div className="space-y-1.5 text-xs">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={instructions.autoMemoryEnabled}
                            onChange={(e) =>
                              setInstructions({
                                ...instructions,
                                autoMemoryEnabled: e.target.checked,
                              })
                            }
                          />
                          <span>Auto-extract persistent memories across chats</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={instructions.autoCompactionEnabled}
                            onChange={(e) =>
                              setInstructions({
                                ...instructions,
                                autoCompactionEnabled: e.target.checked,
                              })
                            }
                          />
                          <span>Auto-compact long conversations (prevents token overflow)</span>
                        </label>
                      </div>
                      <button
                        type="button"
                        disabled={savingPrefs}
                        onClick={() => void savePreferences()}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white disabled:opacity-50"
                      >
                        {savingPrefs ? 'Saving…' : 'Save Instructions'}
                      </button>
                    </>
                  )
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-zinc-800 p-3.5 bg-zinc-900/40">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Cross-Chat Memories ({memories.length})
                </h3>
                <form onSubmit={(e) => void handleAddMemory(e)} className="flex gap-2">
                  <input
                    value={newMemoryText}
                    onChange={(e) => setNewMemoryText(e.target.value)}
                    placeholder="Add a memory (e.g. Always use Tailwind v4)..."
                    className="flex-1 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </form>
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {memories.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-2 p-2 rounded-lg bg-zinc-950 border border-zinc-800/80 text-xs"
                    >
                      <div>
                        <span className="inline-block px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] text-zinc-400 mr-1.5">
                          {m.category}
                        </span>
                        <span className="text-zinc-200">{m.content}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleTogglePin(m)}
                          className={`p-1 rounded ${
                            m.isPinned ? 'text-amber-400' : 'text-zinc-500 hover:text-zinc-300'
                          }`}
                          title="Pin memory"
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMemory(m.id)}
                          className="p-1 rounded text-zinc-500 hover:text-red-400"
                          title="Delete memory"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {memories.length === 0 && (
                    <div className="text-xs text-zinc-500">No saved memories yet.</div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'knowledge' && (
            <div className="space-y-4">
              {!activeProjectId ? (
                <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-200">
                  Select or create a <strong>Project</strong> in the sidebar first, then open
                  Project RAG to upload documents & codebases for that project.
                </div>
              ) : (
                <>
                  <div className="text-xs text-zinc-300">
                    Active Project: <strong>{activeProjectName || activeProjectId}</strong>
                  </div>
                  <form
                    onSubmit={(e) => void handleIngestDoc(e)}
                    className="space-y-2 rounded-xl border border-zinc-800 p-3.5 bg-zinc-900/40"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        value={docName}
                        onChange={(e) => setDocName(e.target.value)}
                        placeholder="Document name (e.g. architecture.md)"
                        className="flex-1 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".txt,.md,.json,.csv,.ts,.tsx,.js,.py,.html"
                        onChange={(e) => void handleFilePick(e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs flex items-center gap-1"
                      >
                        <Upload className="w-3.5 h-3.5" /> Pick File
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={docContent}
                      onChange={(e) => setDocContent(e.target.value)}
                      placeholder="Paste large documentation, notes, or code here to chunk & index for RAG…"
                      className="w-full rounded-lg bg-zinc-950 border border-zinc-800 p-2 text-xs font-mono"
                    />
                    <button
                      type="submit"
                      disabled={ragLoading}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white disabled:opacity-50"
                    >
                      {ragLoading ? 'Indexing…' : 'Index into Project Knowledge'}
                    </button>
                  </form>

                  <div className="space-y-2">
                    {docs.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between p-2.5 rounded-lg border border-zinc-800 bg-zinc-900/50 text-xs"
                      >
                        <div>
                          <div className="font-medium text-zinc-200">{d.fileName}</div>
                          <div className="text-[11px] text-zinc-500">
                            {d.chunkCount} chunks · {(d.sizeBytes / 1024).toFixed(1)} KB
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteDoc(d.id)}
                          className="p-1.5 text-zinc-500 hover:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'sandbox' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {(['python', 'javascript'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setSandboxLang(lang)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium ${
                        sandboxLang === lang
                          ? 'bg-emerald-600 text-white'
                          : 'bg-zinc-800 text-zinc-300'
                      }`}
                    >
                      {lang === 'python' ? 'Python' : 'JavaScript (Node)'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={sandboxRunning}
                  onClick={() => void handleRunSandbox()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50"
                >
                  {sandboxRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  Run Code
                </button>
              </div>
              <textarea
                rows={9}
                value={sandboxCode}
                onChange={(e) => setSandboxCode(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-xs font-mono text-emerald-200"
              />
              {sandboxResult && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-2 text-xs font-mono">
                  <div className="text-zinc-400">
                    Exit {sandboxResult.exitCode} · {sandboxResult.durationMs}ms
                  </div>
                  {sandboxResult.stdout && (
                    <pre className="whitespace-pre-wrap text-zinc-100">{sandboxResult.stdout}</pre>
                  )}
                  {sandboxResult.stderr && (
                    <pre className="whitespace-pre-wrap text-red-300">{sandboxResult.stderr}</pre>
                  )}
                  {sandboxResult.artifacts.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                      {sandboxResult.artifacts.map((art) =>
                        art.mimeType.startsWith('image/') ? (
                          <img
                            key={art.name}
                            src={`data:${art.mimeType};base64,${art.dataBase64}`}
                            alt={art.name}
                            className="rounded-lg border border-zinc-800 max-h-64 object-contain bg-white"
                          />
                        ) : null
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'research' && (
            <div className="space-y-3">
              <form onSubmit={(e) => void handleStartResearch(e)} className="flex gap-2">
                <input
                  value={researchQuery}
                  onChange={(e) => setResearchQuery(e.target.value)}
                  placeholder="Enter a complex research topic (e.g. Compare Groq LPU vs NVIDIA H100 inference economics 2026)..."
                  className="flex-1 rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={researchRunning}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white disabled:opacity-50"
                >
                  {researchRunning ? 'Researching…' : 'Deep Research'}
                </button>
              </form>
              {researchStage && (
                <div className="text-xs text-emerald-300 flex items-center gap-2">
                  {researchRunning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{researchStage}</span>
                </div>
              )}
              {researchQueries.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {researchQueries.map((q) => (
                    <span
                      key={q}
                      className="px-2 py-0.5 rounded-full bg-zinc-800 text-[11px] text-zinc-300"
                    >
                      {q}
                    </span>
                  ))}
                </div>
              )}
              {(researchMarkdown || researchRun) && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 prose prose-invert max-w-none text-xs">
                  <MarkdownRenderer content={researchMarkdown || researchRun?.reportMarkdown || ''} />
                </div>
              )}
            </div>
          )}

          {activeTab === 'compare' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {models.slice(0, 12).map((m) => {
                  const selected = compareModelIds.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setCompareModelIds((prev) =>
                          selected
                            ? prev.filter((id) => id !== m.id)
                            : prev.length < 4
                              ? [...prev, m.id]
                              : prev
                        );
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs border ${
                        selected
                          ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {m.displayName}
                    </button>
                  );
                })}
              </div>
              <form onSubmit={(e) => void handleRunCompare(e)} className="space-y-2">
                <textarea
                  rows={2}
                  value={comparePrompt}
                  onChange={(e) => setComparePrompt(e.target.value)}
                  placeholder="Ask 2–4 models at once and compare side-by-side…"
                  className="w-full rounded-lg bg-zinc-950 border border-zinc-800 p-2.5 text-xs"
                />
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={compareSynthesize}
                      onChange={(e) => setCompareSynthesize(e.target.checked)}
                    />
                    <span>Enable AI Council Synthesis (combine best parts)</span>
                  </label>
                  <button
                    type="submit"
                    disabled={compareRunning || compareModelIds.length < 2}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {compareRunning ? 'Comparing…' : `Run (${compareModelIds.length} models)`}
                  </button>
                </div>
              </form>

              {compareSynthesis && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs">
                  <div className="font-semibold text-emerald-300 mb-1.5">AI Council Synthesis</div>
                  <MarkdownRenderer content={compareSynthesis} />
                </div>
              )}

              {compareResults.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {compareResults.map((r) => (
                    <div
                      key={r.modelId}
                      className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5">
                        <span className="font-semibold text-zinc-200">{r.displayName}</span>
                        <span className="text-[11px] text-zinc-500">{r.latencyMs}ms</span>
                      </div>
                      {r.error ? (
                        <div className="text-red-300">{r.error}</div>
                      ) : (
                        <MarkdownRenderer content={r.text} />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'canvas' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-xs text-zinc-400">
                  Document Editor (select text to target inline AI edit)
                </div>
                <textarea
                  ref={canvasTextareaRef}
                  rows={14}
                  value={canvasDoc}
                  onChange={(e) => setCanvasDoc(e.target.value)}
                  onMouseUp={handleCanvasSelect}
                  onKeyUp={handleCanvasSelect}
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-xs font-mono text-zinc-100"
                />
              </div>
              <div className="space-y-3">
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3 space-y-2">
                  <div className="text-xs font-semibold text-zinc-300">Inline AI Quick Edits</div>
                  {selectedPassage && (
                    <div className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded p-2 line-clamp-3">
                      Selected: “{selectedPassage}”
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Make shorter & punchier',
                      'Make more formal & executive',
                      'Fix grammar & clarity',
                      'Expand with concrete details',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={canvasEditing}
                        onClick={() => void handleCanvasInlineEdit(preset)}
                        className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 disabled:opacity-50"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={canvasInstruction}
                      onChange={(e) => setCanvasInstruction(e.target.value)}
                      placeholder="Custom edit instruction…"
                      className="flex-1 rounded-lg bg-zinc-950 border border-zinc-800 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={canvasEditing || !canvasInstruction.trim()}
                      onClick={() => void handleCanvasInlineEdit(canvasInstruction)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white disabled:opacity-50"
                    >
                      {canvasEditing ? 'Editing…' : 'Apply'}
                    </button>
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-3 text-xs max-h-64 overflow-y-auto">
                  <div className="text-[11px] text-zinc-500 mb-1">Live Preview</div>
                  <MarkdownRenderer content={canvasDoc} />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
