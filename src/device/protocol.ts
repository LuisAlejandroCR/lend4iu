// protocol.ts: JSON-lines protocol between the browser and the optional USB box (types, encode, validating LineDecoder).
// Malformed or unknown lines are dropped and counted, never thrown; line length is capped.

export type BoxState = 'idle' | 'listening' | 'thinking' | 'review' | 'saving' | 'saved' | 'warn' | 'error';
export type PressKind = 'short' | 'long';

export type BoxToWeb =
  | { readonly t: 'hello'; readonly fw: string }
  | { readonly t: 'btn'; readonly press: PressKind }
  | { readonly t: 'audio'; readonly seq: number; readonly pcm: string }
  | { readonly t: 'audio_end'; readonly seq: number };

export type WebToBox =
  | { readonly t: 'listen' }
  | { readonly t: 'stop' }
  | {
      readonly t: 'show';
      readonly state: BoxState;
      readonly title: string;
      readonly body: string;
      readonly draftId?: string;
    };

export const MAX_LINE_CHARS = 64 * 1024;

const STATES: readonly string[] = ['idle', 'listening', 'thinking', 'review', 'saving', 'saved', 'warn', 'error'];
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function encode(msg: WebToBox): string {
  return `${JSON.stringify(msg)}\n`;
}

function isSeq(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
}

/** Validates one parsed JSON value; returns null when it is not a known box message. */
export function parseBoxMessage(value: unknown): BoxToWeb | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  switch (o.t) {
    case 'hello':
      return typeof o.fw === 'string' && o.fw.length <= 64 ? { t: 'hello', fw: o.fw } : null;
    case 'btn':
      return o.press === 'short' || o.press === 'long' ? { t: 'btn', press: o.press } : null;
    case 'audio':
      return isSeq(o.seq) && typeof o.pcm === 'string' && BASE64.test(o.pcm)
        ? { t: 'audio', seq: o.seq, pcm: o.pcm }
        : null;
    case 'audio_end':
      return isSeq(o.seq) ? { t: 'audio_end', seq: o.seq } : null;
    default:
      return null;
  }
}

export function isBoxState(v: unknown): v is BoxState {
  return typeof v === 'string' && STATES.includes(v);
}

/** Incremental decoder: feed arbitrary byte chunks, get validated messages. Never throws. */
export class LineDecoder {
  private readonly utf8 = new TextDecoder('utf-8', { fatal: false });
  private buffer = '';
  private overflow = false;
  private dropped = 0;

  constructor(private readonly maxLine = MAX_LINE_CHARS) {}

  /** Number of lines discarded so far (malformed, unknown, oversized). */
  get droppedCount(): number {
    return this.dropped;
  }

  push(chunk: Uint8Array): BoxToWeb[] {
    const out: BoxToWeb[] = [];
    const text = this.utf8.decode(chunk, { stream: true });
    let start = 0;
    for (;;) {
      const nl = text.indexOf('\n', start);
      if (nl === -1) break;
      this.handleLine(this.buffer + text.slice(start, nl), out);
      this.buffer = '';
      start = nl + 1;
    }
    const rest = text.slice(start);
    if (!this.overflow) {
      this.buffer += rest;
      if (this.buffer.length > this.maxLine) {
        this.buffer = '';
        this.overflow = true;
        this.dropped += 1;
      }
    }
    return out;
  }

  private handleLine(raw: string, out: BoxToWeb[]): void {
    if (this.overflow) {
      this.overflow = false;
      return;
    }
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.trim() === '') return;
    if (line.length > this.maxLine) {
      this.dropped += 1;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.dropped += 1;
      return;
    }
    const msg = parseBoxMessage(parsed);
    if (msg === null) this.dropped += 1;
    else out.push(msg);
  }
}
