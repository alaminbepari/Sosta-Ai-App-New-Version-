import { memo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AudioLines,
  Brain,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Pencil,
  RefreshCw,
  Share2,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
} from 'lucide-react';
import { formatPostOutputUsageLabel, isSafeHttpUrl } from '../../shared/billingLogic';
import type { ChatMessage } from '../../shared/types';
import { messageItemVariants } from '../lib/motionConfig';
import { stripCodeBlocksForCodingChat } from '../lib/artifactParser';
import { parseClarifyResponse } from '../../shared/clarifyProtocol';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ClarifyOptionsCard } from './ClarifyOptionsCard';
import { ChatFileArtifactCard } from './ChatFileArtifactCard';
import { ProviderBrandLogo } from './ProviderBrandLogo';
import type { AIProviderFamilyId } from '../lib/providerFamilyUtils';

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
  onShare?: () => void;
  isShared?: boolean;
  onReadAloud?: (msg: ChatMessage) => void;
  isSpeaking?: boolean;
  providerFamily?: AIProviderFamilyId;
  onClarifyReply?: (replyText: string) => void;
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
  onShare,
  isShared = false,
  onReadAloud,
  isSpeaking = false,
  providerFamily = 'chatgpt',
  onClarifyReply,
}: ChatMessageRowProps) {
  const [reasoningExpanded, setReasoningExpanded] = useState(false);
  const isUser = msg.role === 'user';
  const renderedAssistantText = hideCodeBlocks
    ? stripCodeBlocksForCodingChat(msg.content) || codingFallbackSummary
    : msg.content;
  const clarifyData = !isUser ? parseClarifyResponse(msg.content, false).clarify : null;
  const normalizedFamily = (providerFamily || 'chatgpt').toLowerCase();
  const isClaudeStyle = normalizedFamily === 'claude';
  const isGeminiStyle = normalizedFamily === 'gemini';
  const isGrokStyle = normalizedFamily === 'grok';

  const userBubbleStyleClass = isClaudeStyle
    ? 'bg-[#F0EEE6] dark:bg-[#2B2825] border border-[#D97757]/20'
    : isGeminiStyle
      ? 'bg-[#E9EEF6] dark:bg-[#222838] border border-blue-500/20'
      : isGrokStyle
        ? 'bg-[#F2F2F4] dark:bg-[#242428] border border-black/10 dark:border-white/15'
        : 'bg-[#F4F4F4] dark:bg-[#2F2F2F]';

  const providerBadgeLabel = isClaudeStyle
    ? 'Claude'
    : isGeminiStyle
      ? 'Gemini'
      : isGrokStyle
        ? 'Grok'
        : 'ChatGPT';
  const safeGroundingSources = (msg.groundingSources ?? []).filter(
    (s) => s && typeof s.url === 'string' && isSafeHttpUrl(s.url)
  );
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
                  ) : att.kind === 'audio' ? (
                    <AudioLines className="w-3.5 h-3.5 text-amber-500" />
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
              <div
                data-testid="user-message-bubble"
                className={`max-w-[85%] sm:max-w-[76%] min-w-0 rounded-2xl rounded-br-md ${userBubbleStyleClass} px-4 py-2.5 font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] text-[16px] leading-[1.65] text-[#0D0D0D] dark:text-[#ECECEC] whitespace-pre-wrap break-words [overflow-wrap:anywhere]`}
              >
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
          {msg.reasoningText && msg.reasoningText.trim().length > 0 && (
            <div className="mb-3 rounded-2xl border border-[#E5E5E5] dark:border-[#343434] bg-[#FAFAFA] dark:bg-[#222222] overflow-hidden">
              <button
                type="button"
                onClick={() => setReasoningExpanded((prev) => !prev)}
                aria-expanded={reasoningExpanded}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:bg-[#F2F2F2] dark:hover:bg-[#2B2B2B] transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Brain className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Thought process</span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    reasoningExpanded ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {reasoningExpanded && (
                <div className="px-3.5 pb-3 pt-1 text-[13px] leading-relaxed text-[#52525B] dark:text-[#A1A1AA] whitespace-pre-wrap break-words border-t border-[#ECECEC] dark:border-[#303030] max-h-72 overflow-y-auto">
                  {msg.reasoningText}
                </div>
              )}
            </div>
          )}

          {msg.generatedMedia && msg.generatedMedia.length > 0 && (
            <div className="mb-3 space-y-3">
              {msg.generatedMedia.map((media) => (
                <ChatFileArtifactCard key={media.id} media={media} />
              ))}
            </div>
          )}

          <div className="mb-1.5 flex items-center gap-1.5 select-none">
            <ProviderBrandLogo family={providerFamily} size="sm" />
            <span
              className={`text-[11.5px] font-semibold tracking-[-0.01em] ${
                isClaudeStyle
                  ? 'text-[#D97757]'
                  : isGeminiStyle
                    ? 'text-blue-600 dark:text-blue-400'
                    : isGrokStyle
                      ? 'text-zinc-700 dark:text-zinc-300'
                      : 'text-[#52525B] dark:text-[#A1A1AA]'
              }`}
            >
              {providerBadgeLabel}
            </span>
          </div>

          <div
            data-testid="assistant-message-body"
            className="w-full min-w-0 max-w-full font-['Hind_Siliguri','Noto_Sans_Bengali','Inter',sans-serif] text-[16px] leading-[1.7] text-[#0D0D0D] dark:text-[#ECECEC]"
          >
            <MarkdownRenderer
              content={renderedAssistantText}
              collapseCodeBlocks={collapseCodeBlocks}
            />
          </div>

          {isLastAssistant && !isStreaming && clarifyData && onClarifyReply && (
            <ClarifyOptionsCard
              clarify={clarifyData}
              disabled={isStreaming}
              onSubmit={onClarifyReply}
            />
          )}

          {safeGroundingSources.length > 0 && (
            <div className="mt-3 pt-2.5 border-t border-[#EFEFEF] dark:border-[#2E2E2E]">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF] mb-1.5">
                <Globe className="w-3.5 h-3.5 text-amber-500" />
                <span>Sources ({safeGroundingSources.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {safeGroundingSources.map((src, idx) => {
                  let hostname = src.title;
                  try {
                    const u = new URL(src.url);
                    hostname = src.title?.trim() || u.hostname.replace(/^www\./, '');
                  } catch {
                    hostname = src.title || 'Source';
                  }
                  return (
                    <a
                      key={`${src.url}-${idx}`}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 max-w-[240px] px-2.5 py-1 rounded-lg border border-[#E5E5E5] dark:border-[#363636] bg-[#FAFAFA] dark:bg-[#242424] hover:border-amber-500/60 text-[11.5px] text-[#27272A] dark:text-[#D4D4D8] transition-colors"
                    >
                      <span className="truncate">{hostname}</span>
                      <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[#6B7280] dark:text-[#9CA3AF]">
            <button
              type="button"
              data-testid="msg-copy-btn"
              onClick={() => onCopy(msg)}
              aria-label="Copy response"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-transparent hover:border-[#E5E7EB] dark:hover:border-[#343434] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#2B2B2F] active:scale-95 transition-all duration-150 whitespace-nowrap shrink-0"
            >
              {isCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            {isLastAssistant && !isStreaming && (
              <button
                type="button"
                data-testid="msg-regenerate-btn"
                onClick={onRegenerate}
                aria-label="Regenerate response"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-transparent hover:border-[#E5E7EB] dark:hover:border-[#343434] hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F3F4F6] dark:hover:bg-[#2B2B2F] active:scale-95 transition-all duration-150 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Regenerate</span>
              </button>
            )}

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

            {!isStreaming && onShare && (
              <button
                type="button"
                data-testid="msg-share-btn"
                onClick={onShare}
                aria-label={isShared ? 'Share link copied' : 'Share'}
                title={isShared ? 'Share link copied' : 'Share'}
                className="p-1.5 rounded-lg hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F] active:scale-95 transition-all duration-150"
              >
                {isShared ? (
                  <Check className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Share2 className="w-4 h-4" />
                )}
              </button>
            )}

            {!isStreaming && onReadAloud && msg.content.trim().length > 0 && (
              <button
                type="button"
                onClick={() => onReadAloud(msg)}
                aria-label={isSpeaking ? 'Stop reading aloud' : 'Read aloud'}
                title={isSpeaking ? 'Stop reading' : 'Read aloud'}
                className={`p-1.5 rounded-lg active:scale-95 transition-all duration-150 ${
                  isSpeaking
                    ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                    : 'hover:text-[#0D0D0D] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2F2F2F]'
                }`}
              >
                {isSpeaking ? <Square className="w-3.5 h-3.5 fill-current" /> : <Volume2 className="w-4 h-4" />}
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
