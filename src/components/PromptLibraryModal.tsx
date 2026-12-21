import React, { useState } from 'react';
import { BookOpen, Briefcase, Code2, GraduationCap, PenTool, Sparkles, X } from 'lucide-react';

interface PromptTemplate {
  id: string;
  category: 'business' | 'coding' | 'study' | 'writing';
  title: string;
  subtitle: string;
  prompt: string;
}

const PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: 'biz-fb-ad',
    category: 'business',
    title: 'Facebook Ad Copy (Bangla)',
    subtitle: 'হাই-কনভার্টিং প্রোডাক্ট অ্যাড কপি ও হুক',
    prompt:
      'আমার [পণ্যের নাম ও দাম] এর জন্য ৩টি আকর্ষণীয় Facebook Ad Copy লিখে দাও (শুরুতে শক্তিশালী হুক, মূল সুবিধা, অফার এবং কল-টু-অ্যাকশন সহ বাংলায়)।',
  },
  {
    id: 'biz-product-desc',
    category: 'business',
    title: 'E-Commerce Product Description',
    subtitle: 'অনলাইন শপের জন্য প্রফেশনাল বিবরণ',
    prompt:
      'একটি ই-কমার্স ওয়েবসাইটের জন্য [পণ্যের নাম] এর SEO-ফ্রেন্ডলি ও বিশ্বাসযোগ্য প্রোডাক্ট ডিসক্রিপশন লিখে দাও (মূল ফিচার, কেন কিনবে, ও ডেলিভারি নোট সহ)।',
  },
  {
    id: 'code-debug',
    category: 'coding',
    title: 'Debug & Fix Code',
    subtitle: 'যেকোনো এরর বা বাগ খুঁজে ফিক্স করা',
    prompt:
      'এই কোডটির এরর বা বাগ খুঁজে বের করে ব্যাখ্যা করো এবং ক্লিন ফিক্সড কোড লিখে দাও:\n\n```\n[এখানে কোড পেস্ট করুন]\n```',
  },
  {
    id: 'code-fullstack',
    category: 'coding',
    title: 'Build Complete Web App',
    subtitle: 'আধুনিক React/Next.js অ্যাপ তৈরি',
    prompt:
      'আধুনিক ডার্ক/লাইট মোড, রেস্পন্সিভ মোবাইল ডিজাইন ও অ্যানিমেশন সহ একটি সম্পূর্ণ [অ্যাপের ধরন, যেমন: Expense Tracker / SaaS Landing Page] তৈরি করে দাও।',
  },
  {
    id: 'study-cv',
    category: 'study',
    title: 'ATS-Friendly CV / Resume',
    subtitle: 'চাকরির জন্য প্রফেশনাল সিভি',
    prompt:
      'আমি [পদের নাম] পদের জন্য আবেদন করছি। আমার অভিজ্ঞতা: [আপনার স্কিল ও অভিজ্ঞতা]। আমার জন্য একটি ATS-ফ্রেন্ডলি প্রফেশনাল CV ও Cover Letter তৈরি করে দাও।',
  },
  {
    id: 'study-notes',
    category: 'study',
    title: 'Easy Study Notes & Quiz',
    subtitle: 'যেকোনো কঠিন টপিক সহজ বাংলায়',
    prompt:
      '[টপিকের নাম] বিষয়টি একদম সহজ বাংলায় বাস্তব উদাহরণ দিয়ে বুঝিয়ে দাও, এবং শেষে ৫টি প্র্যাকটিস প্রশ্ন ও উত্তর দাও।',
  },
  {
    id: 'write-email',
    category: 'writing',
    title: 'Professional Email / Proposal',
    subtitle: 'ক্লায়েন্ট বা অফিসিয়াল ইমেইল',
    prompt:
      '[বিষয়] নিয়ে ক্লায়েন্ট/অফিসের জন্য একটি ভদ্র, সংক্ষিপ্ত ও প্রফেশনাল ইমেইল লিখে দাও।',
  },
  {
    id: 'write-script',
    category: 'writing',
    title: 'Viral Shorts / Reels Script',
    subtitle: '৬০ সেকেন্ডের ভিডিও স্ক্রিপ্ট',
    prompt:
      '[টপিক] নিয়ে একটি ৬০ সেকেন্ডের ভাইরাল Reels/YouTube Shorts ভিডিও স্ক্রিপ্ট লিখে দাও (প্রথম ৩ সেকেন্ডের হুক, মূল কথা ও শেষ CTA সহ)।',
  },
];

const CATEGORIES = [
  { id: 'all', label: 'All', icon: Sparkles },
  { id: 'business', label: 'Business', icon: Briefcase },
  { id: 'coding', label: 'Coding', icon: Code2 },
  { id: 'study', label: 'Study & CV', icon: GraduationCap },
  { id: 'writing', label: 'Writing', icon: PenTool },
] as const;

interface PromptLibraryModalProps {
  open: boolean;
  onClose: () => void;
  onSelectPrompt: (prompt: string) => void;
}

export const PromptLibraryModal: React.FC<PromptLibraryModalProps> = ({
  open,
  onClose,
  onSelectPrompt,
}) => {
  const [category, setCategory] = useState<'all' | 'business' | 'coding' | 'study' | 'writing'>(
    'all'
  );

  if (!open) return null;

  const visible =
    category === 'all'
      ? PROMPT_TEMPLATES
      : PROMPT_TEMPLATES.filter((p) => p.category === category);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#1B1B1E] shadow-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0D0D0D] dark:text-white">
                1-Click Prompt Library
              </h2>
              <p className="text-[11.5px] text-[#6E6E73] dark:text-[#9A9AA2]">
                Ready Bangla &amp; English templates — click to insert into chat
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close prompt library"
            className="p-1.5 rounded-lg text-[#6E6E73] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-black/[0.05] dark:border-white/[0.06] flex items-center gap-1.5 overflow-x-auto">
          {CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                    : 'bg-black/[0.04] dark:bg-white/[0.06] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0D0D0D] dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {visible.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectPrompt(item.prompt);
                onClose();
              }}
              className="text-left rounded-xl border border-black/[0.07] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#232327] hover:border-amber-500/40 hover:bg-white dark:hover:bg-[#2A2A30] p-3.5 transition-all"
            >
              <div className="text-[13px] font-semibold text-[#0D0D0D] dark:text-white">
                {item.title}
              </div>
              <div className="text-[11.5px] text-[#6E6E73] dark:text-[#9A9AA2] mt-0.5">
                {item.subtitle}
              </div>
              <p className="mt-2 text-[11px] text-[#52525B] dark:text-[#A1A1AA] line-clamp-2">
                {item.prompt}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
