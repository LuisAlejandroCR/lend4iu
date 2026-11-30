// @vitest-environment jsdom
// box.spec.tsx: USB box wiring with a fake BoxConnection — one confirm per draft id, no audio from the private book,
// the web keeps working after the box disconnects, and ending cards return to the start screen on a timer.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import type { BoxLike } from '../../src/ui/BoxPanel.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { BoxEvents, BoxStatus, ShowArgs } from '../../src/device/box.js';
import type { PhraseExtractor, TranscribeRequest } from '../../src/ai/types.js';
import { SETTLE_MS } from '../../src/device/controller.js';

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
    expect(box.commands).toContain('listen');
    await act(async () => box.emit('audio', clip));
    await screen.findByTestId('save-btn');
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

  it('ambiguous customer keeps the blocked warn card', async () => {
    const store = createMemoryStore({ customers: [{ id: 'r1', alias: 'Rosa Pérez' }, { id: 'r2', alias: 'Rosa Gómez' }] });
    const box = new FakeBox();
    const ex = extractor({ extract: async () => ({ ok: true, raw: { kind: 'charge', customerRef: 'doña Rosa', amountCop: 12000 }, origin: 'in_cloud', latencyMs: 1 }) });
    render(<App store={store} extractor={ex} box={box} lang="es" />);
    await screen.findByTestId('customer-row-r1');
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    await screen.findByTestId('draft-amount');
    await waitFor(() => expect(box.last?.state).toBe('warn'));
    expect(box.last?.title).toBe('Revisa en la web');
  });

  it('a proposal with neither amount nor customer shows not-understood and leaves no draft open', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    const ex = extractor({ extract: async () => ({ ok: true, raw: { kind: 'unknown' }, origin: 'in_cloud', latencyMs: 1 }) });
    render(<App store={store} extractor={ex} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await act(async () => box.emit('button', { press: 'short' }));
    await act(async () => box.emit('audio', clip));
    await waitFor(() => expect(box.last?.state).toBe('error'));
    expect(box.last?.title).toBe('No te entendí');
    expect(screen.queryByTestId('save-btn')).toBeNull();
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
    expect(screen.queryByTestId('save-btn')).toBeNull();
  });

  it('after not-understood the box returns to the start screen on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const store = createMemoryStore({ customers: [rosa] });
      const box = new FakeBox();
      render(<App store={store} extractor={extractor({ transcribe: async () => ({ ok: true as const, text: '  ' }) })} box={box} lang="es" />);
      await screen.findByTestId('customer-row-rosa');
      await act(async () => box.emit('button', { press: 'short' }));
      await act(async () => box.emit('audio', clip));
      await waitFor(() => expect(box.last?.state).toBe('error'));
      await act(async () => {
        vi.advanceTimersByTime(SETTLE_MS - 100);
      });
      expect(box.last?.state).toBe('error');
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(box.last?.state).toBe('idle');
      expect(box.last?.title).toBe('Lista');
      expect(box.commands).toEqual(['listen']);
    } finally {
      vi.useRealTimers();
    }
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

  it('shows a one-line note when Web Serial is unsupported', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={extractor()} lang="es" />);
    expect((await screen.findByTestId('box-unsupported')).textContent).toBe('Caja USB: solo Chrome de escritorio');
  });
});

describe('box screen beside the notebook', () => {
  it('shows the idle screen as soon as the box connects, before any card is sent', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const box = new FakeBox();
    box.status = 'disconnected';
    render(<App store={store} extractor={extractor()} box={box} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    expect(screen.queryByTestId('box-screen')).toBeNull();
    await act(async () => box.emit('status', 'connected'));
    expect((await screen.findByTestId('box-screen')).getAttribute('aria-label')).toBeTruthy();
  });
});
