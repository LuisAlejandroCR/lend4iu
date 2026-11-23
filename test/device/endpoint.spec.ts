// endpoint.spec.ts: web-side end-of-speech on synthetic 16 kHz PCM, with RMS traces from the real box (2026-11-23):
// silent turns stop as no-speech at 4 s, soft and normal speech is heard and never cut mid-phrase.

import { describe, expect, it } from 'vitest';
import { createEndpointer, rmsOf } from '../../src/device/endpoint.js';

const CHUNK = 1600; // 100 ms at 16 kHz, like the firmware

/** One 100 ms chunk whose RMS is about `rms` (a 220 Hz sine), plus an optional DC offset. */
function chunk(rms: number, dc = 0): Uint8Array {
  const out = new Uint8Array(CHUNK * 2);
  const view = new DataView(out.buffer);
  const amp = rms * Math.SQRT2;
  for (let i = 0; i < CHUNK; i += 1) {
    const s = amp * Math.sin((2 * Math.PI * 220 * i) / 16000) + dc;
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
const trace = (values: number[]) => values.map((v) => chunk(v));

/** Real box, user said «Fíele 12.000 a Rosa» and pressed to stop. */
const SPOKEN_TURN = [5333, 4297, 292, 235, 215, 669, 1073, 3768, 3756, 553, 2895, 639, 298, 2856, 3133, 480, 440, 4182, 474, 448, 4223, 1471, 3489, 3485, 259, 227, 880, 2497, 3500, 1199, 3442, 3961, 3511, 3636, 431, 2407, 219, 324];

/**
 * Quiet-display firmware (ddcef7d: >> 12, 200 Hz high-pass, no display pushes while listening), 2026-11-23.
 * Built inside the measured per-chunk ranges (raw arrays were not kept): silence 51-80 for the first second,
 * then 74-495; soft voice peaks 1726/1464/1358 at 10 cm with 55-70 between, 2093/1907/1717 at 30 cm with 140-600.
 */
const QUIET_SILENT = [80, 62, 55, 71, 51, 66, 74, 58, 60, 70, 120, 210, 95, 330, 180, 495, 140, 260, 74, 310, 220, 150, 400, 190, 88, 275, 130, 350, 210, 160, 240, 98, 180, 300, 140, 260, 110, 200, 170, 90];
const SOFT_10CM = [70, 62, 55, 66, 58, 60, 70, 55, 64, 61, 820, 1726, 1100, 65, 70, 940, 1464, 760, 62, 1358, 1010, 58, 55, 880, 1200, 66];
const SOFT_30CM = [80, 70, 75, 66, 72, 78, 70, 68, 74, 71, 760, 2093, 1300, 420, 600, 1907, 980, 140, 520, 1717, 1150, 380, 610, 1250, 300];
/** Real box, day 2: «12.000» said softly; it used to be cut at 4 s as no-speech while the user was still talking. */
const SOFT_TURN = [2218, 2298, 1487, 1248, 388, 1225, 375, 952, 779, 892, 1350, 957, 2049, 531, 538, 653, 1263, 648, 975, 548, 385, 1451, 874, 549, 551, 424, 1217, 348, 322, 316, 418, 507, 935, 392, 267, 2200];
/** Real box, day 2: «Rosa abonó 9000», stopped by hand. */
const PAYMENT_TURN = [1863, 1051, 2872, 1950, 1198, 3580, 2242, 2296, 1069, 1759, 1209, 482, 883, 732, 634, 2509, 610, 2424, 480, 353, 2480, 1750, 522, 538, 583, 998, 2089, 2608, 1198, 2475, 1195, 324, 351, 860, 292, 1857, 901, 309, 313, 675, 368, 1204, 457, 390, 596, 549, 5226, 849, 3527];

/** Operator validation on the quiet firmware, 2026-11-23: one silent turn and three phrases that were saved. */
const VALIDATION_SILENT = [158, 172, 195, 179, 178, 145, 191, 206, 192, 277, 352, 283, 236, 190, 185, 184, 180, 185, 183, 164, 158, 147, 168, 161, 159, 190, 182, 185, 174, 166, 182, 187, 203, 172];
const VALIDATION_PHRASES: ReadonlyArray<readonly [string, number[]]> = [
  ['«Fíale a Rosa 12,000»', [235, 217, 167, 497, 1107, 2818, 1828, 2503, 1783, 329, 990, 800, 1964, 876, 987, 434, 202, 150, 618, 1210, 353, 976, 998, 428, 232, 264, 253, 280, 210, 210, 224, 246, 465, 159, 138, 130, 120, 118]],
  ['«Fíele a Carlos 7000»', [115, 2971, 772, 1279, 1035, 1298, 863, 799, 576, 628, 2997, 1168, 1331, 500, 203, 133, 185, 1527, 769, 638, 1222, 1009, 195, 149, 134, 461, 327, 130, 181, 1424, 140, 126, 139, 295, 136, 300, 129, 112, 123, 137, 137, 134, 143, 137, 125]],
  ['«Fíele a Marta 2,000»', [264, 185, 577, 1397, 1176, 1124, 1008, 315, 767, 1110, 1095, 974, 520, 417, 1081, 283, 381, 124, 147, 761, 1075, 682, 1033, 642, 263, 137, 142, 117, 137, 161, 137, 117, 222, 128, 109, 111, 123, 137]],
];

describe('operator validation traces (quiet firmware)', () => {
  it('the silent turn stops as no-speech at 4 s', () => {
    expect(feed(createEndpointer(), [...trace(VALIDATION_SILENT), ...repeat(10, chunk(170))])).toEqual({ at: 4000, decision: 'no_speech' });
  });

  it.each(VALIDATION_PHRASES)('%s ends exactly where the real box ended it, after the whole phrase', (_name, values) => {
    expect(feed(createEndpointer(), trace(values))).toEqual({ at: values.length * 100, decision: 'end_of_speech' });
  });
});

describe('endpointer', () => {
  it('quiet-firmware silent turn (room up to ~495): no speech at 4 s, never transcribed', () => {
    const e = createEndpointer();
    expect(feed(e, [...trace(QUIET_SILENT), ...repeat(20, chunk(300))])).toEqual({ at: 4000, decision: 'no_speech' });
    expect(e.heardSpeech).toBe(false);
  });

  it('soft voice at 10 cm (peaks 1358-1726) is heard, then 1.5 s of quiet ends the turn', () => {
    const e = createEndpointer();
    expect(feed(e, trace(SOFT_10CM))).toBeNull();
    expect(e.heardSpeech).toBe(true);
    // The trace ends with 100 ms of quiet, so 1.4 s more completes the 1.5 s.
    expect(feed(e, repeat(20, chunk(65)))).toEqual({ at: 1400, decision: 'end_of_speech' });
  });

  it('soft voice at 30 cm with room noise up to 600 between words is heard and not cut mid-phrase', () => {
    const e = createEndpointer();
    expect(feed(e, trace(SOFT_30CM))).toBeNull();
    expect(e.heardSpeech).toBe(true);
    // The trace ends with 100 ms of quiet, so 1.4 s more completes the 1.5 s.
    expect(feed(e, repeat(20, chunk(400)))).toEqual({ at: 1400, decision: 'end_of_speech' });
  });

  it('real soft speech is heard and never cut mid-phrase', () => {
    const e = createEndpointer();
    expect(feed(e, trace(SOFT_TURN))).toBeNull();
    expect(e.heardSpeech).toBe(true);
  });

  it('real payment phrase runs to the manual stop without an early cut', () => {
    const e = createEndpointer();
    expect(feed(e, trace(PAYMENT_TURN))).toBeNull();
    expect(e.heardSpeech).toBe(true);
  });

  it('rms of a sine and of a pure DC offset', () => {
    expect(rmsOf(chunk(3000))).toBeGreaterThan(2950);
    expect(rmsOf(chunk(3000))).toBeLessThan(3050);
    expect(rmsOf(chunk(0, 2000))).toBe(0);
    expect(rmsOf(new Uint8Array(0))).toBe(0);
  });

  it('real spoken turn: speech is heard, and 1.5 s of room noise after it ends the turn', () => {
    const e = createEndpointer();
    expect(feed(e, trace(SPOKEN_TURN))).toBeNull();
    expect(e.heardSpeech).toBe(true);
    const r = feed(e, repeat(20, chunk(300)));
    // The trace already ends with 200 ms of quiet, so 1.3 s more completes the 1.5 s.
    expect(r).toEqual({ at: 1300, decision: 'end_of_speech' });
  });

  it('digital silence: stops after 4 s, once', () => {
    const e = createEndpointer();
    expect(feed(e, repeat(60, chunk(0)))).toEqual({ at: 4000, decision: 'no_speech' });
    expect(e.push(chunk(0))).toBeNull();
  });

  it('speech then 1.5 s of silence ends the turn', () => {
    const e = createEndpointer();
    expect(feed(e, [...repeat(10, chunk(300)), ...repeat(20, chunk(3000)), ...repeat(30, chunk(300))])).toEqual({ at: 4500, decision: 'end_of_speech' });
  });

  it('long speech never hits the 4 s no-speech stop', () => {
    const e = createEndpointer();
    expect(feed(e, [...repeat(10, chunk(300)), ...repeat(70, chunk(3000))])).toBeNull();
  });

  it('a 1 s pause inside speech does not end the turn', () => {
    const e = createEndpointer();
    expect(feed(e, [...repeat(10, chunk(300)), ...repeat(10, chunk(3000)), ...repeat(10, chunk(300)), ...repeat(10, chunk(3000))])).toBeNull();
  });

  it('a single loud chunk (a bump) opens the turn on purpose, and 1.5 s of quiet then ends it', () => {
    // Trade-off: one peak cannot be told from a soft speaker's syllable, and cutting a speaker is the worse error.
    const e = createEndpointer();
    expect(feed(e, [...repeat(15, chunk(300)), chunk(4000), ...repeat(30, chunk(300))])).toEqual({ at: 3100, decision: 'end_of_speech' });
  });

  it('room noise that wanders up to ~500 (quiet firmware) never opens the turn', () => {
    const e = createEndpointer();
    const noise = Array.from({ length: 40 }, (_, i) => chunk(i % 5 === 0 ? 495 : i % 2 === 0 ? 300 : 120));
    expect(feed(e, [...repeat(10, chunk(70)), ...noise])).toEqual({ at: 4000, decision: 'no_speech' });
  });

  it('steady shop noise is learned and not taken as speech', () => {
    const e = createEndpointer();
    expect(feed(e, repeat(45, chunk(700)))).toEqual({ at: 4000, decision: 'no_speech' });
  });

  it('speech over shop noise is still heard and ends the turn', () => {
    const e = createEndpointer();
    const r = feed(e, [...repeat(10, chunk(700)), ...repeat(15, chunk(3000)), ...repeat(20, chunk(700))]);
    expect(r).toEqual({ at: 4000, decision: 'end_of_speech' });
  });

  it('a user who speaks at once is still heard after the ignored first second', () => {
    const e = createEndpointer();
    expect(feed(e, [...repeat(20, chunk(3000)), ...repeat(20, chunk(300))])?.decision).toBe('end_of_speech');
  });

  it('reset starts a new turn', () => {
    const e = createEndpointer();
    feed(e, repeat(40, chunk(0)));
    e.reset();
    expect(feed(e, repeat(39, chunk(0)))).toBeNull();
  });
});
