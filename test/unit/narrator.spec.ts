// @vitest-environment jsdom
// narrator.spec.ts: speakText (local voice preference, localOnly silence, abort) and the narrator (latest line wins, cancel, mute).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNarrator } from '../../src/voice/narrator.js';
import { spokenNumber, speakText } from '../../src/voice/speech.js';

interface FakeVoice { localService: boolean; lang: string; name: string }
interface FakeUtterance { text: string; lang: string; voice?: FakeVoice; onend?: () => void }
let voices: FakeVoice[] = [];
let spoken: FakeUtterance[] = [];
const cancel = vi.fn();

beforeEach(() => {
  voices = [];
  spoken = [];
  cancel.mockReset();
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    text: string;
    lang = '';
    voice?: FakeVoice;
    onend?: () => void;
    onerror?: () => void;
    constructor(text: string) { this.text = text; }
  });
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: { getVoices: () => voices, cancel, speak: (u: FakeUtterance) => { spoken.push(u); } },
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('speakText', () => {
  it('uses es-CO and prefers a local voice for the language', async () => {
    voices = [{ localService: false, lang: 'es-MX', name: 'cloud' }, { localService: true, lang: 'es-ES', name: 'local' }];
    const done = speakText('hola', 'es', new AbortController().signal);
    expect(spoken[0]).toMatchObject({ text: 'hola', lang: 'es-CO', voice: voices[1] });
    spoken[0]!.onend?.();
    await expect(done).resolves.toBeUndefined();
  });
  it('is silent with localOnly when there is no local voice for the language', async () => {
    voices = [{ localService: true, lang: 'en-US', name: 'local-en' }, { localService: false, lang: 'es-ES', name: 'cloud' }];
    await expect(speakText('hola', 'es', new AbortController().signal, { localOnly: true })).resolves.toBeUndefined();
    expect(spoken).toHaveLength(0);
  });
  it('speaks with localOnly when a local voice exists', () => {
    voices = [{ localService: true, lang: 'es-ES', name: 'local' }];
    void speakText('hola', 'es', new AbortController().signal, { localOnly: true });
    expect(spoken).toHaveLength(1);
  });
  it('abort cancels the speech and rejects', async () => {
    const abort = new AbortController();
    const done = speakText('hola', 'es', abort.signal);
    abort.abort();
    await expect(done).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalled();
  });
  it('gives up after thirty seconds', async () => {
    vi.useFakeTimers();
    const done = speakText('hola', 'es', new AbortController().signal);
    const caught = expect(done).rejects.toThrow('speech_timeout');
    await vi.advanceTimersByTimeAsync(30_000);
    await caught;
  });
  it('formats integers per language', () => {
    expect(spokenNumber('es', 12000)).toBe('12.000');
    expect(spokenNumber('en', 12000)).toBe('12,000');
  });
});

describe('narrator', () => {
  function setup(muted = false) {
    const lines: Array<{ text: string; signal: AbortSignal; opts: unknown }> = [];
    const narrator = createNarrator({
      speak: (text, _lang, signal, opts) => { lines.push({ text, signal, opts }); return new Promise<void>(() => undefined); },
      isMuted: () => muted,
    });
    return { narrator, lines };
  }
  it('a new line cancels the one playing: latest wins', () => {
    const { narrator, lines } = setup();
    narrator.say('uno', 'es');
    narrator.say('dos', 'es', { localOnly: true });
    expect(lines.map((l) => l.text)).toEqual(['uno', 'dos']);
    expect(lines[0]!.signal.aborted).toBe(true);
    expect(lines[1]!.signal.aborted).toBe(false);
    expect(lines[1]!.opts).toEqual({ localOnly: true });
  });
  it('cancel stops the current line', () => {
    const { narrator, lines } = setup();
    narrator.say('uno', 'es');
    narrator.cancel();
    expect(lines[0]!.signal.aborted).toBe(true);
  });
  it('says nothing while muted', () => {
    const { narrator, lines } = setup(true);
    narrator.say('uno', 'es');
    expect(lines).toHaveLength(0);
  });
  it('swallows speech failures', async () => {
    const narrator = createNarrator({ speak: () => Promise.reject(new Error('speech_failed')), isMuted: () => false });
    expect(() => narrator.say('uno', 'es')).not.toThrow();
    await Promise.resolve();
  });
});
