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
    <div className="min-h-screen bg-white dark:bg-[#212121] text-[#0D0D0D] dark:text-[#ECECEC]">
      <header className="border-b border-slate-200 dark:border-zinc-800 px-4 py-3 flex items-center justify-between max-w-4xl mx-auto">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-emerald-500" />
          <span className="text-sm font-semibold">{data?.title || 'Shared Conversation'}</span>
        </div>
        <a
          href="/"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-xs text-slate-800 dark:text-zinc-200"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Open SostaAI
        </a>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        {error && (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-600 dark:text-red-300">
            {error}
          </div>
        )}
        {!data && !error && <div className="text-sm text-slate-500 dark:text-zinc-400">Loading shared conversation…</div>}
        {data?.messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] sm:max-w-[76%] rounded-2xl rounded-br-md bg-[#F4F4F4] dark:bg-[#2F2F2F] px-4 py-2.5 text-[16px] leading-[1.65] font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] whitespace-pre-wrap break-words">
                {m.content}
              </div>
            </div>
          ) : (
            <div key={m.id} className="w-full min-w-0 max-w-full">
              <MarkdownRenderer content={m.content} />
            </div>
          )
        )}
      </main>
    </div>
  );
};
