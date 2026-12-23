import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { api } from '../lib/api';
import {
  extractSafeTranscript,
  formatRecordingDuration,
  formatVoiceErrorMessage,
  normalizeAudioMimeType,
  safeTrim,
} from '../lib/voiceUtils';

interface InlineDictationBarProps {
  onTranscribed: (transcript: string, languageLabel: string) => void;
  onCancel: () => void;
  onError: (message: string) => void;
  voiceServerAvailable?: boolean;
}

const BAR_COUNT = 28;

interface BrowserSpeechRec {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

function getSpeechRecCtor(): (new () => BrowserSpeechRec) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRec;
    webkitSpeechRecognition?: new () => BrowserSpeechRec;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const raw = String(reader.result || '');
      resolve(raw.includes(',') ? raw.split(',')[1] : raw);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * ChatGPT-style inline composer voice dictation bar.
 * Records real microphone audio with live waveform visualization and transcribes
 * any spoken language automatically via Gemini 3.5 Transcribe.
 */
export function InlineDictationBar({
  onTranscribed,
  onCancel,
  onError,
  voiceServerAvailable = true,
}: InlineDictationBarProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(0.14));

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeRef = useRef(true);
  const cancelledRef = useRef(false);
  const previewRecRef = useRef<BrowserSpeechRec | null>(null);
  const previewTranscriptRef = useRef('');

  const cleanupMedia = useCallback(() => {
    if (previewRecRef.current) {
      try {
        previewRecRef.current.abort();
      } catch {
        // ignore
      }
      previewRecRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  }, []);

  useEffect(() => {
    activeRef.current = true;
    cancelledRef.current = false;

    const startRecording = async () => {
      const SpeechRec = getSpeechRecCtor();
      if (!voiceServerAvailable && !SpeechRec) {
        onError(
          'Voice dictation requires Chrome/Edge speech recognition while Google Gemini voice is disabled.'
        );
        onCancel();
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        onError('Voice dictation requires a browser with microphone recording support.');
        onCancel();
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!activeRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        streamRef.current = stream;
        chunksRef.current = [];

        const preferredMime = pickRecorderMimeType();
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
        recorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.start(160);
        previewTranscriptRef.current = '';

        // Optional live SpeechRecognition buffer as seamless fallback if server transcribe is unavailable
        const SpeechRec = getSpeechRecCtor();
        if (SpeechRec) {
          try {
            const rec = new SpeechRec();
            rec.continuous = true;
            rec.interimResults = true;
            rec.lang = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US';
            rec.onresult = (ev) => {
              let text = '';
              for (let i = 0; i < ev.results.length; i += 1) {
                text += ev.results[i]?.[0]?.transcript ?? '';
              }
              const cleaned = safeTrim(text);
              if (cleaned) {
                previewTranscriptRef.current = cleaned;
              }
            };
            rec.onerror = () => undefined;
            rec.start();
            previewRecRef.current = rec;
          } catch {
            // Optional fallback only
          }
        }

        const startedAt = Date.now();
        timerRef.current = window.setInterval(() => {
          setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
        }, 250);

        // Drive smooth ChatGPT-style live audio bars from real microphone input
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            audioCtxRef.current = ctx;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.72;
            source.connect(analyser);

            const freq = new Uint8Array(analyser.frequencyBinCount);
            let lastSampleAt = 0;

            const tick = (now: number) => {
              if (!activeRef.current) return;
              if (now - lastSampleAt >= 65) {
                lastSampleAt = now;
                analyser.getByteFrequencyData(freq);
                let sum = 0;
                const usable = Math.min(48, freq.length);
                for (let i = 0; i < usable; i += 1) {
                  sum += freq[i];
                }
                const avg = sum / Math.max(1, usable);
                const normalized = Math.min(1, Math.max(0.12, (avg - 4) / 72));
                setLevels((prev) => [...prev.slice(1), normalized]);
              }
              rafRef.current = requestAnimationFrame(tick);
            };
            rafRef.current = requestAnimationFrame(tick);
          }
        } catch {
          // Optional live waveform only — recording still succeeds without analyser
        }
      } catch (err) {
        if (!activeRef.current) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')) {
          onError('Microphone access was denied. Allow mic permission in your browser to dictate.');
        } else {
          onError('Could not access microphone. Please check your device settings and try again.');
        }
        onCancel();
      }
    };

    void startRecording();

    return () => {
      activeRef.current = false;
      cancelledRef.current = true;
      cleanupMedia();
    };
  }, [cleanupMedia, onCancel, onError, voiceServerAvailable]);

  const handleCancel = () => {
    cancelledRef.current = true;
    cleanupMedia();
    onCancel();
  };

  const handleConfirm = async () => {
    if (isTranscribing) return;
    const recorder = recorderRef.current;
    if (!recorder) {
      onCancel();
      return;
    }

    setIsTranscribing(true);

    const blob = await new Promise<Blob | null>((resolve) => {
      if (recorder.state === 'inactive') {
        resolve(
          chunksRef.current.length > 0
            ? new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
            : null
        );
        return;
      }
      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        resolve(chunksRef.current.length > 0 ? new Blob(chunksRef.current, { type: mime }) : null);
      };
      try {
        recorder.stop();
      } catch {
        resolve(null);
      }
    });

    // Flush SpeechRecognition gracefully before releasing hardware so short utterances finish
    if (!voiceServerAvailable && previewRecRef.current) {
      try {
        previewRecRef.current.stop();
        await new Promise((r) => window.setTimeout(r, 180));
      } catch {
        // ignore
      }
    }

    const fallbackTranscript = safeTrim(previewTranscriptRef.current);

    // Release mic immediately after stop while transcribing
    cleanupMedia();

    if (cancelledRef.current || !activeRef.current) return;

    if (!voiceServerAvailable) {
      if (fallbackTranscript) {
        onTranscribed(fallbackTranscript, 'Auto');
      } else {
        onCancel();
      }
      return;
    }

    if (!blob || blob.size < 300) {
      if (fallbackTranscript) {
        onTranscribed(fallbackTranscript, 'Auto');
      } else {
        onCancel();
      }
      return;
    }

    try {
      const audioBase64 = await blobToBase64(blob);
      const mimeType = normalizeAudioMimeType(blob.type);
      const result = await api.transcribeVoice({ audioBase64, mimeType });
      if (!activeRef.current || cancelledRef.current) return;
      const { transcript: finalTranscript, languageLabel } = extractSafeTranscript(
        result,
        fallbackTranscript
      );
      if (finalTranscript) {
        onTranscribed(finalTranscript, languageLabel);
      } else {
        onCancel();
      }
    } catch (err) {
      if (!activeRef.current || cancelledRef.current) return;
      if (fallbackTranscript) {
        onTranscribed(fallbackTranscript, 'Auto');
        return;
      }
      onError(formatVoiceErrorMessage(err));
      onCancel();
    }
  };

  return (
    <div
      className="flex-1 flex items-center gap-2 min-h-[40px] px-0.5"
      aria-label="Voice dictation recorder"
    >
      <button
        type="button"
        onClick={handleCancel}
        disabled={isTranscribing}
        aria-label="Cancel voice dictation"
        title="Cancel"
        className="w-9 h-9 rounded-full shrink-0 inline-flex items-center justify-center text-[#5C5C5C] dark:text-[#B4B4B4] hover:bg-[#F2F2F2] dark:hover:bg-[#3A3A3A] transition-colors disabled:opacity-40"
      >
        <X className="w-[18px] h-[18px]" />
      </button>

      <div className="flex-1 min-w-0 flex items-center gap-3 px-1">
        {isTranscribing ? (
          <div className="flex items-center gap-2 text-[14px] text-[#5C5C5C] dark:text-[#B4B4B4]">
            <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
            <span>Transcribing...</span>
          </div>
        ) : (
          <>
            <div
              className="flex-1 h-7 flex items-center justify-between gap-[3px] overflow-hidden"
              aria-hidden="true"
            >
              {levels.map((lvl, idx) => {
                const waveFloor = 6 + ((idx * 7) % 9);
                const barHeight = Math.min(26, Math.round(Math.max(waveFloor, lvl * 26)));
                return (
                  <span
                    key={idx}
                    className="w-[3px] rounded-full bg-emerald-500/85 dark:bg-emerald-400/90 transition-[height] duration-75"
                    style={{ height: `${barHeight}px` }}
                  />
                );
              })}
            </div>
            <span className="text-[12.5px] font-mono tabular-nums text-[#6B6B6B] dark:text-[#A1A1AA] shrink-0">
              {formatRecordingDuration(elapsedSeconds)}
            </span>
          </>
        )}
      </div>

      <button
        type="button"
        onClick={handleConfirm}
        disabled={isTranscribing}
        aria-label="Transcribe voice input"
        title="Done"
        className="w-10 h-10 rounded-full shrink-0 inline-flex items-center justify-center bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm active:scale-95 transition-all disabled:opacity-50"
      >
        {isTranscribing ? (
          <Loader2 className="w-[17px] h-[17px] animate-spin" />
        ) : (
          <Check className="w-[18px] h-[18px] stroke-[2.3]" />
        )}
      </button>
    </div>
  );
}
