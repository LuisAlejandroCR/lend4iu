// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { PhraseExtractor } from '../../src/ai/types.js';
import type { VoicePlatform } from '../../src/voice/types.js';

afterEach(cleanup);
const rosa = { id: 'rosa', alias: 'Rosa' };

function harness(words: string[]) {
  let turn = 0;
  const spoken: string[] = [];
  const close = vi.fn();
  const platform: VoicePlatform = {
    supported: () => true,
    open: async () => ({
      close,
      listen: async () => turn < words.length ? { mimeType: 'audio/wav', data: 'UklGRg==' } : null,
      speak: async (text) => { spoken.push(text); },
    }),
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
  return { platform, extractor, spoken, close };
}

describe('hands-free notebook', () => {
  it('records a charge and payment after one start click, announcing only persisted entries', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const h = harness(['Fíele doce mil a Rosa', 'confirmo', 'Rosa abonó cinco mil', 'confirmo', 'confirmo']);
    render(<App store={store} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('voice-toggle'));
    await waitFor(() => expect(h.close).toHaveBeenCalled(), { timeout: 6000 });
    expect((await store.load()).movements).toHaveLength(2);
    expect(screen.getByTestId('balance-rosa').textContent).toContain('7.000');
    expect(h.spoken.filter((text) => text.startsWith('Movimiento guardado'))).toHaveLength(2);
    expect(h.spoken).toContain('Movimiento guardado. Rosa queda debiendo 7.000 pesos.');
  });

  it('requires another readback and confirmation after correcting an amount', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const h = harness(['Fíele doce mil a Rosa', 'corrige el monto', 'seis mil', 'confirmo']);
    render(<App store={store} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('voice-toggle'));
    await waitFor(() => expect(h.close).toHaveBeenCalled(), { timeout: 6000 });
    expect((await store.load()).movements.map((m) => m.amountCop)).toEqual([6000]);
    expect(h.spoken.some((text) => text.includes('Fiado de 6.000 pesos'))).toBe(true);
  });

  it('does not save from silence or cancellation', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const h = harness(['Fíele doce mil a Rosa', 'cancela']);
    render(<App store={store} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('voice-toggle'));
    await waitFor(() => expect(h.close).toHaveBeenCalled(), { timeout: 5000 });
    expect((await store.load()).movements).toHaveLength(0);
    expect(h.spoken.some((text) => text.startsWith('Movimiento guardado'))).toBe(false);
  });

  it('keeps the draft and does not announce success after a storage failure', async () => {
    const store = createMemoryStore({ customers: [rosa], failConfirmTimes: 1 });
    const h = harness(['Fíele doce mil a Rosa', 'confirmo']);
    render(<App store={store} extractor={h.extractor} voicePlatform={h.platform} lang="en" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('voice-toggle'));
    await waitFor(() => expect(h.close).toHaveBeenCalled(), { timeout: 5000 });
    expect((await store.load()).movements).toHaveLength(0);
    expect(screen.getByTestId('save-btn')).toBeTruthy();
    expect(h.spoken.some((text) => text.startsWith('Entry saved'))).toBe(false);
    expect(h.spoken.some((text) => text.startsWith('I could not save'))).toBe(true);
  });

  it('disables microphone access in the private notebook', async () => {
    const h = harness([]);
    const open = vi.spyOn(h.platform, 'open');
    render(<App store={createMemoryStore({ book: 'private' })} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    expect((screen.getByTestId('voice-toggle') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('voice-toggle'));
    expect(open).not.toHaveBeenCalled();
    expect(h.extractor.transcribe).not.toHaveBeenCalled();
  });

  it('shows a permission error and retains manual entry', async () => {
    const h = harness([]);
    h.platform.open = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
    render(<App store={createMemoryStore({ customers: [rosa] })} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    fireEvent.click(screen.getByTestId('voice-toggle'));
    await screen.findByTestId('voice-error');
    expect((screen.getByTestId('manual-btn') as HTMLButtonElement).disabled).toBe(false);
    expect(h.extractor.transcribe).not.toHaveBeenCalled();
  });

  it('ignores a late spoken confirmation after stopping the session', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const h = harness(['confirmo']);
    let finish!: (value: { ok: true; text: string }) => void;
    h.extractor.transcribe = vi.fn<NonNullable<PhraseExtractor['transcribe']>>(() => new Promise((resolve) => { finish = resolve; }));
    render(<App store={store} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('manual-btn'));
    fireEvent.click(await screen.findByTestId('draft-kind-charge'));
    fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
    fireEvent.input(screen.getByTestId('draft-amount'), { target: { value: '12000' } });
    fireEvent.click(screen.getByTestId('voice-toggle'));
    await waitFor(() => expect(h.extractor.transcribe).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('voice-toggle'));
    finish({ ok: true, text: 'confirmo' });
    await waitFor(() => expect(h.close).toHaveBeenCalled());
    expect((await store.load()).movements).toHaveLength(0);
    expect(h.spoken.some((text) => text.startsWith('Movimiento guardado'))).toBe(false);
  });

  it('ignores in-flight audio after switching to the private notebook', async () => {
    const demo = createMemoryStore({ customers: [rosa] });
    const privateBook = createMemoryStore({ book: 'private' });
    const h = harness(['Fíele doce mil a Rosa']);
    let finish!: (value: { ok: true; text: string }) => void;
    h.extractor.transcribe = vi.fn<NonNullable<PhraseExtractor['transcribe']>>(() => new Promise((resolve) => { finish = resolve; }));
    render(<App store={demo} openStore={async () => privateBook} extractor={h.extractor} voicePlatform={h.platform} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('voice-toggle'));
    await waitFor(() => expect(h.extractor.transcribe).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('book-private'));
    await waitFor(() => expect(screen.queryByTestId('demo-banner')).toBeNull());
    finish({ ok: true, text: 'Fíele doce mil a Rosa' });
    await waitFor(() => expect(h.close).toHaveBeenCalled());
    expect(h.extractor.extract).not.toHaveBeenCalled();
    expect(screen.queryByTestId('draft-amount')).toBeNull();
  });

  describe('explicit end of turn', () => {
    function manual(silenceMs: number | null) {
      let release: (() => void) | undefined;
      let listens = 0;
      const endTurn = vi.fn(() => release?.());
      const platform: VoicePlatform = {
        supported: () => true,
        open: async () => ({
          close: () => {},
          endTurn,
          listen: (signal) => {
            if (listens++ > 0) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
            return new Promise((resolve) => {
              const clip = { mimeType: 'audio/wav' as const, data: 'UklGRg==' };
              release = () => resolve(clip);
              if (silenceMs !== null) setTimeout(release, silenceMs);
            });
          },
          speak: async () => {},
        }),
      };
      const extractor: PhraseExtractor = {
        configured: true,
        deviceStatus: async () => 'available',
        prepareDevice: async () => 'available',
        transcribe: vi.fn<NonNullable<PhraseExtractor['transcribe']>>(async () => ({ ok: true, text: 'Fíele doce mil a Rosa' })),
        extract: vi.fn<PhraseExtractor['extract']>(async () => ({ ok: true, origin: 'on_device', latencyMs: 1,
          raw: { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 } })),
      };
      return { platform, extractor, endTurn };
    }

    it('hides the done button while idle', async () => {
      const m = manual(null);
      render(<App store={createMemoryStore({ customers: [rosa] })} extractor={m.extractor} voicePlatform={m.platform} lang="en" />);
      await screen.findByTestId('customer-row-rosa');
      expect(screen.queryByTestId('voice-done')).toBeNull();
      expect(screen.getByTestId('voice-toggle').textContent).toContain('Talk');
    });

    it('ends the turn immediately when the done button is pressed and proposes once', async () => {
      const m = manual(null);
      render(<App store={createMemoryStore({ customers: [rosa] })} extractor={m.extractor} voicePlatform={m.platform} lang="en" />);
      await screen.findByTestId('customer-row-rosa');
      fireEvent.click(screen.getByTestId('voice-toggle'));
      fireEvent.click(await screen.findByTestId('voice-done'));
      expect(m.endTurn).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(m.extractor.transcribe).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(m.extractor.extract).toHaveBeenCalledTimes(1));
      expect(m.extractor.extract).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId('voice-toggle'));
    });

    it('keeps the silence fallback when the button is never pressed', async () => {
      const m = manual(30);
      render(<App store={createMemoryStore({ customers: [rosa] })} extractor={m.extractor} voicePlatform={m.platform} lang="en" />);
      await screen.findByTestId('customer-row-rosa');
      fireEvent.click(screen.getByTestId('voice-toggle'));
      await waitFor(() => expect(m.extractor.transcribe).toHaveBeenCalledTimes(1));
      expect(m.endTurn).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('voice-toggle'));
    });
  });
});
