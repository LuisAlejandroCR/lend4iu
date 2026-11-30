// virtualBox.spec.ts: VirtualBox with a fake microphone — status, button events, clip format (16 kHz mono WAV), mic denial and shutdown.

import { describe, expect, it, vi } from 'vitest';
import { VirtualBox, type AudioContextLike } from '../../src/device/virtualBox.js';

type Process = (e: { inputBuffer: { getChannelData(c: number): Float32Array } }) => void;

function makeMic(options: { deny?: boolean; rate?: number } = {}) {
  const stopped = vi.fn();
  let process: Process | null = null;
  const rate = options.rate ?? 48000;
  const ctx: AudioContextLike = {
    sampleRate: rate,
    destination: {},
    createMediaStreamSource: () => ({ connect: () => undefined, disconnect: () => undefined }),
    createScriptProcessor: () => ({
      connect: () => undefined,
      disconnect: () => undefined,
      set onaudioprocess(fn: Process | null) {
        process = fn;
      },
      get onaudioprocess() {
        return process;
      },
    }),
    close: async () => undefined,
  };
  const getUserMedia = vi.fn(async () => {
    if (options.deny) throw new Error('NotAllowedError');
    return { getTracks: () => [{ stop: stopped }] };
  });
  return {
    getUserMedia,
    stopped,
    createAudioContext: () => ctx,
    feed(seconds: number) {
      const total = Math.round(seconds * rate);
      for (let done = 0; done < total; done += 4096) {
        const n = Math.min(4096, total - done);
        const data = new Float32Array(n).map((_, i) => Math.sin(((done + i) / rate) * 2 * Math.PI * 440) * 0.5);
        process?.({ inputBuffer: { getChannelData: () => data } });
      }
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('VirtualBox', () => {
  it('connects, emits status, and relays presses as button events', async () => {
    const box = new VirtualBox(makeMic());
    const status: string[] = [];
    const presses: string[] = [];
    box.on('status', (s) => status.push(s));
    box.on('button', (b) => presses.push(b.press));
    box.press('short');
    expect(presses).toEqual([]);
    await box.connect();
    box.press('short');
    box.press('long');
    expect(status).toEqual(['connected']);
    expect(presses).toEqual(['short', 'long']);
  });

  it('listen then stop emits a 16 kHz mono WAV clip', async () => {
    const mic = makeMic({ rate: 48000 });
    const box = new VirtualBox(mic);
    await box.connect();
    const clips: { mimeType: string; data: string }[] = [];
    box.on('audio', (c) => clips.push(c));
    box.listen();
    await flush();
    mic.feed(1);
    box.stop();
    expect(clips).toHaveLength(1);
    expect(clips[0]?.mimeType).toBe('audio/wav');
    const bytes = Uint8Array.from(atob(clips[0]?.data ?? ''), (c) => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBeGreaterThan(31000);
    expect(view.getUint32(40, true)).toBeLessThan(33000);
    expect(mic.stopped).toHaveBeenCalled();
  });

  it('a clip under 0.25 s fails like the real box', async () => {
    const mic = makeMic();
    const box = new VirtualBox(mic);
    await box.connect();
    const failed: string[] = [];
    box.on('audioFailed', (f) => failed.push(f.reason));
    box.listen();
    await flush();
    mic.feed(0.05);
    box.stop();
    expect(failed).toEqual(['too_short']);
  });

  it('a denied microphone emits audioFailed', async () => {
    const box = new VirtualBox(makeMic({ deny: true }));
    await box.connect();
    const failed: string[] = [];
    box.on('audioFailed', (f) => failed.push(f.reason));
    box.listen();
    await flush();
    expect(failed).toEqual(['no_audio']);
  });

  it('stop before the mic is ready fails instead of hanging', async () => {
    const box = new VirtualBox(makeMic());
    await box.connect();
    const failed: string[] = [];
    const clips: unknown[] = [];
    box.on('audioFailed', (f) => failed.push(f.reason));
    box.on('audio', (c) => clips.push(c));
    box.listen();
    box.stop();
    await flush();
    expect(failed).toEqual(['no_audio']);
    expect(clips).toEqual([]);
  });

  it('close releases the mic, disconnects, and ignores further presses', async () => {
    const mic = makeMic();
    const box = new VirtualBox(mic);
    await box.connect();
    const events: string[] = [];
    box.on('disconnect', () => events.push('disconnect'));
    box.on('button', () => events.push('button'));
    box.listen();
    await flush();
    await box.close();
    box.press('short');
    expect(box.status).toBe('disconnected');
    expect(events).toEqual(['disconnect']);
    expect(mic.stopped).toHaveBeenCalled();
  });
});
