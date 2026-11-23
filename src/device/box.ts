// box.ts: BoxConnection over an injectable byte transport, plus the Web Serial opener (Chrome desktop only).
// Decodes box messages into events, serialises writes, and turns unplug into a 'disconnect' event, never a throw.

import type { AudioClip } from '../ai/types.js';
import { AudioAssembler, type AudioFailure } from './audio.js';
import { encode, LineDecoder, type BoxState, type PressKind, type WebToBox } from './protocol.js';

/** Must match BOX_BAUD in firmware/lend4iu-box: the link goes through the board UART bridge. */
export const BOX_BAUD = 921600;

export type BoxStatus = 'unsupported' | 'disconnected' | 'connecting' | 'connected';

export interface BoxTransport {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

export interface ShowArgs {
  readonly state: BoxState;
  readonly title: string;
  readonly body: string;
  readonly draftId?: string;
}

export interface BoxEvents {
  hello: { readonly fw: string };
  button: { readonly press: PressKind };
  /** One decoded PCM chunk while the box records (16 kHz s16le), for the web-side end-of-speech check. */
  audioChunk: { readonly seq: number; readonly pcm: Uint8Array };
  audio: AudioClip;
  audioFailed: { readonly reason: AudioFailure };
  disconnect: undefined;
  status: BoxStatus;
}

type Handler<K extends keyof BoxEvents> = (payload: BoxEvents[K]) => void;

// Minimal Web Serial typings (not in lib.dom); verified against developer.chrome.com/docs/capabilities/serial.
interface SerialPortLike {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}
interface SerialLike {
  requestPort(options?: object): Promise<SerialPortLike>;
}

function serialApi(): SerialLike | null {
  if (typeof navigator === 'undefined') return null;
  const s = (navigator as unknown as { serial?: SerialLike }).serial;
  return s ?? null;
}

export function serialSupported(): boolean {
  return serialApi() !== null;
}

/** Must be called from a user gesture. Rejects if unsupported, cancelled or the port cannot open. */
export async function openWebSerial(): Promise<BoxTransport> {
  const serial = serialApi();
  if (serial === null) throw new Error('web_serial_unsupported');
  const port = await serial.requestPort();
  await port.open({ baudRate: BOX_BAUD });
  if (port.readable === null || port.writable === null) {
    await port.close().catch(() => undefined);
    throw new Error('port_streams_unavailable');
  }
  return { readable: port.readable, writable: port.writable, close: () => port.close() };
}

export class BoxConnection {
  private state: BoxStatus;
  private transport: BoxTransport | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private loop: Promise<void> = Promise.resolve();
  private writes: Promise<void> = Promise.resolve();
  private generation = 0;
  private readonly handlers = new Map<keyof BoxEvents, Set<(p: never) => void>>();
  private readonly assembler = new AudioAssembler();

  constructor(options: { readonly supported?: boolean } = {}) {
    this.state = (options.supported ?? serialSupported()) ? 'disconnected' : 'unsupported';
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

  /** Opens a transport (e.g. openWebSerial, from a click handler) and starts reading. Never throws. */
  async connect(open: () => Promise<BoxTransport> = openWebSerial): Promise<BoxStatus> {
    if (this.state === 'unsupported' || this.state === 'connecting' || this.state === 'connected') return this.state;
    this.setStatus('connecting');
    try {
      this.attach(await open());
    } catch {
      this.setStatus('disconnected');
    }
    return this.state;
  }

  /** Attaches an already-open transport. */
  attach(transport: BoxTransport): void {
    this.generation += 1;
    const gen = this.generation;
    this.transport = transport;
    this.assembler.reset();
    this.reader = transport.readable.getReader();
    this.writer = transport.writable.getWriter();
    this.setStatus('connected');
    this.loop = this.readLoop(gen, this.reader);
  }

  listen(): void {
    this.send({ t: 'listen' });
  }

  stop(): void {
    this.send({ t: 'stop' });
  }

  show(args: ShowArgs): void {
    const msg: WebToBox =
      args.draftId === undefined
        ? { t: 'show', state: args.state, title: args.title, body: args.body }
        : { t: 'show', state: args.state, title: args.title, body: args.body, draftId: args.draftId };
    this.send(msg);
  }

  /** Releases the port. Safe to call repeatedly. */
  async close(): Promise<void> {
    if (this.transport === null) return;
    const loop = this.loop;
    const reader = this.reader;
    const gen = this.generation;
    await reader?.cancel().catch(() => undefined);
    await loop;
    if (this.generation === gen) await this.teardown(gen);
  }

  private send(msg: WebToBox): void {
    const writer = this.writer;
    if (this.state !== 'connected' || writer === null) return;
    const gen = this.generation;
    const bytes = new TextEncoder().encode(encode(msg));
    this.writes = this.writes
      .then(() => (this.generation === gen ? writer.write(bytes) : undefined))
      .catch(() => this.teardown(gen));
  }

  private async readLoop(gen: number, reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    const decoder = new LineDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (this.generation !== gen) return;
        for (const msg of decoder.push(value)) this.dispatch(msg);
      }
    } catch {
      // unplug or stream error: fall through to teardown
    }
    await this.teardown(gen);
  }

  private dispatch(msg: ReturnType<LineDecoder['push']>[number]): void {
    switch (msg.t) {
      case 'hello':
        this.emit('hello', { fw: msg.fw });
        break;
      case 'btn':
        this.emit('button', { press: msg.press });
        break;
      case 'audio': {
        const r = this.assembler.push(msg.seq, msg.pcm);
        if (!r.ok) this.emit('audioFailed', { reason: r.reason });
        else this.emit('audioChunk', { seq: msg.seq, pcm: r.pcm });
        break;
      }
      case 'audio_end': {
        const clip = this.assembler.finish(msg.seq);
        if (clip !== null) this.emit('audio', clip);
        else this.emit('audioFailed', { reason: this.assembler.error ?? 'no_audio' });
        this.assembler.reset();
        break;
      }
    }
  }

  private async teardown(gen: number): Promise<void> {
    if (this.generation !== gen || this.transport === null) return;
    const transport = this.transport;
    const reader = this.reader;
    const writer = this.writer;
    this.transport = null;
    this.reader = null;
    this.writer = null;
    this.setStatus('disconnected');
    reader?.releaseLock();
    await writer?.close().catch(() => undefined);
    try {
      writer?.releaseLock();
    } catch {
      // already released
    }
    await transport.close().catch(() => undefined);
    this.emit('disconnect', undefined);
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
        // a listener failure must not break the read loop
      }
    }
  }
}

/** Convenience for the UI click handler: opens the Web Serial picker on the given (or a new) connection. */
export async function connectWebSerial(box: BoxConnection = new BoxConnection()): Promise<BoxConnection> {
  await box.connect(openWebSerial);
  return box;
}
