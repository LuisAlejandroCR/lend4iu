// matching.invariant.spec.ts: customer resolution and repair properties for any notebook — an alias said exactly
// always finds its own customer, a match always shares a near word with what was heard, adding customers never
// turns ambiguity into a confident match, and repair is idempotent.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { repairSuggestion } from '../../src/ledger/lexicon.js';
import { nearToken } from '../../src/ledger/fuzzy.js';
import { normalizeName, parseSuggestion, resolveCustomer } from '../../src/ledger/suggestion.js';
import type { Customer } from '../../src/ledger/ledger.js';

const first = fc.constantFrom('Rosa', 'Rossa', 'Marta', 'Martha', 'Carlos', 'Carla', 'Luz', 'Jairo', 'Jaime', 'Ana', 'Anna');
const last = fc.constantFrom('', 'Pérez', 'Peres', 'Gómez', 'Díaz', 'Ruiz', 'León');
const alias = fc.tuple(first, last).map(([f, l]) => `${f} ${l}`.trim());
const notebook = fc
  .uniqueArray(alias, { minLength: 1, maxLength: 8, selector: (a) => normalizeName(a) })
  .map((aliases) => aliases.map((a, i): Customer => ({ id: `c${i}`, alias: a })));

describe('customer matching invariants', () => {
  it('an alias said exactly resolves to its own customer', () => {
    fc.assert(
      fc.property(notebook, (customers) => {
        for (const c of customers) expect(resolveCustomer(customers, c.alias)).toEqual({ status: 'matched', customerId: c.id });
      }),
    );
  });

  it('a match always shares a near word with what was heard', () => {
    fc.assert(
      fc.property(notebook, fc.oneof(alias, first), (customers, ref) => {
        const result = resolveCustomer(customers, ref);
        if (result.status !== 'matched') return;
        const own = normalizeName(customers.find((c) => c.id === result.customerId)!.alias).split(' ');
        for (const token of normalizeName(ref).split(' ')) expect(own.some((w) => nearToken(token, w))).toBe(true);
      }),
    );
  });

  it('adding customers never turns an ambiguous match into a confident one', () => {
    fc.assert(
      fc.property(notebook, notebook, fc.oneof(alias, first), (base, extra, ref) => {
        const before = resolveCustomer(base, ref);
        const more = [...base, ...extra.map((c) => ({ ...c, id: `x-${c.id}` }))];
        const after = resolveCustomer(more, ref);
        if (before.status === 'ambiguous') expect(after.status).toBe('ambiguous');
      }),
    );
  });

  it('repair is idempotent', () => {
    fc.assert(
      fc.property(notebook, fc.string({ maxLength: 120 }), fc.anything(), (customers, text, model) => {
        const once = repairSuggestion(parseSuggestion(model).suggestion, text, customers);
        expect(repairSuggestion(once, text, customers)).toEqual(once);
      }),
      { numRuns: 500 },
    );
  });
});
