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

  it('adding customers resolves an ambiguity only with a new customer matched at a stricter tier', () => {
    // Tiers: whole alias said > every heard word in the alias > every heard word near an alias word (typos).
    const tier = (customer: Customer, ref: string): number => {
      const heard = normalizeName(ref).split(' ');
      const own = normalizeName(customer.alias).split(' ');
      if (normalizeName(customer.alias) === normalizeName(ref)) return 0;
      if (heard.every((t) => own.includes(t))) return 1;
      return heard.every((t) => own.some((w) => nearToken(t, w))) ? 2 : 3;
    };
    fc.assert(
      fc.property(notebook, notebook, fc.oneof(alias, first), (base, extra, ref) => {
        const before = resolveCustomer(base, ref);
        const added = extra.map((c) => ({ ...c, id: `x-${c.id}` }));
        const after = resolveCustomer([...base, ...added], ref);
        if (before.status !== 'ambiguous' || after.status !== 'matched') return;
        const winner = added.find((c) => c.id === after.customerId);
        expect(winner).toBeDefined();
        const ambiguousTier = Math.min(...before.candidateIds.map((id) => tier(base.find((c) => c.id === id)!, ref)));
        expect(tier(winner!, ref)).toBeLessThan(ambiguousTier);
      }),
      { numRuns: 1000 },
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
