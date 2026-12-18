import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  ChevronRight,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { MAX_ACTIVE_SKILLS_PER_CHAT } from '../../shared/skillParser';
import type { UserSkillRecord, UserSkillSourceType } from '../../shared/types';

interface SkillsPopoverProps {
  skills: UserSkillRecord[];
  loading: boolean;
  selectedSkillIds: string[];
  onToggleSkill: (skillId: string) => void;
  onOpenCreate: () => void;
  onOpenImport: () => void;
  onEditSkill: (skill: UserSkillRecord) => void;
  onDeleteSkill: (skill: UserSkillRecord) => Promise<void> | void;
  onManageAll?: () => void;
  disabled?: boolean;
}

const SOURCE_LABEL: Record<UserSkillSourceType, string> = {
  custom: 'Custom',
  skill_md: 'SKILL.md',
  claude_skill: 'Claude .skill',
  gpt_instruction: 'ChatGPT',
  gemini_gem: 'Gemini Gem',
};

export function SkillsPopover({
  skills,
  loading,
  selectedSkillIds,
  onToggleSkill,
  onOpenCreate,
  onOpenImport,
  onEditSkill,
  onDeleteSkill,
  onManageAll,
  disabled = false,
}: SkillsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelPos, setPanelPos] = useState<{ bottom: number; left: number; width: number } | null>(
    null
  );

  const activeSkills = skills.filter((s) => s.isEnabled && selectedSkillIds.includes(s.id));
  const activeCount = activeSkills.length;

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const width = Math.min(368, vw - margin * 2);
      const rawLeft = rect.left;
      const left = Math.max(margin, Math.min(rawLeft, vw - width - margin));
      const bottom = Math.max(margin, vh - rect.top + 10);
      setPanelPos({ bottom, left, width });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredSkills = normalizedQuery
    ? skills.filter(
        (s) =>
          s.name.toLowerCase().includes(normalizedQuery) ||
          s.description.toLowerCase().includes(normalizedQuery)
      )
    : skills;

  const handleConfirmDelete = async (skill: UserSkillRecord) => {
    setDeletingId(skill.id);
    try {
      await onDeleteSkill(skill);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={activeCount > 0 ? `Custom Skills (${activeCount} active)` : 'Custom Skills'}
        title={
          activeCount > 0
            ? `${activeCount} custom skill${activeCount > 1 ? 's' : ''} active across ChatGPT, Gemini & Claude`
            : 'Use or import custom skills (.skill, .md, GPT, Gemini)'
        }
        className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-xs font-medium shrink-0 transition-all active:scale-95 disabled:opacity-40 whitespace-nowrap ${
          activeCount > 0
            ? 'bg-emerald-500/12 dark:bg-emerald-500/18 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/18'
            : open
              ? 'bg-[#EFEFEF] dark:bg-[#3F3F3F] text-[#0D0D0D] dark:text-white border border-black/[0.08] dark:border-white/[0.12]'
              : 'bg-[#F4F4F5] dark:bg-[#2F2F2F] text-[#52525B] dark:text-[#A1A1AA] border border-[#E4E4E7] dark:border-[#3F3F46] hover:bg-[#EAEAEB] dark:hover:bg-[#383838]'
        }`}
      >
        <Sparkles className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden @[440px]:inline">Skills</span>
        {activeCount > 0 && (
          <span className="tabular-nums font-semibold text-[11px]">{activeCount}</span>
        )}
      </button>

      {open &&
        panelPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Custom Skills"
            style={{
              position: 'fixed',
              bottom: `${panelPos.bottom}px`,
              left: `${panelPos.left}px`,
              width: `${panelPos.width}px`,
              maxHeight: 'min(74vh, 520px)',
            }}
            className="z-50 flex flex-col rounded-2xl border border-[#E5E5E5] dark:border-[#3A3A3A] bg-[#FAFAFB] dark:bg-[#1E1E20] shadow-[0_18px_48px_rgba(0,0,0,0.22)] overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 bg-white dark:bg-[#242427] border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[#0D0D0D] dark:text-white truncate">
                  Custom Skills
                </h3>
                <p className="text-[11.5px] text-[#6E6E73] dark:text-[#A1A1AA] tabular-nums">
                  {activeCount}/{MAX_ACTIVE_SKILLS_PER_CHAT} active · Works with all AI models
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close skills panel"
                className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#6E6E73] dark:text-[#A1A1AA] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search when list grows */}
            {skills.length > 3 && (
              <div className="px-3 pt-2.5 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#8A8A90] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter saved skills..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#262629] text-[12px] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>
            )}

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {loading && skills.length === 0 ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#6E6E73] dark:text-[#A1A1AA]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading skills...</span>
                </div>
              ) : filteredSkills.length === 0 ? (
                <div className="rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-white dark:bg-[#262629] p-4 text-center space-y-2.5">
                  <BookOpen className="w-5 h-5 mx-auto text-[#737378] dark:text-[#A1A1AA]" />
                  <div>
                    <p className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white">
                      {skills.length === 0 ? 'No Custom Skills Yet' : 'No matching skills'}
                    </p>
                    <p className="mt-1 text-[11.5px] text-[#636366] dark:text-[#A1A1AA] leading-relaxed">
                      Create custom instructions or import Claude <code className="font-mono">.skill</code>, <code className="font-mono">SKILL.md</code>, ChatGPT, or Gemini Gem prompts.
                    </p>
                  </div>
                </div>
              ) : (
                filteredSkills.map((skill) => {
                  const isActive = selectedSkillIds.includes(skill.id);
                  const limitReached = !isActive && activeCount >= MAX_ACTIVE_SKILLS_PER_CHAT;
                  return (
                    <div
                      key={skill.id}
                      className={`rounded-xl border transition-colors ${
                        isActive
                          ? 'border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-500/10'
                          : 'border-black/[0.07] dark:border-white/[0.09] bg-white dark:bg-[#262629]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 px-3 py-2.5">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                              {skill.name}
                            </span>
                            <span className="text-[11px] text-[#6E6E73] dark:text-[#9A9AA2] whitespace-nowrap shrink-0">
                              · {SOURCE_LABEL[skill.sourceType]}
                            </span>
                          </div>
                          <p className="text-[11.5px] text-[#636366] dark:text-[#A1A1AA] line-clamp-2 mt-0.5 leading-snug">
                            {skill.description || skill.instructions}
                          </p>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={isActive}
                          aria-label={`Toggle ${skill.name}`}
                          disabled={limitReached}
                          title={
                            limitReached
                              ? `Maximum ${MAX_ACTIVE_SKILLS_PER_CHAT} skills active at once`
                              : isActive
                                ? 'Disable for this chat'
                                : 'Enable for this chat'
                          }
                          onClick={() => onToggleSkill(skill.id)}
                          className={`mt-0.5 relative inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
                            isActive ? 'bg-emerald-600' : 'bg-[#D4D4D8] dark:bg-[#4B4B52]'
                          }`}
                        >
                          <span
                            className={`inline-block h-[14px] w-[14px] transform rounded-full bg-white transition-transform ${
                              isActive ? 'translate-x-[19px]' : 'translate-x-[3px]'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="flex items-center justify-end gap-1 px-3 pb-2 border-t border-black/[0.04] dark:border-white/[0.05] pt-1.5">
                        {confirmDeleteId === skill.id ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[11px] text-[#6E6E73] dark:text-[#A1A1AA] hover:underline whitespace-nowrap"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === skill.id}
                              onClick={() => void handleConfirmDelete(skill)}
                              className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                            >
                              {deletingId === skill.id ? 'Removing...' : 'Delete'}
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setOpen(false);
                                onEditSkill(skill);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] whitespace-nowrap"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(skill.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 whitespace-nowrap"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer actions */}
            <div className="p-2.5 border-t border-black/[0.06] dark:border-white/[0.08] bg-white dark:bg-[#242427] space-y-2 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenCreate();
                  }}
                  className="flex-1 py-2 px-3 rounded-xl bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E7] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Create Skill</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenImport();
                  }}
                  className="py-2 px-3 rounded-xl border border-black/[0.1] dark:border-white/[0.14] bg-white dark:bg-[#2C2C30] hover:bg-[#F3F3F5] dark:hover:bg-[#35353A] text-[#0D0D0D] dark:text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>Import</span>
                </button>
              </div>
              {onManageAll && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onManageAll();
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-[#F5F5F7] hover:bg-[#ECECF0] dark:bg-[#2D2D31] dark:hover:bg-[#35353A] text-[12px] font-semibold text-[#0D0D0D] dark:text-white flex items-center justify-between gap-2 transition-colors whitespace-nowrap"
                >
                  <span>Manage skills &amp; connectors in Plugins</span>
                  <ChevronRight className="w-3.5 h-3.5 text-[#7A7A80] shrink-0" />
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
