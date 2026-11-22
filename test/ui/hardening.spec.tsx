// @vitest-environment jsdom
// hardening.spec.tsx: security-review fixes — strict amount parsing, book-switch leak, notices, bad dates.

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { PhraseExtractor } from '../../src/ai/types.js';

afterEach(() => cleanup());

const rosa = { id: 'rosa', alias: 'Rosa' };

function fakeExtractor(overrides: Partial<PhraseExtractor> = {}): PhraseExtractor {
  return {
    configured: true,
    deviceStatus: async () => 'available',
    prepareDevice: async () => 'available',
    extract: async () => ({ ok: true, raw: { kind: 'charge' }, origin: 'on_device', latencyMs: 1 }),
    ...overrides,
  };
}

async function typeAmount(value: string) {
  const store = createMemoryStore({ customers: [rosa] });
  render(<App store={store} extractor={fakeExtractor()} lang="es" />);
  await screen.findByTestId('customer-row-rosa');
  fireEvent.click(screen.getByTestId('manual-btn'));
  fireEvent.click(await screen.findByTestId('draft-kind-charge'));
  fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
  fireEvent.input(screen.getByTestId('draft-amount'), { target: { value } });
}
const saveDisabled = () => (screen.getByTestId('save-btn') as HTMLButtonElement).disabled;

describe('strict amount parsing (F3)', () => {
  it.each(['12000', '12.000', '1.250.000', '100000000'])('accepts %s', async (value) => {
    await typeAmount(value);
    await waitFor(() => expect(saveDisabled()).toBe(false));
    expect(screen.queryByTestId('amount-error')).toBeNull();
  });

  it.each(['12.000,5', '12,5', '-5', '+5', '1e5', '12 000', '1.00', '0', '100000001'])('rejects %s', async (value) => {
    await typeAmount(value);
    await waitFor(() => expect(screen.getByTestId('amount-error')).toBeTruthy());
    expect(saveDisabled()).toBe(true);
  });
});

describe('book switch (F2)', () => {
  it('drops a pending extract from the previous book', async () => {
    const priv = createMemoryStore({ book: 'private', customers: [rosa] });
    const demo = createMemoryStore({ book: 'demo', customers: [rosa] });
    const calls: { book: string; signal: AbortSignal | undefined }[] = [];
    let resolve: (r: Awaited<ReturnType<PhraseExtractor['extract']>>) => void = () => {};
    const extractor = fakeExtractor({
      extract: (req) => {
        calls.push({ book: req.book, signal: req.signal });
        return new Promise((r) => {
          resolve = r;
        });
      },
    });
    render(<App store={priv} extractor={extractor} lang="es" openStore={async () => demo} />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a Rosa' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    fireEvent.click(screen.getByTestId('book-demo'));
    await waitFor(() => expect(screen.getByTestId('demo-banner')).toBeTruthy());
    resolve({ ok: true, raw: { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 }, origin: 'in_cloud', latencyMs: 1 });
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByTestId('draft-amount')).toBeNull();
    expect((screen.getByTestId('capture-input') as HTMLInputElement).value).toBe('');
    expect(calls.map((c) => c.book)).toEqual(['private']);
    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});

describe('disclosure and robustness (F4, F6)', () => {
  it('shows the demo notice in English and limits the phrase length', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={fakeExtractor()} lang="en" />);
    await screen.findByTestId('customer-row-rosa');
    expect(screen.getByTestId('capture-notice').textContent).toContain('fictional data');
    expect((screen.getByTestId('capture-input') as HTMLInputElement).maxLength).toBe(200);
  });

  it('shows the private notice in the private book', async () => {
    const store = createMemoryStore({ book: 'private' });
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    await waitFor(() => expect(screen.getByTestId('capture-notice').textContent).toContain('solo corre en tu equipo'));
  });

  it('renders an invalid createdAt as a dash instead of crashing', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    await store.confirm({ draftId: 'd1', customerId: 'rosa', kind: 'charge', amountCop: 1000 }, 'not-a-date');
    render(<App store={store} extractor={fakeExtractor()} lang="es" />);
    fireEvent.click(await screen.findByTestId('customer-row-rosa'));
    expect((await screen.findByTestId('history-item')).textContent).toContain('—');
  });
});
