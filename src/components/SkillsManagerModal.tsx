import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentType,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  FileCode2,
  FileText,
  Gem,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  MAX_IMPORT_FILE_BYTES,
  SKILL_DESCRIPTION_MAX_LEN,
  SKILL_INSTRUCTIONS_MAX_LEN,
  SKILL_NAME_MAX_LEN,
} from '../../shared/skillParser';
import type { UserSkillRecord, UserSkillSourceType } from '../../shared/types';
import { api } from '../lib/api';

interface SkillsManagerModalProps {
  open: boolean;
  initialMode: 'create' | 'import' | 'edit';
  editingSkill?: UserSkillRecord | null;
  onClose: () => void;
  onSkillSaved: (skill: UserSkillRecord, options?: { autoEnable?: boolean }) => void;
}

interface SourceOptionMeta {
  value: UserSkillSourceType;
  label: string;
  hint: string;
  icon: ComponentType<{ className?: string }>;
}

const SOURCE_OPTIONS: SourceOptionMeta[] = [
  {
    value: 'custom',
    label: 'Universal Custom Skill',
    hint: 'Works with every AI model',
    icon: Layers,
  },
  {
    value: 'claude_skill',
    label: 'Claude Skill',
    hint: '.skill package or SKILL.md',
    icon: Sparkles,
  },
  {
    value: 'gpt_instruction',
    label: 'ChatGPT Custom GPT',
    hint: 'Custom instructions format',
    icon: Bot,
  },
  {
    value: 'gemini_gem',
    label: 'Gemini Gem',
    hint: 'Persona & system rules',
    icon: Gem,
  },
  {
    value: 'skill_md',
    label: 'Markdown Skill',
    hint: 'Standard SKILL.md file',
    icon: FileCode2,
  },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function SkillsManagerModal({
  open,
  initialMode,
  editingSkill = null,
  onClose,
  onSkillSaved,
}: SkillsManagerModalProps) {
  const [tab, setTab] = useState<'create' | 'import'>(
    initialMode === 'import' ? 'import' : 'create'
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [sourceType, setSourceType] = useState<UserSkillSourceType>('custom');
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [sourceMenuPos, setSourceMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUpward: boolean;
  } | null>(null);
  const [rawImportText, setRawImportText] = useState('');
  const [rawImportFileName, setRawImportFileName] = useState('custom-skill.md');
  const [submitting, setSubmitting] = useState(false);
  const [importingFile, setImportingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNote, setSuccessNote] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sourceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sourceMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setSourceMenuOpen(false);
      return;
    }
    setError(null);
    setSuccessNote(null);
    setSourceMenuOpen(false);
    if (initialMode === 'edit' && editingSkill) {
      setTab('create');
      setName(editingSkill.name);
      setDescription(editingSkill.description);
      setInstructions(editingSkill.instructions);
      setSourceType(editingSkill.sourceType);
    } else if (initialMode === 'import') {
      setTab('import');
      setRawImportText('');
      setRawImportFileName('custom-skill.md');
    } else {
      setTab('create');
      setName('');
      setDescription('');
      setInstructions('');
      setSourceType('custom');
    }
  }, [open, initialMode, editingSkill]);

  useLayoutEffect(() => {
    if (!sourceMenuOpen) return;
    const updatePos = () => {
      const trigger = sourceTriggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const width = Math.min(Math.max(rect.width, 250), vw - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
      const spaceBelow = vh - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      const openUpward = spaceBelow < 210 && spaceAbove > spaceBelow;
      const availableHeight = Math.max(160, Math.min(290, openUpward ? spaceAbove - 6 : spaceBelow - 6));
      const top = openUpward
        ? Math.max(margin, rect.top - availableHeight - 6)
        : rect.bottom + 6;
      setSourceMenuPos({
        top,
        left,
        width,
        maxHeight: availableHeight,
        openUpward,
      });
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [sourceMenuOpen]);

  useEffect(() => {
    if (!sourceMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        sourceMenuRef.current &&
        !sourceMenuRef.current.contains(target) &&
        sourceTriggerRef.current &&
        !sourceTriggerRef.current.contains(target)
      ) {
        setSourceMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [sourceMenuOpen]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (sourceMenuOpen) {
          e.stopPropagation();
          setSourceMenuOpen(false);
          return;
        }
        if (!submitting && !importingFile) {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, sourceMenuOpen, submitting, importingFile, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const isEditing = initialMode === 'edit' && Boolean(editingSkill);
  const selectedSourceOption =
    SOURCE_OPTIONS.find((opt) => opt.value === sourceType) || SOURCE_OPTIONS[0];
  const SelectedSourceIcon = selectedSourceOption.icon;

  const handleSaveManual = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !instructions.trim()) {
      setError('Skill name and instructions are required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (isEditing && editingSkill) {
        const res = await api.updateSkill(editingSkill.id, {
          name: name.trim(),
          description: description.trim(),
          instructions: instructions.trim(),
          sourceType,
        });
        onSkillSaved(res.skill, { autoEnable: false });
      } else {
        const res = await api.createSkill({
          name: name.trim(),
          description: description.trim(),
          instructions: instructions.trim(),
          sourceType,
          isEnabled: true,
        });
        onSkillSaved(res.skill, { autoEnable: true });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save skill.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setError('Skill file exceeds the 1 MB upload limit.');
      return;
    }

    setImportingFile(true);
    setError(null);
    setSuccessNote(null);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.skill') || lower.endsWith('.zip')) {
        const contentBase64 = await fileToBase64(file);
        const res = await api.importSkill({
          fileName: file.name,
          contentBase64,
          sourceType: 'claude_skill',
        });
        onSkillSaved(res.skill, { autoEnable: true });
        onClose();
      } else {
        const text = await file.text();
        const inferredSource: UserSkillSourceType =
          lower === 'skill.md' || lower.endsWith('/skill.md') ? 'skill_md' : 'custom';
        const res = await api.importSkill({
          fileName: file.name,
          rawText: text,
          sourceType: inferredSource,
        });
        onSkillSaved(res.skill, { autoEnable: true });
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import selected skill file.');
    } finally {
      setImportingFile(false);
    }
  };

  const handleImportRawPaste = async (e: FormEvent) => {
    e.preventDefault();
    if (!rawImportText.trim()) {
      setError('Paste SKILL.md, GPT instructions, or Gemini Gem instructions first.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.importSkill({
        fileName: rawImportFileName.trim() || 'imported-skill.md',
        rawText: rawImportText.trim(),
      });
      onSkillSaved(res.skill, { autoEnable: true });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse and import skill text.');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/55 backdrop-blur-[2px]"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !submitting && !importingFile) {
            onClose();
          }
        }}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={isEditing ? 'Edit Custom Skill' : 'Custom Skills & Import'}
          initial={{ opacity: 0, y: 16, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="w-full sm:max-w-xl rounded-t-[24px] sm:rounded-2xl border border-black/[0.08] dark:border-white/[0.12] bg-white dark:bg-[#1E1E20] shadow-[0_24px_60px_rgba(0,0,0,0.34)] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh]"
        >
          {/* Mobile drag handle indicator */}
          <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
            <div className="w-10 h-1 rounded-full bg-[#D8D8DC] dark:bg-[#48484E]" />
          </div>

          {/* Header */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold text-[#0D0D0D] dark:text-white truncate">
                  {isEditing ? 'Edit Custom Skill' : 'Custom AI Skills'}
                </h2>
                <p className="text-[11.5px] text-[#6E6E73] dark:text-[#A1A1AA] truncate">
                  Works with ChatGPT, Gemini &amp; Claude
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={submitting || importingFile}
              onClick={onClose}
              aria-label="Close modal"
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[#6E6E73] dark:text-[#A1A1AA] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Mode tabs (hidden while editing existing skill) */}
          {!isEditing && (
            <div className="px-4 sm:px-5 pt-2.5 flex items-center gap-4 border-b border-black/[0.06] dark:border-white/[0.08] overflow-x-auto zelora-no-scrollbar shrink-0">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSourceMenuOpen(false);
                  setTab('create');
                }}
                className={`pb-2.5 px-0.5 text-[13px] font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  tab === 'create'
                    ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white'
                    : 'border-transparent text-[#6E6E73] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                Create Custom Skill
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSourceMenuOpen(false);
                  setTab('import');
                }}
                className={`pb-2.5 px-0.5 text-[13px] font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  tab === 'import'
                    ? 'border-[#0D0D0D] dark:border-white text-[#0D0D0D] dark:text-white'
                    : 'border-transparent text-[#6E6E73] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                Import .skill / SKILL.md
              </button>
            </div>
          )}

          {/* Body */}
          <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
            {error && (
              <div className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-[12px] bg-red-50 dark:bg-red-500/12 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/25">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {successNote && (
              <div className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-[12px] bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/25">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{successNote}</span>
              </div>
            )}

            {tab === 'create' ? (
              <form onSubmit={handleSaveManual} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="skill-name-input"
                      className="block text-[11.5px] font-medium text-[#52525B] dark:text-[#A1A1AA] mb-1.5"
                    >
                      Skill Name
                    </label>
                    <input
                      id="skill-name-input"
                      type="text"
                      required
                      maxLength={SKILL_NAME_MAX_LEN}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Senior React Architect"
                      className="w-full h-10 px-3 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#FAFAFB] dark:bg-[#17171A] text-[13.5px] sm:text-[13px] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 transition-all"
                    />
                  </div>

                  <div>
                    <span
                      id="skill-source-label"
                      className="block text-[11.5px] font-medium text-[#52525B] dark:text-[#A1A1AA] mb-1.5"
                    >
                      Format / Source
                    </span>
                    <button
                      ref={sourceTriggerRef}
                      type="button"
                      aria-labelledby="skill-source-label"
                      aria-haspopup="listbox"
                      aria-expanded={sourceMenuOpen}
                      onClick={() => setSourceMenuOpen((prev) => !prev)}
                      className={`w-full h-10 px-3 rounded-xl border bg-[#FAFAFB] dark:bg-[#17171A] text-left flex items-center justify-between gap-2 transition-all ${
                        sourceMenuOpen
                          ? 'border-emerald-600 ring-2 ring-emerald-500/15'
                          : 'border-black/[0.1] dark:border-white/[0.12] hover:border-black/[0.2] dark:hover:border-white/[0.22]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <SelectedSourceIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="text-[13.5px] sm:text-[13px] font-medium text-[#0D0D0D] dark:text-white truncate">
                          {selectedSourceOption.label}
                        </span>
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#71717A] dark:text-[#A1A1AA] shrink-0 transition-transform duration-150 ${
                          sourceMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="skill-description-input"
                    className="block text-[11.5px] font-medium text-[#52525B] dark:text-[#A1A1AA] mb-1.5"
                  >
                    Short Description <span className="font-normal opacity-75">(optional)</span>
                  </label>
                  <input
                    id="skill-description-input"
                    type="text"
                    maxLength={SKILL_DESCRIPTION_MAX_LEN}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="What this skill specializes in..."
                    className="w-full h-10 px-3 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#FAFAFB] dark:bg-[#17171A] text-[13.5px] sm:text-[13px] text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 transition-all"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="skill-instructions-input"
                      className="text-[11.5px] font-medium text-[#52525B] dark:text-[#A1A1AA]"
                    >
                      Skill Instructions / System Prompt
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-[#8E8E93]">
                      {instructions.length}/{SKILL_INSTRUCTIONS_MAX_LEN}
                    </span>
                  </div>
                  <textarea
                    id="skill-instructions-input"
                    required
                    rows={6}
                    maxLength={SKILL_INSTRUCTIONS_MAX_LEN}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="Paste or write your ChatGPT custom instructions, Gemini Gem rules, Claude SKILL.md steps, coding standards, or tone rules..."
                    className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#FAFAFB] dark:bg-[#17171A] text-[13px] sm:text-[12.5px] leading-relaxed text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 resize-y transition-all"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1 pb-[env(safe-area-inset-bottom)]">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onClose}
                    className="h-10 px-4 rounded-xl text-[13px] sm:text-[12.5px] font-medium text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="h-10 px-4 rounded-xl bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E7] text-white text-[13px] sm:text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>{isEditing ? 'Save Changes' : 'Save & Enable Skill'}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4 pb-[env(safe-area-inset-bottom)]">
                {/* File picker card */}
                <div className="rounded-xl border border-dashed border-black/[0.16] dark:border-white/[0.18] bg-[#FAFAFB] dark:bg-[#17171A] p-4 text-center space-y-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".skill,.md,.markdown,.txt,.zip"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <FileText className="w-6 h-6 mx-auto text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <p className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white">
                      Upload a Skill File
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-[#636366] dark:text-[#A1A1AA]">
                      Supports Claude <code className="font-mono">.skill</code> packages,{' '}
                      <code className="font-mono">SKILL.md</code>, Markdown (<code className="font-mono">.md</code>), or <code className="font-mono">.txt</code> prompts
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={importingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                  >
                    {importingFile ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Importing...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        <span>Choose .skill / .md / .txt File</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Raw markdown/YAML paste form */}
                <form
                  onSubmit={handleImportRawPaste}
                  className="space-y-2.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[12px] font-medium text-[#0D0D0D] dark:text-white">
                      Or Paste SKILL.md / Prompt Content
                    </label>
                    <input
                      type="text"
                      value={rawImportFileName}
                      onChange={(e) => setRawImportFileName(e.target.value)}
                      placeholder="skill-name.md"
                      aria-label="Fallback skill filename"
                      className="w-full sm:w-40 px-2.5 py-1.5 rounded-lg border border-black/[0.1] dark:border-white/[0.12] bg-[#FAFAFB] dark:bg-[#17171A] text-[12px] font-mono text-[#0D0D0D] dark:text-white focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <textarea
                    rows={5}
                    value={rawImportText}
                    onChange={(e) => setRawImportText(e.target.value)}
                    placeholder={`---\nname: Clean Code Reviewer\ndescription: Finds security bugs and performance bottlenecks\n---\nReview every function for edge cases...`}
                    className="w-full px-3 py-2 rounded-xl border border-black/[0.1] dark:border-white/[0.12] bg-[#FAFAFB] dark:bg-[#17171A] text-[12.5px] sm:text-[12px] font-mono leading-relaxed text-[#0D0D0D] dark:text-white placeholder:text-[#8E8E93] focus:outline-none focus:border-emerald-600 resize-y"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={onClose}
                      className="h-10 px-4 rounded-xl text-[13px] sm:text-[12.5px] font-medium text-[#52525B] dark:text-[#A1A1AA] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] whitespace-nowrap"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting || !rawImportText.trim()}
                      className="h-10 px-4 rounded-xl bg-[#0D0D0D] hover:bg-[#262626] dark:bg-white dark:text-[#0D0D0D] dark:hover:bg-[#E5E5E7] text-white text-[13px] sm:text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Importing...</span>
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          <span>Parse &amp; Save Skill</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </motion.div>
      </div>

      {/* Custom Responsive Format / Source Dropdown Menu */}
      <AnimatePresence>
        {sourceMenuOpen && sourceMenuPos && (
          <motion.div
            ref={sourceMenuRef}
            role="listbox"
            aria-label="Skill format or source"
            initial={{ opacity: 0, y: sourceMenuPos.openUpward ? 6 : -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: sourceMenuPos.openUpward ? 4 : -4, scale: 0.97 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            style={{
              position: 'fixed',
              top: `${sourceMenuPos.top}px`,
              left: `${sourceMenuPos.left}px`,
              width: `${sourceMenuPos.width}px`,
              maxHeight: `${sourceMenuPos.maxHeight}px`,
            }}
            className="z-[90] overflow-y-auto rounded-2xl border border-black/[0.08] dark:border-white/[0.12] bg-white dark:bg-[#242428] shadow-[0_18px_46px_rgba(0,0,0,0.28)] p-1.5 space-y-0.5"
          >
            {SOURCE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const isSelected = opt.value === sourceType;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    setSourceType(opt.value);
                    setSourceMenuOpen(false);
                  }}
                  className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors ${
                    isSelected
                      ? 'bg-emerald-500/12 dark:bg-emerald-500/18 text-[#0D0D0D] dark:text-white'
                      : 'text-[#18181B] dark:text-[#E4E4E7] hover:bg-black/[0.045] dark:hover:bg-white/[0.07]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-emerald-600 text-white'
                          : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#52525B] dark:text-[#A1A1AA]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold leading-tight truncate">
                        {opt.label}
                      </span>
                      <span className="block text-[11px] text-[#6E6E73] dark:text-[#9A9AA2] leading-snug truncate">
                        {opt.hint}
                      </span>
                    </span>
                  </span>
                  {isSelected && (
                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </>,
    document.body
  );
}
