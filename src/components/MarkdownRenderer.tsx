import { memo, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Code2, Copy, Eye, Terminal } from 'lucide-react';
import { isSafeHttpUrl } from '../../shared/billingLogic';
import { parseClarifyResponse } from '../../shared/clarifyProtocol';
import { formatLanguageLabel, highlightCode } from '../lib/codeHighlighter';

interface MarkdownRendererProps {
  content: string;
  collapseCodeBlocks?: boolean;
  isStreaming?: boolean;
}

const REMARK_PLUGINS = [remarkGfm];

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for iframe/non-HTTPS environments
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const CodeBlock = memo(function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const normalizedLang = (language || '').toLowerCase();
  const displayLang = formatLanguageLabel(language);
  const canPreview = normalizedLang === 'html' || normalizedLang === 'svg';

  const handleCopy = async () => {
    const ok = await copyTextSafe(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const previewDoc =
    normalizedLang === 'svg'
      ? `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff;">${code}</body></html>`
      : code;

  return (
    <div
      data-testid="markdown-code-block"
      className="my-4 w-full max-w-full min-w-0 overflow-hidden rounded-xl border border-slate-200 dark:border-[#2B3140] bg-[#F8FAFC] dark:bg-[#0D1117]"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200 dark:border-[#2B3140] bg-[#F1F5F9]/90 dark:bg-[#161B26] text-xs text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1.5 min-w-0 font-mono font-medium tracking-tight text-slate-700 dark:text-slate-200">
          <Terminal className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <span data-testid="code-language-label" className="truncate">
            {displayLang}
          </span>
        </span>
        <div className="flex items-center gap-2.5 shrink-0">
          {canPreview && (
            <button
              type="button"
              onClick={() => setShowPreview((p) => !p)}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {showPreview ? <Code2 className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPreview ? 'Code' : 'Preview'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="code-copy-btn"
            onClick={handleCopy}
            aria-label={`Copy ${displayLang} code`}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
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
        <pre
          data-testid="code-block-pre"
          className="p-3.5 sm:p-4 w-full max-w-full min-w-0 overflow-x-auto [-webkit-overflow-scrolling:touch] text-[13.5px] leading-[1.6] font-mono text-slate-800 dark:text-slate-200 m-0"
        >
          <code className="font-mono whitespace-pre">{highlightCode(code, normalizedLang)}</code>
        </pre>
      )}
    </div>
  );
});

const MARKDOWN_COMPONENTS: Components = {
  pre({ children }) {
    return <>{children}</>;
  },
  p({ children }) {
    return (
      <p className="mb-4 last:mb-0 text-[16px] leading-[1.7] text-[#0D0D0D] dark:text-[#ECECEC]">
        {children}
      </p>
    );
  },
  h1({ children }) {
    return (
      <h1 className="mt-6 first:mt-0 mb-2.5 text-[1.375rem] font-bold leading-[1.35] tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
        {children}
      </h1>
    );
  },
  h2({ children }) {
    return (
      <h2 className="mt-5 first:mt-0 mb-2.5 text-[1.25rem] font-bold leading-[1.35] tracking-[-0.015em] text-[#0D0D0D] dark:text-white">
        {children}
      </h2>
    );
  },
  h3({ children }) {
    return (
      <h3 className="mt-4 first:mt-0 mb-2 text-[1.125rem] font-semibold leading-[1.4] tracking-[-0.01em] text-[#111827] dark:text-[#F4F4F5]">
        {children}
      </h3>
    );
  },
  ul({ children }) {
    return (
      <ul className="my-3.5 pl-6 list-disc space-y-2 text-[16px] leading-[1.7] text-[#0D0D0D] dark:text-[#ECECEC]">
        {children}
      </ul>
    );
  },
  ol({ children }) {
    return (
      <ol className="my-3.5 pl-6 list-decimal space-y-2 text-[16px] leading-[1.7] text-[#0D0D0D] dark:text-[#ECECEC]">
        {children}
      </ol>
    );
  },
  li({ children }) {
    return <li className="leading-[1.7] pl-0.5">{children}</li>;
  },
  strong({ children }) {
    return <strong className="font-semibold text-[#0D0D0D] dark:text-white">{children}</strong>;
  },
  hr() {
    return <hr className="my-6 border-0 border-t border-slate-200 dark:border-[#32343D]" />;
  },
  table({ children }) {
    return (
      <div
        data-testid="markdown-table-scroll"
        className="zelora-table-wrap my-4 w-full max-w-full min-w-0 overflow-x-auto [-webkit-overflow-scrolling:touch] rounded-xl border border-slate-200 dark:border-[#30333D] bg-white dark:bg-[#191B22]"
      >
        <table className="w-full min-w-max border-collapse text-left text-[14.5px] leading-[1.55]">
          {children}
        </table>
      </div>
    );
  },
  thead({ children }) {
    return (
      <thead className="bg-slate-50 dark:bg-[#22252F] text-slate-800 dark:text-slate-100">
        {children}
      </thead>
    );
  },
  tbody({ children }) {
    return <tbody className="divide-y divide-slate-200/80 dark:divide-white/10">{children}</tbody>;
  },
  tr({ children }) {
    return (
      <tr className="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
        {children}
      </tr>
    );
  },
  th({ children }) {
    return (
      <th className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap border-b border-slate-200 dark:border-[#30333D]">
        {children}
      </th>
    );
  },
  td({ children }) {
    return (
      <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-200 align-top">
        {children}
      </td>
    );
  },
  code({ className, children, ...props }) {
    const match = /language-([\w-]+)/.exec(className || '');
    const raw = String(children ?? '');
    const isBlock = Boolean(match) || raw.includes('\n');
    const text = raw.replace(/\n$/, '');
    if (isBlock) {
      return <CodeBlock language={match?.[1] || 'text'} code={text} />;
    }
    return (
      <code
        className="px-1.5 py-0.5 mx-0.5 rounded-md bg-slate-100 dark:bg-[#262936] font-mono text-[13.5px] text-indigo-700 dark:text-indigo-300 break-words [overflow-wrap:anywhere]"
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
        className="font-medium text-[#2563EB] dark:text-[#60A5FA] underline decoration-[#2563EB]/40 dark:decoration-[#60A5FA]/40 underline-offset-[3px] hover:decoration-current hover:opacity-90 break-words [overflow-wrap:anywhere] transition-colors"
      >
        {children}
      </a>
    );
  },
  blockquote({ children }) {
    return (
      <blockquote className="my-4 max-w-full rounded-xl border border-slate-200 dark:border-[#2C303D] bg-slate-50/80 dark:bg-[#191C24] px-4 py-3 text-slate-600 dark:text-slate-300 italic">
        {children}
      </blockquote>
    );
  },
};

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  collapseCodeBlocks = false,
  isStreaming = false,
}: MarkdownRendererProps) {
  const components: Components = collapseCodeBlocks
    ? {
        ...MARKDOWN_COMPONENTS,
        code({ className, children, ...props }) {
          const match = /language-([\w-]+)/.exec(className || '');
          const raw = String(children ?? '');
          const isBlock = Boolean(match) || raw.includes('\n');
          const text = raw.replace(/\n$/, '');
          if (isBlock && text.split('\n').length >= 6) {
            const lang = match?.[1] || 'text';
            return (
              <div className="my-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#2C2C2C] bg-slate-50 dark:bg-[#1B1B1B] flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-mono truncate">
                  {formatLanguageLabel(lang)} artifact · {text.split('\n').length} lines
                </span>
                <span className="text-[11px] font-medium text-[#4F6BFF] shrink-0">
                  Rendered in Canvas →
                </span>
              </div>
            );
          }
          if (isBlock) {
            return <CodeBlock language={match?.[1] || 'text'} code={text} />;
          }
          return (
            <code
              className="px-1.5 py-0.5 mx-0.5 rounded-md bg-slate-100 dark:bg-[#262936] font-mono text-[13.5px] text-indigo-700 dark:text-indigo-300 break-words [overflow-wrap:anywhere]"
              {...props}
            >
              {children}
            </code>
          );
        },
      }
    : MARKDOWN_COMPONENTS;

  const parsedClarify = parseClarifyResponse(content, isStreaming);
  const renderedContent = parsedClarify.prose;

  return (
    <div
      data-testid="ai-markdown-prose"
      className={`zelora-prose w-full max-w-full min-w-0 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] text-[16px] leading-[1.7] text-[#0D0D0D] dark:text-[#ECECEC] break-words [overflow-wrap:anywhere] ${
        isStreaming ? 'zelora-prose-streaming' : ''
      }`}
    >
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {renderedContent}
      </ReactMarkdown>
      {parsedClarify.hasOpenClarifyFence && (
        <div className="mt-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
          অপশনগুলো তৈরি হচ্ছে...
        </div>
      )}
    </div>
  );
});
