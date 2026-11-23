// @vitest-environment jsdom
// box.spec.tsx: USB box wiring with a fake BoxConnection — one confirm per draft id, no audio from the private book,
// and the web keeps working after the box disconnects.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import type { BoxLike } from '../../src/ui/BoxPanel.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { BoxEvents, BoxStatus, ShowArgs } from '../../src/device/box.js';
import type { PhraseExtractor, TranscribeRequest } from '../../src/ai/types.js';

afterEach(() => cleanup());

const rosa = { id: 'rosa', alias: 'Rosa' };
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');

class FakeBox implements BoxLike {
  status: BoxStatus = 'connected';
  shown: ShowArgs[] = [];
  commands: string[] = [];
  private handlers = new Map<string, Set<(p: never) => void>>();
  on<K extends keyof BoxEvents>(event: K, handler: (payload: BoxEvents[K]) => void): () => void {
    const set = this.handlers.get(event) ?? new Set();
    set.add(handler as (p: never) => void);
    this.handlers.set(event, set);
    return () => set.delete(handler as (p: never) => void);
  }
  emit<K extends keyof BoxEvents>(event: K, payload: BoxEvents[K]) {
    if (event === 'status') this.status = payload as BoxStatus;
    for (const h of [...(this.handlers.get(event) ?? [])]) (h as (p: BoxEvents[K]) => void)(payload);
  }
  show(args: ShowArgs) {
    this.shown.push(args);
  }
  listen() {
    this.commands.push('listen');
  }
  stop() {
    this.commands.push('stop');
  }
  async connect(): Promise<BoxStatus> {
    return this.status;
  }
  get last(): ShowArgs | undefined {
    return this.shown[this.shown.length - 1];
  }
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

async function fillManualDraft() {
  fireEvent.click(screen.getByTestId('manual-btn'));
  fireEvent.click(await screen.findByTestId('draft-kind-charge'));
  fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
  fireEvent.input(screen.getByTestId('draft-amount'), { target: { value: '12000' } });
}

/** 100 ms of 16 kHz s16le PCM: a 220 Hz sine of this amplitude (0 = silence). */
function pcmChunk(amplitude: number): Uint8Array {
  const out = new Uint8Array(3200);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 1600; i += 1) view.setInt16(i * 2, Math.round(amplitude * Math.sin((2 * Math.PI * 220 * i) / 16000)), true);
  return out;
}

async function speak(box: FakeBox) {
  await act(async () => box.emit('button', { press: 'short' }));
  await act(async () => box.emit('audio', clip));
}

async function withTimers(body: () => Promise<void>) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  try {
    await body();
  } finally {
    vi.useRealTimers();
  }
}

describe('USB box', () => {
  it('short press confirms exactly once for the draft id shown on the box', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    render(<App store={store} extractor={extractor()} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await fillManualDraft();
    await waitFor(() => expect(box.last?.state).toBe('review'));
    const shownId = box.last?.draftId;
    expect(shownId).toBeTruthy();

    await act(async () => {
      box.emit('button', { press: 'short' });
      box.emit('button', { press: 'short' });
    });
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 12.000'));
    expect(store.confirmCalls).toHaveLength(1);
    expect(store.confirmCalls[0]?.draftId).toBe(shownId);
    await waitFor(() => expect(box.last?.state).toBe('saved'));
    expect(norm(box.last?.title)).toBe('Saldo $ 12.000');
  });

  it('audio from the demo book is transcribed and becomes a draft', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    const transcribe = vi.fn(async (_req: TranscribeRequest) => ({ ok: true as const, text: 'fíele doce mil a Rosa' }));
    render(<App store={store} extractor={extractor({ transcribe })} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    await waitFor(() => expect(box.commands).toContain('listen'));
    await act(async () => box.emit('audio', clip));
    await screen.findByTestId('draft-amount');
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe.mock.calls[0]?.[0]).toMatchObject({ book: 'demo', lang: 'es' });
    await waitFor(() => expect(box.last?.state).toBe('review'));
    expect((await store.load()).movements).toHaveLength(0);
  });

  it('review card: short title, amount in the body, honorific resolves to the unique customer', async () => {
    const store = createMemoryStore({ customers: [{ id: 'rosa', alias: 'Rosa Pérez' }, { id: 'carlos', alias: 'Carlos Díaz' }] });
    const box = new FakeBox();
    const ex = extractor({ extract: async () => ({ ok: true, raw: { kind: 'charge', customerRef: 'doña Rosa', amountCop: 12000 }, origin: 'in_cloud', latencyMs: 1 }) });
    render(<App store={store} extractor={ex} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    await waitFor(() => expect(box.last?.state).toBe('review'));
    expect(box.last?.title).toBe('¿Lo anoto?');
    expect(norm(box.last?.body)).toBe('Fiado $ 12.000 · Rosa Pérez. Corto: sí. Largo: no.');
  });

  it.each([
    ['ambiguous customer', { kind: 'charge', customerRef: 'doña Rosa', amountCop: 12000 }, 'No sé cuál cliente', [{ id: 'r1', alias: 'Rosa Pérez' }, { id: 'r2', alias: 'Rosa Gómez' }], 'fíele doce mil a doña Rosa'],
    ['missing customer', { kind: 'charge', amountCop: 12000 }, 'Falta el cliente', [rosa], 'fíele doce mil'],
    ['missing amount', { kind: 'charge', customerRef: 'Rosa' }, 'Falta el monto', [rosa], 'fíele a Rosa'],
    ['unknown customer', { kind: 'charge', customerRef: 'Pedro', amountCop: 12000 }, 'Cliente no existe', [rosa], 'fíele doce mil a Pedro'],
  ])('%s: the box says what is missing, the draft is closed and the card returns to idle', async (_name, raw, title, customers, heard) => {
    await withTimers(async () => {
      const store = createMemoryStore({ customers });
      const box = new FakeBox();
      // The transcript matches what the model saw, so the phrase repair cannot fill the missing field.
      const ex = extractor({ extract: async () => ({ ok: true, raw, origin: 'in_cloud', latencyMs: 1 }), transcribe: async () => ({ ok: true as const, text: heard }) });
      render(<App store={store} extractor={ex} box={box} lang="es" />);
      await screen.findByTestId(`customer-row-${customers[0]!.id}`);
      await speak(box);
      await waitFor(() => expect(box.last?.state).toBe('error'));
      expect(box.last?.title).toBe(title);
      expect(box.last?.body).toBe('Aprieta y dilo otra vez');
      await waitFor(() => expect(screen.queryByTestId('draft-amount')).toBeNull());
      expect(store.confirmCalls).toHaveLength(0);
      await act(async () => { vi.advanceTimersByTime(3_000); });
      expect(box.last?.state).toBe('error');
      await act(async () => { vi.advanceTimersByTime(1_200); });
      expect(box.last?.state).toBe('idle');
      expect(store.confirmCalls).toHaveLength(0);
    });
  });

  it('not understood returns to idle after 4 s', async () => {
    await withTimers(async () => {
      const store = createMemoryStore({ customers: [rosa] });
      const box = new FakeBox();
      const ex = extractor({ extract: async () => ({ ok: true, raw: { kind: 'unknown' }, origin: 'in_cloud', latencyMs: 1 }), transcribe: async () => ({ ok: true as const, text: 'eh' }) });
      render(<App store={store} extractor={ex} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await speak(box);
      await waitFor(() => expect(box.last?.title).toBe('No te entendí'));
      expect(box.last?.body).toBe('Acércate y dilo otra vez');
      await act(async () => { vi.advanceTimersByTime(4_200); });
      expect(box.last?.state).toBe('idle');
    });
  });

  it('offline warns and returns to idle after 4 s', async () => {
    await withTimers(async () => {
      const store = createMemoryStore({ customers: [rosa] });
      const box = new FakeBox();
      render(<App store={store} extractor={extractor()} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      try {
        await act(async () => { window.dispatchEvent(new Event('offline')); });
        await act(async () => box.emit('button', { press: 'short' }));
        expect(box.last?.state).toBe('warn');
        expect(box.last?.title).toBe('Sin conexión');
        await act(async () => { vi.advanceTimersByTime(4_200); });
        expect(box.last?.state).toBe('idle');
      } finally {
        delete (navigator as { onLine?: boolean }).onLine;
      }
    });
  });

  it('private book warning returns to idle after 4 s', async () => {
    await withTimers(async () => {
      const store = createMemoryStore({ book: 'private', customers: [rosa] });
      const box = new FakeBox();
      render(<App store={store} extractor={extractor()} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await act(async () => box.emit('button', { press: 'short' }));
      expect(box.last?.state).toBe('warn');
      await act(async () => { vi.advanceTimersByTime(4_200); });
      expect(box.last?.state).toBe('idle');
    });
  });

  it('a save failure on a box-started draft shows not-saved, closes the draft and returns to idle', async () => {
    await withTimers(async () => {
      const store = createMemoryStore({ customers: [rosa], failConfirmTimes: 1 });
      const box = new FakeBox();
      render(<App store={store} extractor={extractor()} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await speak(box);
      await waitFor(() => expect(box.last?.state).toBe('review'));
      await act(async () => box.emit('button', { press: 'short' }));
      await waitFor(() => expect(box.last?.title).toBe('No se guardó'));
      expect(box.last?.state).toBe('error');
      await waitFor(() => expect(screen.queryByTestId('draft-amount')).toBeNull());
      expect(store.confirmCalls).toHaveLength(1);
      await act(async () => { vi.advanceTimersByTime(4_200); });
      expect(box.last?.state).toBe('idle');
      expect(store.confirmCalls).toHaveLength(1);
    });
  });

  it('web Cancelar on a review the box shows ends with the cancelled card, then idle', async () => {
    await withTimers(async () => {
      const store = createMemoryStore({ customers: [rosa] });
      const box = new FakeBox();
      render(<App store={store} extractor={extractor()} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await fillManualDraft();
      await waitFor(() => expect(box.last?.state).toBe('review'));
      fireEvent.click(screen.getByTestId('cancel-btn'));
      await waitFor(() => expect(box.last?.title).toBe('Cancelado'));
      await act(async () => { vi.advanceTimersByTime(4_200); });
      expect(box.last?.state).toBe('idle');
      expect(store.confirmCalls).toHaveLength(0);
    });
  });

  it('web Guardar on a review the box shows ends with the saved card, then idle', async () => {
    await withTimers(async () => {
      const store = createMemoryStore({ customers: [rosa] });
      const box = new FakeBox();
      render(<App store={store} extractor={extractor()} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await fillManualDraft();
      await waitFor(() => expect(box.last?.state).toBe('review'));
      fireEvent.click(screen.getByTestId('save-btn'));
      await waitFor(() => expect(box.last?.state).toBe('saved'));
      expect(norm(box.last?.title)).toBe('Saldo $ 12.000');
      await act(async () => { vi.advanceTimersByTime(4_200); });
      expect(box.last?.state).toBe('idle');
      expect(store.confirmCalls).toHaveLength(1);
    });
  });

  it('a proposal with neither amount nor customer shows not-understood and leaves no draft open', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    const ex = extractor({
      transcribe: async () => ({ ok: true, text: 'eh, este, un momentico' }),
      extract: async () => ({ ok: true, raw: { kind: 'unknown' }, origin: 'in_cloud', latencyMs: 1 }),
    });
    render(<App store={store} extractor={ex} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    await waitFor(() => expect(box.last?.state).toBe('error'));
    expect(box.last?.title).toBe('No te entendí');
    expect(screen.queryByTestId('draft-amount')).toBeNull();
    expect(store.confirmCalls).toHaveLength(0);
  });

  it('an empty transcript shows not-understood', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    render(<App store={store} extractor={extractor({ transcribe: async () => ({ ok: true as const, text: '  ' }) })} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    await waitFor(() => expect(box.last?.state).toBe('error'));
    expect(box.last?.title).toBe('No te entendí');
    expect(screen.queryByTestId('draft-amount')).toBeNull();
  });

  it('private book: audio never reaches transcribe', async () => {
    const store = createMemoryStore({ book: 'private', customers: [rosa] });
    const box = new FakeBox();
    const transcribe = vi.fn(async () => ({ ok: true as const, text: 'x' }));
    render(<App store={store} extractor={extractor({ transcribe })} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    expect(transcribe).not.toHaveBeenCalled();
    expect(box.commands).not.toContain('listen');
    expect(box.last?.state).toBe('warn');
  });

  it('connect then hello writes the idle card to the box again', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    render(<App store={store} extractor={extractor()} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await waitFor(() => expect(box.last?.state).toBe('idle'));
    const before = box.shown.length;
    await act(async () => box.emit('hello', { fw: 'lend4iu-box/0.1' }));
    expect(box.shown.length).toBe(before + 1);
    expect(box.last?.state).toBe('idle');
  });

  it('hello during listening returns the box to idle and saves nothing', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    render(<App store={store} extractor={extractor()} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    expect(box.last?.state).toBe('listening');
    await act(async () => box.emit('hello', { fw: 'lend4iu-box/0.1' }));
    expect(box.last?.state).toBe('idle');
    expect(store.confirmCalls).toHaveLength(0);
    expect((await store.load()).movements).toHaveLength(0);
    await act(async () => box.emit('button', { press: 'short' }));
    expect(box.last?.state).toBe('listening');
  });

  it('after the box disconnects the web still saves with Guardar', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    render(<App store={store} extractor={extractor()} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => {
      box.emit('status', 'disconnected');
      box.emit('disconnect', undefined);
    });
    expect(screen.getByTestId('box-status').textContent).toBe('Caja desconectada');
    await fillManualDraft();
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 12.000'));
    expect(store.confirmCalls).toHaveLength(1);
  });

  it('returns to the start card about 4 s after a result, and any box event cancels that', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const store = createMemoryStore({ customers: [rosa] });
      const box = new FakeBox();
      render(<App store={store} extractor={extractor()} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await fillManualDraft();
      await waitFor(() => expect(box.last?.state).toBe('review'));
      await act(async () => box.emit('button', { press: 'short' }));
      await waitFor(() => expect(box.last?.state).toBe('saved'));
      await act(async () => { vi.advanceTimersByTime(3_000); });
      expect(box.last?.state).toBe('saved');
      await act(async () => { vi.advanceTimersByTime(1_200); });
      expect(box.last?.state).toBe('idle');
      expect(store.confirmCalls).toHaveLength(1);

      await act(async () => box.emit('button', { press: 'long' }));
      expect(box.last?.title).toBe('Cancelado');
      await act(async () => { vi.advanceTimersByTime(2_000); });
      await act(async () => box.emit('button', { press: 'short' }));
      expect(box.last?.state).toBe('listening');
      await act(async () => { vi.advanceTimersByTime(5_000); });
      expect(box.last?.state).toBe('listening');
      expect(store.confirmCalls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('repairs a noisy box transcription: shows what it heard, sends name hints, fills fiado and Rosa', async () => {
    const store = createMemoryStore({ customers: [{ id: 'rosa', alias: 'Rosa Pérez' }] });
    const box = new FakeBox();
    const transcribe = vi.fn(async (_request: TranscribeRequest) => ({ ok: true as const, text: 'Fiele doce mil a Doña Rosa' }));
    const extract = vi.fn<PhraseExtractor['extract']>(async () => ({ ok: true, raw: { kind: 'unknown', amountCop: 12000 }, origin: 'in_cloud', latencyMs: 1 }));
    render(<App store={store} extractor={extractor({ transcribe, extract })} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    await waitFor(() => expect(box.last?.state).toBe('review'));
    expect(transcribe.mock.calls[0]![0].customers).toEqual(['Rosa Pérez']);
    expect(extract.mock.calls[0]![0].customers).toEqual(['Rosa Pérez']);
    expect(screen.getByTestId('box-transcript').textContent).toBe('La caja escuchó: “Fiele doce mil a Doña Rosa”');
    expect((screen.getByTestId('draft-kind-charge') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('draft-customer') as HTMLSelectElement).value).toBe('rosa');
    expect(norm(box.last?.body)).toContain('Fiado $ 12.000');
  });

  it('nobody speaks: the web stops the box after ~4 s of streamed silence, skips transcribe and returns to idle', async () => {
    await withTimers(async () => {
      const store = createMemoryStore({ customers: [rosa] });
      const box = new FakeBox();
      const transcribe = vi.fn(async () => ({ ok: true as const, text: 'fíele doce mil a Rosa' }));
      render(<App store={store} extractor={extractor({ transcribe })} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await act(async () => box.emit('button', { press: 'short' }));
      expect(box.last?.state).toBe('listening');
      await act(async () => { for (let seq = 0; seq < 39; seq += 1) box.emit('audioChunk', { seq, pcm: pcmChunk(0) }); });
      expect(box.commands).not.toContain('stop');
      const before = box.shown.length;
      await act(async () => box.emit('audioChunk', { seq: 39, pcm: pcmChunk(0) }));
      expect(box.commands).toContain('stop');
      // Straight to not-understood: no "thinking" card in between, since there is nothing to process.
      expect(box.shown.slice(before).map((s) => s.state)).toEqual(['error']);
      expect(box.last?.title).toBe('No te entendí');
      // The clip the box still sends after the stop changes nothing and does not freeze the card.
      await act(async () => { vi.advanceTimersByTime(1_000); });
      await act(async () => box.emit('audio', clip));
      expect(transcribe).not.toHaveBeenCalled();
      expect(box.last?.title).toBe('No te entendí');
      await act(async () => { vi.advanceTimersByTime(3_200); });
      expect(box.last?.state).toBe('idle');
      expect(store.confirmCalls).toHaveLength(0);
    });
  });

  it('the no-speech limit counts from the press: a long spoken cue does not stretch it past ~4 s', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    const transcribe = vi.fn(async () => ({ ok: true as const, text: 'x' }));
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(1_000_000);
      render(<App store={store} extractor={extractor({ transcribe })} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await act(async () => box.emit('button', { press: 'short' }));
      // The cue took 3 s, so the mic opened 3 s after the press; 1 s of audio later it is 4.1 s since the press.
      now.mockReturnValue(1_004_100);
      await act(async () => { for (let seq = 0; seq < 19; seq += 1) box.emit('audioChunk', { seq, pcm: pcmChunk(0) }); });
      expect(box.commands).not.toContain('stop');
      await act(async () => box.emit('audioChunk', { seq: 19, pcm: pcmChunk(0) }));
      expect(box.commands).toContain('stop');
      await act(async () => box.emit('audio', clip));
      expect(transcribe).not.toHaveBeenCalled();
      expect(box.last?.title).toBe('No te entendí');
    } finally {
      now.mockRestore();
    }
  });

  it('speech then ~1.5 s of silence: the web stops the box and the clip is transcribed', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    const transcribe = vi.fn(async () => ({ ok: true as const, text: 'fíele doce mil a Rosa' }));
    render(<App store={store} extractor={extractor({ transcribe })} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    let seq = 0;
    await act(async () => {
      for (let i = 0; i < 3; i += 1) box.emit('audioChunk', { seq: seq++, pcm: pcmChunk(0) });
      for (let i = 0; i < 12; i += 1) box.emit('audioChunk', { seq: seq++, pcm: pcmChunk(3000) });
      for (let i = 0; i < 14; i += 1) box.emit('audioChunk', { seq: seq++, pcm: pcmChunk(0) });
    });
    expect(box.commands).not.toContain('stop');
    await act(async () => box.emit('audioChunk', { seq: seq++, pcm: pcmChunk(0) }));
    expect(box.commands.filter((c) => c === 'stop')).toHaveLength(1);
    await act(async () => box.emit('audio', clip));
    expect(transcribe).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(box.last?.state).toBe('review'));
    expect(store.confirmCalls).toHaveLength(0);
  });

  it('a typed half draft keeps Guardar disabled with a visible «Falta» hint; a box half draft never stays open', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    const ex = extractor({
      extract: async () => ({ ok: true, raw: { kind: 'charge', amountCop: 12000 }, origin: 'in_cloud', latencyMs: 1 }),
      transcribe: async () => ({ ok: true as const, text: 'fíele doce mil' }),
    });
    render(<App store={store} extractor={ex} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await speak(box);
    await waitFor(() => expect(box.last?.title).toBe('Falta el cliente'));
    expect(screen.queryByTestId('save-btn')).toBeNull();

    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'fíele doce mil' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    const hint = await screen.findByTestId('missing-hint');
    expect(hint.textContent).toContain('Falta:');
    expect(hint.textContent).toContain('cliente');
    expect((screen.getByTestId('save-btn') as HTMLButtonElement).disabled).toBe(true);
    expect(store.confirmCalls).toHaveLength(0);
  });

  it('shows a one-line note when Web Serial is unsupported', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={extractor()} lang="es" />);
    expect((await screen.findByTestId('box-unsupported')).textContent).toBe('Caja USB: solo Chrome de escritorio');
  });
});
