import { useCallback, useState } from 'react';
import type { MotionVoiceName } from '../../shared/motionVideo';
import { api } from '../lib/api';
import { decodeAudioDurationAndPeaks } from '../lib/audioWaveform';

export interface VoiceEngineResult {
  audioUrl: string;
  durationInSeconds: number;
  engineLabel: string;
  resolvedEmotion?: string;
  waveformPeaks: number[];
}

/**
 * Clean adapter hook connecting the AI Motion & Facetalk Studio UI
 * to the app's existing Voice Engine (/api/motion-video/tts).
 */
export function useAppVoiceEngine() {
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generateVoice = useCallback(
    async (text: string, _voicePreset?: MotionVoiceName): Promise<VoiceEngineResult> => {
      const clean = text.trim();
      if (!clean) {
        throw new Error('Please enter a dialogue or script first.');
      }
      setIsGenerating(true);
      setError(null);
      try {
        // Voice engine & voice tone are controlled strictly via Admin Panel -> Motion Video
        const res = await api.generateMotionSceneTts({
          text: clean,
          emotion: 'auto',
        });
        const decoded = await decodeAudioDurationAndPeaks(res.audioDataUrl, 48);
        return {
          audioUrl: res.audioDataUrl,
          durationInSeconds: decoded.durationSec ?? res.audioDurationSec,
          engineLabel: res.engineLabel,
          resolvedEmotion: res.resolvedEmotion,
          waveformPeaks: decoded.peaks,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Voice generation failed.';
        setError(msg);
        throw err;
      } finally {
        setIsGenerating(false);
      }
    },
    []
  );

  return {
    generateVoice,
    isGenerating,
    error,
  };
}
