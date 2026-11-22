// ledger.invariant.spec.ts: properties that hold for any sequence of confirmations and
// reversals — non-negative safe balances, unique ids, at most one reversal per movement,
// and idempotent replays of every accepted operation (CA3, CA4, CA6).

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addCustomer,
  balanceOf,
  confirmDraft,
  emptyLedger,
  reverseMovement,
  type LedgerResult,
  type LedgerState,
} from '../../src/ledger/ledger.js';

const T = '2026-11-17T12:00:00.000Z';
const customerIds = ['c1', 'c2'];

type Op =
  | { type: 'confirm'; draftId: string; customerId: string; kind: 'charge' | 'payment'; amountCop: number }
  | { type: 'reverse'; reversalId: string; targetId: string };

const draftIds = fc.constantFrom('d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8');
const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    type: fc.constant('confirm' as const),
    draftId: draftIds,
    customerId: fc.constantFrom(...customerIds),
    kind: fc.constantFrom('charge' as const, 'payment' as const),
    amountCop: fc.oneof(fc.integer({ min: 1, max: 50_000 }), fc.integer({ min: -5, max: Number.MAX_SAFE_INTEGER })),
  }),
  fc.record({ type: fc.constant('reverse' as const), reversalId: draftIds, targetId: draftIds }),
);

function start(): LedgerState {
  return customerIds.reduce((s, id) => addCustomer(s, { id, alias: id }), emptyLedger);
}

function apply(state: LedgerState, o: Op): LedgerResult {
  return o.type === 'confirm'
    ? confirmDraft(state, { draftId: o.draftId, customerId: o.customerId, kind: o.kind, amountCop: o.amountCop }, T)
    : reverseMovement(state, o.reversalId, o.targetId, T);
}

function checkInvariants(state: LedgerState): void {
  for (const id of customerIds) {
    const balance = balanceOf(state, id);
    expect(Number.isSafeInteger(balance)).toBe(true);
    expect(balance).toBeGreaterThanOrEqual(0);
  }
  const ids = state.movements.map((m) => m.id);
  expect(new Set(ids).size).toBe(ids.length);
  const reversed = state.movements.flatMap((m) => (m.reversesId ? [m.reversesId] : []));
  expect(new Set(reversed).size).toBe(reversed.length);
  for (const target of reversed) {
    const original = state.movements.find((m) => m.id === target);
    expect(original?.reversesId).toBeUndefined();
  }
}

describe('ledger invariants', () => {
  it('every reachable state has non-negative safe balances, unique ids and single reversals', () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        let state = start();
        for (const o of ops) {
          const result = apply(state, o);
          if (result.ok) state = result.state;
          checkInvariants(state);
        }
      }),
      { numRuns: 1000 },
    );
  });

  it('replaying any accepted operation leaves the state unchanged', () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), (ops) => {
        let state = start();
        for (const o of ops) {
          const result = apply(state, o);
          if (!result.ok) continue;
          state = result.state;
          const replay = apply(state, o);
          expect(replay.ok).toBe(true);
          if (replay.ok) {
            expect(replay.duplicate).toBe(true);
            expect(replay.state).toBe(state);
          }
        }
      }),
      { numRuns: 1000 },
    );
  });
});
