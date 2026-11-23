// lexicon.ts: shop vocabulary for Latin American Spanish and US English, plus deterministic repair of a
// model suggestion — fill an "unknown" kind from explicit verbs and a missing customer from names said in the
// phrase. Pure and conservative: it never overrides a field the model set and never invents a customer.

import type { Customer, MovementKind } from './ledger.js';
import { nearToken } from './fuzzy.js';
import { normalizeName, type Suggestion } from './suggestion.js';

/** Phrases (accent-free, lowercase) that mean "put it on the customer's account". */
export const CHARGE_TERMS = [
  // Latin American Spanish (CO, MX, PE, EC, VE, CL, AR, Central America)
  'fiele', 'fiale', 'fieme', 'fiame', 'fio', 'fie', 'fiado', 'fiada', 'fiar', 'le fie', 'de fiado',
  'anotele', 'anotale', 'anotelo', 'anotalo', 'anotemelo', 'anotamelo', 'anote', 'anota',
  'apuntele', 'apuntale', 'apuntelo', 'apuntalo', 'apunte', 'apunta',
  'pongale', 'ponle', 'pongaselo', 'carguele', 'cargale', 'carguelo', 'cargue', 'carga',
  'a la cuenta', 'a su cuenta', 'a cuenta', 'a credito', 'al credito', 'a la libreta', 'en la libreta',
  'presto', 'prestele', 'prestale', 'le preste', 'se llevo', 'llevo fiado',
  // US English
  'on the tab', 'on her tab', 'on his tab', 'on their tab', 'tab', 'on credit', 'on account', 'charge',
  'charge it', 'put it on', 'put down', 'lend', 'lent', 'loan', 'loaned', 'fronted', 'iou',
] as const;

/** Phrases (accent-free, lowercase) that mean "the customer paid part or all of the balance". */
export const PAYMENT_TERMS = [
  // Latin American Spanish
  'abono', 'abona', 'de abono', 'pago', 'me pago', 'cancelo', 'cancela',
  'liquido', 'me dio', 'me trajo', 'me devolvio', 'deposito', 'transfirio', 'consigno',
  // US English
  'paid', 'payment', 'paid back', 'paid off', 'paid down', 'settled', 'gave me', 'brought me',
] as const;

/** Number and filler words that must never be read as a name ("diez" is one letter from "Díaz"). */
const NOT_NAMES = new Set([
  'uno', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece',
  'catorce', 'quince', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa',
  'cien', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos',
  'ochocientos', 'novecientos', 'mil', 'miles', 'lucas', 'luca', 'barras', 'pesos', 'peso', 'para', 'por', 'cuenta',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'fifteen',
  'twenty', 'thirty', 'forty', 'fifty', 'hundred', 'thousand', 'grand', 'bucks', 'dollars', 'for', 'from', 'with',
]);

const NEGATIONS = new Set(['no', 'nunca', 'not', 'never', "didn't", 'didnt', 'hasnt', "hasn't"]);

function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** True when `term` occurs as whole words in `tokens` and is not directly negated ("no pagó", "didn't pay"). */
function said(tokens: readonly string[], term: string): boolean {
  const parts = term.split(' ');
  for (let i = 0; i + parts.length <= tokens.length; i += 1) {
    if (parts.every((part, k) => tokens[i + k] === part) && !NEGATIONS.has(tokens[i - 1] ?? '')) return true;
  }
  return false;
}

/** The movement kind the phrase states explicitly, or null when it states none or both. */
export function detectKind(text: string): MovementKind | null {
  const tokens = words(text);
  const charge = CHARGE_TERMS.some((term) => said(tokens, term));
  const payment = PAYMENT_TERMS.some((term) => said(tokens, term));
  if (charge === payment) return null;
  return charge ? 'charge' : 'payment';
}

/**
 * Finds the one customer whose name is said in the phrase (each heard word near a name word).
 * Returns null when nobody or more than one customer fits: ambiguity is left to the shopkeeper.
 */
export function customerSaid(text: string, customers: readonly Customer[]): Customer | null {
  const verbs = new Set<string>([...CHARGE_TERMS, ...PAYMENT_TERMS].filter((term) => !term.includes(' ')));
  const tokens = normalizeName(text).split(' ').filter((t) => t.length >= 3 && !NOT_NAMES.has(t) && !verbs.has(t));
  const hits = customers.filter((c) =>
    normalizeName(c.alias).split(' ').some((own) => own.length >= 3 && tokens.some((t) => nearToken(t, own))),
  );
  return hits.length === 1 ? hits[0]! : null;
}

/** Fills only what the model left empty, from what the phrase states explicitly. */
export function repairSuggestion(suggestion: Suggestion, text: string, customers: readonly Customer[]): Suggestion {
  let next = suggestion;
  if (next.kind === 'unknown') {
    const kind = detectKind(text);
    if (kind) next = { ...next, kind };
  }
  if (next.customerRef === undefined) {
    const customer = customerSaid(text, customers);
    if (customer) next = { ...next, customerRef: customer.alias };
  }
  return next;
}
