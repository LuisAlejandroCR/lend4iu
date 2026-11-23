// audio.spec.ts: WAV assembly from seq-ordered base64 PCM chunks, gap rejection, duration limits.

import { describe, expect, it } from 'vitest';
import { AudioAssembler, MAX_PCM_BYTES } from '../../src/device/audio.js';

const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const pcm = (n: number, fill = 1): string => b64(new Uint8Array(n).fill(fill));
const decode = (data: string): Uint8Array => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
const SECOND = 32000;

describe('AudioAssembler', () => {
  it('builds a valid 16 kHz mono WAV from ordered chunks', () => {
    const a = new AudioAssembler();
    expect(a.push(0, pcm(SECOND / 2, 1)).ok).toBe(true);
    expect(a.push(1, pcm(SECOND / 2, 2)).ok).toBe(true);
    const clip = a.finish(1);
    expect(clip?.mimeType).toBe('audio/wav');
    const wav = decode(clip!.data);
    const v = new DataView(wav.buffer);
    const tag = (o: number) => String.fromCharCode(...wav.subarray(o, o + 4));
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(v.getUint32(4, true)).toBe(wav.length - 8);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(28, true)).toBe(32000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(SECOND);
    expect(wav[44]).toBe(1);
    expect(wav[44 + SECOND - 1]).toBe(2);
  });

  it('accepts audio_end carrying the chunk count', () => {
    const a = new AudioAssembler();
    a.push(0, pcm(SECOND));
    expect(a.finish(1)).not.toBeNull();
  });

  it('rejects a gap and keeps the reason', () => {
    const a = new AudioAssembler();
    a.push(0, pcm(SECOND));
    expect(a.push(2, pcm(SECOND))).toEqual({ ok: false, reason: 'gap' });
    expect(a.finish(2)).toBeNull();
    expect(a.error).toBe('gap');
  });

  it('rejects out-of-order and duplicate seq', () => {
    const a = new AudioAssembler();
    a.push(0, pcm(1000));
    a.push(1, pcm(1000));
    expect(a.push(1, pcm(1000)).ok).toBe(false);
    expect(a.finish(1)).toBeNull();
  });

  it('a first chunk that is not seq 0 is a gap', () => {
    const a = new AudioAssembler();
    expect(a.push(1, pcm(1000)).ok).toBe(false);
  });

  it('seq 0 starts a fresh clip after a failure', () => {
    const a = new AudioAssembler();
    a.push(3, pcm(10));
    expect(a.push(0, pcm(SECOND)).ok).toBe(true);
    expect(a.finish(0)).not.toBeNull();
  });

  it('returns null under 0.25 s and accepts exactly 0.25 s', () => {
    const short = new AudioAssembler();
    short.push(0, pcm(7998));
    expect(short.finish(0)).toBeNull();
    expect(short.error).toBe('too_short');
    const ok = new AudioAssembler();
    ok.push(0, pcm(8000));
    expect(ok.finish(0)).not.toBeNull();
  });

  it('caps total duration at 15 s', () => {
    const a = new AudioAssembler();
    expect(MAX_PCM_BYTES).toBe(15 * SECOND);
    for (let i = 0; i < 15; i += 1) expect(a.push(i, pcm(SECOND)).ok).toBe(true);
    expect(a.push(15, pcm(2))).toEqual({ ok: false, reason: 'too_long' });
    expect(a.finish(15)).toBeNull();
  });

  it('rejects odd-length PCM, invalid base64, empty and mismatched end', () => {
    const odd = new AudioAssembler();
    expect(odd.push(0, pcm(3))).toEqual({ ok: false, reason: 'bad_data' });
    const bad = new AudioAssembler();
    expect(bad.push(0, 'A').ok).toBe(false);
    const empty = new AudioAssembler();
    expect(empty.finish(0)).toBeNull();
    expect(empty.error).toBe('no_audio');
    const mismatch = new AudioAssembler();
    mismatch.push(0, pcm(SECOND));
    expect(mismatch.finish(5)).toBeNull();
  });
});
