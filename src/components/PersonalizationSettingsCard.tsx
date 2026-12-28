import React, { useEffect, useState } from 'react';
import { authFetch } from '../lib/api';
import { Brain, Pin, Plus, Trash2 } from 'lucide-react';
import type { UserCustomInstructions, UserMemoryRecord } from '../../shared/types';

interface UserBrainState {
  preferredLanguage: string;
  responsePreference: string;
  workDomain: string;
  codingStack: string;
  imageStyle: string;
  videoStyle: string;
  recentTopics: string[];
  activityCounts: Record<string, number>;
}

export const PersonalizationSettingsCard: React.FC = () => {
  const [instructions, setInstructions] = useState<UserCustomInstructions | null>(null);
  const [memories, setMemories] = useState<UserMemoryRecord[]>([]);
  const [brain, setBrain] = useState<UserBrainState | null>(null);
  const [newMemory, setNewMemory] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [prefRes, memRes, brainRes] = await Promise.all([
          authFetch('/api/memory/instructions', { credentials: 'include' }),
          authFetch('/api/memory/items', { credentials: 'include' }),
          authFetch('/api/memory/brain', { credentials: 'include' }),
        ]);
        if (!active) return;
        if (prefRes.ok) {
          const d = (await prefRes.json()) as { instructions: UserCustomInstructions };
          setInstructions(d.instructions);
        }
        if (memRes.ok) {
          const d = (await memRes.json()) as { memories: UserMemoryRecord[] };
          setMemories(d.memories);
        }
        if (brainRes.ok) {
          const d = (await brainRes.json()) as { brain: UserBrainState };
          setBrain(d.brain);
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleSave() {
    if (!instructions) return;
    setSaving(true);
    setSavedNotice(null);
    try {
      const res = await authFetch('/api/memory/instructions', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(instructions),
      });
      if (res.ok) {
        const d = (await res.json()) as { instructions: UserCustomInstructions };
        setInstructions(d.instructions);
        setSavedNotice('Personalization saved.');
        setTimeout(() => setSavedNotice(null), 2500);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!newMemory.trim()) return;
    const res = await authFetch('/api/memory/items', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: newMemory.trim(), category: 'manual' }),
    });
    if (res.ok) {
      const d = (await res.json()) as { memory: UserMemoryRecord };
      setMemories((prev) => [d.memory, ...prev.filter((m) => m.id !== d.memory.id)]);
      setNewMemory('');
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

  async function handleDelete(id: string) {
    const res = await authFetch(`/api/memory/items/${id}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (res.ok) {
      setMemories((prev) => prev.filter((m) => m.id !== id));
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-[#1E2436] bg-white dark:bg-[#10131C] p-6 space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Brain className="w-4 h-4 text-emerald-500" />
          <h2 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
            AI Personalization & Long-Term Memory
          </h2>
        </div>
        {savedNotice && <span className="text-xs text-emerald-500">{savedNotice}</span>}
      </div>

      {instructions && (
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              What should AI know about you?
            </label>
            <textarea
              rows={2}
              value={instructions.aboutUser}
              onChange={(e) => setInstructions({ ...instructions, aboutUser: e.target.value })}
              placeholder="Role, tech stack, language preference..."
              className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              How should AI respond?
            </label>
            <textarea
              rows={2}
              value={instructions.responseStyle}
              onChange={(e) =>
                setInstructions({ ...instructions, responseStyle: e.target.value })
              }
              placeholder="Concise, step-by-step, Bangla/English..."
              className="w-full rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={instructions.autoMemoryEnabled}
                onChange={(e) =>
                  setInstructions({ ...instructions, autoMemoryEnabled: e.target.checked })
                }
              />
              <span>Auto-remember preferences across chats</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={instructions.autoCompactionEnabled}
                onChange={(e) =>
                  setInstructions({ ...instructions, autoCompactionEnabled: e.target.checked })
                }
              />
              <span>Auto-compact long conversations</span>
            </label>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save Personalization'}
          </button>
        </div>
      )}

      <div className="pt-4 border-t border-slate-200 dark:border-[#1E2436] space-y-2.5">
        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
          Saved Memories ({memories.length})
        </div>
        <form onSubmit={(e) => void handleAddMemory(e)} className="flex gap-2">
          <input
            value={newMemory}
            onChange={(e) => setNewMemory(e.target.value)}
            placeholder="Add a memory..."
            className="flex-1 rounded-lg border border-slate-300 dark:border-[#242B3E] bg-white dark:bg-[#0B0E17] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-[#1E2436] text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </form>
        <div className="space-y-1.5 max-h-48 overflow-y-auto">
          {memories.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-[#1E2436] px-3 py-2 text-xs"
            >
              <span className="text-slate-700 dark:text-slate-200">{m.content}</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleTogglePin(m)}
                  className={`p-1 rounded ${m.isPinned ? 'text-amber-500' : 'text-slate-400'}`}
                  title="Pin memory"
                >
                  <Pin className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(m.id)}
                  className="p-1 rounded text-slate-400 hover:text-red-500"
                  title="Delete memory"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {brain && (
        <div className="pt-4 border-t border-slate-200 dark:border-[#1E2436] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Adaptive App-Wide Brain (Auto-Learned)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Learned from your activity across Chat, Code Studio, Image Studio &amp; Motion Video.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await authFetch('/api/memory/brain', {
                  method: 'DELETE',
                  credentials: 'include',
                });
                if (res.ok) {
                  const d = (await res.json()) as { brain: UserBrainState };
                  setBrain(d.brain);
                }
              }}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#242B3E] text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] shrink-0"
            >
              Reset Brain
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px]">
            {brain.preferredLanguage && (
              <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E17] border border-slate-200/70 dark:border-[#1E2436] px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400">Language:</span>{' '}
                <span className="font-semibold text-slate-900 dark:text-white">{brain.preferredLanguage}</span>
              </div>
            )}
            {brain.workDomain && (
              <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E17] border border-slate-200/70 dark:border-[#1E2436] px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400">Work Domain:</span>{' '}
                <span className="font-semibold text-slate-900 dark:text-white">{brain.workDomain}</span>
              </div>
            )}
            {brain.codingStack && (
              <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E17] border border-slate-200/70 dark:border-[#1E2436] px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400">Coding Stack:</span>{' '}
                <span className="font-semibold text-slate-900 dark:text-white">{brain.codingStack}</span>
              </div>
            )}
            {(brain.imageStyle || brain.videoStyle) && (
              <div className="rounded-lg bg-slate-50 dark:bg-[#0B0E17] border border-slate-200/70 dark:border-[#1E2436] px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400">Media Style:</span>{' '}
                <span className="font-semibold text-slate-900 dark:text-white">
                  {brain.videoStyle || brain.imageStyle}
                </span>
              </div>
            )}
          </div>
          {!brain.preferredLanguage && !brain.workDomain && !brain.codingStack && !brain.imageStyle && !brain.videoStyle && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Start chatting, coding, or generating media — your Brain profile builds automatically.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
