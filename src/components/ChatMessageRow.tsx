import { memo } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Pencil,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { formatPostOutputUsageLabel } from '../../shared/billingLogic';
import type { ChatMessage } from '../../shared/types';
import { messageItemVariants } from '../lib/motionConfig';
import { stripCodeBlocksForCodingChat } from '../lib/artifactParser';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ChatMessageRowProps {
  msg: ChatMessage;
  isLastAssistant: boolean;
  isGuest: boolean;
  isStreaming: boolean;
  isCopied: boolean;
  isEditing: boolean;
  collapseCodeBlocks?: boolean;
  hideCodeBlocks?: boolean;
  codingFallbackSummary?: string;
  editDraft: string;
  onEditDraftChange: (value: string) => void;
  onStartEdit: (msg: ChatMessage) => void;
  onCancelEdit: () => void;
  onSaveEdit: (msg: ChatMessage) => void;
  onCopy: (msg: ChatMessage) => void;
  onRegenerate: () => void;
  onFeedback?: (msg: ChatMessage, rating: 'like' | 'dislike') => void;
}

export const ChatMessageRow = memo(function ChatMessageRow({
  msg,
  isLastAssistant,
  isGuest,
  isStreaming,
  isCopied,
  isEditing,
  collapseCodeBlocks = false,
  hideCodeBlocks = false,
  codingFallbackSummary = '',
  editDraft,
  onEditDraftChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onCopy,
  onRegenerate,
  onFeedback,
}: ChatMessageRowProps) {
  const isUser = msg.role === 'user';
  const computedUsage = isUser
    ? null
    : formatPostOutputUsageLabel({
        creditsUsed: msg.creditsCharged,
        inputTokens: msg.inputTokens,
        outputTokens: msg.outputTokens,
      });
  const usageSummary =
    isUser || isStreaming
      ? null
      : computedUsage ?? {
          compact: '0 tok',
          tooltip: '0 tokens used (Instant Smart Reply)',
        };

  return (
    <motion.article
      variants={messageItemVariants}
      initial="initial"
      animate="animate"
      className={
        isUser
          ? 'zelora-chat-item flex flex-col items-end min-w-0 max-w-full group'
          : 'zelora-chat-item w-full min-w-0 max-w-full group'
      }
    >
      {isUser ? (
        <>
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap justify-end gap-2">
              {msg.attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E5E5] dark:border-[#383838] bg-[#F7F7F7] dark:bg-[#2A2A2A] px-2.5 py-1 text-xs text-[#3D3D3D] dark:text-[#D4D4D8]"
                >
                  {att.kind === 'image' ? (
                    <ImageIcon className="w-3.5 h-3.5 text-[#4F6BFF]" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-[#7C5CFF]" />
                  )}
                  <span className="max-w-[180px] truncate">{att.name}</span>
                </div>
              ))}
            </div>
          )}

          {isEditing ? (
            <div className="w-full max-w-[85%] rounded-3xl border border-[#D9D9D9] dark:border-[#424242] bg-[#F9F9F9] dark:bg-[#2A2A2A] p-3.5 space-y-2.5">
              <textarea
                value={editDraft}
                onChange={(e) => onEditDraftChange(e.target.value)}
                rows={3}
                aria-label="Edit message content"
                className="w-full bg-transparent text-[16px] sm:text-[14.5px] text-[#0D0D0D] dark:text-[#ECECEC] focus:outline-none resize-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="px-3 py-1.5 rounded-full text-xs text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#EAEAEA] dark:hover:bg-[#383838] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => onSaveEdit(msg)}
                  className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] active:scale-[0.97] transition-transform"
                >
                  Send
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="max-w-[88%] sm:max-w-[80%] min-w-0 rounded-3xl bg-[#EFF4FF] dark:bg-[#2F2F2F] px-4 sm:px-4.5 py-2.5 text-[14.5px] sm:text-[15px] leading-[1.6] text-[#0D0D0D] dark:text-[#ECECEC] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {msg.content}
              </div>
              <div className="mt-1 flex items-center gap-1 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
                <button
                  type="button"
                  onClick={() => onCopy(msg)}
                  aria-label="Copy message"
                  className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
                >
                  {isCopied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                {!isGuest && !isStreaming && (
                  <button
                    type="button"
                    onClick={() => onStartEdit(msg)}
                    aria-label="Edit message"
                    className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-[#737373] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          {msg.generatedMedia && msg.generatedMedia.length > 0 && (
            <div className="mb-3 space-y-3">
              {msg.generatedMedia.map((media) => (
                <div
                  key={media.id}
                  data-testid={`inline-media-${media.kind}`}
                  className="max-w-lg rounded-2xl overflow-hidden border border-[#E5E7EB] dark:border-[#32343A] bg-[#FAFAFB] dark:bg-[#191A1D]"
                >
                  {media.kind === 'image' ? (
                    <img
                      src={media.url}
                      alt={media.prompt}
                      loading="lazy"
                      className="w-full max-h-[420px] object-contain bg-black/5 dark:bg-black/30"
                    />
                  ) : (
                    <video
                      src={media.url}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full max-h-[420px] bg-black"
                    />
                  )}
                  <div className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs border-t border-[#ECEEF2] dark:border-[#26282D]">
                    <span className="truncate text-[#52525B] dark:text-[#A1A1AA]">
                      {media.modelName || (media.kind === 'image' ? 'Image Studio' : 'Video Studio')}
                      {media.aspectRatio ? ` · ${media.aspectRatio}` : ''}
                      {media.duration ? ` · ${media.duration}` : ''}
                    </span>
                    <a
                      href={media.url}
                      download={`sostaai-${media.kind}-${media.id}.${media.kind === 'image' ? 'png' : 'mp4'}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-[#24262B] border border-[#E2E4E8] dark:border-[#32343A] font-medium text-[#18181B] dark:text-white hover:border-[#4F6BFF]/50 shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="w-full min-w-0 max-w-full text-[14.5px] sm:text-[15px] leading-[1.65] text-[#0D0D0D] dark:text-[#ECECEC]">
            <MarkdownRenderer
              content={
                hideCodeBlocks
                  ? stripCodeBlocksForCodingChat(msg.content) || codingFallbackSummary
                  : msg.content
              }
              collapseCodeBlocks={collapseCodeBlocks}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1 text-[#737373] dark:text-[#9A9A9A]">
            <button
              type="button"
              onClick={() => onCopy(msg)}
              aria-label="Copy response"
              className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
            >
              {isCopied ? (
                <Check className="w-4 h-4 text-emerald-600" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>

            {!isStreaming && onFeedback && (
              <>
                <button
                  type="button"
                  data-testid="msg-like-btn"
                  onClick={() => onFeedback(msg, 'like')}
                  aria-label="Like response"
                  aria-pressed={msg.feedback === 'like'}
                  className={`p-1.5 rounded-lg active:scale-95 transition-all duration-150 ${
                    msg.feedback === 'like'
                      ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                      : 'hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F]'
                  }`}
                >
                  <ThumbsUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  data-testid="msg-dislike-btn"
                  onClick={() => onFeedback(msg, 'dislike')}
                  aria-label="Dislike response"
                  aria-pressed={msg.feedback === 'dislike'}
                  className={`p-1.5 rounded-lg active:scale-95 transition-all duration-150 ${
                    msg.feedback === 'dislike'
                      ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10'
                      : 'hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F]'
                  }`}
                >
                  <ThumbsDown className="w-4 h-4" />
                </button>
              </>
            )}

            {isLastAssistant && !isStreaming && (
              <button
                type="button"
                onClick={onRegenerate}
                aria-label="Regenerate response"
                className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}

            {usageSummary && (
              <span
                data-testid="message-usage-meta"
                title={usageSummary.tooltip}
                className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded-full bg-[#F3F4F6] dark:bg-[#2A2A2E] text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#A1A1AA] select-none"
              >
                {usageSummary.compact}
              </span>
            )}
          </div>
        </>
      )}
    </motion.article>
  );
});
