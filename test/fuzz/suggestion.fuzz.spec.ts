// suggestion.fuzz.spec.ts: arbitrary and malformed model output must never throw and must
// never yield an invalid amount, kind or oversized text (CA7).

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isValidAmount } from '../../src/ledger/ledger.js';
import { buildDraft, MAX_NOTE_LENGTH, MAX_REF_LENGTH, parseSuggestion } from '../../src/ledger/suggestion.js';

const customers = [
  { id: 'a', alias: 'Rosa Pérez' },
  { id: 'b', alias: 'Rosa Gómez' },
  { id: 'c', alias: 'Carlos' },
];

const suggestionLike = fc.record(
  {
    kind: fc.oneof(fc.constantFrom('charge', 'payment', 'unknown'), fc.anything()),
    customerRef: fc.oneof(fc.string(), fc.anything()),
    amountCop: fc.oneof(fc.integer(), fc.double(), fc.anything()),
    note: fc.oneof(fc.string({ maxLength: 300 }), fc.anything()),
  },
  { requiredKeys: [] },
);

describe('parseSuggestion fuzz', () => {
  it('never throws and always returns a well-typed suggestion', () => {
    fc.assert(
      fc.property(fc.oneof(fc.anything(), suggestionLike), (raw) => {
        const { suggestion } = parseSuggestion(raw);
        expect(['charge', 'payment', 'unknown']).toContain(suggestion.kind);
        if (suggestion.amountCop !== undefined) expect(isValidAmount(suggestion.amountCop)).toBe(true);
        if (suggestion.customerRef !== undefined) expect(suggestion.customerRef.length).toBeLessThanOrEqual(MAX_REF_LENGTH);
        if (suggestion.note !== undefined) expect(suggestion.note.length).toBeLessThanOrEqual(MAX_NOTE_LENGTH);
        const draft = buildDraft('d', suggestion, customers);
        expect(draft.missing.length === 0).toBe(
          suggestion.kind !== 'unknown' && suggestion.amountCop !== undefined && draft.customer.status === 'matched',
        );
      }),
      { numRuns: 2000 },
    );
  });
});
