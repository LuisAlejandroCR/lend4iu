// audio.ts: assembles box audio chunks (base64 s16le mono 16 kHz, ordered by seq) into a base64 WAV AudioClip.
// Rejects gaps and out-of-order chunks, caps the clip at 15 s, and returns null for clips under 0.25 s.

import type { AudioClip } from '../ai/types.js';

export const SAMPLE_RATE = 16000;
export const BYTES_PER_SAMPLE = 2;
export const MIN_CLIP_MS = 250;
export const MAX_CLIP_MS = 15000;
export const MAX_PCM_BYTES = (SAMPLE_RATE * BYTES_PER_SAMPLE * MAX_CLIP_MS) / 1000;
const MIN_PCM_BYTES = (SAMPLE_RATE * BYTES_PER_SAMPLE * MIN_CLIP_MS) / 1000;

export type AudioFailure = 'gap' | 'too_long' | 'bad_data' | 'too_short' | 'no_audio';
export type PushResult = { readonly ok: true; readonly pcm: Uint8Array } | { readonly ok: false; readonly reason: AudioFailure };

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Builds a canonical 44-byte-header PCM WAV (mono, 16 kHz, 16-bit). */
export function wavFromPcm(pcm: Uint8Array): Uint8Array {
  const wav = new Uint8Array(44 + pcm.length);
  const view = new DataView(wav.buffer);
  const tag = (offset: number, s: string): void => {
    for (let i = 0; i < 4; i += 1) wav[offset + i] = s.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * BYTES_PER_SAMPLE, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, pcm.length, true);
  wav.set(pcm, 44);
  return wav;
}

export class AudioAssembler {
  private parts: Uint8Array[] = [];
  private bytes = 0;
  private nextSeq = 0;
  private failure: AudioFailure | null = null;

  /** Reason the last clip was rejected, if any (cleared by reset() or a new clip at seq 0). */
  get error(): AudioFailure | null {
    return this.failure;
  }

  get pcmBytes(): number {
    return this.bytes;
  }

  reset(): void {
    this.parts = [];
    this.bytes = 0;
    this.nextSeq = 0;
    this.failure = null;
  }

  /** Chunks must arrive as seq 0,1,2...; a chunk with seq 0 starts a fresh clip. */
  push(seq: number, pcmBase64: string): PushResult {
    if (seq === 0) this.reset();
    if (this.failure) return { ok: false, reason: this.failure };
    if (seq !== this.nextSeq) return this.fail('gap');
    const pcm = base64ToBytes(pcmBase64);
    if (pcm === null || pcm.length % BYTES_PER_SAMPLE !== 0) return this.fail('bad_data');
    if (this.bytes + pcm.length > MAX_PCM_BYTES) return this.fail('too_long');
    this.parts.push(pcm);
    this.bytes += pcm.length;
    this.nextSeq += 1;
    return { ok: true, pcm };
  }

  /** Ends the clip. endSeq must be the last chunk's seq or the chunk count. Clears buffers afterwards. */
  finish(endSeq: number): AudioClip | null {
    if (this.failure === null) {
      if (this.parts.length === 0) this.failure = 'no_audio';
      else if (endSeq !== this.nextSeq - 1 && endSeq !== this.nextSeq) this.failure = 'gap';
      else if (this.bytes < MIN_PCM_BYTES) this.failure = 'too_short';
    }
    let clip: AudioClip | null = null;
    if (this.failure === null) {
      const pcm = new Uint8Array(this.bytes);
      let offset = 0;
      for (const p of this.parts) {
        pcm.set(p, offset);
        offset += p.length;
      }
      clip = { mimeType: 'audio/wav', data: bytesToBase64(wavFromPcm(pcm)) };
    }
    this.parts = [];
    this.bytes = 0;
    this.nextSeq = 0;
    return clip;
  }

  private fail(reason: AudioFailure): PushResult {
    this.failure = reason;
    this.parts = [];
    this.bytes = 0;
    return { ok: false, reason };
  }
}
