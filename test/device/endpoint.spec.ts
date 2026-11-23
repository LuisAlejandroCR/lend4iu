// endpoint.spec.ts: web-side end-of-speech on synthetic 16 kHz PCM — silence stops at ~4 s, speech then
// ~1.5 s of silence stops, a click does not count as speech, and room noise raises the threshold.

import { describe, expect, it } from 'vitest';
import { createEndpointer, rmsOf } from '../../src/device/endpoint.js';

const CHUNK = 1600; // 100 ms at 16 kHz, like the firmware

/** One 100 ms chunk: a sine of the given amplitude (0 = digital silence) plus optional fixed noise. */
function chunk(amplitude: number, noise = 0): Uint8Array {
  const out = new Uint8Array(CHUNK * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < CHUNK; i += 1) {
    const s = amplitude * Math.sin((2 * Math.PI * 220 * i) / 16000) + (i % 2 === 0 ? noise : -noise);
    view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(s))), true);
  }
  return out;
}

function feed(e: ReturnType<typeof createEndpointer>, chunks: Uint8Array[]): { at: number; decision: string } | null {
  for (let i = 0; i < chunks.length; i += 1) {
    const d = e.push(chunks[i]!);
    if (d) return { at: (i + 1) * 100, decision: d };
  }
  return null;
}

const repeat = (n: number, c: Uint8Array) => Array.from({ length: n }, () => c);

describe('endpointer', () => {
  it('rms of a full-scale-ish sine is amplitude / sqrt(2)', () => {
    expect(rmsOf(chunk(10000))).toBeGreaterThan(7000);
    expect(rmsOf(chunk(10000))).toBeLessThan(7150);
    expect(rmsOf(new Uint8Array(0))).toBe(0);
  });

  it('no speech: stops after 4 s, once', () => {
    const e = createEndpointer();
    expect(feed(e, repeat(60, chunk(0)))).toEqual({ at: 4000, decision: 'no_speech' });
    expect(e.push(chunk(0))).toBeNull();
    expect(e.heardSpeech).toBe(false);
  });

  it('speech then 1.5 s of silence: stops at end of speech', () => {
    const e = createEndpointer();
    const r = feed(e, [...repeat(5, chunk(0)), ...repeat(20, chunk(6000)), ...repeat(30, chunk(0))]);
    expect(r).toEqual({ at: 4000, decision: 'end_of_speech' });
    expect(e.heardSpeech).toBe(true);
  });

  it('long speech never hits the 4 s no-speech stop', () => {
    const e = createEndpointer();
    expect(feed(e, repeat(80, chunk(6000)))).toBeNull();
  });

  it('a short pause inside speech does not end the turn', () => {
    const e = createEndpointer();
    expect(feed(e, [...repeat(10, chunk(6000)), ...repeat(10, chunk(0)), ...repeat(10, chunk(6000))])).toBeNull();
  });

  it('a 100 ms click is not speech', () => {
    const e = createEndpointer();
    expect(feed(e, [chunk(20000), ...repeat(45, chunk(0))])).toEqual({ at: 4000, decision: 'no_speech' });
  });

  it('steady shop noise above the absolute floor is learned and not taken as speech', () => {
    const e = createEndpointer();
    expect(feed(e, repeat(45, chunk(0, 200)))).toEqual({ at: 4000, decision: 'no_speech' });
  });

  it('speech over shop noise is still heard and ends the turn', () => {
    const e = createEndpointer();
    const r = feed(e, [...repeat(3, chunk(0, 200)), ...repeat(15, chunk(1500, 200)), ...repeat(20, chunk(0, 200))]);
    expect(r).toEqual({ at: 3300, decision: 'end_of_speech' });
  });

  it('quiet close speech (rms ~200) in a quiet room is heard', () => {
    const e = createEndpointer();
    expect(feed(e, [...repeat(3, chunk(0, 10)), ...repeat(15, chunk(280, 10)), ...repeat(20, chunk(0, 10))])?.decision).toBe('end_of_speech');
  });

  it('a user who speaks at once is still heard (learned floor is capped)', () => {
    const e = createEndpointer();
    expect(feed(e, [...repeat(15, chunk(3000)), ...repeat(20, chunk(0))])?.decision).toBe('end_of_speech');
  });

  it('a DC offset alone is silence', () => {
    const e = createEndpointer();
    const dc = new Uint8Array(3200);
    const v = new DataView(dc.buffer);
    for (let i = 0; i < 1600; i += 1) v.setInt16(i * 2, 2000, true);
    expect(rmsOf(dc)).toBe(0);
    expect(feed(e, repeat(45, dc))?.decision).toBe('no_speech');
  });

  it('reset starts a new turn', () => {
    const e = createEndpointer();
    feed(e, repeat(40, chunk(0)));
    e.reset();
    expect(feed(e, repeat(39, chunk(0)))).toBeNull();
  });
});
