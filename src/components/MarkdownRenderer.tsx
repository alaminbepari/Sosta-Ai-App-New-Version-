import { memo, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Code2, Copy, Eye } from 'lucide-react';
import { isSafeHttpUrl } from '../../shared/billingLogic';

interface MarkdownRendererProps {
  content: string;
  collapseCodeBlocks?: boolean;
}

const REMARK_PLUGINS = [remarkGfm];

const CodeBlock = memo(function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const normalizedLang = (language || '').toLowerCase();
  const canPreview = normalizedLang === 'html' || normalizedLang === 'svg';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS iframe fallback
    }
  };

  const previewDoc =
    normalizedLang === 'svg'
      ? `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff;">${code}</body></html>`
      : code;

  return (
    <div className="my-3 w-full max-w-full min-w-0 overflow-hidden rounded-xl border border-slate-200 dark:border-[#1E2436] bg-slate-50 dark:bg-[#0B0E17]">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200 dark:border-[#1E2436] text-xs text-slate-500 dark:text-slate-400">
        <span className="font-mono truncate">{language || 'text'}</span>
        <div className="flex items-center gap-3">
          {canPreview && (
            <button
              type="button"
              onClick={() => setShowPreview((p) => !p)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0"
            >
              {showPreview ? <Code2 className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPreview ? 'Code' : 'Preview'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`Copy ${language || 'code'} snippet`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>
      {showPreview && canPreview ? (
        <iframe
          title={`${normalizedLang} preview`}
          sandbox="allow-scripts"
          srcDoc={previewDoc}
          className="w-full h-72 bg-white border-0"
        />
      ) : (
        <pre className="p-3.5 w-full max-w-full overflow-x-auto [-webkit-overflow-scrolling:touch] text-[13px] leading-relaxed font-mono text-slate-800 dark:text-slate-200">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
});

const MARKDOWN_COMPONENTS: Components = {
  table({ children }) {
    return (
      <div
        data-testid="markdown-table-scroll"
        className="zelora-table-wrap my-3.5 w-full max-w-full overflow-x-auto [-webkit-overflow-scrolling:touch] rounded-xl border border-[#E5E5E5] dark:border-[#343434] bg-white dark:bg-[#1B1B1B]"
      >
        <table className="w-full min-w-max border-collapse text-[13.5px]">
          {children}
        </table>
      </div>
    );
  },
  thead({ children }) {
    return <thead className="bg-[#F7F7F8] dark:bg-[#262626]">{children}</thead>;
  },
  code({ className, children, ...props }) {
    const match = /language-([\w-]+)/.exec(className || '');
    const text = String(children).replace(/\n$/, '');
    const isBlock = Boolean(match) || text.includes('\n');
    if (isBlock) {
      return <CodeBlock language={match?.[1] || 'code'} code={text} />;
    }
    return (
      <code
        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1A2033] font-mono text-[13px] text-indigo-700 dark:text-indigo-300 break-words [overflow-wrap:anywhere]"
        {...props}
      >
        {children}
      </code>
    );
  },
  a({ href, children }) {
    const safe = href && isSafeHttpUrl(href) ? href : undefined;
    if (!safe) {
      return (
        <span className="underline decoration-slate-400 break-words [overflow-wrap:anywhere]">
          {children}
        </span>
      );
    }
    return (
      <a
        href={safe}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[#3B5BFF] dark:text-[#7B93FF] underline underline-offset-2 hover:opacity-80 break-words [overflow-wrap:anywhere]"
      >
        {children}
      </a>
    );
  },
  blockquote({ children }) {
    return (
      <blockquote className="my-3 max-w-full rounded-lg border border-slate-200 dark:border-[#1E2436] bg-slate-50/70 dark:bg-[#121624] px-4 py-3 text-slate-600 dark:text-slate-300 italic">
        {children}
      </blockquote>
    );
  },
};

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  collapseCodeBlocks = false,
}: MarkdownRendererProps) {
  const components: Components = collapseCodeBlocks
    ? {
        ...MARKDOWN_COMPONENTS,
        code({ className, children, ...props }) {
          const match = /language-([\w-]+)/.exec(className || '');
          const text = String(children).replace(/\n$/, '');
          const isBlock = Boolean(match) || text.includes('\n');
          if (isBlock && text.split('\n').length >= 6) {
            const lang = match?.[1] || 'code';
            return (
              <div className="my-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#2C2C2C] bg-slate-50 dark:bg-[#1B1B1B] flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-mono truncate">
                  {lang.toUpperCase()} artifact · {text.split('\n').length} lines
                </span>
                <span className="text-[11px] font-medium text-[#4F6BFF] shrink-0">
                  Rendered in Canvas →
                </span>
              </div>
            );
          }
          if (isBlock) {
            return <CodeBlock language={match?.[1] || 'code'} code={text} />;
          }
          return (
            <code
              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1A2033] font-mono text-[13px] text-indigo-700 dark:text-indigo-300 break-words [overflow-wrap:anywhere]"
              {...props}
            >
              {children}
            </code>
          );
        },
      }
    : MARKDOWN_COMPONENTS;

  return (
    <div className="zelora-prose w-full max-w-full min-w-0 overflow-x-hidden text-[14.5px] sm:text-[15px] text-slate-800 dark:text-slate-200 break-words [overflow-wrap:anywhere]">
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
});
