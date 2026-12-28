import React, { useRef, useState } from 'react';
import { Check, Copy, Download, Eye, FileEdit, Loader2, Printer, X } from 'lucide-react';
import { authFetch } from '../lib/api';
import { MarkdownRenderer } from './MarkdownRenderer';

interface WritingDocumentCanvasProps {
  title: string;
  content: string;
  modelId?: string;
  onChangeContent: (next: string) => void;
  onClose: () => void;
}

export const WritingDocumentCanvas: React.FC<WritingDocumentCanvasProps> = ({
  title,
  content,
  modelId,
  onChangeContent,
  onClose,
}) => {
  const [viewMode, setViewMode] = useState<'preview' | 'edit'>('preview');
  const [selectedPassage, setSelectedPassage] = useState('');
  const [instruction, setInstruction] = useState('');
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleDownloadMd = () => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'document').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    const escapedTitle = title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const escapedBody = content.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = `<!doctype html><html><head><title>${escapedTitle}</title><style>body{font-family:'Noto Sans Bengali',system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.65;color:#111;white-space:pre-wrap;}</style></head><body><h1 style="font-size:18px;margin-bottom:16px;">${escapedTitle}</h1><div>${escapedBody}</div></body></html>`;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (doc && iframe.contentWindow) {
      doc.open();
      doc.write(html);
      doc.close();
      const win = iframe.contentWindow;
      const cleanup = () => {
        setTimeout(() => {
          iframe.remove();
        }, 1000);
      };
      win.onafterprint = cleanup;
      setTimeout(() => {
        win.focus();
        win.print();
        setTimeout(cleanup, 5000);
      }, 100);
      return;
    }
    iframe.remove();
    window.print();
  };

  const handleSelect = () => {
    const el = textareaRef.current;
    if (!el) return;
    const sel = el.value.slice(el.selectionStart, el.selectionEnd).trim();
    if (sel) setSelectedPassage(sel);
  };

  const runInlineEdit = async (instr: string) => {
    const target = selectedPassage.trim() || content.trim();
    if (!target || !instr.trim()) return;
    setEditing(true);
    setError(null);
    try {
      const res = await authFetch('/api/writing/inline-edit', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullDocument: content,
          selectedText: target,
          instruction: instr.trim(),
          modelId,
        }),
      });
      const d = (await res.json()) as { revisedText?: string; error?: string };
      if (!res.ok || !d.revisedText) throw new Error(d.error || 'Inline edit failed');
      if (selectedPassage && content.includes(selectedPassage)) {
        onChangeContent(content.replace(selectedPassage, d.revisedText));
        setSelectedPassage(d.revisedText);
      } else {
        onChangeContent(d.revisedText);
      }
      setInstruction('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inline edit failed.');
    } finally {
      setEditing(false);
    }
  };

  return (
    <aside className="flex flex-col h-full border-l border-[#E5E5E5] dark:border-[#2E2E2E] bg-white dark:bg-[#191919]">
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#E5E5E5] dark:border-[#2E2E2E]">
        <div className="flex items-center gap-2 min-w-0">
          <FileEdit className="w-4 h-4 text-emerald-500 shrink-0" />
          <span className="text-xs font-semibold truncate text-[#0D0D0D] dark:text-white">
            {title || 'Document Canvas'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'preview' ? 'edit' : 'preview'))}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-[#F3F4F6] dark:bg-[#2A2A2A] text-[#0D0D0D] dark:text-zinc-200"
          >
            {viewMode === 'preview' ? <FileEdit className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            <span>{viewMode === 'preview' ? 'Edit' : 'Preview'}</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-zinc-500"
            title="Copy Markdown"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleDownloadMd}
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-zinc-500"
            title="Download .md"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handlePrintPdf}
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-zinc-500"
            title="Print / Save as PDF"
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-zinc-500"
            title="Close Canvas"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-4 mt-2 px-3 py-1.5 rounded-lg bg-red-500/10 text-xs text-red-400">
          {error}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        {viewMode === 'edit' ? (
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => onChangeContent(e.target.value)}
            onMouseUp={handleSelect}
            onKeyUp={handleSelect}
            className="w-full h-full min-h-[360px] resize-none bg-transparent text-xs sm:text-sm font-mono text-[#0D0D0D] dark:text-zinc-100 focus:outline-none leading-relaxed"
          />
        ) : (
          <div className="prose prose-sm dark:prose-invert max-w-none">
            <MarkdownRenderer content={content} />
          </div>
        )}
      </div>

      <div className="p-3 border-t border-[#E5E5E5] dark:border-[#2E2E2E] space-y-2 bg-[#FAFAFA] dark:bg-[#141414]">
        <div className="flex flex-wrap gap-1">
          {['Shorter', 'More formal', 'Fix grammar', 'Expand details'].map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={editing}
              onClick={() => void runInlineEdit(preset)}
              className="px-2 py-1 rounded-lg bg-white dark:bg-[#262626] border border-[#E5E5E5] dark:border-[#363636] text-[11px] text-[#0D0D0D] dark:text-zinc-200 hover:border-emerald-500/50 disabled:opacity-50"
            >
              {preset}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={selectedPassage ? 'Edit selected passage…' : 'Refine document…'}
            className="flex-1 rounded-lg bg-white dark:bg-[#212121] border border-[#E5E5E5] dark:border-[#363636] px-2.5 py-1.5 text-xs text-[#0D0D0D] dark:text-zinc-100"
          />
          <button
            type="button"
            disabled={editing || !instruction.trim()}
            onClick={() => void runInlineEdit(instruction)}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1 disabled:opacity-50"
          >
            {editing && <Loader2 className="w-3 h-3 animate-spin" />}
            <span>Apply</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
