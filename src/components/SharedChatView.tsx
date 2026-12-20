import React, { useEffect, useState } from 'react';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { MarkdownRenderer } from './MarkdownRenderer';

interface SharedChatData {
  token: string;
  title: string;
  messages: Array<{ id: string; role: string; content: string; created_at: string }>;
  createdAt: string;
}

export const SharedChatView: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<SharedChatData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(`/api/public/share/${encodeURIComponent(token)}`);
        const json = (await res.json()) as { shared?: SharedChatData; error?: string };
        if (!res.ok || !json.shared) throw new Error(json.error || 'Shared chat not found.');
        setData(json.shared);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load shared chat.');
      }
    })();
  }, [token]);

  return (
    <div className="min-h-screen bg-[#0D0F17] text-zinc-100">
      <header className="border-b border-zinc-800 px-4 py-3 flex items-center justify-between max-w-4xl mx-auto">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-emerald-400" />
          <span className="text-sm font-semibold">{data?.title || 'Shared Conversation'}</span>
        </div>
        <a
          href="/"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Open SostaAI
        </a>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-6 space-y-5">
        {error && (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-300">
            {error}
          </div>
        )}
        {!data && !error && <div className="text-sm text-zinc-400">Loading shared conversation…</div>}
        {data?.messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-2xl p-4 ${
              m.role === 'user'
                ? 'bg-zinc-900 border border-zinc-800 ml-auto max-w-[85%]'
                : 'bg-zinc-950/60 border border-zinc-800/70'
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">{m.role}</div>
            <MarkdownRenderer content={m.content} />
          </div>
        ))}
      </main>
    </div>
  );
};
