import type { SceneGraphSfxCue } from '../../shared/sceneGraph';

/**
 * Decodes a data:audio/... URL via Web Audio API and computes normalized waveform peaks (0.08..1).
 * Falls back cleanly to a deterministic speech-like envelope if Web Audio decoding is unavailable.
 */
export async function decodeAudioDurationAndPeaks(
  audioDataUrl: string | undefined,
  barCount = 48
): Promise<{ durationSec: number | null; peaks: number[] }> {
  if (!audioDataUrl || !audioDataUrl.startsWith('data:audio/')) {
    return { durationSec: null, peaks: Array.from({ length: barCount }, () => 0.12) };
  }

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const res = await fetch(audioDataUrl);
      const arrayBuffer = await res.arrayBuffer();
      const ctx = new AudioCtx();
      try {
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
        const channel = audioBuffer.getChannelData(0);
        const blockSize = Math.max(1, Math.floor(channel.length / barCount));
        const peaks: number[] = [];
        for (let i = 0; i < barCount; i++) {
          const start = i * blockSize;
          const end = Math.min(channel.length, start + blockSize);
          let maxAbs = 0;
          for (let j = start; j < end; j++) {
            const v = Math.abs(channel[j]);
            if (v > maxAbs) maxAbs = v;
          }
          peaks.push(Math.max(0.08, Math.min(1, Number(maxAbs.toFixed(3)))));
        }
        const exactDur =
          Number.isFinite(audioBuffer.duration) && audioBuffer.duration > 0.2
            ? Number(audioBuffer.duration.toFixed(2))
            : null;
        return { durationSec: exactDur, peaks };
      } finally {
        void ctx.close().catch(() => {});
      }
    }
  } catch {
    // Fallback below
  }

  const seed = audioDataUrl.length;
  return {
    durationSec: null,
    peaks: Array.from({ length: barCount }, (_, i) => {
      const wave = Math.abs(Math.sin((i + 1) * 0.45 + (seed % 17))) * 0.72 + 0.16;
      return Number(Math.min(1, wave).toFixed(3));
    }),
  };
}

export async function computeAudioWaveformPeaks(
  audioDataUrl: string | undefined,
  barCount = 48
): Promise<number[]> {
  const { peaks } = await decodeAudioDurationAndPeaks(audioDataUrl, barCount);
  return peaks;
}

const editorialSfxCache = new Map<string, string>();

/**
 * Generates zero-cost editorial WAV sound effects for SceneGraph SFX cues & ambient pad.
 */
export function generateEditorialSfxDataUrl(
  type: SceneGraphSfxCue['type'] | 'impact_boom' | 'sparkle_rise'
): string {
  const cached = editorialSfxCache.get(type);
  if (cached) return cached;

  const sampleRate = 16000;
  const durationSec =
    type === 'warm_pad' ? 6.0 : type === 'forest_chime' || type === 'sparkle_rise' ? 0.85 : 0.48;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let lp = 0;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const p = i / numSamples;
    let sample = 0;

    if (type === 'soft_whoosh') {
      const noise = Math.sin(i * 12.9898) * 43758.5453;
      const white = (noise - Math.floor(noise)) * 2 - 1;
      const cutoff = 0.03 + 0.25 * Math.sin(Math.PI * p);
      lp = lp + cutoff * (white - lp);
      sample = lp * Math.sin(Math.PI * p) ** 1.5 * 0.65;
    } else if (type === 'forest_chime') {
      const env = Math.exp(-t * 4.5);
      sample =
        (Math.sin(2 * Math.PI * 659.25 * t) * 0.45 +
          Math.sin(2 * Math.PI * 987.77 * t) * 0.35 +
          Math.sin(2 * Math.PI * 1318.5 * t) * 0.2) *
        env;
    } else if (type === 'gentle_pop') {
      const freq = 220 + 440 * (1 - p) ** 2;
      sample = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 16) * 0.6;
    } else if (type === 'impact_boom') {
      const freq = 135 * Math.exp(-t * 5.2) + 40;
      sample = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 6) * 0.82;
    } else if (type === 'sparkle_rise') {
      const freq = 520 + p * 980;
      sample =
        (Math.sin(2 * Math.PI * freq * t) * 0.45 +
          Math.sin(2 * Math.PI * (freq * 1.5) * t) * 0.25) *
        Math.sin(Math.PI * p);
    } else if (type === 'warm_pad') {
      const fade =
        i < sampleRate * 0.2
          ? i / (sampleRate * 0.2)
          : i > numSamples - sampleRate * 0.2
            ? (numSamples - i) / (sampleRate * 0.2)
            : 1;
      const chords = [
        [174.61, 220.0, 261.63],
        [196.0, 246.94, 293.66],
      ];
      const c = chords[p < 0.5 ? 0 : 1];
      sample =
        (Math.sin(2 * Math.PI * c[0] * t) * 0.22 +
          Math.sin(2 * Math.PI * c[1] * t) * 0.18 +
          Math.sin(2 * Math.PI * c[2] * t) * 0.16) *
        fade;
    }

    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 22000), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const url = `data:audio/wav;base64,${btoa(binary)}`;
  editorialSfxCache.set(type, url);
  return url;
}

export type StoryBgmMood =
  | 'upbeat-cartoon'
  | 'emotional-story'
  | 'village-folk'
  | 'tech-pulse'
  | 'cinematic-epic';

const storyBgmCache = new Map<StoryBgmMood, string>();

export function generateStoryBgmDataUrl(mood: StoryBgmMood = 'upbeat-cartoon'): string {
  const cached = storyBgmCache.get(mood);
  if (cached) return cached;

  const sampleRate = 16000;
  const durationSec = 8.0;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  // 4-bar chord progressions (2 seconds per bar)
  const progressions: Record<StoryBgmMood, number[][]> = {
    'upbeat-cartoon': [
      [261.63, 329.63, 392.0, 523.25], // C major
      [196.0, 246.94, 293.66, 392.0],  // G major
      [220.0, 261.63, 329.63, 440.0],  // A minor
      [174.61, 220.0, 261.63, 349.23], // F major
    ],
    'emotional-story': [
      [220.0, 261.63, 329.63, 440.0],  // Am
      [174.61, 220.0, 261.63, 349.23], // F
      [261.63, 329.63, 392.0, 523.25], // C
      [196.0, 246.94, 293.66, 392.0],  // G
    ],
    'village-folk': [
      [293.66, 349.23, 440.0, 587.33], // D pentatonic warm
      [261.63, 329.63, 392.0, 523.25], // C
      [220.0, 293.66, 329.63, 440.0],  // A sus
      [293.66, 349.23, 440.0, 587.33], // D
    ],
    'tech-pulse': [
      [164.81, 246.94, 329.63, 493.88], // Em
      [130.81, 196.0, 261.63, 392.0],   // C
      [146.83, 220.0, 293.66, 440.0],   // D
      [164.81, 246.94, 329.63, 493.88], // Em
    ],
    'cinematic-epic': [
      [146.83, 220.0, 261.63, 349.23], // Dm
      [116.54, 174.61, 233.08, 349.23], // Bb
      [130.81, 196.0, 261.63, 392.0],  // C
      [146.83, 220.0, 277.18, 440.0],  // Dm -> A
    ],
  };

  const chords = progressions[mood] || progressions['upbeat-cartoon'];
  const stepDur = mood === 'tech-pulse' ? 0.25 : mood === 'upbeat-cartoon' ? 0.333 : 0.5;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const barIdx = Math.min(3, Math.floor(t / 2.0));
    const chord = chords[barIdx];

    // Smooth loop edge fade
    const fade =
      i < sampleRate * 0.15
        ? i / (sampleRate * 0.15)
        : i > numSamples - sampleRate * 0.15
        ? (numSamples - i) / (sampleRate * 0.15)
        : 1;

    // Warm pad / harmonic chord base
    const pad =
      Math.sin(2 * Math.PI * (chord[0] * 0.5) * t) * 0.24 +
      Math.sin(2 * Math.PI * chord[1] * t) * 0.14 +
      Math.sin(2 * Math.PI * chord[2] * t) * 0.11;

    // Gentle melody / arpeggio pluck
    const stepPos = (t % stepDur) / stepDur;
    const noteIdx = Math.floor(t / stepDur) % chord.length;
    const pluckEnv = Math.exp(-stepPos * (mood === 'emotional-story' ? 3.2 : 5.5));
    const melody = Math.sin(2 * Math.PI * chord[noteIdx] * t) * 0.2 * pluckEnv;

    // Subtle rhythmic pulse for upbeat/tech/epic
    const beatPos = (t % 0.5) / 0.5;
    const pulse =
      mood === 'tech-pulse' || mood === 'upbeat-cartoon' || mood === 'cinematic-epic'
        ? Math.sin(2 * Math.PI * (chord[0] * 0.5) * t) * Math.exp(-beatPos * 8) * 0.18
        : 0;

    const sample = Math.max(-1, Math.min(1, (pad + melody + pulse) * fade));
    view.setInt16(44 + i * 2, Math.round(sample * 27500), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const url = `data:audio/wav;base64,${btoa(binary)}`;
  storyBgmCache.set(mood, url);
  return url;
}
