// suggestion.ts: validates untrusted model output into a typed suggestion and turns it into an
// editable draft — resolves the customer reference against the ledger and lists the fields the
// shopkeeper must complete before the draft can be confirmed.

import { nearToken } from './fuzzy.js';
import { isValidAmount, type Customer, type MovementKind } from './ledger.js';

export const MAX_REF_LENGTH = 60;
export const MAX_NOTE_LENGTH = 140;

export type SuggestedKind = MovementKind | 'unknown';

export interface Suggestion {
  readonly kind: SuggestedKind;
  readonly customerRef?: string;
  readonly amountCop?: number;
  readonly note?: string;
}

export type SuggestionIssue = 'not_an_object' | 'invalid_kind' | 'invalid_amount' | 'invalid_customer_ref' | 'invalid_note';

export interface ParsedSuggestion {
  readonly suggestion: Suggestion;
  readonly issues: readonly SuggestionIssue[];
}

function cleanText(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length === 0) return undefined;
  return text.length > max ? null : text;
}

export function parseSuggestion(raw: unknown): ParsedSuggestion {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { suggestion: { kind: 'unknown' }, issues: ['not_an_object'] };
  }
  const input = raw as Record<string, unknown>;
  const issues: SuggestionIssue[] = [];

  let kind: SuggestedKind = 'unknown';
  if (input.kind === 'charge' || input.kind === 'payment' || input.kind === 'unknown') kind = input.kind;
  else if (input.kind !== undefined) issues.push('invalid_kind');

  let amountCop: number | undefined;
  if (isValidAmount(input.amountCop)) amountCop = input.amountCop;
  else if (input.amountCop !== undefined && input.amountCop !== null) issues.push('invalid_amount');

  const customerRef = cleanText(input.customerRef, MAX_REF_LENGTH);
  if (customerRef === null) issues.push('invalid_customer_ref');
  const note = cleanText(input.note, MAX_NOTE_LENGTH);
  if (note === null) issues.push('invalid_note');

  return {
    suggestion: {
      kind,
      ...(customerRef ? { customerRef } : {}),
      ...(amountCop !== undefined ? { amountCop } : {}),
      ...(note ? { note } : {}),
    },
    issues,
  };
}

const HONORIFICS = new Set([
  'dona', 'don', 'senora', 'senor', 'senorita', 'sra', 'sr', 'srta', 'la', 'el', 'mrs', 'mr', 'ms', 'miss',
]);

export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 0 && !HONORIFICS.has(token))
    .join(' ');
}

export type CustomerMatch =
  | { readonly status: 'matched'; readonly customerId: string }
  | { readonly status: 'ambiguous'; readonly candidateIds: readonly string[] }
  | { readonly status: 'not_found' }
  | { readonly status: 'missing' };

export function resolveCustomer(customers: readonly Customer[], ref: string | undefined): CustomerMatch {
  if (!ref) return { status: 'missing' };
  const wanted = normalizeName(ref);
  if (wanted.length === 0) return { status: 'missing' };

  const exact = customers.filter((c) => normalizeName(c.alias) === wanted);
  const tokens = wanted.split(' ');
  const byTokens = () =>
    customers.filter((c) => {
      const own = normalizeName(c.alias).split(' ');
      return tokens.every((token) => own.includes(token));
    });
  // Last resort for transcription typos ("Rossa", "Martha"): every heard word near a word of the alias.
  const near = () =>
    customers.filter((c) => {
      const own = normalizeName(c.alias).split(' ');
      return tokens.every((token) => own.some((word) => nearToken(token, word)));
    });
  let pool = exact.length > 0 ? exact : byTokens();
  if (pool.length === 0) pool = near();
  if (pool.length === 1) return { status: 'matched', customerId: pool[0]!.id };
  if (pool.length > 1) return { status: 'ambiguous', candidateIds: pool.map((c) => c.id) };
  return { status: 'not_found' };
}

export type MissingField = 'kind' | 'customer' | 'amount';

export interface Draft {
  readonly draftId: string;
  readonly suggestion: Suggestion;
  readonly customer: CustomerMatch;
  readonly missing: readonly MissingField[];
}

export function buildDraft(draftId: string, suggestion: Suggestion, customers: readonly Customer[]): Draft {
  const customer = resolveCustomer(customers, suggestion.customerRef);
  const missing: MissingField[] = [];
  if (suggestion.kind === 'unknown') missing.push('kind');
  if (customer.status !== 'matched') missing.push('customer');
  if (suggestion.amountCop === undefined) missing.push('amount');
  return { draftId, suggestion, customer, missing };
}

export function isConfirmable(draft: Draft): boolean {
  return draft.missing.length === 0;
}
