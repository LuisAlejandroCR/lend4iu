// box.spec.ts: BoxConnection over a fake TransformStream transport — events, writes, unplug, unsupported state.

import { describe, expect, it, vi } from 'vitest';
import { BoxConnection, serialSupported, type BoxTransport } from '../../src/device/box.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const tick = () => new Promise((r) => setTimeout(r, 5));

function fakeTransport() {
  let rc!: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({ start: (c) => void (rc = c) });
  const written: string[] = [];
  const writable = new WritableStream<Uint8Array>({ write: (chunk) => void written.push(dec.decode(chunk)) });
  const close = vi.fn(async () => undefined);
  const transport: BoxTransport = { readable, writable, close };
  return {
    transport,
    written,
    close,
    feed: (s: string) => rc.enqueue(enc.encode(s)),
    unplug: () => rc.error(new Error('NetworkError')),
    end: () => rc.close(),
  };
}

const pcm = (n: number) => btoa(String.fromCharCode(...new Uint8Array(n).fill(1)));

describe('BoxConnection', () => {
  it('is unsupported without Web Serial and ignores connect/writes', async () => {
    expect(serialSupported()).toBe(false);
    const box = new BoxConnection();
    expect(box.status).toBe('unsupported');
    expect(await box.connect()).toBe('unsupported');
    expect(() => box.listen()).not.toThrow();
  });

  it('connects, emits hello/button/audio and writes commands as JSON lines', async () => {
    const f = fakeTransport();
    const box = new BoxConnection({ supported: true });
    const hello = vi.fn();
    const button = vi.fn();
    const audio = vi.fn();
    box.on('hello', hello);
    box.on('button', button);
    box.on('audio', audio);
    expect(await box.connect(async () => f.transport)).toBe('connected');

    f.feed('{"t":"hello","fw":"lend4iu-box/0.1"}\n{"t":"btn","press":"short"}\n');
    f.feed(`{"t":"audio","seq":0,"pcm":"${pcm(16000)}"}\n{"t":"audio","seq":1,"pcm":"${pcm(16000)}"}\n{"t":"audio_end","seq":1}\n`);
    await tick();
    expect(hello).toHaveBeenCalledWith({ fw: 'lend4iu-box/0.1' });
    expect(button).toHaveBeenCalledWith({ press: 'short' });
    expect(audio).toHaveBeenCalledTimes(1);
    expect(audio.mock.calls[0]![0].mimeType).toBe('audio/wav');

    box.listen();
    box.stop();
    box.show({ state: 'review', title: 'T', body: 'B', draftId: 'd1' });
    await tick();
    expect(f.written.map((l) => JSON.parse(l))).toEqual([
      { t: 'listen' },
      { t: 'stop' },
      { t: 'show', state: 'review', title: 'T', body: 'B', draftId: 'd1' },
    ]);
  });

  it('emits audioFailed for a gap and no audio event', async () => {
    const f = fakeTransport();
    const box = new BoxConnection({ supported: true });
    const audio = vi.fn();
    const failed = vi.fn();
    box.on('audio', audio);
    box.on('audioFailed', failed);
    await box.connect(async () => f.transport);
    f.feed(`{"t":"audio","seq":0,"pcm":"${pcm(16000)}"}\n{"t":"audio","seq":2,"pcm":"${pcm(16000)}"}\n{"t":"audio_end","seq":2}\n`);
    await tick();
    expect(audio).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledWith({ reason: 'gap' });
  });

  it('turns an unplug mid-stream into one disconnect event; later writes are no-ops', async () => {
    const f = fakeTransport();
    const box = new BoxConnection({ supported: true });
    const disconnect = vi.fn();
    const button = vi.fn();
    box.on('disconnect', disconnect);
    box.on('button', button);
    await box.connect(async () => f.transport);
    f.feed('{"t":"btn","press":"sh');
    await tick();
    f.unplug();
    await tick();
    expect(box.status).toBe('disconnected');
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(button).not.toHaveBeenCalled();
    expect(f.close).toHaveBeenCalled();
    expect(() => box.show({ state: 'idle', title: '', body: '' })).not.toThrow();
    box.listen();
    await tick();
    expect(f.written).toEqual([]);
  });

  it('treats stream end as disconnect', async () => {
    const f = fakeTransport();
    const box = new BoxConnection({ supported: true });
    const disconnect = vi.fn();
    box.on('disconnect', disconnect);
    await box.connect(async () => f.transport);
    f.end();
    await tick();
    expect(box.status).toBe('disconnected');
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('connect failure (cancelled picker) leaves it disconnected without throwing', async () => {
    const box = new BoxConnection({ supported: true });
    const statuses: string[] = [];
    box.on('status', (s) => statuses.push(s));
    expect(await box.connect(async () => Promise.reject(new Error('NotFoundError')))).toBe('disconnected');
    expect(statuses).toEqual(['connecting', 'disconnected']);
  });

  it('close() releases the transport, is idempotent, and can reconnect', async () => {
    const f = fakeTransport();
    const box = new BoxConnection({ supported: true });
    await box.connect(async () => f.transport);
    await box.close();
    await box.close();
    expect(box.status).toBe('disconnected');
    expect(f.close).toHaveBeenCalledTimes(1);
    const g = fakeTransport();
    expect(await box.connect(async () => g.transport)).toBe('connected');
  });

  it('a throwing listener does not break the read loop', async () => {
    const f = fakeTransport();
    const box = new BoxConnection({ supported: true });
    const button = vi.fn();
    box.on('button', () => {
      throw new Error('boom');
    });
    box.on('button', button);
    await box.connect(async () => f.transport);
    f.feed('{"t":"btn","press":"long"}\n{"t":"btn","press":"short"}\n');
    await tick();
    expect(button).toHaveBeenCalledTimes(2);
  });
});
