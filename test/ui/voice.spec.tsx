// @vitest-environment jsdom
// voice.spec.tsx: push-to-talk flow through the App with a fake voice platform whose listen resolves on release.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { AudioClip, PhraseExtractor } from '../../src/ai/types.js';
import type { VoicePlatform } from '../../src/voice/types.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const rosa = { id: 'rosa', alias: 'Rosa' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const HOLD_MS = 340;
const SETTLED = /Esperando tu confirmación|mantén apretado el micrófono|Waiting for your confirmation|press and hold the mic/;

function harness(words: string[]) {
  let turn = 0;
  const spoken: string[] = [];
  const close = vi.fn();
  const listen = vi.fn();
  const platform: VoicePlatform = {
    supported: () => true,
    open: vi.fn(async () => ({
      close,
      listen: (signal: AbortSignal, release?: Promise<void>) => new Promise<AudioClip | null>((resolve, reject) => {
        listen();
        const abort = () => reject(new DOMException('Aborted', 'AbortError'));
        if (signal.aborted) { abort(); return; }
        signal.addEventListener('abort', abort, { once: true });
        void release?.then(() => { signal.removeEventListener('abort', abort); resolve({ mimeType: 'audio/wav', data: 'UklGRg==' }); });
      }),
      speak: async (text: string) => { spoken.push(text); },
    })),
  };
  const extractor: PhraseExtractor = {
    configured: true,
    deviceStatus: async () => 'available',
    prepareDevice: async () => 'available',
    transcribe: vi.fn<NonNullable<PhraseExtractor['transcribe']>>(async () => ({ ok: true, text: words[turn++]! })),
    extract: vi.fn<PhraseExtractor['extract']>(async (request) => ({ ok: true, origin: 'on_device', latencyMs: 1,
      raw: { kind: /abono|abonó|paid|payment/i.test(request.text) ? 'payment' : 'charge', customerRef: 'Rosa', amountCop: /cinco|five/.test(request.text) ? 5000 : /seis|six/.test(request.text) ? 6000 : 12000 },
    })),
  };
  return { platform, extractor, spoken, close, listen };
}

const talk = () => screen.getByTestId('voice-talk');
const phaseText = () => screen.getByTestId('voice-phase').textContent ?? '';

async function speakTurn() {
  fireEvent.pointerDown(talk());
  await waitFor(() => expect(talk().getAttribute('aria-pressed')).toBe('true'));
  await sleep(HOLD_MS);
  fireEvent.pointerUp(talk());
  await waitFor(() => expect(phaseText()).toMatch(SETTLED), { timeout: 4000 });
  await waitFor(() => expect(talk().getAttribute('aria-pressed')).toBe('false'));
}

async function mount(h: ReturnType<typeof harness>, options: { lang?: 'es' | 'en'; store?: ReturnType<typeof createMemoryStore> } = {}) {
  const store = options.store ?? createMemoryStore({ customers: [rosa] });
  render(<App store={store} extractor={h.extractor} voicePlatform={h.platform} lang={options.lang ?? 'es'} />);
  await screen.findByTestId('customer-row-rosa');
  return store;
}

describe('push-to-talk notebook', () => {
  it('records a charge and a payment, reusing one mic session and announcing only persisted entries', async () => {
    const h = harness(['Fíele doce mil a Rosa', 'confirmo', 'Rosa abonó cinco mil', 'confirmo']);
    const store = await mount(h);
    await speakTurn();
    await speakTurn();
    await waitFor(async () => expect((await store.load()).movements).toHaveLength(1));
    await speakTurn();
    await speakTurn();
    await waitFor(async () => expect((await store.load()).movements).toHaveLength(2));
    expect(screen.getByTestId('balance-rosa').textContent).toContain('7.000');
    expect(h.spoken.filter((text) => text.startsWith('Movimiento guardado'))).toHaveLength(2);
    expect(h.spoken).toContain('Movimiento guardado. Rosa queda debiendo 7.000 pesos.');
    expect(h.platform.open).toHaveBeenCalledTimes(1);
    expect(h.close).not.toHaveBeenCalled();
    cleanup();
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('requires another readback and confirmation after correcting an amount', async () => {
    const h = harness(['Fíele doce mil a Rosa', 'corrige el monto', 'seis mil', 'confirmo']);
    const store = await mount(h);
    for (let i = 0; i < 4; i += 1) await speakTurn();
    await waitFor(async () => expect((await store.load()).movements.map((m) => m.amountCop)).toEqual([6000]));
    expect(h.spoken.some((text) => text.includes('Fiado de 6.000 pesos'))).toBe(true);
  });

  it('does not save from cancellation', async () => {
    const h = harness(['Fíele doce mil a Rosa', 'cancela', 'confirmo']);
    const store = await mount(h);
    for (let i = 0; i < 3; i += 1) await speakTurn();
    expect((await store.load()).movements).toHaveLength(0);
    expect(h.spoken.some((text) => text.startsWith('Movimiento guardado'))).toBe(false);
  });

  it('a short tap sends no audio and speaks the hold hint', async () => {
    const h = harness([]);
    await mount(h);
    fireEvent.pointerDown(talk());
    await waitFor(() => expect(h.listen).toHaveBeenCalled());
    fireEvent.pointerUp(talk());
    await waitFor(() => expect(h.spoken).toEqual(['Mantén apretado el botón mientras hablas.']));
    expect(h.extractor.transcribe).not.toHaveBeenCalled();
  });

  it('pointercancel sends nothing', async () => {
    const h = harness(['Fíele doce mil a Rosa']);
    await mount(h);
    fireEvent.pointerDown(talk());
    await waitFor(() => expect(h.listen).toHaveBeenCalled());
    await sleep(HOLD_MS);
    fireEvent.pointerCancel(talk());
    await waitFor(() => expect(talk().getAttribute('aria-pressed')).toBe('false'));
    await sleep(50);
    expect(h.extractor.transcribe).not.toHaveBeenCalled();
    expect(h.spoken).toEqual([]);
  });

  it('keyboard hold with Space records and releases on keyup', async () => {
    const h = harness(['Fíele doce mil a Rosa']);
    await mount(h);
    fireEvent.keyDown(talk(), { key: ' ' });
    await waitFor(() => expect(h.listen).toHaveBeenCalled());
    fireEvent.keyDown(talk(), { key: ' ', repeat: true });
    expect(talk().getAttribute('aria-pressed')).toBe('true');
    await sleep(HOLD_MS);
    fireEvent.keyUp(talk(), { key: ' ' });
    await screen.findByTestId('draft-amount');
    expect(h.extractor.transcribe).toHaveBeenCalledTimes(1);
    expect(h.listen).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft and does not announce success after a storage failure', async () => {
    const h = harness(['Fíele doce mil a Rosa', 'confirmo']);
    const store = await mount(h, { lang: 'en', store: createMemoryStore({ customers: [rosa], failConfirmTimes: 1 }) });
    await speakTurn();
    await speakTurn();
    await waitFor(() => expect(h.spoken.some((text) => text.startsWith('I could not save'))).toBe(true));
    expect((await store.load()).movements).toHaveLength(0);
    expect(screen.getByTestId('draft-amount')).toBeTruthy();
    expect(h.spoken.some((text) => text.startsWith('Entry saved'))).toBe(false);
  });

  it('disables microphone access in the private notebook', async () => {
    const h = harness([]);
    render(<App store={createMemoryStore({ book: 'private' })} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    expect((talk() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.pointerDown(talk());
    fireEvent.keyDown(talk(), { key: ' ' });
    expect(h.platform.open).not.toHaveBeenCalled();
    expect(h.extractor.transcribe).not.toHaveBeenCalled();
  });

  it('shows a permission error and retains manual entry', async () => {
    const h = harness([]);
    h.platform.open = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
    await mount(h);
    fireEvent.pointerDown(talk());
    await screen.findByTestId('voice-error');
    expect((screen.getByTestId('manual-btn') as HTMLButtonElement).disabled).toBe(false);
    expect(h.extractor.transcribe).not.toHaveBeenCalled();
  });

  it('ignores a late spoken confirmation after the session is stopped', async () => {
    const h = harness(['confirmo']);
    let finish!: (value: { ok: true; text: string }) => void;
    h.extractor.transcribe = vi.fn<NonNullable<PhraseExtractor['transcribe']>>(() => new Promise((resolve) => { finish = resolve; }));
    const store = await mount(h);
    fireEvent.click(screen.getByTestId('manual-btn'));
    fireEvent.click(await screen.findByTestId('draft-kind-charge'));
    fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
    fireEvent.input(screen.getByTestId('draft-amount'), { target: { value: '12000' } });
    fireEvent.pointerDown(talk());
    await sleep(HOLD_MS);
    fireEvent.pointerUp(talk());
    await waitFor(() => expect(h.extractor.transcribe).toHaveBeenCalled());
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    finish({ ok: true, text: 'confirmo' });
    await waitFor(() => expect(h.close).toHaveBeenCalled());
    await sleep(30);
    expect((await store.load()).movements).toHaveLength(0);
    expect(h.spoken).toEqual([]);
  });

  it('ignores in-flight audio after switching to the private notebook', async () => {
    const demo = createMemoryStore({ customers: [rosa] });
    const privateBook = createMemoryStore({ book: 'private' });
    const h = harness(['Fíele doce mil a Rosa']);
    let finish!: (value: { ok: true; text: string }) => void;
    h.extractor.transcribe = vi.fn<NonNullable<PhraseExtractor['transcribe']>>(() => new Promise((resolve) => { finish = resolve; }));
    render(<App store={demo} openStore={async () => privateBook} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.pointerDown(talk());
    await sleep(HOLD_MS);
    fireEvent.pointerUp(talk());
    await waitFor(() => expect(h.extractor.transcribe).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('book-private'));
    await waitFor(() => expect(screen.queryByTestId('demo-banner')).toBeNull());
    finish({ ok: true, text: 'Fíele doce mil a Rosa' });
    await waitFor(() => expect(h.close).toHaveBeenCalled());
    expect(h.extractor.extract).not.toHaveBeenCalled();
    expect(screen.queryByTestId('draft-amount')).toBeNull();
  });
});

describe('composer bar contract', () => {
  it('puts manual entry, the text field and the mic in one bar, with the AI status pill under it', async () => {
    const h = harness([]);
    await mount(h);
    expect(talk().getAttribute('aria-label')).toBe('Mantén apretado para hablar');
    expect(talk().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const bar = talk().closest('.composer')!;
    expect(bar.contains(screen.getByTestId('capture-input'))).toBe(true);
    expect(bar.contains(screen.getByTestId('manual-btn'))).toBe(true);
    const card = bar.closest('.voice-control')!;
    expect(card.contains(screen.getByTestId('ai-status'))).toBe(true);
    expect(card.contains(screen.getByTestId('voice-phase'))).toBe(true);
    expect(document.querySelector('.model-status')).toBeNull();
  });

  it('swaps the mic for the send arrow while text is typed, and back when cleared', async () => {
    const h = harness([]);
    await mount(h);
    expect(screen.queryByTestId('propose-btn')).toBeNull();
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a Rosa' } });
    expect(screen.queryByTestId('voice-talk')).toBeNull();
    expect(screen.getByTestId('propose-btn').getAttribute('aria-label')).toBe('Proponer');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: '  ' } });
    expect(screen.queryByTestId('propose-btn')).toBeNull();
    expect(talk()).toBeTruthy();
  });

  it('is English when the language is English', async () => {
    const h = harness([]);
    await mount(h, { lang: 'en' });
    expect(talk().getAttribute('aria-label')).toBe('Press and hold to talk');
  });
});
