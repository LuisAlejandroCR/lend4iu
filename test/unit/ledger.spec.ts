// ledger.spec.ts: unit tests for charges, payments, balance, idempotency and reversal
// against the product acceptance cases (fiado, abono, saldo, reversal).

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
const rosa = { id: 'c-rosa', alias: 'Rosa Pérez' };

function ok(result: LedgerResult): LedgerState {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result.state;
}

function withRosa(): LedgerState {
  return addCustomer(emptyLedger, rosa);
}

function chargeAndPay(): LedgerState {
  const s1 = ok(confirmDraft(withRosa(), { draftId: 'd1', customerId: 'c-rosa', kind: 'charge', amountCop: 12000, note: 'dos panelas' }, T));
  return ok(confirmDraft(s1, { draftId: 'd2', customerId: 'c-rosa', kind: 'payment', amountCop: 5000 }, T));
}

describe('confirmDraft', () => {
  it('charge 12000 then payment 5000 leaves a balance of 7000 (CA1)', () => {
    const state = chargeAndPay();
    expect(balanceOf(state, 'c-rosa')).toBe(7000);
    expect(state.movements).toHaveLength(2);
    expect(state.movements[0]?.note).toBe('dos panelas');
  });

  it('confirming the same draft twice stores one movement (CA3)', () => {
    const draft = { draftId: 'd1', customerId: 'c-rosa', kind: 'charge' as const, amountCop: 12000 };
    const s1 = ok(confirmDraft(withRosa(), draft, T));
    const second = confirmDraft(s1, draft, T);
    expect(second.ok && second.duplicate).toBe(true);
    expect(ok(second).movements).toHaveLength(1);
  });

  it('rejects a reused draft id with different content', () => {
    const s1 = ok(confirmDraft(withRosa(), { draftId: 'd1', customerId: 'c-rosa', kind: 'charge', amountCop: 12000 }, T));
    const result = confirmDraft(s1, { draftId: 'd1', customerId: 'c-rosa', kind: 'charge', amountCop: 13000 }, T);
    expect(result).toEqual({ ok: false, reason: 'draft_conflict' });
  });

  it('rejects a payment above the current balance and keeps the state (CA4)', () => {
    const state = chargeAndPay();
    const result = confirmDraft(state, { draftId: 'd3', customerId: 'c-rosa', kind: 'payment', amountCop: 7001 }, T);
    expect(result).toEqual({ ok: false, reason: 'exceeds_balance' });
    expect(balanceOf(state, 'c-rosa')).toBe(7000);
  });

  it('rejects the second of two payments that together exceed the balance', () => {
    const state = chargeAndPay();
    const first = ok(confirmDraft(state, { draftId: 'p1', customerId: 'c-rosa', kind: 'payment', amountCop: 4000 }, T));
    const second = confirmDraft(first, { draftId: 'p2', customerId: 'c-rosa', kind: 'payment', amountCop: 4000 }, T);
    expect(second).toEqual({ ok: false, reason: 'exceeds_balance' });
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('rejects amount %s', (amountCop) => {
    const result = confirmDraft(withRosa(), { draftId: 'd1', customerId: 'c-rosa', kind: 'charge', amountCop }, T);
    expect(result).toEqual({ ok: false, reason: 'invalid_amount' });
  });

  it('rejects an unknown customer', () => {
    const result = confirmDraft(emptyLedger, { draftId: 'd1', customerId: 'nobody', kind: 'charge', amountCop: 1 }, T);
    expect(result).toEqual({ ok: false, reason: 'unknown_customer' });
  });

  it('rejects a charge that would make the balance unsafe', () => {
    const huge = { id: 'd1', customerId: 'c-rosa', kind: 'charge' as const, amountCop: Number.MAX_SAFE_INTEGER, createdAt: T };
    const s1 = { ...withRosa(), movements: [huge] };
    const result = confirmDraft(s1, { draftId: 'd2', customerId: 'c-rosa', kind: 'charge', amountCop: 1 }, T);
    expect(result).toEqual({ ok: false, reason: 'unsafe_balance' });
  });
});

describe('reverseMovement', () => {
  it('reversing the last payment restores 12000 and keeps both rows (CA5)', () => {
    const state = ok(reverseMovement(chargeAndPay(), 'r1', 'd2', T));
    expect(balanceOf(state, 'c-rosa')).toBe(12000);
    expect(state.movements.map((m) => m.id)).toEqual(['d1', 'd2', 'r1']);
    expect(state.movements[2]).toMatchObject({ kind: 'charge', amountCop: 5000, reversesId: 'd2' });
  });

  it('retrying the same reversal does not duplicate it', () => {
    const state = ok(reverseMovement(chargeAndPay(), 'r1', 'd2', T));
    const retry = reverseMovement(state, 'r1', 'd2', T);
    expect(retry.ok && retry.duplicate).toBe(true);
    expect(ok(retry).movements).toHaveLength(3);
  });

  it('a second reversal of the same movement is rejected', () => {
    const state = ok(reverseMovement(chargeAndPay(), 'r1', 'd2', T));
    expect(reverseMovement(state, 'r2', 'd2', T)).toEqual({ ok: false, reason: 'already_reversed' });
  });

  it('only the last effective movement can be reversed', () => {
    expect(reverseMovement(chargeAndPay(), 'r1', 'd1', T)).toEqual({ ok: false, reason: 'not_last_movement' });
  });

  it('after reversing the payment, the charge becomes reversible', () => {
    const s1 = ok(reverseMovement(chargeAndPay(), 'r1', 'd2', T));
    const s2 = ok(reverseMovement(s1, 'r2', 'd1', T));
    expect(balanceOf(s2, 'c-rosa')).toBe(0);
  });

  it('a reversal itself cannot be reversed', () => {
    const state = ok(reverseMovement(chargeAndPay(), 'r1', 'd2', T));
    expect(reverseMovement(state, 'r2', 'r1', T)).toEqual({ ok: false, reason: 'unknown_movement' });
  });
});
