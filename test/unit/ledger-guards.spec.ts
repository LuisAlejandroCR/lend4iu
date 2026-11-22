// ledger-guards.spec.ts: rejects drafts with an unknown kind, an oversized note or an amount above
// the per-movement cap, leaving the ledger unchanged.

import { describe, expect, it } from 'vitest';
import { addCustomer, confirmDraft, emptyLedger, MAX_AMOUNT_COP, type ConfirmableDraft } from '../../src/ledger/ledger.js';

const state = addCustomer(emptyLedger, { id: 'c1', alias: 'Rosa Pérez' });
const base: ConfirmableDraft = { draftId: 'd1', customerId: 'c1', kind: 'charge', amountCop: 12000 };
const at = '2026-11-22T12:00:00.000Z';

describe('ledger guards', () => {
  it('rejects an unknown kind', () => {
    const result = confirmDraft(state, { ...base, kind: 'gift' as never }, at);
    expect(result).toEqual({ ok: false, reason: 'invalid_draft' });
  });
  it('rejects an oversized note', () => {
    expect(confirmDraft(state, { ...base, note: 'x'.repeat(141) }, at)).toEqual({ ok: false, reason: 'invalid_draft' });
  });
  it('accepts the cap and rejects one peso above it', () => {
    expect(confirmDraft(state, { ...base, amountCop: MAX_AMOUNT_COP }, at).ok).toBe(true);
    expect(confirmDraft(state, { ...base, amountCop: MAX_AMOUNT_COP + 1 }, at)).toEqual({ ok: false, reason: 'invalid_amount' });
  });
});
