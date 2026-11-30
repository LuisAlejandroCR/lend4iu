// @vitest-environment jsdom
// app.spec.tsx: UI behavior with an in-memory store and a fake extractor — balance, guards, fallbacks, i18n.

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { PhraseExtractor } from '../../src/ai/types.js';

afterEach(() => cleanup());

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');

function fakeExtractor(overrides: Partial<PhraseExtractor> = {}): PhraseExtractor {
  return {
    configured: true,
    deviceStatus: async () => 'available',
    prepareDevice: async () => 'available',
    extract: async () => ({
      ok: true,
      raw: { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 },
      origin: 'on_device',
      latencyMs: 1,
    }),
    ...overrides,
  };
}

const rosa = { id: 'rosa', alias: 'Rosa' };

async function manualEntry(kind: 'charge' | 'payment', amount: string) {
  fireEvent.click(screen.getByTestId('manual-btn'));
  fireEvent.click(await screen.findByTestId(`draft-kind-${kind}`));
  fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
  fireEvent.input(screen.getByTestId('draft-amount'), { target: { value: amount } });
}

describe('App', () => {
  it('manual charge 12000 then payment 5000 shows $ 7.000', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');

    await manualEntry('charge', '12000');
    expect(norm(screen.getByTestId('balance-preview').getAttribute('aria-label'))).toContain('$ 0 → $ 12.000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 12.000'));

    await manualEntry('payment', '5000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 7.000'));
    expect(screen.getByTestId('save-status').textContent).toContain('Abono guardado');
  });

  it('keeps Guardar disabled while the amount is missing', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('manual-btn'));
    fireEvent.click(await screen.findByTestId('draft-kind-charge'));
    fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
    expect((screen.getByTestId('save-btn') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.input(screen.getByTestId('draft-amount'), { target: { value: '1000' } });
    await waitFor(() => expect((screen.getByTestId('save-btn') as HTMLButtonElement).disabled).toBe(false));
  });

  it('double click on Guardar stores one movement', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await manualEntry('charge', '12000');
    const save = screen.getByTestId('save-btn');
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 12.000'));
    expect((await store.load()).movements).toHaveLength(1);
    expect(store.confirmCalls).toHaveLength(1);
  });

  it('keeps the draft on a storage error and retries with the same draft id', async () => {
    const store = createMemoryStore({ customers: [rosa], failConfirmTimes: 1 });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await manualEntry('charge', '3000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(screen.getByTestId('save-status').textContent).toContain('No se pudo guardar'));
    expect(screen.getByTestId('save-btn').textContent).toBe('Reintentar');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 3.000'));
    expect(store.confirmCalls[0]?.draftId).toBe(store.confirmCalls[1]?.draftId);
  });

  it('explains an overpayment rejection in plain words', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await manualEntry('payment', '5000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('save-status').textContent)).toContain('El abono supera la deuda de $ 0'));
  });

  it('with the extractor not configured, manual entry still works', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor({ configured: false })} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    expect(screen.getByTestId('ai-status').textContent).toBe('IA no configurada');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a Rosa' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await screen.findByTestId('draft-amount');
    expect(screen.getByTestId('save-status').textContent).toContain('IA no está configurada');
    expect(screen.getByTestId('origin-badge').textContent).toBe('Manual');
    await manualEntry('charge', '2000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 2.000'));
  });

  it('a proposal prefills the draft, shows its origin and still needs Guardar', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a doña Rosa' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await waitFor(() => expect(screen.getByTestId('origin-badge').textContent).toBe('En el equipo'));
    expect(norm(screen.getByTestId('balance-preview').textContent)).toContain('$ 12.000');
    fireEvent.click(screen.getByTestId('edit-btn'));
    expect((screen.getByTestId('draft-amount') as HTMLInputElement).value).toBe('12000');
    expect((await store.load()).movements).toHaveLength(0);
  });

  it('clears the typed phrase once a proposal opens a draft', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a doña Rosa' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await screen.findByTestId('origin-badge');
    await waitFor(() => expect((screen.getByTestId('capture-input') as HTMLInputElement).value).toBe(''));
  });

  it('keeps the typed phrase when extraction fails', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const extractor = fakeExtractor({ extract: async () => ({ ok: false, error: 'timeout' }) });
    render(<App store={store} extractor={extractor} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a Rosa' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await waitFor(() => expect(screen.getByTestId('save-status').textContent).toContain('La IA tardó demasiado'));
    expect((screen.getByTestId('capture-input') as HTMLInputElement).value).toBe('Fíele doce mil a Rosa');
  });

  it('does not show the redundant proposal toast but announces the draft politely', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a doña Rosa' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await screen.findByTestId('origin-badge');
    expect(screen.getByTestId('save-status').textContent).not.toContain('Revisa la propuesta');
    await waitFor(() => expect(screen.getByTestId('draft-ready').textContent).toBe('Revisar antes de guardar'));
  });

  it('toggles to English labels', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    expect(screen.getByTestId('propose-btn').textContent).toBe('Proponer');
    fireEvent.click(screen.getByTestId('lang-toggle'));
    await waitFor(() => expect(screen.getByTestId('propose-btn').textContent).toBe('Propose'));
    expect(screen.getByTestId('manual-btn').textContent).toBe('Manual entry');
    expect(screen.getByTestId('chip-example1').textContent).toBe('Lend twelve thousand to Rosa');
  });

  it('retranslates an existing receipt when the language changes', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await manualEntry('charge', '12000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(screen.getByTestId('save-status').textContent).toContain('Fiado guardado'));
    fireEvent.click(screen.getByTestId('lang-toggle'));
    expect(screen.getByTestId('save-status').textContent).toContain('Credit saved');
  });

  it('corrects the last movement: original struck through, reversal linked, balance back', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await manualEntry('charge', '12000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 12.000'));

    fireEvent.click(screen.getByTestId('customer-row-rosa'));
    fireEvent.click(await screen.findByTestId('reverse-btn'));
    fireEvent.click(await screen.findByTestId('confirm-ok'));
    await waitFor(() => expect(screen.getAllByTestId('history-item')).toHaveLength(2));
    expect(norm(screen.getByTestId('detail-balance-rosa').textContent)).toBe('$ 0');
    expect(document.querySelectorAll('.history s')).toHaveLength(1);
    expect(screen.queryByTestId('reverse-btn')).toBeNull();
  });

  it('resets the demo after confirmation', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    await manualEntry('charge', '12000');
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 12.000'));
    fireEvent.click(screen.getByTestId('reset-demo'));
    fireEvent.click(await screen.findByTestId('confirm-ok'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 0'));
  });
});
