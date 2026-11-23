// @vitest-environment jsdom
// box-narration.spec.tsx: spoken narration of the USB box flow with a fake box and a recording narrator —
// full sentences per state, box-driven only, mute toggle persisted, private book stays on local voices.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import type { BoxLike } from '../../src/ui/BoxPanel.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { BoxEvents, BoxStatus, ShowArgs } from '../../src/device/box.js';
import type { PhraseExtractor } from '../../src/ai/types.js';
import type { Narrator } from '../../src/voice/narrator.js';
import type { SpeakOptions } from '../../src/voice/speech.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const rosa = { id: 'rosa', alias: 'Rosa' };

class FakeBox implements BoxLike {
  status: BoxStatus = 'connected';
  shown: ShowArgs[] = [];
  private handlers = new Map<string, Set<(p: never) => void>>();
  on<K extends keyof BoxEvents>(event: K, handler: (payload: BoxEvents[K]) => void): () => void {
    const set = this.handlers.get(event) ?? new Set();
    set.add(handler as (p: never) => void);
    this.handlers.set(event, set);
    return () => set.delete(handler as (p: never) => void);
  }
  emit<K extends keyof BoxEvents>(event: K, payload: BoxEvents[K]) {
    for (const h of [...(this.handlers.get(event) ?? [])]) (h as (p: BoxEvents[K]) => void)(payload);
  }
  show(args: ShowArgs) { this.shown.push(args); }
  listen() { /* recording is simulated by emitting audio */ }
  stop() { /* nothing to stop */ }
  async connect(): Promise<BoxStatus> { return this.status; }
  get last(): ShowArgs | undefined { return this.shown[this.shown.length - 1]; }
}

function fakeNarrator() {
  const lines: Array<{ text: string; lang: string; opts: SpeakOptions | undefined }> = [];
  const cancel = vi.fn();
  const narrator: Narrator = { say: async (text, lang, opts) => { lines.push({ text, lang, opts }); }, cancel };
  return { narrator, lines, cancel, texts: () => lines.map((line) => line.text) };
}

function extractor(overrides: Partial<PhraseExtractor> = {}): PhraseExtractor {
  return {
    configured: true,
    deviceStatus: async () => 'available',
    prepareDevice: async () => 'available',
    extract: async () => ({ ok: true, raw: { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 }, origin: 'in_cloud', latencyMs: 1 }),
    transcribe: async () => ({ ok: true, text: 'fíele doce mil a Rosa' }),
    ...overrides,
  };
}

const clip = { mimeType: 'audio/wav' as const, data: 'AAAA' };

async function mount(options: { book?: 'demo' | 'private'; lang?: 'es' | 'en'; ex?: PhraseExtractor } = {}) {
  const store = createMemoryStore({ customers: [rosa], ...(options.book ? { book: options.book } : {}) });
  const box = new FakeBox();
  const n = fakeNarrator();
  render(<App store={store} extractor={options.ex ?? extractor()} box={box} narrator={n.narrator} lang={options.lang ?? 'es'} />);
  await screen.findByTestId('customer-row-rosa');
  await waitFor(() => expect(box.last?.state).toBe('idle'));
  return { store, box, ...n };
}

async function reachReview(box: FakeBox) {
  await act(async () => box.emit('button', { press: 'short' }));
  await act(async () => box.emit('audio', clip));
  await waitFor(() => expect(box.last?.state).toBe('review'));
}

describe('box narration', () => {
  it('narrates listening, thinking and the review in full sentences', async () => {
    const { box, texts } = await mount();
    await act(async () => box.emit('button', { press: 'short' }));
    expect(texts()).toEqual(['Te escucho. Aprieta el botón al terminar.']);
    await act(async () => box.emit('audio', clip));
    await waitFor(() => expect(box.last?.state).toBe('review'));
    expect(texts()).toEqual([
      'Te escucho. Aprieta el botón al terminar.',
      'Un momento, estoy entendiendo.',
      'Fiado de 12.000 pesos para Rosa. ¿Lo anoto? Botón corto: sí. Botón largo: no.',
    ]);
  });

  it('narrates the saved balance from the persisted number', async () => {
    const { box, texts, store } = await mount();
    await reachReview(box);
    await act(async () => box.emit('button', { press: 'short' }));
    await waitFor(() => expect(box.last?.state).toBe('saved'));
    expect(texts().at(-1)).toBe('Anotado. Rosa queda debiendo 12.000 pesos.');
    expect(store.confirmCalls).toHaveLength(1);
  });

  it('narrates in English with US number formatting', async () => {
    const { box, texts } = await mount({ lang: 'en' });
    await reachReview(box);
    expect(texts().at(-1)).toBe('Credit (fiado) of 12,000 pesos for Rosa. Shall I save it? Short press: yes. Long press: no.');
    await act(async () => box.emit('button', { press: 'short' }));
    await waitFor(() => expect(box.last?.state).toBe('saved'));
    expect(texts().at(-1)).toBe('Saved. Rosa now owes 12,000 pesos.');
  });

  it('a long press narrates the cancellation', async () => {
    const { box, texts } = await mount();
    await reachReview(box);
    await act(async () => box.emit('button', { press: 'long' }));
    await waitFor(() => expect(box.last?.state).toBe('idle'));
    expect(texts().at(-1)).toBe('Cancelado. No se guardó nada.');
  });

  it('a failed transcription narrates not-understood', async () => {
    const { box, texts } = await mount({ ex: extractor({ transcribe: async () => ({ ok: false as const, error: 'unknown' }) }) });
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    await waitFor(() => expect(box.last?.state).toBe('error'));
    expect(texts().at(-1)).toBe('No te entendí. Aprieta el botón y vuelve a decirlo.');
  });

  it('does not narrate a draft typed in the web', async () => {
    const { box, texts } = await mount();
    fireEvent.click(screen.getByTestId('manual-btn'));
    fireEvent.click(await screen.findByTestId('draft-kind-charge'));
    fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
    fireEvent.input(screen.getByTestId('draft-amount'), { target: { value: '12000' } });
    await waitFor(() => expect(box.last?.state).toBe('review'));
    expect(texts()).toEqual([]);
  });

  it('never repeats the same review for the same draft', async () => {
    const { box, texts } = await mount();
    await reachReview(box);
    const before = texts().length;
    await act(async () => box.emit('button', { press: 'long' }));
    await act(async () => box.emit('hello', { fw: 'x' }));
    expect(texts().filter((text) => text.startsWith('Fiado de'))).toHaveLength(1);
    expect(texts().length).toBeGreaterThan(before);
  });

  it('muted: says nothing, the toggle shows it and the choice persists', async () => {
    localStorage.setItem('lend4iu.boxNarration', 'off');
    const { box, lines, cancel } = await mount();
    const toggle = screen.getByTestId('box-narration');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.textContent).toBe('Leer en voz alta: no');
    expect(screen.getByTestId('box-voice-hint').textContent).toBe('El computador dice en voz alta cada paso de la caja.');
    await act(async () => box.emit('button', { press: 'short' }));
    expect(lines).toEqual([]);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem('lend4iu.boxNarration')).toBe('on');
    await act(async () => box.emit('button', { press: 'long' }));
    expect(lines.at(-1)?.text).toBe('Cancelado. No se guardó nada.');
    fireEvent.click(toggle);
    expect(localStorage.getItem('lend4iu.boxNarration')).toBe('off');
    expect(cancel).toHaveBeenCalled();
  });

  it('defaults to on when nothing is stored', async () => {
    await mount();
    expect(screen.getByTestId('box-narration').getAttribute('aria-pressed')).toBe('true');
  });

  it('private book asks for a local voice only; the demo book does not', async () => {
    const priv = await mount({ book: 'private' });
    await act(async () => priv.box.emit('button', { press: 'short' }));
    expect(priv.lines).toHaveLength(1);
    expect(priv.lines[0]).toMatchObject({ text: 'La libreta privada no usa la voz. Anota a mano en la pantalla.', opts: { localOnly: true } });
    cleanup();
    const demo = await mount();
    await act(async () => demo.box.emit('button', { press: 'short' }));
    expect(demo.lines[0]?.opts).toBeUndefined();
  });

  it('opens the box mic only after the listening line ends, or right away if the button comes first', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    const calls: string[] = [];
    box.listen = () => { calls.push('listen'); };
    box.stop = () => { calls.push('stop'); };
    let end!: () => void;
    const narrator: Narrator = { say: (text) => { calls.push(`say:${text}`); return new Promise<void>((resolve) => { end = resolve; }); }, cancel: vi.fn() };
    render(<App store={store} extractor={extractor()} box={box} narrator={narrator} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    expect(calls).toEqual(['say:Te escucho. Aprieta el botón al terminar.']);
    await act(async () => { end(); });
    expect(calls.at(-1)).toBe('listen');

    await act(async () => box.emit('button', { press: 'long' }));
    calls.length = 0;
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('button', { press: 'short' }));
    expect(calls.filter((c) => !c.startsWith('say:'))).toEqual(['listen', 'stop']);
    await act(async () => { end(); });
    expect(calls.filter((c) => c === 'listen')).toHaveLength(1);
  });
});
