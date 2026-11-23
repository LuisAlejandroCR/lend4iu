// endpoint.ts: web-side end-of-speech detector for the box mic (no firmware or protocol change).
// Feeds on the 16 kHz s16le chunks as they stream in and says when to stop: no speech after ~4 s,
// or ~1.5 s of silence after speech. Time is counted in audio samples, so it is deterministic in tests.

import { BYTES_PER_SAMPLE, SAMPLE_RATE } from './audio.js';

export const NO_SPEECH_MS = 4_000;
export const TRAILING_SILENCE_MS = 1_500;
/** Speech must last this long to count, so a button click or a bump does not open the turn. */
export const MIN_SPEECH_MS = 200;
/**
 * Absolute RMS floor for speech (int16 scale); the learned noise floor can only raise it. With the firmware's
 * INMP441 >> 14 (4x gain), mic self-noise is ~6, a quiet room ~20, a busy shop ~130, close speech ~150-1500.
 * Calibrate on hardware if the box stops too early or too late.
 */
export const MIN_SPEECH_RMS = 120;
const NOISE_FACTOR = 2.5;
/** The first chunks always teach the noise floor (the user rarely speaks in the first 200 ms) ... */
const LEARN_MS = 200;
/** ... but never above this, so a user who speaks at once is still heard. */
const MAX_LEARNED_FLOOR = 300;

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
  let voicedMs = 0;
  let silenceMs = 0;
  let heard = false;
  let decided = false;
  let floor: number | null = null;

  return {
    get heardSpeech() {
      return heard;
    },
    get elapsedMs() {
      return elapsedMs;
    },
    reset() {
      elapsedMs = 0;
      voicedMs = 0;
      silenceMs = 0;
      heard = false;
      decided = false;
      floor = null;
    },
    push(pcm) {
      if (decided) return null;
      const ms = (Math.floor(pcm.length / BYTES_PER_SAMPLE) * 1000) / SAMPLE_RATE;
      if (ms === 0) return null;
      const rms = rmsOf(pcm);
      const learning = elapsedMs < LEARN_MS;
      const voiced = !learning && rms > Math.max(MIN_SPEECH_RMS, (floor ?? 0) * NOISE_FACTOR);
      // The floor learns the room from the first chunks and then from quiet chunks only, never from the voice.
      if (learning) {
        const seen = Math.min(rms, MAX_LEARNED_FLOOR);
        floor = floor === null ? seen : Math.min(floor, seen);
      } else if (!voiced) {
        floor = floor === null ? rms : floor * 0.8 + rms * 0.2;
      }
      elapsedMs += ms;
      if (voiced) {
        voicedMs += ms;
        silenceMs = 0;
        if (voicedMs >= MIN_SPEECH_MS) heard = true;
      } else {
        silenceMs += ms;
        if (!heard) voicedMs = 0;
      }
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
