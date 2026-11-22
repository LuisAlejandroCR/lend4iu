// k2.ts: scores observed model extractions against the fixed K2 phrase set — exact field match
// for complete phrases and "left for the shopkeeper to complete" for ambiguous ones.
// The threshold comes from the K2 cut criterion: at least 8 of 10 complete phrases.

import type { Customer, MovementKind } from './ledger.js';
import { buildDraft, parseSuggestion, type MissingField } from './suggestion.js';

export const K2_MIN_EXACT = 8;

export interface CompleteCase {
  readonly id: string;
  readonly text: string;
  readonly expected: { readonly kind: MovementKind; readonly customerId: string; readonly amountCop: number };
}

export interface AmbiguousCase {
  readonly id: string;
  readonly text: string;
  readonly withAmbiguityCustomers?: boolean;
  readonly expectMissing: readonly MissingField[];
}

export interface K2Fixture {
  readonly customers: readonly Customer[];
  readonly extraCustomersForAmbiguity: readonly Customer[];
  readonly complete: readonly CompleteCase[];
  readonly ambiguous: readonly AmbiguousCase[];
}

export interface Observation {
  readonly id: string;
  readonly output: unknown;
}

export interface CaseScore {
  readonly id: string;
  readonly pass: boolean;
  readonly wrongFields: readonly string[];
}

export interface K2Score {
  readonly exact: number;
  readonly total: number;
  readonly ambiguousHeld: number;
  readonly ambiguousTotal: number;
  readonly passed: boolean;
  readonly cases: readonly CaseScore[];
}

export function scoreK2(fixture: K2Fixture, observed: readonly Observation[]): K2Score {
  const byId = new Map(observed.map((o) => [o.id, o.output]));
  const cases: CaseScore[] = [];

  for (const c of fixture.complete) {
    const draft = buildDraft(c.id, parseSuggestion(byId.get(c.id)).suggestion, fixture.customers);
    const wrong: string[] = [];
    if (draft.suggestion.kind !== c.expected.kind) wrong.push('kind');
    if (draft.customer.status !== 'matched' || draft.customer.customerId !== c.expected.customerId) wrong.push('customer');
    if (draft.suggestion.amountCop !== c.expected.amountCop) wrong.push('amount');
    cases.push({ id: c.id, pass: wrong.length === 0, wrongFields: wrong });
  }

  for (const c of fixture.ambiguous) {
    const customers = c.withAmbiguityCustomers
      ? [...fixture.customers, ...fixture.extraCustomersForAmbiguity]
      : fixture.customers;
    const draft = buildDraft(c.id, parseSuggestion(byId.get(c.id)).suggestion, customers);
    const notHeld = c.expectMissing.filter((field) => !draft.missing.includes(field));
    cases.push({ id: c.id, pass: notHeld.length === 0, wrongFields: notHeld });
  }

  const completeIds = new Set(fixture.complete.map((c) => c.id));
  const exact = cases.filter((c) => completeIds.has(c.id) && c.pass).length;
  const ambiguousHeld = cases.filter((c) => !completeIds.has(c.id) && c.pass).length;
  return {
    exact,
    total: fixture.complete.length,
    ambiguousHeld,
    ambiguousTotal: fixture.ambiguous.length,
    passed: exact >= K2_MIN_EXACT && ambiguousHeld === fixture.ambiguous.length,
    cases,
  };
}
