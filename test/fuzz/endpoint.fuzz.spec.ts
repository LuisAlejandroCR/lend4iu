// endpoint.fuzz.spec.ts: the box end-of-speech detector under arbitrary PCM — it never throws, decides at most
// once, never ends a turn it did not hear speech in, stops a quiet turn exactly at 4 s, and ignores DC offset.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createEndpointer, IGNORE_START_MS, MIN_SPEECH_RMS, NO_SPEECH_MS, rmsOf } from '../../src/device/endpoint.js';

const CHUNK = 1600;

function sine(rms: number): Uint8Array {
  const out = new Uint8Array(CHUNK * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < CHUNK; i += 1) view.setInt16(i * 2, Math.round(rms * Math.SQRT2 * Math.sin((2 * Math.PI * 220 * i) / 16000)), true);
  return out;
}

const rawChunk = fc.uint8Array({ minLength: 0, maxLength: CHUNK * 2 + 1 });
const levelChunk = fc.integer({ min: 0, max: 8000 }).map(sine);
const chunks = fc.array(fc.oneof(rawChunk, levelChunk), { maxLength: 160 });

describe('endpointer fuzz', () => {
  it('never throws, decides at most once, and only ends a turn after hearing speech', () => {
    fc.assert(
      fc.property(chunks, (input) => {
        const e = createEndpointer();
        let decisions = 0;
        for (const c of input) {
          const d = e.push(c);
          if (d === null) continue;
          decisions += 1;
          if (d === 'end_of_speech') expect(e.heardSpeech).toBe(true);
          if (d === 'no_speech') {
            expect(e.heardSpeech).toBe(false);
            expect(e.elapsedMs).toBeGreaterThanOrEqual(NO_SPEECH_MS);
          }
        }
        expect(decisions).toBeLessThanOrEqual(1);
      }),
      { numRuns: 400 },
    );
  });

  it('a turn that stays under the speech floor is never heard and stops exactly at 4 s', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: MIN_SPEECH_RMS - 50 }), { minLength: 45, maxLength: 80 }), (levels) => {
        const e = createEndpointer();
        let at: number | null = null;
        levels.forEach((level, i) => {
          const d = e.push(sine(level));
          if (d !== null) {
            expect(d).toBe('no_speech');
            at ??= (i + 1) * 100;
          }
        });
        expect(e.heardSpeech).toBe(false);
        expect(at).toBe(NO_SPEECH_MS);
      }),
      { numRuns: 300 },
    );
  });

  it('nothing in the first second counts as speech, however loud', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 30000 }), { minLength: IGNORE_START_MS / 100, maxLength: IGNORE_START_MS / 100 }), (levels) => {
        const e = createEndpointer();
        for (const level of levels) expect(e.push(sine(level))).toBeNull();
        expect(e.heardSpeech).toBe(false);
      }),
      { numRuns: 300 },
    );
  });

  it('rms is finite, non-negative and blind to a DC offset', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -8000, max: 8000 }), { minLength: 1, maxLength: 400 }), fc.integer({ min: -8000, max: 8000 }), (samples, dc) => {
        const pack = (shift: number) => {
          const out = new Uint8Array(samples.length * 2);
          const view = new DataView(out.buffer);
          samples.forEach((s, i) => view.setInt16(i * 2, s + shift, true));
          return out;
        };
        const base = rmsOf(pack(0));
        expect(Number.isFinite(base)).toBe(true);
        expect(base).toBeGreaterThanOrEqual(0);
        expect(Math.abs(rmsOf(pack(dc)) - base)).toBeLessThan(0.5 + base * 1e-6);
      }),
      { numRuns: 300 },
    );
  });
});
