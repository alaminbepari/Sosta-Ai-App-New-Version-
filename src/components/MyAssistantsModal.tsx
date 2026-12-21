import { useEffect, useState, type FormEvent } from 'react';
import { Bot, Check, Loader2, Plus, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';

export interface CustomAssistantItem {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  icon: string;
  modelId: string | null;
}

export function MyAssistantsModal({
  open,
  activeAssistantId,
  onClose,
  onSelectAssistant,
}: {
  open: boolean;
  activeAssistantId: string | null;
  onClose: () => void;
  onSelectAssistant: (assistant: CustomAssistantItem | null) => void;
}) {
  const [assistants, setAssistants] = useState<CustomAssistantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadList = () => {
    setLoading(true);
    api
      .listAssistants()
      .then((res) => setAssistants(res.assistants ?? []))
      .catch(() => setAssistants([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (open) loadList();
  }, [open]);

  if (!open) return null;

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !systemPrompt.trim()) {
      setError('Assistant name and instructions are required.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const res = await api.createAssistant({
        name: name.trim(),
        description: description.trim(),
        systemPrompt: systemPrompt.trim(),
      });
      setAssistants((prev) => [res.assistant, ...prev]);
      setName('');
      setDescription('');
      setSystemPrompt('');
      setShowForm(false);
      onSelectAssistant(res.assistant);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create assistant.');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteAssistant(id);
      setAssistants((prev) => prev.filter((a) => a.id !== id));
      if (activeAssistantId === id) {
        onSelectAssistant(null);
      }
    } catch {
      // ignore delete errors
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#2C2C2C] bg-white dark:bg-[#1E1E1E] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#2E2E2E]">
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-[#4F6BFF]" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                My Custom Assistants
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Create reusable AI personas with your own rules &amp; style.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close assistants modal"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          {!showForm ? (
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-dashed border-[#4F6BFF]/50 text-[#4F6BFF] dark:text-[#8BA1FF] text-xs font-semibold hover:bg-[#4F6BFF]/5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Assistant</span>
            </button>
          ) : (
            <form
              onSubmit={handleCreate}
              className="rounded-xl border border-slate-200 dark:border-[#303030] bg-slate-50 dark:bg-[#161616] p-4 space-y-3"
            >
              <input
                type="text"
                placeholder="Assistant Name (e.g., IELTS Tutor, Code Reviewer)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#333] bg-white dark:bg-[#222] text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                placeholder="Short description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={180}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#333] bg-white dark:bg-[#222] text-xs text-slate-900 dark:text-white"
              />
              <textarea
                rows={3}
                placeholder="Instructions / System Prompt (e.g., You are an expert Bangladeshi business copywriter...)"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                maxLength={3000}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#333] bg-white dark:bg-[#222] text-xs text-slate-900 dark:text-white resize-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#4F6BFF] hover:bg-[#3E58E8] text-white text-xs font-semibold"
                >
                  {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save &amp; Use</span>
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className="py-8 flex justify-center text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : assistants.length === 0 ? (
            <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-6">
              No custom assistants yet. Create one above to get started!
            </p>
          ) : (
            <div className="space-y-2">
              {assistants.map((a) => {
                const isActive = activeAssistantId === a.id;
                return (
                  <div
                    key={a.id}
                    className={`rounded-xl border p-3 flex items-start justify-between gap-3 transition-colors ${
                      isActive
                        ? 'border-[#4F6BFF] bg-[#4F6BFF]/[0.06]'
                        : 'border-slate-200 dark:border-[#2E2E2E] hover:border-slate-300 dark:hover:border-[#3E3E3E]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectAssistant(isActive ? null : a);
                        onClose();
                      }}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {a.name}
                        </span>
                        {isActive && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#4F6BFF]">
                            <Check className="w-3 h-3" /> Active
                          </span>
                        )}
                      </div>
                      {a.description && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {a.description}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 line-clamp-2 mt-1">
                        {a.systemPrompt}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(a.id)}
                      aria-label={`Delete ${a.name}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
