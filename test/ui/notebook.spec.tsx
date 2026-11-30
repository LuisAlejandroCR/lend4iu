// @vitest-environment jsdom
// notebook.spec.tsx: the "living notebook" view — tabs with ledger balances, ink lines, struck reversals,
// a pencil draft that never moves the framed balance, and no invented origin stamps on saved lines.

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { NotebookView } from '../../src/ui/NotebookView.js';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import { makeT } from '../../src/i18n/index.js';
import type { LedgerState } from '../../src/ledger/ledger.js';
import type { PhraseExtractor } from '../../src/ai/types.js';

afterEach(() => cleanup());

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');
const t = makeT('es');

const ledger: LedgerState = {
  customers: [{ id: 'rosa', alias: 'Rosa' }, { id: 'julio', alias: 'Don Julio' }],
  movements: [
    { id: 'm1', customerId: 'rosa', kind: 'charge', amountCop: 12000, createdAt: '2026-11-03T10:00:00.000Z' },
    { id: 'm2', customerId: 'rosa', kind: 'payment', amountCop: 5000, createdAt: '2026-11-11T10:00:00.000Z' },
    { id: 'm3', customerId: 'rosa', kind: 'charge', amountCop: 8000, createdAt: '2026-11-12T10:00:00.000Z' },
    { id: 'm4', customerId: 'rosa', kind: 'payment', amountCop: 8000, createdAt: '2026-11-12T11:00:00.000Z', reversesId: 'm3' },
    { id: 'm5', customerId: 'julio', kind: 'charge', amountCop: 120000, createdAt: '2026-11-05T10:00:00.000Z' },
  ],
};

describe('NotebookView', () => {
  it('shows one tab per customer with the ledger balance and switches page on click', () => {
    let selected = '';
    render(<NotebookView ledger={ledger} customerId="rosa" draft={null} t={t} lang="es" onSelect={(id) => { selected = id; }} onReverse={() => {}} onNew={() => {}} />);
    expect(norm(screen.getByTestId('customer-row-rosa').textContent)).toContain('$ 7.000');
    expect(norm(screen.getByTestId('customer-row-julio').textContent)).toContain('$ 120.000');
    expect(screen.getByTestId('customer-row-rosa').getAttribute('aria-current')).toBe('page');
    fireEvent.click(screen.getByTestId('customer-row-julio'));
    expect(selected).toBe('julio');
  });

  it('writes lines oldest first, strikes the reversed original and writes the reversal below it', () => {
    render(<NotebookView ledger={ledger} customerId="rosa" draft={null} t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}} />);
    const lines = screen.getAllByTestId('history-item');
    expect(lines.map((l) => l.dataset.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(lines[0]!.className).toContain('ink-charge');
    expect(lines[1]!.className).toContain('ink-payment');
    expect(lines[1]!.textContent).toContain('✓');
    expect(lines[2]!.className).toContain('struck');
    expect(lines[2]!.querySelector('s')).not.toBeNull();
    expect(norm(lines[3]!.textContent)).toContain('Reversión');
    expect(norm(screen.getByTestId('nb-balance').textContent)).toContain('$ 7.000');
  });

  it('saved lines carry no origin stamp because the ledger does not store one', () => {
    render(<NotebookView ledger={ledger} customerId="rosa" draft={null} t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}} />);
    expect(screen.queryAllByTestId('nb-stamp')).toHaveLength(0);
  });

  it('a draft for this customer is in pencil with ? and its origin, and the framed balance does not move', () => {
    render(
      <NotebookView ledger={ledger} customerId="rosa" t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}}
        draft={{ customerId: 'rosa', kind: 'charge', amountCop: 8000, origin: 'unverified' }} />,
    );
    const pencil = screen.getByTestId('nb-draft');
    expect(pencil.className).toContain('pencil');
    expect(pencil.textContent).toContain('?');
    expect(norm(pencil.textContent)).toContain('$ 8.000');
    expect(screen.getByTestId('nb-stamp').textContent).toBe('Sin verificar');
    expect(norm(screen.getByTestId('nb-balance').textContent)).toContain('$ 7.000');
  });

  it('a draft without amount says the amount is missing, never 0', () => {
    render(
      <NotebookView ledger={ledger} customerId="rosa" t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}}
        draft={{ customerId: 'rosa', kind: 'charge', amountCop: null, origin: 'in_cloud' }} />,
    );
    const pencil = screen.getByTestId('nb-draft');
    expect(norm(pencil.textContent)).toContain('falta monto');
    expect(norm(pencil.textContent)).not.toContain('$ 0');
  });

  it('a draft for another customer is not written on this page', () => {
    render(
      <NotebookView ledger={ledger} customerId="julio" t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}}
        draft={{ customerId: 'rosa', kind: 'charge', amountCop: 8000, origin: 'manual' }} />,
    );
    expect(screen.queryByTestId('nb-draft')).toBeNull();
  });

  it('filters lines by charge, payment and reversal once the page is full', () => {
    const long: LedgerState = {
      customers: [{ id: 'rosa', alias: 'Rosa' }],
      movements: [
        ...ledger.movements.filter((m) => m.customerId === 'rosa'),
        { id: 'm6', customerId: 'rosa', kind: 'charge', amountCop: 2000, createdAt: '2026-11-13T10:00:00.000Z' },
        { id: 'm7', customerId: 'rosa', kind: 'payment', amountCop: 1000, createdAt: '2026-11-14T10:00:00.000Z' },
      ],
    };
    render(<NotebookView ledger={long} customerId="rosa" draft={null} t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}} />);
    const ids = () => screen.getAllByTestId('history-item').map((l) => l.dataset.id);
    fireEvent.change(screen.getByTestId('nb-filter'), { target: { value: 'charge' } });
    expect(ids()).toEqual(['m1', 'm6']);
    fireEvent.change(screen.getByTestId('nb-filter'), { target: { value: 'payment' } });
    expect(ids()).toEqual(['m2', 'm7']);
    fireEvent.change(screen.getByTestId('nb-filter'), { target: { value: 'reversal' } });
    expect(ids()).toEqual(['m3', 'm4']);
    fireEvent.change(screen.getByTestId('nb-filter'), { target: { value: 'all' } });
    expect(ids()).toEqual(['m2', 'm3', 'm4', 'm6', 'm7']);
    expect(norm(screen.getByTestId('nb-balance').textContent)).toContain('$ 8.000');
  });

  it('hides the filter while every line fits on the page', () => {
    render(<NotebookView ledger={ledger} customerId="rosa" draft={null} t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}} />);
    expect(screen.queryByTestId('nb-filter')).toBeNull();
  });

  it('offers «Corregir último» only for a movement written in this session', () => {
    const props = { customerId: 'rosa', draft: null, t, lang: 'es', book: 'demo', onSelect: () => {}, onReverse: () => {}, onNew: () => {} };
    const { rerender } = render(<NotebookView ledger={{ customers: [], movements: [] }} {...props} />);
    rerender(<NotebookView ledger={ledger} {...props} />);
    expect(screen.queryByTestId('reverse-btn')).toBeNull();
    const added: LedgerState = { ...ledger, movements: [...ledger.movements, { id: 'n1', customerId: 'rosa', kind: 'charge', amountCop: 3000, createdAt: '2026-11-20T10:00:00.000Z' }] };
    rerender(<NotebookView ledger={added} {...props} />);
    expect(screen.getByTestId('reverse-btn')).toBeTruthy();
  });

  it('writes only the last 5 lines and says how many earlier ones are in the CSV', () => {
    const many: LedgerState = {
      customers: [{ id: 'rosa', alias: 'Rosa' }],
      movements: Array.from({ length: 8 }, (_, i) => ({
        id: `x${i}`, customerId: 'rosa', kind: 'charge' as const, amountCop: 1000, createdAt: `2026-11-0${i + 1}T10:00:00.000Z`,
      })),
    };
    render(<NotebookView ledger={many} customerId="rosa" draft={null} t={t} lang="es" onSelect={() => {}} onReverse={() => {}} onNew={() => {}} />);
    expect(screen.getAllByTestId('history-item').map((l) => l.dataset.id)).toEqual(['x3', 'x4', 'x5', 'x6', 'x7']);
    expect(screen.getByTestId('nb-earlier').textContent).toContain('3 anteriores');
    expect(norm(screen.getByTestId('nb-balance').textContent)).toContain('$ 8.000');
  });

  it('renders in English', () => {
    render(<NotebookView ledger={ledger} customerId="rosa" draft={null} t={makeT('en')} lang="en" onSelect={() => {}} onReverse={() => {}} onNew={() => {}} />);
    expect(norm(screen.getAllByTestId('history-item')[3]!.textContent)).toContain('Reversal');
    expect(screen.getByTestId('nb-balance').textContent).toContain('Balance');
  });
});

describe('App with the notebook', () => {
  const extractor: PhraseExtractor = {
    configured: false,
    deviceStatus: async () => 'unavailable',
    prepareDevice: async () => 'unavailable',
    extract: async () => ({ ok: false, reason: 'not_configured' }) as never,
  };

  it('shows the notebook above the unchanged customer list and inks a saved charge', async () => {
    const store = createMemoryStore({ customers: [{ id: 'rosa', alias: 'Rosa' }] });
    render(<App store={store} extractor={extractor} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    expect(screen.getByTestId('notebook')).toBeTruthy();
    fireEvent.click(screen.getByTestId('manual-btn'));
    fireEvent.click(await screen.findByTestId('draft-kind-charge'));
    fireEvent.change(screen.getByTestId('draft-customer'), { target: { value: 'rosa' } });
    fireEvent.input(screen.getByTestId('draft-amount'), { target: { value: '12000' } });
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('nb-balance').textContent)).toContain('$ 12.000'));
    expect(screen.getAllByTestId('history-item')).toHaveLength(1);
  });
});

describe('NotebookView floating slot', () => {
  it('keeps the floating card mounted when the first customer appears', () => {
    const empty: LedgerState = { customers: [], movements: [] };
    const card = <input data-testid="probe" />;
    const props = { draft: null, t, lang: 'es', onSelect: () => {}, onReverse: () => {}, onNew: () => {}, floating: card, customerId: null };
    const { rerender } = render(<NotebookView ledger={empty} {...props} />);
    const before = screen.getByTestId('probe');
    rerender(<NotebookView ledger={{ customers: [{ id: 'l', alias: 'Lucía' }], movements: [] }} {...props} />);
    expect(screen.getByTestId('probe')).toBe(before);
  });
});

describe('confirmation sheet', () => {
  const extractor: PhraseExtractor = {
    configured: true,
    deviceStatus: async () => 'available',
    prepareDevice: async () => 'available',
    extract: async () => ({ ok: true, raw: { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 }, origin: 'on_device', latencyMs: 1 }),
  };

  it('asks in one handwritten line, keeps the balance until Confirmar, and saves once', async () => {
    const store = createMemoryStore({ customers: [{ id: 'rosa', alias: 'Rosa' }] });
    render(<App store={store} extractor={extractor} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'Fíele doce mil a Rosa' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await waitFor(() => expect(norm(document.querySelector('.sheet-line')?.textContent)).toBe('Fiado $ 12.000 a Rosa'));
    expect(screen.queryByTestId('draft-amount')).toBeNull();
    expect(screen.queryByTestId('new-customer-details')).toBeNull();
    expect(norm(screen.getByTestId('nb-balance').textContent)).toContain('$ 0');
    fireEvent.click(screen.getByTestId('save-btn'));
    fireEvent.click(screen.getByTestId('save-btn'));
    await waitFor(() => expect(norm(screen.getByTestId('nb-balance').textContent)).toContain('$ 12.000'));
    expect((await store.load()).movements).toHaveLength(1);
  });
});
