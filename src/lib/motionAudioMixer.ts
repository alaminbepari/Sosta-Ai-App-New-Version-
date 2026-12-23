import type { ClaudeMotionBgmMood, ClaudeMotionSfxCue } from '../../shared/claudeMotionArtifact';

export interface MotionSfxEvent {
  timeSec: number;
  cue: ClaudeMotionSfxCue;
}

/**
 * Synthesizes crisp procedural sound effects (whoosh, pop, impact, chime, riser, click)
 * onto any Web Audio BaseAudioContext (live AudioContext or OfflineAudioContext).
 */
export function scheduleMotionSfxCue(
  ctx: BaseAudioContext,
  destination: AudioNode,
  cue: ClaudeMotionSfxCue,
  startTime: number,
  volume = 0.45
): void {
  if (!cue || cue === 'none') return;
  const t = Math.max(0, startTime);

  if (cue === 'whoosh') {
    const dur = 0.28;
    const bufferSize = Math.floor(ctx.sampleRate * dur);
    const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(320, t);
    filter.frequency.exponentialRampToValueAtTime(2200, t + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(420, t + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(volume * 0.7, t + dur * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

    src.connect(filter).connect(gain).connect(destination);
    src.start(t);
    src.stop(t + dur);
    return;
  }

  if (cue === 'pop') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540, t);
    osc.frequency.exponentialRampToValueAtTime(125, t + 0.085);
    gain.gain.setValueAtTime(volume * 0.75, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(gain).connect(destination);
    osc.start(t);
    osc.stop(t + 0.095);
    return;
  }

  if (cue === 'impact') {
    // Sub-bass punch + crisp transient click
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, t);
    sub.frequency.exponentialRampToValueAtTime(34, t + 0.34);
    subGain.gain.setValueAtTime(volume * 0.95, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    sub.connect(subGain).connect(destination);
    sub.start(t);
    sub.stop(t + 0.38);

    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(240, t);
    punch.frequency.exponentialRampToValueAtTime(65, t + 0.08);
    punchGain.gain.setValueAtTime(volume * 0.5, t);
    punchGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    punch.connect(punchGain).connect(destination);
    punch.start(t);
    punch.stop(t + 0.1);
    return;
  }

  if (cue === 'chime') {
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t + idx * 0.035);
      gain.gain.setValueAtTime(0.001, t + idx * 0.035);
      gain.gain.linearRampToValueAtTime(volume * 0.32, t + idx * 0.035 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.035 + 0.45);
      osc.connect(gain).connect(destination);
      osc.start(t + idx * 0.035);
      osc.stop(t + idx * 0.035 + 0.48);
    });
    return;
  }

  if (cue === 'riser') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, t);
    osc.frequency.exponentialRampToValueAtTime(760, t + 0.42);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, t);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(volume * 0.28, t + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    osc.connect(filter).connect(gain).connect(destination);
    osc.start(t);
    osc.stop(t + 0.46);
    return;
  }

  // 'click'
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(1750, t);
  osc.frequency.exponentialRampToValueAtTime(680, t + 0.03);
  gain.gain.setValueAtTime(volume * 0.5, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
  osc.connect(gain).connect(destination);
  osc.start(t);
  osc.stop(t + 0.04);
}

const MOOD_PROGRESSION: Record<ClaudeMotionBgmMood, number[][]> = {
  'upbeat-cartoon': [
    [261.63, 329.63, 392.0],
    [293.66, 369.99, 440.0],
    [329.63, 415.3, 493.88],
    [261.63, 329.63, 392.0],
  ],
  'emotional-story': [
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
    [196.0, 246.94, 293.66],
    [220.0, 261.63, 329.63],
  ],
  'village-folk': [
    [246.94, 293.66, 369.99],
    [220.0, 277.18, 329.63],
    [196.0, 246.94, 293.66],
    [246.94, 293.66, 369.99],
  ],
  'tech-pulse': [
    [196.0, 246.94, 293.66],
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
    [196.0, 246.94, 293.66],
  ],
  'cinematic-epic': [
    [146.83, 220.0, 293.66],
    [130.81, 196.0, 261.63],
    [116.54, 174.61, 233.08],
    [146.83, 220.0, 293.66],
  ],
};

function scheduleAmbientBgm(
  ctx: OfflineAudioContext,
  destination: AudioNode,
  mood: ClaudeMotionBgmMood,
  durationSec: number
): void {
  const chords = MOOD_PROGRESSION[mood] || MOOD_PROGRESSION['tech-pulse'];
  const masterFilter = ctx.createBiquadFilter();
  masterFilter.type = 'lowpass';
  masterFilter.frequency.value = mood === 'tech-pulse' ? 1100 : 880;
  masterFilter.connect(destination);

  const chordDur = 2.4;
  for (let t = 0; t < durationSec; t += chordDur) {
    const chord = chords[Math.floor(t / chordDur) % chords.length];
    const end = Math.min(durationSec, t + chordDur + 0.35);

    // Warm 3-note pad chord
    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 && mood === 'cinematic-epic' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(idx === 0 ? 0.045 : 0.028, t + 0.38);
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      osc.connect(gain).connect(masterFilter);
      osc.start(t);
      osc.stop(end);
    });

    // Subtle rhythmic sub-pulse every 0.6s for energy
    for (let pt = t; pt < Math.min(durationSec, t + chordDur); pt += 0.6) {
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(chord[0] * 0.5, pt);
      subGain.gain.setValueAtTime(0.001, pt);
      subGain.gain.linearRampToValueAtTime(mood === 'emotional-story' ? 0.02 : 0.042, pt + 0.03);
      subGain.gain.exponentialRampToValueAtTime(0.001, Math.min(durationSec, pt + 0.42));
      sub.connect(subGain).connect(masterFilter);
      sub.start(pt);
      sub.stop(Math.min(durationSec, pt + 0.45));
    }
  }
}

function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const arrayBuf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuf);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuf], { type: 'audio/wav' });
}

/**
 * Mixes Voiceover + Auto-Ducked Ambient BGM + Frame-Synced SFX into a single WAV Blob URL
 * for seamless playback and MP4/WebM export.
 */
export async function mixMotionAudioTracksToWavUrl(params: {
  durationSec: number;
  voiceoverAudioUrl?: string | null;
  bgmMood: ClaudeMotionBgmMood;
  sfxEvents: MotionSfxEvent[];
}): Promise<{ audioUrl: string; revoke: () => void }> {
  const sampleRate = 44100;
  const safeDuration = Math.max(2, params.durationSec);
  const ctx = new OfflineAudioContext(2, Math.ceil(safeDuration * sampleRate), sampleRate);

  let decodedVoice: AudioBuffer | null = null;
  if (params.voiceoverAudioUrl) {
    try {
      const resp = await fetch(params.voiceoverAudioUrl);
      const arr = await resp.arrayBuffer();
      decodedVoice = await ctx.decodeAudioData(arr);
    } catch {
      decodedVoice = null;
    }
  }

  const bgmGain = ctx.createGain();
  if (decodedVoice) {
    // Dynamic envelope-aware BGM auto-ducking based on voiceover RMS energy
    const windowSec = 0.25;
    const voiceData = decodedVoice.getChannelData(0);
    const samplesPerWin = Math.max(1, Math.floor(decodedVoice.sampleRate * windowSec));
    const totalWins = Math.ceil(decodedVoice.length / samplesPerWin);
    bgmGain.gain.setValueAtTime(0.42, 0);
    for (let w = 0; w < totalWins; w++) {
      const startSample = w * samplesPerWin;
      const endSample = Math.min(voiceData.length, startSample + samplesPerWin);
      let sumSq = 0;
      for (let i = startSample; i < endSample; i++) {
        sumSq += voiceData[i] * voiceData[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, endSample - startSample));
      const targetGain = rms > 0.018 ? 0.15 : 0.45;
      const t = Math.min(safeDuration, w * windowSec);
      bgmGain.gain.linearRampToValueAtTime(targetGain, t + 0.08);
    }
    const voiceEndSec = Math.min(safeDuration, decodedVoice.duration);
    if (voiceEndSec < safeDuration - 0.2) {
      bgmGain.gain.linearRampToValueAtTime(0.55, Math.min(safeDuration, voiceEndSec + 0.35));
    }
  } else {
    bgmGain.gain.value = 0.65;
  }
  bgmGain.connect(ctx.destination);
  scheduleAmbientBgm(ctx, bgmGain, params.bgmMood, safeDuration);

  for (const ev of params.sfxEvents) {
    if (ev.timeSec >= 0 && ev.timeSec < safeDuration) {
      scheduleMotionSfxCue(ctx, ctx.destination, ev.cue, ev.timeSec, 0.42);
    }
  }

  if (decodedVoice) {
    const voiceSrc = ctx.createBufferSource();
    voiceSrc.buffer = decodedVoice;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, 0);
    compressor.knee.setValueAtTime(12, 0);
    compressor.ratio.setValueAtTime(3, 0);
    compressor.attack.setValueAtTime(0.005, 0);
    compressor.release.setValueAtTime(0.15, 0);

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 1.08;
    voiceSrc.connect(compressor).connect(voiceGain).connect(ctx.destination);
    voiceSrc.start(0);
  }

  const rendered = await ctx.startRendering();
  const wavBlob = encodeAudioBufferToWavBlob(rendered);
  const audioUrl = URL.createObjectURL(wavBlob);
  return {
    audioUrl,
    revoke: () => URL.revokeObjectURL(audioUrl),
  };
}
