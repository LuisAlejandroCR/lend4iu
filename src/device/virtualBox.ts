// virtualBox.ts: software stand-in for the USB box (same BoxLike contract and events) for people without hardware.
// Records the browser microphone as 16 kHz mono s16le chunks and emits the same AudioClip the real box produces.

import { AudioAssembler, BYTES_PER_SAMPLE, MAX_CLIP_MS, SAMPLE_RATE } from './audio.js';
import type { BoxEvents, BoxStatus, ShowArgs } from './box.js';
import type { PressKind } from './protocol.js';

type Handler<K extends keyof BoxEvents> = (payload: BoxEvents[K]) => void;

interface TrackLike {
  stop(): void;
}
interface StreamLike {
  getTracks(): TrackLike[];
}
interface NodeLike {
  connect(target: unknown): unknown;
  disconnect(): void;
}
interface ProcessorLike extends NodeLike {
  onaudioprocess: ((event: { inputBuffer: { getChannelData(channel: number): Float32Array } }) => void) | null;
}
export interface AudioContextLike {
  readonly sampleRate: number;
  readonly destination: unknown;
  createMediaStreamSource(stream: StreamLike): NodeLike;
  createScriptProcessor(bufferSize: number, inputs: number, outputs: number): ProcessorLike;
  close(): Promise<void>;
}

export interface VirtualBoxOptions {
  readonly getUserMedia?: (constraints: { audio: object }) => Promise<StreamLike>;
  readonly createAudioContext?: () => AudioContextLike;
}

interface Capture {
  readonly stream: StreamLike;
  readonly ctx: AudioContextLike;
  readonly nodes: NodeLike[];
  readonly chunks: Float32Array[];
  samples: number;
}

function defaultGetUserMedia(): VirtualBoxOptions['getUserMedia'] {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return undefined;
  return (c) => navigator.mediaDevices.getUserMedia(c);
}

function defaultAudioContext(): VirtualBoxOptions['createAudioContext'] {
  const Ctor = (globalThis as unknown as { AudioContext?: new () => AudioContextLike }).AudioContext;
  return Ctor ? () => new Ctor() : undefined;
}

/** Linear resampling to the box rate, then clamp to s16le little-endian bytes. */
export function toPcm16k(samples: Float32Array, fromRate: number): Uint8Array {
  const ratio = fromRate / SAMPLE_RATE;
  const count = Math.floor(samples.length / ratio);
  const out = new Uint8Array(count * BYTES_PER_SAMPLE);
  const view = new DataView(out.buffer);
  for (let i = 0; i < count; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const a = samples[lo] ?? 0;
    const b = samples[lo + 1] ?? a;
    const v = Math.max(-1, Math.min(1, a + (b - a) * (pos - lo)));
    view.setInt16(i * BYTES_PER_SAMPLE, Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), true);
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const CHUNK_BYTES = 8192;

export class VirtualBox {
  private state: BoxStatus = 'disconnected';
  private readonly handlers = new Map<keyof BoxEvents, Set<(p: never) => void>>();
  private readonly getUserMedia: VirtualBoxOptions['getUserMedia'];
  private readonly createAudioContext: VirtualBoxOptions['createAudioContext'];
  private token = 0;
  private capture: Capture | null = null;
  private starting = false;

  constructor(options: VirtualBoxOptions = {}) {
    this.getUserMedia = options.getUserMedia ?? defaultGetUserMedia();
    this.createAudioContext = options.createAudioContext ?? defaultAudioContext();
  }

  get status(): BoxStatus {
    return this.state;
  }

  on<K extends keyof BoxEvents>(event: K, handler: Handler<K>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as (p: never) => void);
    return () => set.delete(handler as (p: never) => void);
  }

  /** Switches the virtual box on. Never throws. */
  async connect(): Promise<BoxStatus> {
    this.setStatus('connected');
    return this.state;
  }

  /** The on-screen button: same events as the physical one. */
  press(kind: PressKind = 'short'): void {
    if (this.state !== 'connected') return;
    this.emit('button', { press: kind });
  }

  /** The screen card is mirrored by the app; nothing to do here. */
  show(_args: ShowArgs): void {
    // intentionally empty: boxMirror records the card for BoxScreen
  }

  /** Starts recording from the microphone; a denied or missing mic becomes an audioFailed event. */
  listen(): void {
    if (this.state !== 'connected' || this.capture !== null || this.starting) return;
    this.starting = true;
    this.token += 1;
    void this.begin(this.token);
  }

  /** Ends the recording and emits the clip (or audioFailed). */
  stop(): void {
    this.token += 1;
    const cap = this.capture;
    const pending = this.starting;
    this.capture = null;
    this.starting = false;
    if (cap === null) {
      if (pending) this.emit('audioFailed', { reason: 'no_audio' });
      return;
    }
    this.release(cap);
    this.deliver(cap.chunks, cap.ctx.sampleRate);
  }

  /** Turns the virtual box off: releases the mic and tells listeners it is gone. */
  async close(): Promise<void> {
    if (this.state === 'disconnected') return;
    this.token += 1;
    this.starting = false;
    const cap = this.capture;
    this.capture = null;
    if (cap) this.release(cap);
    this.setStatus('disconnected');
    this.emit('disconnect', undefined);
  }

  private async begin(token: number): Promise<void> {
    let stream: StreamLike | null = null;
    try {
      if (!this.getUserMedia || !this.createAudioContext) throw new Error('mic_unavailable');
      stream = await this.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (token !== this.token) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      const ctx = this.createAudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const cap: Capture = { stream, ctx, nodes: [source, processor], chunks: [], samples: 0 };
      processor.onaudioprocess = (event) => {
        if (this.capture !== cap) return;
        const data = new Float32Array(event.inputBuffer.getChannelData(0));
        cap.chunks.push(data);
        cap.samples += data.length;
        if ((cap.samples / ctx.sampleRate) * 1000 >= MAX_CLIP_MS) this.stop();
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      this.capture = cap;
      this.starting = false;
    } catch {
      if (stream) for (const track of stream.getTracks()) track.stop();
      if (token === this.token) {
        this.starting = false;
        this.emit('audioFailed', { reason: 'no_audio' });
      }
    }
  }

  private release(cap: Capture): void {
    for (const node of cap.nodes) {
      try {
        node.disconnect();
      } catch {
        // already disconnected
      }
    }
    for (const track of cap.stream.getTracks()) track.stop();
    void cap.ctx.close().catch(() => undefined);
  }

  private deliver(chunks: Float32Array[], rate: number): void {
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of chunks) {
      all.set(c, offset);
      offset += c.length;
    }
    const pcm = toPcm16k(all, rate);
    const assembler = new AudioAssembler();
    let seq = 0;
    for (let i = 0; i < pcm.length; i += CHUNK_BYTES) {
      const r = assembler.push(seq, toBase64(pcm.subarray(i, i + CHUNK_BYTES)));
      if (!r.ok) {
        this.emit('audioFailed', { reason: r.reason });
        return;
      }
      seq += 1;
    }
    const clip = assembler.finish(seq - 1);
    if (clip !== null) this.emit('audio', clip);
    else this.emit('audioFailed', { reason: assembler.error ?? 'no_audio' });
  }

  private setStatus(status: BoxStatus): void {
    if (this.state === status) return;
    this.state = status;
    this.emit('status', status);
  }

  private emit<K extends keyof BoxEvents>(event: K, payload: BoxEvents[K]): void {
    for (const h of [...(this.handlers.get(event) ?? [])]) {
      try {
        (h as Handler<K>)(payload);
      } catch {
        // a listener failure must not break the box
      }
    }
  }
}
