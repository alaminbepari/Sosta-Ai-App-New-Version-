import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Pause,
  Play,
  Sparkles,
  Square,
  Upload,
  UserPlus,
  Volume2,
} from 'lucide-react';
import type { MotionVoiceName } from '../../shared/motionVideo';
import { api } from '../lib/api';
import { CompactSelectPill } from './CompactSelectPill';
import {
  appendItemToVoiceSession,
  createEmptyVoiceSessionId,
  loadClonedVoices,
  loadVoiceSessions,
  saveClonedVoice,
  type ClonedVoiceProfile,
  type VoiceClipItem,
} from '../lib/voiceSessions';

type VoiceStudioTab = 'tts' | 'clone' | 'stt';

interface VoiceStudioProps {
  activeSessionId?: string | null;
  onActiveSessionChange?: (sessionId: string | null) => void;
  voiceCloningAvailable?: boolean;
}

const BUILTIN_VOICES: Array<{ value: string; label: string; hint: string }> = [
  { value: 'Kore', label: 'Kore · Warm Natural', hint: 'Balanced storytelling (BN/EN/AR)' },
  { value: 'Fenrir', label: 'Fenrir · Deep Male', hint: 'Documentary & narration' },
  { value: 'Puck', label: 'Puck · Energetic', hint: 'Reels, promos & hooks' },
  { value: 'Zephyr', label: 'Zephyr · Calm', hint: 'Soft explainer & calm tone' },
  { value: 'Charon', label: 'Charon · Authoritative', hint: 'News & corporate voice' },
];

const QUICK_PRESETS: Array<{ label: string; voice: string; text: string }> = [
  {
    label: 'Bangla Storytelling',
    voice: 'Kore',
    text: 'আজ আমরা জানব কীভাবে প্রতিদিন ছোট ছোট অভ্যাসের মাধ্যমে নিজের জীবন ও ক্যারিয়ারকে নতুন উচ্চতায় নিয়ে যাওয়া যায়।',
  },
  {
    label: 'YouTube Intro',
    voice: 'Puck',
    text: 'স্বাগতম আমাদের নতুন ভিডিওতে! আজকের এপিসোডে থাকছে এমন কিছু এআই টিপস যা আপনার কাজের গতি দ্বিগুণ করে দেবে।',
  },
  {
    label: 'Product Ad Promo',
    voice: 'Fenrir',
    text: 'Introducing SostaAI — one workspace for ChatGPT, Claude, Gemini, DeepSeek, and ElevenLabs voice generation.',
  },
  {
    label: 'Arabic Narration',
    voice: 'Zephyr',
    text: 'مرحباً بكم في منصة الذكاء الاصطناعي المتكاملة، حيث يمكنكم إنشاء الأصوات والفيديوهات بكل سهولة وجودة عالية.',
  },
];

const WAVE_BARS = [35, 62, 90, 48, 78, 100, 58, 42, 86, 70, 40, 95, 60, 32, 76, 54, 88, 46, 68, 92, 50, 72, 42, 64];

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read audio file.'));
    reader.readAsDataURL(blob);
  });
}

function VoiceClipCard({
  clip,
  onUseTextInTts,
}: {
  clip: VoiceClipItem;
  onUseTextInTts?: (text: string) => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(clip.audioDurationSec || 0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !clip.speed) return;
    el.playbackRate = clip.speed;
  }, [clip.speed]);

  if (clip.kind === 'stt') {
    return (
      <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#1E1E22] p-4 space-y-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-600 dark:text-sky-400 text-[11px] font-semibold">
              Voice to Text · {clip.engineLabel}
            </span>
            {clip.languageCode && (
              <span className="text-[11px] font-mono text-[#6B6B6B] dark:text-neutral-400">
                {clip.languageCode.toUpperCase()}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(clip.text);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#2e2e2e] text-[11px] font-medium hover:bg-[#F5F5F5] dark:hover:bg-[#2A2A30] cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            {onUseTextInTts && (
              <button
                type="button"
                onClick={() => onUseTextInTts(clip.text)}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold hover:bg-emerald-500/20 cursor-pointer"
              >
                <Volume2 className="w-3 h-3" />
                <span>Speak in TTS</span>
              </button>
            )}
          </div>
        </div>
        <p className="text-xs sm:text-sm text-[#0D0D0D] dark:text-neutral-100 whitespace-pre-wrap leading-relaxed">
          {clip.text}
        </p>
        <div className="pt-1.5 border-t border-[#EFEFEF] dark:border-[#2A2A30] flex items-center justify-between text-[11px] text-[#6B6B6B] dark:text-neutral-400">
          <span>Speech-to-Text</span>
          <span className="font-mono tabular-nums">
            {(clip.tokensUsed ?? Math.max(15, Math.ceil(clip.text.length / 3))).toLocaleString()} tokens
          </span>
        </div>
      </div>
    );
  }

  if (clip.kind === 'clone') {
    return (
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <UserPlus className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-semibold text-[#0D0D0D] dark:text-white">
              Cloned Voice Ready: {clip.voiceName}
            </p>
            <p className="text-[11px] text-[#6B6B6B] dark:text-neutral-400">
              {clip.engineLabel} · Selectable in Text to Speech
            </p>
          </div>
        </div>
      </div>
    );
  }

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      el.playbackRate = clip.speed || 1.0;
      void el.play();
    }
  };

  const handleDownload = () => {
    if (!clip.audioDataUrl) return;
    const a = document.createElement('a');
    a.href = clip.audioDataUrl;
    a.download = `sostaai-voice-${(clip.voiceName || 'voice').toLowerCase().replace(/\s+/g, '-')}.mp3`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const activeBars = Math.round(progressRatio * WAVE_BARS.length);

  return (
    <div className="rounded-2xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#1E1E22] p-4 space-y-3 shadow-2xs">
      <audio
        ref={audioRef}
        src={clip.audioDataUrl}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
            {(clip.voiceName || 'V').slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0D0D0D] dark:text-white truncate">
              {clip.engineLabel}
            </p>
            <p className="text-[11px] text-[#6B6B6B] dark:text-neutral-400 truncate">
              {formatDuration(duration)} · {clip.speed || 1.0}x · {clip.text.slice(0, 56)}
              {clip.text.length > 56 ? '…' : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#26262B] text-xs font-semibold text-[#0D0D0D] dark:text-white hover:bg-[#F0F0F0] dark:hover:bg-[#303036] cursor-pointer transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download MP3</span>
        </button>
      </div>

      <div className="rounded-xl bg-[#F7F7F8] dark:bg-[#141418] border border-[#EBEBEB] dark:border-[#28282E] px-3 py-2.5 flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause voice' : 'Play voice'}
          className="w-9 h-9 rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-xs hover:opacity-95 cursor-pointer"
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div
          className="flex-1 flex items-center gap-1 h-7 cursor-pointer"
          onClick={(e) => {
            const el = audioRef.current;
            if (!el || !duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            el.currentTime = pct * duration;
            setCurrentTime(el.currentTime);
          }}
        >
          {WAVE_BARS.map((h, idx) => (
            <span
              key={idx}
              className={`flex-1 rounded-full transition-colors ${
                idx < activeBars
                  ? 'bg-emerald-500'
                  : 'bg-neutral-400/35 dark:bg-neutral-600/50'
              }`}
              style={{ height: `${h}%` }}
            />
          ))}
        </div>

        <span className="text-[11px] font-mono tabular-nums text-[#6B6B6B] dark:text-neutral-400 shrink-0">
          {formatDuration(currentTime)} / {formatDuration(duration)}
        </span>
      </div>

      <div className="pt-1 flex items-center justify-between text-[11px] text-[#6B6B6B] dark:text-neutral-400">
        <span>Voice Generation</span>
        <span className="font-mono tabular-nums">
          {(clip.tokensUsed ?? Math.max(12, Math.ceil(clip.text.length / 3))).toLocaleString()} tokens
        </span>
      </div>
    </div>
  );
}

export function VoiceStudio({
  activeSessionId,
  onActiveSessionChange,
  voiceCloningAvailable = false,
}: VoiceStudioProps) {
  const [tab, setTab] = useState<VoiceStudioTab>('tts');
  const [sessionId, setSessionId] = useState<string>(() => activeSessionId || createEmptyVoiceSessionId());
  const [clips, setClips] = useState<VoiceClipItem[]>([]);
  const [clonedVoices, setClonedVoices] = useState<ClonedVoiceProfile[]>(() => loadClonedVoices());

  // TTS state
  const [text, setText] = useState('');
  const [selectedVoice, setSelectedVoice] = useState<string>('Kore');
  const [speed, setSpeed] = useState<number>(1.0);
  const [emotion, setEmotion] = useState<string>('auto');

  // Clone state
  const [cloneName, setCloneName] = useState('');
  const [cloneFile, setCloneFile] = useState<{ name: string; mimeType: string; dataUrl: string } | null>(null);

  // STT state
  const [sttFile, setSttFile] = useState<{ name: string; mimeType: string; dataUrl: string } | null>(null);
  const [sttLang, setSttLang] = useState<string>('auto');

  // Shared recording + busy state
  const [recordingFor, setRecordingFor] = useState<'clone' | 'stt' | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync active session from sidebar selection
  useEffect(() => {
    if (!activeSessionId) {
      setSessionId(createEmptyVoiceSessionId());
      setClips([]);
      return;
    }
    const found = loadVoiceSessions().find((s) => s.id === activeSessionId);
    setSessionId(activeSessionId);
    setClips(found?.items || []);
  }, [activeSessionId]);

  const voiceOptions = useMemo(() => {
    const custom = clonedVoices.map((cv) => ({
      value: `custom:${cv.voiceId}`,
      label: `${cv.name} · Cloned`,
      hint: 'Your ElevenLabs cloned voice',
    }));
    return [...custom, ...BUILTIN_VOICES];
  }, [clonedVoices]);

  const pushClipToSession = (titleHint: string, item: VoiceClipItem) => {
    setClips((prev) => [item, ...prev]);
    appendItemToVoiceSession(sessionId, titleHint, item);
    onActiveSessionChange?.(sessionId);
  };

  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>, target: 'clone' | 'stt') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readBlobAsDataUrl(file);
      const payload = {
        name: file.name,
        mimeType: file.type || 'audio/mpeg',
        dataUrl,
      };
      if (target === 'clone') setCloneFile(payload);
      else setSttFile(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read audio file.');
    }
  };

  const toggleRecording = async (target: 'clone' | 'stt') => {
    if (recordingFor === target && recorderRef.current) {
      recorderRef.current.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecordingFor(null);
        const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const dataUrl = await readBlobAsDataUrl(blob);
        const payload = {
          name: `recording-${Date.now()}.webm`,
          mimeType: blob.type || 'audio/webm',
          dataUrl,
        };
        if (target === 'clone') setCloneFile(payload);
        else setSttFile(payload);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecordingFor(target);
      setError(null);
    } catch {
      setError('Microphone permission denied or unavailable.');
    }
  };

  const handleGenerateTts = async (e?: FormEvent) => {
    e?.preventDefault();
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      const isCustom = selectedVoice.startsWith('custom:');
      const customVoiceId = isCustom ? selectedVoice.slice('custom:'.length) : undefined;
      const customLabel = isCustom
        ? clonedVoices.find((c) => c.voiceId === customVoiceId)?.name || 'Cloned Voice'
        : selectedVoice;
      const res = await api.generateStudioVoice({
        text: clean,
        voiceName: (isCustom ? 'Kore' : selectedVoice) as MotionVoiceName,
        customVoiceId,
        emotion,
        provider: 'auto',
      });
      pushClipToSession(clean, {
        id: `vc-${Date.now()}`,
        kind: 'tts',
        text: clean,
        voiceName: customLabel,
        customVoiceId,
        engineLabel: res.engineLabel || `AI Voice (${customLabel})`,
        audioDataUrl: res.audioDataUrl,
        audioDurationSec: res.audioDurationSec || 0,
        speed,
        tokensUsed: Math.max(12, Math.ceil(clean.length / 3)),
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI voice.');
    } finally {
      setBusy(false);
    }
  };

  const handleCloneVoice = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!voiceCloningAvailable) {
      setError(
        'Voice Cloning requires ELEVENLABS_API_KEY in Settings > Secrets. Text to Speech and Voice to Text are ready via Google AI Studio Voice.',
      );
      return;
    }
    if (!cloneName.trim() || !cloneFile || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.cloneStudioVoice({
        name: cloneName.trim(),
        audioBase64: cloneFile.dataUrl,
        mimeType: cloneFile.mimeType,
        fileName: cloneFile.name,
      });
      const updated = saveClonedVoice({
        voiceId: res.voiceId,
        name: res.name,
        createdAt: new Date().toISOString(),
      });
      setClonedVoices(updated);
      setSelectedVoice(`custom:${res.voiceId}`);
      pushClipToSession(`Clone: ${res.name}`, {
        id: `vc-${Date.now()}`,
        kind: 'clone',
        text: `Cloned voice "${res.name}"`,
        voiceName: res.name,
        customVoiceId: res.voiceId,
        engineLabel: 'ElevenLabs Voice Clone',
        tokensUsed: 300,
        createdAt: new Date().toISOString(),
      });
      setCloneName('');
      setCloneFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clone voice.');
    } finally {
      setBusy(false);
    }
  };

  const handleTranscribe = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!sttFile || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.transcribeStudioAudio({
        audioBase64: sttFile.dataUrl,
        mimeType: sttFile.mimeType,
        fileName: sttFile.name,
        languageCode: sttLang,
      });
      pushClipToSession(res.text, {
        id: `vc-${Date.now()}`,
        kind: 'stt',
        text: res.text,
        engineLabel: res.engineLabel,
        languageCode: res.languageCode,
        tokensUsed: Math.max(15, Math.ceil(res.text.length / 3)),
        createdAt: new Date().toISOString(),
      });
      setSttFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to transcribe audio.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-white dark:bg-[#141416] text-[#0D0D0D] dark:text-white">
      {/* Scrollable Output / Empty State */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-3xl mx-auto space-y-4">
          {clips.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#FAFAFA] dark:bg-[#1A1A1E] p-6 sm:p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <Volume2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-sm font-semibold">AI Voice Studio</h2>
                <p className="text-xs text-[#6B6B6B] dark:text-neutral-400 max-w-md mx-auto">
                  বাংলা, ইংরেজি বা আরবি স্ক্রিপ্ট থেকে ভয়েস তৈরি, নিজের ভয়েস ক্লোন এবং অডিও থেকে টেক্সট (Voice to Text) করুন।
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {QUICK_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setTab('tts');
                      setText(p.text);
                      setSelectedVoice(p.voice);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#E5E5E5] dark:border-[#2e2e2e] bg-white dark:bg-[#222227] text-xs font-medium hover:border-emerald-500/50 transition cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-emerald-500" />
                    <span>{p.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {clips.map((clip) => (
                <VoiceClipCard
                  key={clip.id}
                  clip={clip}
                  onUseTextInTts={(txt) => {
                    setText(txt);
                    setTab('tts');
                  }}
                />
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Floating Composer with 3 Modes */}
      <div className="px-4 sm:px-6 pb-4 pt-2">
        <div className="max-w-3xl mx-auto rounded-[28px] border border-[#E5E5E5] dark:border-[#2e2e2e] bg-[#F7F7F8] dark:bg-[#212121] px-4 py-2.5 space-y-1.5 shadow-xs">
          {/* Mode Tabs */}
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'tts', label: 'Text to Speech', icon: Volume2 },
                { id: 'clone', label: 'Voice Clone', icon: UserPlus },
                { id: 'stt', label: 'Voice to Text', icon: FileAudio },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = tab === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setTab(m.id);
                    setError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                      : 'text-[#6B6B6B] dark:text-neutral-400 hover:bg-[#F5F5F5] dark:hover:bg-[#2A2A30]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {tab === 'tts' && (
            <form onSubmit={(e) => void handleGenerateTts(e)} className="space-y-3">
              <textarea
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="বাংলা, ইংরেজি বা আরবি স্ক্রিপ্ট লিখুন বা পেস্ট করুন—প্রাকৃতিক এআই ভয়েস তৈরি হবে..."
                className="w-full resize-none bg-transparent text-xs sm:text-sm text-[#0D0D0D] dark:text-white placeholder:text-[#9CA3AF] focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <CompactSelectPill<string>
                    ariaLabel="Select voice"
                    value={selectedVoice}
                    onChange={setSelectedVoice}
                    menuPlacement="top"
                    menuWidthClass="w-60"
                    options={voiceOptions}
                  />
                  <CompactSelectPill<string>
                    ariaLabel="Select tone"
                    value={emotion}
                    onChange={setEmotion}
                    menuPlacement="top"
                    menuWidthClass="w-40"
                    options={[
                      { value: 'auto', label: 'Tone: Auto' },
                      { value: 'cheerful', label: 'Cheerful' },
                      { value: 'storytelling', label: 'Storytelling' },
                      { value: 'serious', label: 'Serious' },
                      { value: 'calm', label: 'Calm' },
                    ]}
                  />
                  <CompactSelectPill<number>
                    ariaLabel="Playback speed"
                    value={speed}
                    onChange={setSpeed}
                    menuPlacement="top"
                    menuWidthClass="w-28"
                    options={[
                      { value: 0.85, label: '0.85x' },
                      { value: 1.0, label: '1.0x' },
                      { value: 1.15, label: '1.15x' },
                      { value: 1.25, label: '1.25x' },
                    ]}
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy || !text.trim()}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-xs font-semibold shadow-xs hover:opacity-95 disabled:opacity-45 cursor-pointer transition"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span>{busy ? 'Generating...' : 'Generate Voice'}</span>
                </button>
              </div>
            </form>
          )}

          {tab === 'clone' && (
            <form onSubmit={(e) => void handleCloneVoice(e)} className="space-y-2">
              {!voiceCloningAvailable && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/8 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Voice Cloning requires ElevenLabs (<span className="font-mono">ELEVENLABS_API_KEY</span>) in Settings &gt; Secrets. Text to Speech and Voice to Text are active via Google AI Studio Voice.
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={cloneName}
                  disabled={!voiceCloningAvailable || busy}
                  onChange={(e) => setCloneName(e.target.value)}
                  placeholder="Voice Name (e.g. My Bangla Voice)"
                  className="flex-1 min-w-[160px] h-7 px-3 rounded-full border border-transparent bg-black/[0.04] dark:bg-white/[0.06] text-[11px] focus:outline-none focus:bg-black/[0.07] dark:focus:bg-white/[0.1] disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <label
                  className={`inline-flex items-center justify-center gap-1.5 h-7 px-3 rounded-full border border-transparent bg-black/[0.04] dark:bg-white/[0.06] text-[11px] font-medium max-w-[190px] truncate ${
                    !voiceCloningAvailable || busy
                      ? 'opacity-50 cursor-not-allowed'
                      : 'hover:bg-black/[0.08] dark:hover:bg-white/[0.1] cursor-pointer'
                  }`}
                >
                  <Upload className="w-3 h-3 shrink-0" />
                  <span className="truncate">{cloneFile ? cloneFile.name : 'Upload Sample'}</span>
                  <input
                    type="file"
                    accept="audio/*"
                    disabled={!voiceCloningAvailable || busy}
                    className="hidden"
                    onChange={(e) => void handleFilePick(e, 'clone')}
                  />
                </label>
                <button
                  type="button"
                  disabled={!voiceCloningAvailable || busy}
                  onClick={() => void toggleRecording('clone')}
                  className={`inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    recordingFor === 'clone'
                      ? 'bg-rose-500 text-white animate-pulse'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.1]'
                  }`}
                >
                  {recordingFor === 'clone' ? <Square className="w-2.5 h-2.5" /> : <Mic className="w-3 h-3" />}
                  <span>{recordingFor === 'clone' ? 'Stop' : 'Record'}</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-[#6B6B6B] dark:text-neutral-400">
                  10–60s পরিষ্কার ভয়েস স্যাম্পল দিন।
                </p>
                <button
                  type="submit"
                  disabled={!voiceCloningAvailable || busy || !cloneName.trim() || !cloneFile}
                  className="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-[11px] font-semibold shadow-xs hover:opacity-95 disabled:opacity-45 cursor-pointer shrink-0 disabled:cursor-not-allowed"
                >
                  {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <UserPlus className="w-3 h-3" />}
                  <span>
                    {!voiceCloningAvailable
                      ? 'ElevenLabs Key Required'
                      : busy
                        ? 'Cloning...'
                        : 'Clone Voice'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {tab === 'stt' && (
            <form onSubmit={(e) => void handleTranscribe(e)} className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <label className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-1.5 h-7 px-3 rounded-full border border-transparent bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.1] text-[11px] font-medium cursor-pointer truncate">
                  <Upload className="w-3 h-3 shrink-0" />
                  <span className="truncate">{sttFile ? sttFile.name : 'Upload Audio (MP3/WAV)'}</span>
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => void handleFilePick(e, 'stt')}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void toggleRecording('stt')}
                  className={`inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-semibold cursor-pointer ${
                    recordingFor === 'stt'
                      ? 'bg-rose-500 text-white animate-pulse'
                      : 'bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.1]'
                  }`}
                >
                  {recordingFor === 'stt' ? <Square className="w-2.5 h-2.5" /> : <Mic className="w-3 h-3" />}
                  <span>{recordingFor === 'stt' ? 'Stop' : 'Record'}</span>
                </button>
                <CompactSelectPill<string>
                  ariaLabel="Transcription language"
                  value={sttLang}
                  onChange={setSttLang}
                  menuPlacement="top"
                  menuWidthClass="w-36"
                  options={[
                    { value: 'auto', label: 'Lang: Auto' },
                    { value: 'ben', label: 'Bangla' },
                    { value: 'eng', label: 'English' },
                    { value: 'ara', label: 'Arabic' },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-[#6B6B6B] dark:text-neutral-400">
                  অডিও বা ভয়েস থেকে টেক্সট কনভার্ট করুন।
                </p>
                <button
                  type="submit"
                  disabled={busy || !sttFile}
                  className="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-[11px] font-semibold shadow-xs hover:opacity-95 disabled:opacity-45 cursor-pointer shrink-0"
                >
                  {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileAudio className="w-3 h-3" />}
                  <span>{busy ? 'Transcribing...' : 'Convert to Text'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
