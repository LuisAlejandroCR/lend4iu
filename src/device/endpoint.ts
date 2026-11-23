// endpoint.ts: web-side end-of-speech detector for the box mic (no firmware or protocol change).
// Feeds on the 16 kHz s16le chunks as they stream in and says when to stop: no speech after ~4 s,
// or ~1.5 s of silence after speech. Time is counted in audio samples, so it is deterministic in tests.

import { BYTES_PER_SAMPLE, SAMPLE_RATE } from './audio.js';

export const NO_SPEECH_MS = 4_000;
export const TRAILING_SILENCE_MS = 1_500;
/**
 * Absolute RMS floor for speech (int16 scale); a noisier room raises it through the learned floor.
 * Measured on the real box (INMP441 >> 14), 2026-11-23: silence 200-430, speech peaks 2400-4200 with
 * 200-600 between syllables, and the first ~1 s after the mic opens 500-2450 (start beep and its echo).
 */
export const MIN_SPEECH_RMS = 1_000;
/**
 * One chunk this loud is speech on its own: soft or distant speech peaks at ~2000-2200, while the box's periodic
 * noise (likely its display animation) stays at 850-1450. Once speech is heard, any chunk above MIN_SPEECH_RMS
 * keeps the turn open, so a soft speaker is never cut mid-phrase.
 */
export const PEAK_SPEECH_RMS = 1_800;
const NOISE_FACTOR = 2.5;
/** The first second is never speech (start beep and echo); it only teaches the noise floor ... */
export const IGNORE_START_MS = 1_000;
/** ... capped, so a user who speaks at once is still heard. */
const MAX_LEARNED_FLOOR = 600;
/** Speech starts when this many of the last ONSET_WINDOW chunks are loud: syllables come with short dips. */
const ONSET_VOICED = 3;
const ONSET_WINDOW = 5;

export type EndpointDecision = 'no_speech' | 'end_of_speech';

export interface Endpointer {
  /** Returns a decision once (the first time a stop is due); null otherwise. */
  push(pcm: Uint8Array): EndpointDecision | null;
  reset(): void;
  readonly heardSpeech: boolean;
  /** Audio received since the last reset, in ms. */
  readonly elapsedMs: number;
}

/** Root mean square of little-endian int16 samples around their mean (the mic's DC offset is not sound); 0 if empty. */
export function rmsOf(pcm: Uint8Array): number {
  const n = Math.floor(pcm.length / BYTES_PER_SAMPLE);
  if (n === 0) return 0;
  const view = new DataView(pcm.buffer, pcm.byteOffset, n * BYTES_PER_SAMPLE);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const s = view.getInt16(i * BYTES_PER_SAMPLE, true);
    sum += s;
    sumSq += s * s;
  }
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sumSq / n - mean * mean));
}

export function createEndpointer(opts: { noSpeechMs?: number; trailingSilenceMs?: number } = {}): Endpointer {
  const noSpeechMs = opts.noSpeechMs ?? NO_SPEECH_MS;
  const trailingMs = opts.trailingSilenceMs ?? TRAILING_SILENCE_MS;
  let elapsedMs = 0;
  let silenceMs = 0;
  let heard = false;
  let decided = false;
  let floor: number | null = null;
  let recent: boolean[] = [];

  return {
    get heardSpeech() {
      return heard;
    },
    get elapsedMs() {
      return elapsedMs;
    },
    reset() {
      elapsedMs = 0;
      silenceMs = 0;
      heard = false;
      decided = false;
      floor = null;
      recent = [];
    },
    push(pcm) {
      if (decided) return null;
      const ms = (Math.floor(pcm.length / BYTES_PER_SAMPLE) * 1000) / SAMPLE_RATE;
      if (ms === 0) return null;
      const rms = rmsOf(pcm);
      const starting = elapsedMs < IGNORE_START_MS;
      elapsedMs += ms;
      if (starting) {
        // The quietest start chunk is the room; the beep and its echo are louder and never raise the floor.
        const seen = Math.min(rms, MAX_LEARNED_FLOOR);
        floor = floor === null ? seen : Math.min(floor, seen);
        if (elapsedMs >= noSpeechMs) {
          decided = true;
          return 'no_speech';
        }
        return null;
      }
      const keep = Math.max(MIN_SPEECH_RMS, (floor ?? 0) * NOISE_FACTOR);
      const loud = rms > keep;
      const peak = rms >= Math.max(PEAK_SPEECH_RMS, keep * 1.8);
      if (!loud) floor = floor === null ? rms : floor * 0.9 + Math.min(rms, MIN_SPEECH_RMS) * 0.1;
      recent.push(loud);
      if (recent.length > ONSET_WINDOW) recent.shift();
      if (!heard && (peak || recent.filter(Boolean).length >= ONSET_VOICED)) heard = true;
      silenceMs = loud ? 0 : silenceMs + ms;
      if (!heard && elapsedMs >= noSpeechMs) {
        decided = true;
        return 'no_speech';
      }
      if (heard && silenceMs >= trailingMs) {
        decided = true;
        return 'end_of_speech';
      }
      return null;
    },
  };
}
