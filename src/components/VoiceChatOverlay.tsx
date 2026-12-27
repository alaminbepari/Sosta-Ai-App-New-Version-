import { useCallback, useEffect, useRef, useState } from 'react';
import { Captions, Globe2, Mic, MicOff, Send, Volume2, VolumeX, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../lib/api';
import { voiceOverlayVariants } from '../lib/motionConfig';
import {
  createInitialVadState,
  detectLanguageMetadata,
  detectSpeechLocale,
  evaluateVadFrame,
  extractSafeTranscript,
  formatVoiceErrorMessage,
  normalizeAudioMimeType,
  parseVoiceCommand,
  safeTrim,
  splitSpeechSentences,
  stripMarkdownForSpeech,
  type VadState,
} from '../lib/voiceUtils';

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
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
    reader.onerror = () => reject(new Error('Failed to encode audio.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

type VoicePhase = 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'muted';

interface VoiceChatOverlayProps {
  open: boolean;
  modelName: string;
  siteName: string;
  isStreaming: boolean;
  streamingText: string;
  latestReply: { id: number; text: string } | null;
  voiceServerAvailable?: boolean;
  onSendVoicePrompt: (spokenText: string) => void;
  onStopStreaming: () => void;
  onNewChat?: () => void;
  onClose: () => void;
}

export function VoiceChatOverlay({
  open,
  modelName,
  siteName,
  isStreaming,
  streamingText,
  latestReply,
  voiceServerAvailable = true,
  onSendVoicePrompt,
  onStopStreaming,
  onNewChat,
  onClose,
}: VoiceChatOverlayProps) {
  const [phase, setPhase] = useState<VoicePhase>('listening');
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [detectedLanguageLabel, setDetectedLanguageLabel] = useState<string>('Auto-detect');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [lastReplyText, setLastReplyText] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [hasSpeechActivity, setHasSpeechActivity] = useState(false);

  const openRef = useRef(open);
  const micMutedRef = useRef(micMuted);
  const speakerMutedRef = useRef(speakerMuted);
  const isStreamingRef = useRef(isStreaming);
  const phaseRef = useRef<VoicePhase>(phase);

  // Audio capture, VAD, & playback refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const vadStateRef = useRef<VadState>(createInitialVadState());
  const committingTurnRef = useRef(false);

  // Optional browser speech recognition for instant interim captions / fallback
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const interimPreviewRef = useRef('');
  const useBrowserSttFallbackRef = useRef(false);

  // Playback refs (Gemini TTS Audio + browser SpeechSynthesis fallback)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speechGenerationRef = useRef(0);
  const spokenReplyIdRef = useRef<number>(0);
  const resumeTimerRef = useRef<number | null>(null);
  const [realtimeEngineLabel, setRealtimeEngineLabel] = useState<string | null>(null);

  // Live sentence-by-sentence streaming TTS queue refs
  const streamedCharCursorRef = useRef(0);
  const streamEndedRef = useRef(false);
  const streamQueueRef = useRef<
    Array<{
      text: string;
      audioPromise: Promise<{ audioBase64: string; mimeType: string } | null>;
    }>
  >([]);
  const streamWorkerRunningRef = useRef(false);

  useEffect(() => {
    openRef.current = open;
    if (!open) return;
    let active = true;
    void (async () => {
      try {
        const res = await fetch('/api/voice/realtime-session', {
          method: 'POST',
          credentials: 'include',
        });
        if (!res.ok || !active) return;
        const d = (await res.json()) as { mode?: string; sttEngine?: string; hasGeminiVoice?: boolean };
        if (d.mode === 'openai_realtime_webrtc') {
          setRealtimeEngineLabel('Realtime WebRTC');
        } else if (d.hasGeminiVoice || d.sttEngine?.includes('gemini')) {
          setRealtimeEngineLabel('Google AI Studio Voice');
        } else if (d.sttEngine) {
          setRealtimeEngineLabel(d.sttEngine.includes('groq') ? 'Groq Whisper' : 'Low-Latency');
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);

  useEffect(() => {
    isStreamingRef.current = isStreaming;
    if (open && isStreaming) {
      if (phaseRef.current !== 'speaking') {
        setPhase('thinking');
        phaseRef.current = 'thinking';
      }
      streamEndedRef.current = false;
    }
  }, [isStreaming, open]);

  const clearResumeTimer = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }, []);

  const stopPreviewRecognition = useCallback(() => {
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopRecorderOnly = useCallback(() => {
    if (recorderRef.current) {
      const rec = recorderRef.current;
      recorderRef.current = null;
      rec.ondataavailable = null;
      rec.onstop = null;
      if (rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
    }
    recordedChunksRef.current = [];
    vadStateRef.current = createInitialVadState();
    setHasSpeechActivity(false);
  }, []);

  const stopSpeechOutput = useCallback(() => {
    speechGenerationRef.current += 1;
    streamQueueRef.current = [];
    streamWorkerRunningRef.current = false;
    streamedCharCursorRef.current = 0;
    streamEndedRef.current = true;
    clearResumeTimer();
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.src = '';
      } catch {
        // ignore
      }
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [clearResumeTimer]);

  const stopMicHardware = useCallback(() => {
    clearResumeTimer();
    stopRecorderOnly();
    stopPreviewRecognition();
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    setAudioLevel(0);
  }, [clearResumeTimer, stopPreviewRecognition, stopRecorderOnly]);

  const handleEndVoice = useCallback(() => {
    stopSpeechOutput();
    stopMicHardware();
    if (isStreamingRef.current) {
      onStopStreaming();
    }
    onClose();
  }, [onClose, onStopStreaming, stopMicHardware, stopSpeechOutput]);

  const startListeningSegmentRef = useRef<() => void>(() => undefined);

  const dispatchTranscribedText = useCallback(
    (rawText: string, languageLabel?: string) => {
      const trimmed = safeTrim(rawText);
      if (!trimmed || !openRef.current) {
        if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
          startListeningSegmentRef.current();
        }
        return;
      }

      const detected = detectLanguageMetadata(trimmed);
      const nextLabel = languageLabel && languageLabel !== 'Auto' ? languageLabel : detected.label;
      if (nextLabel && nextLabel !== 'Auto') {
        setDetectedLanguageLabel(`Auto · ${nextLabel}`);
      }

      // Check for explicit short voice commands (English / Bangla / Banglish)
      const command = parseVoiceCommand(trimmed);
      if (command.type === 'close_voice') {
        handleEndVoice();
        return;
      }
      if (command.type === 'stop_speaking') {
        stopSpeechOutput();
        if (isStreamingRef.current) onStopStreaming();
        setLiveTranscript('');
        startListeningSegmentRef.current();
        return;
      }
      if (command.type === 'new_chat' && onNewChat) {
        onNewChat();
        setLiveTranscript('Started a new chat');
        resumeTimerRef.current = window.setTimeout(() => {
          if (openRef.current && !micMutedRef.current) {
            startListeningSegmentRef.current();
          }
        }, 650);
        return;
      }

      setLiveTranscript(trimmed);
      setPhase('thinking');
      phaseRef.current = 'thinking';
      onSendVoicePrompt(trimmed);
    },
    [handleEndVoice, onNewChat, onSendVoicePrompt, onStopStreaming, stopSpeechOutput]
  );

  const commitRecordedTurn = useCallback(async () => {
    if (committingTurnRef.current || !openRef.current) return;
    const recorder = recorderRef.current;
    const fallbackPreview = safeTrim(interimPreviewRef.current);

    if (!voiceServerAvailable || useBrowserSttFallbackRef.current) {
      if (fallbackPreview) {
        interimPreviewRef.current = '';
        stopPreviewRecognition();
        dispatchTranscribedText(fallbackPreview);
      }
      return;
    }

    if (!recorder || recorder.state === 'inactive') {
      if (fallbackPreview) {
        interimPreviewRef.current = '';
        stopPreviewRecognition();
        dispatchTranscribedText(fallbackPreview);
      }
      return;
    }

    committingTurnRef.current = true;
    stopPreviewRecognition();
    setHasSpeechActivity(false);
    setPhase('transcribing');
    phaseRef.current = 'transcribing';

    const recordedBlob = await new Promise<Blob | null>((resolve) => {
      const mime = recorder.mimeType || 'audio/webm';
      recorder.onstop = () => {
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        resolve(chunks.length > 0 ? new Blob(chunks, { type: mime }) : null);
      };
      try {
        recorder.stop();
      } catch {
        resolve(null);
      }
    });

    recorderRef.current = null;
    vadStateRef.current = createInitialVadState();

    if (!openRef.current || micMutedRef.current) {
      committingTurnRef.current = false;
      return;
    }

    try {
      if (recordedBlob && recordedBlob.size >= 400) {
        const audioBase64 = await blobToBase64(recordedBlob);
        const mimeType = normalizeAudioMimeType(recordedBlob.type);
        const result = await api.transcribeVoice({ audioBase64, mimeType });
        committingTurnRef.current = false;

        if (!openRef.current || micMutedRef.current) return;

        const { transcript: finalTranscript, languageLabel } = extractSafeTranscript(
          result,
          fallbackPreview
        );
        interimPreviewRef.current = '';

        if (finalTranscript) {
          setStatusNotice(null);
          dispatchTranscribedText(finalTranscript, languageLabel);
          return;
        }
      } else if (fallbackPreview) {
        committingTurnRef.current = false;
        interimPreviewRef.current = '';
        dispatchTranscribedText(fallbackPreview);
        return;
      }

      // Silence / empty audio: seamlessly return to listening
      committingTurnRef.current = false;
      if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
        startListeningSegmentRef.current();
      }
    } catch (err) {
      committingTurnRef.current = false;
      if (!openRef.current) return;

      // Fall back to interim Web Speech transcript if Gemini transcribe returned an error
      if (fallbackPreview) {
        interimPreviewRef.current = '';
        setStatusNotice(null);
        dispatchTranscribedText(fallbackPreview);
        return;
      }

      const status = (err as Error & { status?: number })?.status;
      const errMsg = err instanceof Error ? safeTrim(err.message) : '';
      const isEndpointOrServiceError =
        status === 404 ||
        status === 502 ||
        status === 503 ||
        /endpoint not found|not found for api version|unexpected server response|<!doctype|<html/i.test(
          errMsg
        );

      // If server transcription is unavailable and browser SpeechRecognition exists,
      // release MediaRecorder mic lock (critical on Android) and switch to direct browser voice recognition.
      if (isEndpointOrServiceError && getSpeechRecognitionCtor()) {
        useBrowserSttFallbackRef.current = true;
        stopMicHardware();
        setStatusNotice(null);
        if (!micMutedRef.current && !isStreamingRef.current) {
          resumeTimerRef.current = window.setTimeout(() => {
            if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
              startListeningSegmentRef.current();
            }
          }, 250);
        }
        return;
      }

      setStatusNotice(
        isEndpointOrServiceError
          ? status === 503 && errMsg
            ? errMsg
            : 'Voice service is reconnecting. Please refresh and try speaking again.'
          : formatVoiceErrorMessage(err) || 'Could not hear clearly. Try speaking again.'
      );
      if (!micMutedRef.current && !isStreamingRef.current) {
        resumeTimerRef.current = window.setTimeout(() => {
          if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
            startListeningSegmentRef.current();
          }
        }, 900);
      }
    }
  }, [dispatchTranscribedText, stopMicHardware, stopPreviewRecognition, voiceServerAvailable]);

  const startListeningSegment = useCallback(() => {
    if (!openRef.current || micMutedRef.current || isStreamingRef.current) return;
    clearResumeTimer();
    stopRecorderOnly();
    stopPreviewRecognition();
    interimPreviewRef.current = '';
    committingTurnRef.current = false;

    setPhase('listening');
    phaseRef.current = 'listening';

    const SpeechRec = getSpeechRecognitionCtor();

    // Direct Browser SpeechRecognition fallback mode (no MediaRecorder mic contention on Android)
    if (useBrowserSttFallbackRef.current && SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.continuous = false;
        rec.interimResults = true;
        rec.lang = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US';
        rec.onresult = (event) => {
          if (!openRef.current || phaseRef.current !== 'listening') return;
          let combined = '';
          for (let i = 0; i < event.results.length; i += 1) {
            combined += event.results[i]?.[0]?.transcript ?? '';
          }
          const cleaned = safeTrim(combined);
          if (cleaned) {
            interimPreviewRef.current = cleaned;
            setLiveTranscript(cleaned);
            setHasSpeechActivity(true);
            setStatusNotice(null);
          }
        };
        rec.onerror = (ev) => {
          if (!openRef.current || micMutedRef.current) return;
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            setStatusNotice('Microphone permission is required for live voice chat.');
            return;
          }
          // Auto-resume cleanly on transient no-speech pauses
          resumeTimerRef.current = window.setTimeout(() => {
            if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
              startListeningSegmentRef.current();
            }
          }, 500);
        };
        rec.onend = () => {
          if (!openRef.current || micMutedRef.current || isStreamingRef.current) return;
          const captured = safeTrim(interimPreviewRef.current);
          interimPreviewRef.current = '';
          setHasSpeechActivity(false);
          if (captured) {
            dispatchTranscribedText(captured);
          } else {
            resumeTimerRef.current = window.setTimeout(() => {
              if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
                startListeningSegmentRef.current();
              }
            }, 350);
          }
        };
        rec.start();
        recognitionRef.current = rec;
        return;
      } catch {
        // Fall through to standard flow
      }
    }

    const stream = mediaStreamRef.current;
    if (stream && typeof MediaRecorder !== 'undefined') {
      try {
        const mime = pickRecorderMimeType();
        const recorder = mime
          ? new MediaRecorder(stream, { mimeType: mime })
          : new MediaRecorder(stream);
        recordedChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
          }
        };
        recorder.start(180);
        recorderRef.current = recorder;
      } catch {
        // Fallback handled below
      }
    }

    // Optional live preview captions via Web Speech API (does not restrict Gemini's auto-language accuracy)
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US';
        rec.onresult = (event) => {
          if (!openRef.current || phaseRef.current !== 'listening') return;
          let combined = '';
          for (let i = 0; i < event.results.length; i += 1) {
            combined += event.results[i]?.[0]?.transcript ?? '';
          }
          const cleaned = safeTrim(combined);
          if (cleaned) {
            interimPreviewRef.current = cleaned;
            setLiveTranscript(cleaned);
          }
        };
        rec.onerror = () => {
          // Silently ignore preview errors; MediaRecorder + Gemini Transcribe is primary
        };
        rec.start();
        recognitionRef.current = rec;
      } catch {
        // Preview recognition optional
      }
    }
  }, [clearResumeTimer, dispatchTranscribedText, stopPreviewRecognition, stopRecorderOnly]);

  useEffect(() => {
    startListeningSegmentRef.current = startListeningSegment;
  }, [startListeningSegment]);

  const ensureMicAndStartLoop = useCallback(async () => {
    const SpeechRec = getSpeechRecognitionCtor();
    if (!voiceServerAvailable) {
      if (SpeechRec) {
        useBrowserSttFallbackRef.current = true;
        stopMicHardware();
        setStatusNotice(null);
        startListeningSegment();
        return;
      }
      setStatusNotice(
        'Live voice input in this browser requires Chrome/Edge speech recognition while Google Gemini voice is disabled.'
      );
      setMicMuted(true);
      micMutedRef.current = true;
      setPhase('muted');
      phaseRef.current = 'muted';
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setStatusNotice('Microphone access is not available in this browser.');
      return;
    }

    try {
      if (!mediaStreamRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!openRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        mediaStreamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);
          analyserRef.current = analyser;

          const timeData = new Uint8Array(analyser.fftSize);
          const tick = () => {
            if (!openRef.current) return;

            if (phaseRef.current === 'listening' && !micMutedRef.current && !committingTurnRef.current) {
              analyser.getByteTimeDomainData(timeData);
              let sumSq = 0;
              for (let i = 0; i < timeData.length; i += 1) {
                const centered = (timeData[i] - 128) / 128;
                sumSq += centered * centered;
              }
              const rms = Math.sqrt(sumSq / timeData.length);
              const visualLevel = Math.min(1, rms * 4.5);
              setAudioLevel((prev) => prev * 0.62 + visualLevel * 0.38);

              // Run pure VAD turn-taking detector
              const vadDecision = evaluateVadFrame(vadStateRef.current, rms, Date.now());
              vadStateRef.current = vadDecision.nextState;

              if (vadDecision.nextState.speechStarted) {
                setHasSpeechActivity(true);
              }
              if (vadDecision.shouldDiscard) {
                // Transient bump/click: restart clean segment quietly
                startListeningSegmentRef.current();
              } else if (vadDecision.shouldCommit) {
                void commitRecordedTurn();
              }
            } else if (phaseRef.current === 'speaking') {
              // Subtle rhythmic pulse while AI speaks
              const wave = 0.3 + Math.abs(Math.sin(Date.now() / 220)) * 0.35;
              setAudioLevel((prev) => prev * 0.75 + wave * 0.25);
            } else {
              setAudioLevel((prev) => (prev > 0.01 ? prev * 0.82 : 0));
            }

            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      }

      setStatusNotice(null);
      startListeningSegment();
    } catch (err) {
      if (!openRef.current) return;
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')) {
        setStatusNotice('Microphone access denied. Allow mic permission in your browser to talk.');
      } else {
        setStatusNotice('No active microphone detected. Connect a mic and tap to retry.');
      }
      setMicMuted(true);
      micMutedRef.current = true;
      setPhase('muted');
      phaseRef.current = 'muted';
    }
  }, [commitRecordedTurn, startListeningSegment, stopMicHardware, voiceServerAvailable]);

  const speakWithBrowserFallback = useCallback(
    (rawText: string, gen: number) => {
      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        !openRef.current ||
        speechGenerationRef.current !== gen
      ) {
        if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
          startListeningSegmentRef.current();
        }
        return;
      }

      const chunks = splitSpeechSentences(rawText, 210);
      if (chunks.length === 0) {
        if (openRef.current && !micMutedRef.current) {
          startListeningSegmentRef.current();
        }
        return;
      }

      const targetLocale = detectSpeechLocale(rawText, 'en-US');
      const voices = window.speechSynthesis.getVoices();
      const matchedVoice =
        voices.find((v) => v.lang.toLowerCase() === targetLocale.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLocale.slice(0, 2))) ||
        null;

      setPhase('speaking');
      phaseRef.current = 'speaking';

      const speakIndex = (idx: number) => {
        if (!openRef.current || speechGenerationRef.current !== gen) return;
        if (idx >= chunks.length) {
          resumeTimerRef.current = window.setTimeout(() => {
            if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
              startListeningSegmentRef.current();
            } else if (openRef.current && micMutedRef.current) {
              setPhase('muted');
              phaseRef.current = 'muted';
            }
          }, 320);
          return;
        }
        const utterance = new SpeechSynthesisUtterance(chunks[idx]);
        utterance.lang = targetLocale;
        if (matchedVoice) utterance.voice = matchedVoice;
        utterance.rate = 1.03;
        utterance.onend = () => speakIndex(idx + 1);
        utterance.onerror = () => speakIndex(idx + 1);
        window.speechSynthesis.speak(utterance);
      };

      speakIndex(0);
    },
    []
  );

  const speakReplyAndResumeListening = useCallback(
    async (rawText: string) => {
      if (!openRef.current) return;
      setLastReplyText(rawText);

      const detected = detectLanguageMetadata(rawText);
      if (detected.label && detected.label !== 'Auto') {
        setDetectedLanguageLabel(`Auto · ${detected.label}`);
      }

      if (speakerMutedRef.current || !safeTrim(rawText)) {
        resumeTimerRef.current = window.setTimeout(() => {
          if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
            startListeningSegmentRef.current();
          }
        }, 420);
        return;
      }

      stopRecorderOnly();
      stopPreviewRecognition();
      stopSpeechOutput();
      const gen = speechGenerationRef.current;

      setPhase('speaking');
      phaseRef.current = 'speaking';

      if (!voiceServerAvailable) {
        speakWithBrowserFallback(rawText, gen);
        return;
      }

      try {
        // Primary: Gemini 3.8 Flash-Lite natural multilingual neural TTS
        const tts = await api.synthesizeVoiceSpeech({ text: rawText, voiceName: 'Kore' });
        if (!openRef.current || speechGenerationRef.current !== gen) return;
        if (!tts?.audioBase64) {
          speakWithBrowserFallback(rawText, gen);
          return;
        }

        const url = base64ToBlobUrl(tts.audioBase64, tts.mimeType || 'audio/wav');
        audioUrlRef.current = url;

        const audio = new Audio(url);
        audioElRef.current = audio;

        const finishAndResume = () => {
          if (audioUrlRef.current === url) {
            URL.revokeObjectURL(url);
            audioUrlRef.current = null;
          }
          if (audioElRef.current === audio) {
            audioElRef.current = null;
          }
          if (!openRef.current || speechGenerationRef.current !== gen) return;
          resumeTimerRef.current = window.setTimeout(() => {
            if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
              startListeningSegmentRef.current();
            } else if (openRef.current && micMutedRef.current) {
              setPhase('muted');
              phaseRef.current = 'muted';
            }
          }, 280);
        };

        audio.onended = finishAndResume;
        audio.onerror = () => {
          if (audioUrlRef.current === url) {
            URL.revokeObjectURL(url);
            audioUrlRef.current = null;
          }
          speakWithBrowserFallback(rawText, gen);
        };

        await audio.play();
      } catch {
        if (!openRef.current || speechGenerationRef.current !== gen) return;
        speakWithBrowserFallback(rawText, gen);
      }
    },
    [speakWithBrowserFallback, stopPreviewRecognition, stopRecorderOnly, stopSpeechOutput]
  );

  // Lifecycle when Voice Mode opens or closes
  useEffect(() => {
    if (!open) {
      stopSpeechOutput();
      stopMicHardware();
      return;
    }

    useBrowserSttFallbackRef.current = !voiceServerAvailable && Boolean(getSpeechRecognitionCtor());
    setMicMuted(false);
    micMutedRef.current = false;
    setLiveTranscript('');
    setLastReplyText('');
    setStatusNotice(null);
    setDetectedLanguageLabel('Auto-detect');
    spokenReplyIdRef.current = latestReply?.id ?? 0;

    void ensureMicAndStartLoop();

    return () => {
      stopSpeechOutput();
      stopMicHardware();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const drainStreamQueue = useCallback(
    async (gen: number) => {
      if (streamWorkerRunningRef.current) return;
      streamWorkerRunningRef.current = true;
      try {
        while (openRef.current && speechGenerationRef.current === gen) {
          const nextItem = streamQueueRef.current.shift();
          if (!nextItem) {
            if (!isStreamingRef.current && streamEndedRef.current) {
              break;
            }
            await new Promise((r) => setTimeout(r, 80));
            continue;
          }

          if (speakerMutedRef.current) continue;

          setPhase('speaking');
          phaseRef.current = 'speaking';

          const tts = await nextItem.audioPromise.catch(() => null);
          if (!openRef.current || speechGenerationRef.current !== gen) return;

          if (!tts?.audioBase64) {
            await new Promise<void>((resolve) => {
              if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
                resolve();
                return;
              }
              const utter = new SpeechSynthesisUtterance(nextItem.text);
              utter.lang = detectSpeechLocale(nextItem.text, 'en-US');
              utter.rate = 1.04;
              utter.onend = () => resolve();
              utter.onerror = () => resolve();
              window.speechSynthesis.speak(utter);
            });
            continue;
          }

          const url = base64ToBlobUrl(tts.audioBase64, tts.mimeType || 'audio/wav');
          audioUrlRef.current = url;
          const audio = new Audio(url);
          audioElRef.current = audio;

          await new Promise<void>((resolve) => {
            const cleanup = () => {
              if (audioUrlRef.current === url) {
                URL.revokeObjectURL(url);
                audioUrlRef.current = null;
              }
              if (audioElRef.current === audio) {
                audioElRef.current = null;
              }
              resolve();
            };
            audio.onended = cleanup;
            audio.onerror = cleanup;
            audio.play().catch(cleanup);
          });
        }
      } finally {
        if (speechGenerationRef.current === gen) {
          streamWorkerRunningRef.current = false;
          if (openRef.current && !isStreamingRef.current && streamEndedRef.current) {
            resumeTimerRef.current = window.setTimeout(() => {
              if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
                startListeningSegmentRef.current();
              } else if (openRef.current && micMutedRef.current) {
                setPhase('muted');
                phaseRef.current = 'muted';
              }
            }, 220);
          }
        }
      }
    },
    []
  );

  const enqueueLiveSentence = useCallback(
    (sentence: string, gen: number) => {
      const clean = stripMarkdownForSpeech(sentence);
      if (!clean || speakerMutedRef.current || !voiceServerAvailable) return;
      const audioPromise = api
        .synthesizeVoiceSpeech({ text: clean, voiceName: 'Kore' })
        .then((res) => (res?.audioBase64 ? res : null))
        .catch(() => null);
      streamQueueRef.current.push({ text: clean, audioPromise });
      void drainStreamQueue(gen);
    },
    [drainStreamQueue, voiceServerAvailable]
  );

  // Stream sentences to TTS in real time while AI is generating text
  useEffect(() => {
    if (!open || !isStreaming || !streamingText || speakerMutedRef.current || !voiceServerAvailable) {
      return;
    }
    const unsent = streamingText.slice(streamedCharCursorRef.current);
    const match = unsent.match(/^([\s\S]{10,}?[।.!?]+(?:\s+|$)|[\s\S]{18,}?\n+)/);
    if (!match) return;

    const chunk = match[1];
    streamedCharCursorRef.current += chunk.length;

    const detected = detectLanguageMetadata(chunk);
    if (detected.label && detected.label !== 'Auto') {
      setDetectedLanguageLabel(`Auto · ${detected.label}`);
    }

    if (!streamWorkerRunningRef.current && streamQueueRef.current.length === 0) {
      stopRecorderOnly();
      stopPreviewRecognition();
    }
    enqueueLiveSentence(chunk, speechGenerationRef.current);
  }, [
    enqueueLiveSentence,
    isStreaming,
    open,
    stopPreviewRecognition,
    stopRecorderOnly,
    streamingText,
    voiceServerAvailable,
  ]);

  // Speak remaining or full AI reply when streaming finishes
  useEffect(() => {
    if (!open || !latestReply) return;
    if (latestReply.id === spokenReplyIdRef.current) return;
    spokenReplyIdRef.current = latestReply.id;

    const fullText = latestReply.text || '';
    const cursor = streamedCharCursorRef.current;
    streamedCharCursorRef.current = 0;
    streamEndedRef.current = true;

    if (cursor > 0 && voiceServerAvailable && !speakerMutedRef.current) {
      setLastReplyText(fullText);
      const tail = fullText.slice(cursor).trim();
      if (tail) {
        enqueueLiveSentence(tail, speechGenerationRef.current);
      } else if (!streamWorkerRunningRef.current && streamQueueRef.current.length === 0 && !micMutedRef.current) {
        startListeningSegment();
      }
      return;
    }

    if (safeTrim(fullText)) {
      void speakReplyAndResumeListening(fullText);
    } else if (!micMutedRef.current) {
      startListeningSegment();
    }
  }, [
    enqueueLiveSentence,
    latestReply,
    open,
    speakReplyAndResumeListening,
    startListeningSegment,
    voiceServerAvailable,
  ]);

  // Escape key closes voice mode
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleEndVoice();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, handleEndVoice]);

  const handleToggleMic = () => {
    if (micMuted) {
      setMicMuted(false);
      micMutedRef.current = false;
      setStatusNotice(null);
      if (phase === 'speaking') {
        stopSpeechOutput();
      }
      if (isStreaming) {
        onStopStreaming();
      }
      void ensureMicAndStartLoop();
    } else {
      setMicMuted(true);
      micMutedRef.current = true;
      stopRecorderOnly();
      stopPreviewRecognition();
      if (phase === 'listening' || phase === 'transcribing') {
        setPhase('muted');
        phaseRef.current = 'muted';
      }
    }
  };

  const handleOrbTap = () => {
    if (phase === 'speaking') {
      // Barge-in: interrupt AI immediately and listen to the user
      stopSpeechOutput();
      setMicMuted(false);
      micMutedRef.current = false;
      void ensureMicAndStartLoop();
    } else if (phase === 'thinking') {
      onStopStreaming();
      setMicMuted(false);
      micMutedRef.current = false;
      void ensureMicAndStartLoop();
    } else if (micMuted) {
      handleToggleMic();
    } else if (phase === 'listening') {
      if (hasSpeechActivity || safeTrim(interimPreviewRef.current)) {
        // Send immediately when user taps orb right after finishing speaking
        void commitRecordedTurn();
      } else {
        void ensureMicAndStartLoop();
      }
    }
  };

  const orbScale =
    phase === 'listening'
      ? 1 + audioLevel * 0.17
      : phase === 'speaking'
        ? 1.04 + audioLevel * 0.1
        : phase === 'transcribing' || phase === 'thinking'
          ? 0.96
          : 0.94;

  const phaseLabel =
    phase === 'listening'
      ? hasSpeechActivity
        ? 'Listening... Tap orb to send now'
        : 'Listening in any language...'
      : phase === 'transcribing'
        ? 'Understanding...'
        : phase === 'thinking'
          ? 'Thinking...'
          : phase === 'speaking'
            ? 'Speaking... Tap orb to interrupt'
            : 'Microphone muted';

  const activeCaptionText =
    phase === 'thinking' && streamingText
      ? streamingText
      : phase === 'speaking' && lastReplyText
        ? lastReplyText
        : liveTranscript;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="voice-chat-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Live voice chat"
          variants={voiceOverlayVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          className="fixed inset-0 z-50 flex flex-col justify-between bg-white dark:bg-[#0D0D0F] text-[#0D0D0D] dark:text-white select-none"
        >
          {/* Minimal Top Bar with Automatic Multilingual Indicator */}
          <div className="w-full max-w-3xl mx-auto px-5 pt-[max(1.25rem,env(safe-area-inset-top))] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-sm font-semibold tracking-tight text-[#0D0D0D] dark:text-white truncate">
                {modelName || siteName}
              </span>
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E5E5] dark:border-[#2C2C30] bg-[#F7F7F8] dark:bg-[#19191C] px-3 py-1 text-xs font-medium text-[#4B4B4B] dark:text-[#D4D4D8] shrink-0"
                title="Automatically detects any spoken language"
              >
                <Globe2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                <span>{detectedLanguageLabel}</span>
              </span>
              {realtimeEngineLabel && (
                <span className="hidden sm:inline-flex items-center rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 px-2.5 py-0.5 text-[11px] font-medium">
                  {realtimeEngineLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowCaptions((prev) => !prev)}
                aria-label={showCaptions ? 'Hide captions' : 'Show captions'}
                title={showCaptions ? 'Hide captions' : 'Show captions'}
                className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-colors ${
                  showCaptions
                    ? 'bg-[#F0F0F2] dark:bg-[#242428] text-[#0D0D0D] dark:text-white'
                    : 'text-[#737373] dark:text-[#9A9A9A] hover:bg-[#F4F4F5] dark:hover:bg-[#1E1E22]'
                }`}
              >
                <Captions className="w-[18px] h-[18px]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!speakerMuted) stopSpeechOutput();
                  setSpeakerMuted((prev) => !prev);
                }}
                aria-label={speakerMuted ? 'Unmute AI voice' : 'Mute AI voice'}
                title={speakerMuted ? 'Unmute AI voice' : 'Mute AI voice'}
                className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-colors ${
                  speakerMuted
                    ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                    : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#1E1E22]'
                }`}
              >
                {speakerMuted ? (
                  <VolumeX className="w-[18px] h-[18px]" />
                ) : (
                  <Volume2 className="w-[18px] h-[18px]" />
                )}
              </button>
            </div>
          </div>

          {/* Center: Fluid Glowing Voice Orb with Concentric Pulse Rings */}
          <div className="relative flex-1 flex flex-col items-center justify-center px-6 text-center overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[380px] h-[380px] rounded-full bg-gradient-to-tr from-sky-400/12 via-emerald-400/10 to-blue-500/12 blur-3xl"
            />
            <div className="relative flex items-center justify-center w-72 h-72 sm:w-80 sm:h-80">
              <span
                aria-hidden="true"
                className="absolute w-64 h-64 sm:w-72 sm:h-72 rounded-full border border-sky-400/20 dark:border-sky-400/15 pointer-events-none"
              />
              <span
                aria-hidden="true"
                className="absolute w-72 h-72 sm:w-80 sm:h-80 rounded-full border border-emerald-400/15 dark:border-emerald-400/10 pointer-events-none"
              />

              {(phase === 'listening' || phase === 'speaking') && (
                <span
                  className="absolute rounded-full pointer-events-none transition-transform duration-150"
                  style={{
                    width: '264px',
                    height: '264px',
                    transform: `scale(${1 + audioLevel * 0.24})`,
                    background:
                      phase === 'speaking'
                        ? 'radial-gradient(circle, rgba(16,185,129,0.22) 0%, rgba(56,189,248,0.10) 55%, transparent 74%)'
                        : 'radial-gradient(circle, rgba(56,189,248,0.24) 0%, rgba(16,185,129,0.08) 55%, transparent 74%)',
                  }}
                />
              )}

              {(phase === 'thinking' || phase === 'transcribing') && (
                <span
                  className="absolute w-64 h-64 rounded-full border-2 border-transparent border-t-[#10B981] border-r-[#38BDF8]/70 animate-spin pointer-events-none"
                  style={{ animationDuration: '1.3s' }}
                />
              )}

              <button
                type="button"
                onClick={handleOrbTap}
                aria-label={
                  phase === 'speaking'
                    ? 'Interrupt AI and speak'
                    : phase === 'muted'
                      ? 'Unmute and start listening'
                      : hasSpeechActivity
                        ? 'Send spoken message now'
                        : 'Voice listener orb'
                }
                className="relative w-52 h-52 sm:w-56 sm:h-56 rounded-full cursor-pointer focus:outline-none transition-transform duration-150"
                style={{
                  transform: `scale(${orbScale})`,
                  background:
                    phase === 'muted'
                      ? 'radial-gradient(circle at 35% 30%, #F1F5F9 0%, #CBD5E1 48%, #94A3B8 100%)'
                      : 'radial-gradient(circle at 30% 26%, #FFFFFF 0%, #E0F2FE 24%, #67E8F9 52%, #3B82F6 78%, #10B981 100%)',
                  boxShadow:
                    phase === 'muted'
                      ? '0 24px 60px rgba(100,116,139,0.22), inset 0 -16px 32px rgba(15,23,42,0.12)'
                      : '0 28px 72px rgba(14,165,233,0.30), inset 0 14px 28px rgba(255,255,255,0.7), inset 0 -18px 36px rgba(16,185,129,0.28)',
                }}
              >
                <span
                  className="absolute inset-4 rounded-full pointer-events-none opacity-75"
                  style={{
                    background:
                      phase === 'muted'
                        ? 'radial-gradient(circle at 65% 65%, rgba(255,255,255,0.4) 0%, transparent 65%)'
                        : 'radial-gradient(circle at 68% 66%, rgba(255,255,255,0.75) 0%, rgba(186,230,253,0.25) 45%, transparent 70%)',
                  }}
                />
              </button>
            </div>

            <p className="relative mt-4 text-sm font-medium tracking-wide text-[#5C5C5C] dark:text-[#A1A1AA]">
              {phaseLabel}
            </p>

            {showCaptions && activeCaptionText && (
              <div className="relative mt-3 max-w-lg rounded-2xl bg-white/85 dark:bg-[#19191D]/85 border border-[#E5E5E5] dark:border-[#2C2C32] shadow-sm px-4 py-2.5 backdrop-blur-md">
                <p className="text-[14.5px] leading-relaxed text-[#1F1F1F] dark:text-[#E5E5E5] line-clamp-3">
                  {activeCaptionText}
                </p>
              </div>
            )}

            {statusNotice && (
              <p className="relative mt-3 max-w-md text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 rounded-full px-4 py-1.5">
                {statusNotice}
              </p>
            )}
          </div>

          {/* Floating Bottom Voice Controls Dock */}
          <div className="w-full pb-[max(2.25rem,env(safe-area-inset-bottom))] pt-3 flex items-center justify-center">
            <div className="inline-flex items-center gap-3 rounded-full bg-[#FAFAFA]/90 dark:bg-[#18181B]/90 border border-[#E5E5E5] dark:border-[#2A2A30] shadow-lg px-3 py-2 backdrop-blur-md">
              <button
                type="button"
                onClick={handleToggleMic}
                aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                title={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                className={`w-12 h-12 rounded-full inline-flex items-center justify-center transition-all active:scale-95 ${
                  micMuted
                    ? 'bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25'
                    : 'bg-[#F0F0F2] dark:bg-[#242429] text-[#0D0D0D] dark:text-white hover:bg-[#E4E4E7] dark:hover:bg-[#2E2E34]'
                }`}
              >
                {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              {phase === 'listening' && hasSpeechActivity && (
                <button
                  type="button"
                  onClick={() => void commitRecordedTurn()}
                  aria-label="Send spoken message"
                  title="Send now"
                  className="w-12 h-12 rounded-full inline-flex items-center justify-center bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white transition-all shadow-md"
                >
                  <Send className="w-5 h-5" />
                </button>
              )}

              <button
                type="button"
                onClick={handleEndVoice}
                aria-label="End voice chat"
                title="End voice chat"
                className="w-12 h-12 rounded-full inline-flex items-center justify-center bg-[#EF4444] hover:bg-[#DC2626] active:scale-95 text-white transition-all duration-150 shadow-md"
              >
                <X className="w-5 h-5 stroke-[2.2]" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
