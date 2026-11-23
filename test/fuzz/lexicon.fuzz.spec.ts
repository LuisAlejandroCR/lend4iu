// lexicon.fuzz.spec.ts: arbitrary transcriptions and model output never crash the repair step, never overwrite
// a field the model set, and never produce a customer that is not in the notebook.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { customerSaid, detectKind, repairSuggestion } from '../../src/ledger/lexicon.js';
import { editDistance } from '../../src/ledger/fuzzy.js';
import { buildDraft, parseSuggestion, resolveCustomer } from '../../src/ledger/suggestion.js';
import { nameHints } from '../../src/ai/prompt.js';

const customers = [
  { id: 'a', alias: 'Rosa Pérez' },
  { id: 'b', alias: 'Rosa Gómez' },
  { id: 'c', alias: 'Carlos Díaz' },
  { id: 'd', alias: 'Luz' },
];
const words = fc.constantFrom('fíele', 'abonó', 'no', 'pagó', 'paid', 'tab', 'doña', 'Rosa', 'Rossa', 'diez', 'mil', 'Díaz', 'Luz', 'a', 'the');
const phrase = fc.oneof(fc.string({ maxLength: 200 }), fc.array(words, { maxLength: 12 }).map((w) => w.join(' ')));
const raw = fc.record(
  {
    kind: fc.oneof(fc.constantFrom('charge', 'payment', 'unknown'), fc.anything()),
    customerRef: fc.oneof(fc.string({ maxLength: 70 }), words, fc.anything()),
    amountCop: fc.oneof(fc.integer(), fc.anything()),
  },
  { requiredKeys: [] },
);

describe('lexicon fuzz', () => {
  it('repair never throws, never overwrites the model and only names real customers', () => {
    fc.assert(
      fc.property(phrase, fc.oneof(raw, fc.anything()), (text, model) => {
        const parsed = parseSuggestion(model).suggestion;
        const repaired = repairSuggestion(parsed, text, customers);
        if (parsed.kind !== 'unknown') expect(repaired.kind).toBe(parsed.kind);
        if (parsed.customerRef !== undefined) expect(repaired.customerRef).toBe(parsed.customerRef);
        else if (repaired.customerRef !== undefined) expect(customers.map((c) => c.alias)).toContain(repaired.customerRef);
        expect(repaired.amountCop).toBe(parsed.amountCop);
        const draft = buildDraft('d', repaired, customers);
        if (draft.customer.status === 'matched') expect(customers.map((c) => c.id)).toContain(draft.customer.customerId);
      }),
      { numRuns: 2000 },
    );
  });

  it('detectKind and customerSaid accept any text', () => {
    fc.assert(
      fc.property(phrase, (text) => {
        expect([null, 'charge', 'payment']).toContain(detectKind(text));
        const hit = customerSaid(text, customers);
        if (hit) expect(customers).toContain(hit);
      }),
      { numRuns: 2000 },
    );
  });

  it('resolveCustomer accepts any reference', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (ref) => {
        expect(['matched', 'ambiguous', 'not_found', 'missing']).toContain(resolveCustomer(customers, ref).status);
      }),
      { numRuns: 2000 },
    );
  });

  it('editDistance is symmetric, zero only for equal strings, and capped', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 }), fc.integer({ min: 0, max: 3 }), (a, b, max) => {
        const d = editDistance(a, b, max);
        expect(d).toBe(editDistance(b, a, max));
        expect(d).toBeLessThanOrEqual(max + 1);
        expect(d === 0).toBe(a === b);
      }),
      { numRuns: 2000 },
    );
  });

  it('name hints stay plain, short and capped for any input', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 120 }), { maxLength: 60 }), (names) => {
        const hints = nameHints(names);
        expect(hints.length).toBeLessThanOrEqual(30);
        for (const h of hints) {
          expect(h.length).toBeLessThanOrEqual(40);
          expect(/[\n\r":;.,{}<>]/.test(h)).toBe(false);
        }
      }),
      { numRuns: 1000 },
    );
  });
});
