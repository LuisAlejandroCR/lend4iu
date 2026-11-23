// draft.spec.ts: unit tests for model-output validation, customer resolution and the
// fields that block confirmation of a draft.

import { describe, expect, it } from 'vitest';
import { buildDraft, isConfirmable, normalizeName, parseSuggestion, resolveCustomer } from '../../src/ledger/suggestion.js';

const customers = [
  { id: 'c-rosa-perez', alias: 'Rosa Pérez' },
  { id: 'c-carlos', alias: 'Carlos Díaz' },
];
const twoRosas = [...customers, { id: 'c-rosa-gomez', alias: 'Rosa Gómez' }];

describe('parseSuggestion', () => {
  it('keeps a well-formed suggestion', () => {
    const parsed = parseSuggestion({ kind: 'charge', customerRef: ' doña  Rosa ', amountCop: 12000, note: 'dos panelas' });
    expect(parsed.issues).toEqual([]);
    expect(parsed.suggestion).toEqual({ kind: 'charge', customerRef: 'doña Rosa', amountCop: 12000, note: 'dos panelas' });
  });

  it('drops invalid fields and reports them', () => {
    const parsed = parseSuggestion({ kind: 'loan', amountCop: '12000', customerRef: 42 });
    expect(parsed.suggestion).toEqual({ kind: 'unknown' });
    expect(parsed.issues).toEqual(['invalid_kind', 'invalid_amount', 'invalid_customer_ref']);
  });

  it.each([null, 'text', 3, [], undefined])('treats %s as not an object', (raw) => {
    expect(parseSuggestion(raw)).toEqual({ suggestion: { kind: 'unknown' }, issues: ['not_an_object'] });
  });
});

describe('resolveCustomer', () => {
  it('ignores honorifics, accents and case', () => {
    expect(normalizeName('Doña ROSA Pérez')).toBe('rosa perez');
    expect(resolveCustomer(customers, 'doña rosa')).toEqual({ status: 'matched', customerId: 'c-rosa-perez' });
    expect(resolveCustomer(customers, 'Rosa Perez')).toEqual({ status: 'matched', customerId: 'c-rosa-perez' });
  });

  it('flags two customers sharing a first name as ambiguous', () => {
    expect(resolveCustomer(twoRosas, 'Rosa')).toEqual({ status: 'ambiguous', candidateIds: ['c-rosa-perez', 'c-rosa-gomez'] });
  });

  it('prefers a full-name match over the first-name pool', () => {
    expect(resolveCustomer(twoRosas, 'Rosa Gómez')).toEqual({ status: 'matched', customerId: 'c-rosa-gomez' });
  });

  it.each(['Rosa', 'doña Rosa', 'Doña Rosa.', 'dona rosa', 'señora Rosa', 'Sra. Rosa', 'srta Rosa', 'Señorita Rosa Pérez', 'Mrs Rosa', 'Miss rosa', 'Pérez'])(
    'resolves %j to the unique Rosa Pérez ignoring honorifics, accents and case',
    (ref) => {
      expect(resolveCustomer(customers, ref)).toEqual({ status: 'matched', customerId: 'c-rosa-perez' });
    },
  );

  it.each(['doña Rosa', 'Sra. Rosa', 'rosa'])('keeps %j ambiguous when two customers share the first name', (ref) => {
    expect(resolveCustomer(twoRosas, ref)).toEqual({ status: 'ambiguous', candidateIds: ['c-rosa-perez', 'c-rosa-gomez'] });
  });

  it('reports missing and not found', () => {
    expect(resolveCustomer(customers, undefined)).toEqual({ status: 'missing' });
    expect(resolveCustomer(customers, 'doña')).toEqual({ status: 'missing' });
    expect(resolveCustomer(customers, 'Marta')).toEqual({ status: 'not_found' });
  });
});

describe('buildDraft (CA2)', () => {
  it('a complete suggestion is confirmable', () => {
    const draft = buildDraft('d1', { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 }, customers);
    expect(isConfirmable(draft)).toBe(true);
  });

  it('missing amount blocks confirmation', () => {
    const draft = buildDraft('d1', { kind: 'charge', customerRef: 'Rosa' }, customers);
    expect(draft.missing).toEqual(['amount']);
    expect(isConfirmable(draft)).toBe(false);
  });

  it('an ambiguous customer blocks confirmation', () => {
    const draft = buildDraft('d1', { kind: 'charge', customerRef: 'Rosa', amountCop: 10000 }, twoRosas);
    expect(draft.missing).toEqual(['customer']);
  });

  it('an unknown kind blocks confirmation', () => {
    const draft = buildDraft('d1', { kind: 'unknown', customerRef: 'Rosa', amountCop: 10000 }, customers);
    expect(draft.missing).toEqual(['kind']);
  });
});
