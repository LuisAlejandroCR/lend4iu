// endpoint.ts: web-side end-of-speech detector for the box mic (no firmware or protocol change).
// Feeds on the 16 kHz s16le chunks as they stream in and says when to stop: no speech after ~4 s,
// or ~1.5 s of silence after speech. Time is counted in audio samples, so it is deterministic in tests.

import { BYTES_PER_SAMPLE, SAMPLE_RATE } from './audio.js';

export const NO_SPEECH_MS = 4_000;
export const TRAILING_SILENCE_MS = 1_500;
/**
 * Absolute RMS floor for speech (int16 scale); a noisier room raises it through the learned floor.
 * Measured on the real box after the mic firmware change (ddcef7d: >> 12, 200 Hz high-pass, soft limiter, no
 * display pushes while listening), 2026-11-23: silence 51-80 in the first second and 74-495 after; soft voice
 * peaks 1358-1726 at 10 cm and 1717-2093 at 30 cm with 55-600 between syllables; loud voice 2481, no clipping.
 */
export const MIN_SPEECH_RMS = 700;
/**
 * One chunk this loud is speech on its own: the softest real peak measured is 1358 (10 cm), while silence stays
 * under 500 now that the display no longer draws during a capture. Once speech is heard, any chunk above the
 * speech floor keeps the turn open, so a soft speaker is never cut mid-phrase.
 */
export const PEAK_SPEECH_RMS = 1_200;
/** Speech floor = learned noise x this; 2.0 keeps the floor under the softest peaks even when the room reads ~495. */
const NOISE_FACTOR = 2.0;
/** A single-chunk peak must also clear the speech floor by this much. */
const PEAK_FACTOR = 1.6;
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
      const peak = rms >= Math.max(PEAK_SPEECH_RMS, keep * PEAK_FACTOR);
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
