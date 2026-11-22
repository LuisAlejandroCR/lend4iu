// ledger.ts: deterministic credit-ledger core for a corner store — charges, payments,
// reversals, balance and draft idempotency. Pure functions over an immutable state;
// a storage adapter wraps each call in a single transaction.

export type MovementKind = 'charge' | 'payment';

export interface Customer {
  readonly id: string;
  readonly alias: string;
}

export interface Movement {
  readonly id: string;
  readonly customerId: string;
  readonly kind: MovementKind;
  readonly amountCop: number;
  readonly createdAt: string;
  readonly note?: string;
  readonly reversesId?: string;
}

export interface LedgerState {
  readonly customers: readonly Customer[];
  readonly movements: readonly Movement[];
}

export interface ConfirmableDraft {
  readonly draftId: string;
  readonly customerId: string;
  readonly kind: MovementKind;
  readonly amountCop: number;
  readonly note?: string;
}

export type Rejection =
  | 'invalid_amount'
  | 'invalid_draft'
  | 'unknown_customer'
  | 'exceeds_balance'
  | 'unsafe_balance'
  | 'draft_conflict'
  | 'unknown_movement'
  | 'not_last_movement'
  | 'already_reversed'
  | 'would_go_negative';

export type LedgerResult =
  | { readonly ok: true; readonly state: LedgerState; readonly movement: Movement; readonly duplicate: boolean }
  | { readonly ok: false; readonly reason: Rejection };

export const emptyLedger: LedgerState = { customers: [], movements: [] };

/** Upper bound for one movement; a corner-store tab above this is a typing error. */
export const MAX_AMOUNT_COP = 100_000_000;
export const MAX_MOVEMENT_NOTE_LENGTH = 140;

export function isValidAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_AMOUNT_COP;
}

function isValidKind(value: unknown): value is MovementKind {
  return value === 'charge' || value === 'payment';
}

function isValidNote(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.length <= MAX_MOVEMENT_NOTE_LENGTH);
}

function signed(movement: Movement): number {
  return movement.kind === 'charge' ? movement.amountCop : -movement.amountCop;
}

export function balanceOf(state: LedgerState, customerId: string): number {
  return state.movements
    .filter((m) => m.customerId === customerId)
    .reduce((sum, m) => sum + signed(m), 0);
}

export function addCustomer(state: LedgerState, customer: Customer): LedgerState {
  if (state.customers.some((c) => c.id === customer.id)) return state;
  return { ...state, customers: [...state.customers, customer] };
}

function sameDraft(existing: Movement, draft: ConfirmableDraft): boolean {
  return (
    existing.customerId === draft.customerId &&
    existing.kind === draft.kind &&
    existing.amountCop === draft.amountCop &&
    existing.reversesId === undefined
  );
}

function append(state: LedgerState, movement: Movement): LedgerResult {
  return { ok: true, state: { ...state, movements: [...state.movements, movement] }, movement, duplicate: false };
}

function checkNextBalance(current: number, delta: number): Rejection | null {
  const next = current + delta;
  if (!Number.isSafeInteger(next)) return 'unsafe_balance';
  if (next < 0) return delta < 0 ? 'exceeds_balance' : 'unsafe_balance';
  return null;
}

export function confirmDraft(state: LedgerState, draft: ConfirmableDraft, createdAt: string): LedgerResult {
  const existing = state.movements.find((m) => m.id === draft.draftId);
  if (existing) {
    return sameDraft(existing, draft)
      ? { ok: true, state, movement: existing, duplicate: true }
      : { ok: false, reason: 'draft_conflict' };
  }
  if (!isValidKind(draft.kind) || !isValidNote(draft.note)) return { ok: false, reason: 'invalid_draft' };
  if (!isValidAmount(draft.amountCop)) return { ok: false, reason: 'invalid_amount' };
  if (!state.customers.some((c) => c.id === draft.customerId)) return { ok: false, reason: 'unknown_customer' };

  const delta = draft.kind === 'charge' ? draft.amountCop : -draft.amountCop;
  const rejection = checkNextBalance(balanceOf(state, draft.customerId), delta);
  if (rejection) return { ok: false, reason: rejection };

  const movement: Movement = {
    id: draft.draftId,
    customerId: draft.customerId,
    kind: draft.kind,
    amountCop: draft.amountCop,
    createdAt,
    ...(draft.note ? { note: draft.note } : {}),
  };
  return append(state, movement);
}

export function lastReversibleMovement(state: LedgerState, customerId: string): Movement | undefined {
  const reversed = new Set(state.movements.map((m) => m.reversesId).filter((id) => id !== undefined));
  const own = state.movements.filter(
    (m) => m.customerId === customerId && m.reversesId === undefined && !reversed.has(m.id),
  );
  return own[own.length - 1];
}

export function reverseMovement(
  state: LedgerState,
  reversalId: string,
  targetId: string,
  createdAt: string,
): LedgerResult {
  const existing = state.movements.find((m) => m.id === reversalId);
  if (existing) {
    return existing.reversesId === targetId
      ? { ok: true, state, movement: existing, duplicate: true }
      : { ok: false, reason: 'draft_conflict' };
  }
  const target = state.movements.find((m) => m.id === targetId);
  if (!target || target.reversesId !== undefined) return { ok: false, reason: 'unknown_movement' };
  if (state.movements.some((m) => m.reversesId === targetId)) return { ok: false, reason: 'already_reversed' };
  if (lastReversibleMovement(state, target.customerId)?.id !== targetId) {
    return { ok: false, reason: 'not_last_movement' };
  }

  const kind: MovementKind = target.kind === 'charge' ? 'payment' : 'charge';
  const delta = kind === 'charge' ? target.amountCop : -target.amountCop;
  const rejection = checkNextBalance(balanceOf(state, target.customerId), delta);
  if (rejection) return { ok: false, reason: rejection === 'exceeds_balance' ? 'would_go_negative' : rejection };

  return append(state, {
    id: reversalId,
    customerId: target.customerId,
    kind,
    amountCop: target.amountCop,
    createdAt,
    reversesId: targetId,
  });
}
