// prompt.ts: the extraction instruction and the one JSON schema shared by the cloud
// responseSchema and the on-device responseConstraint. Kept short: on-device context is small.

import type { Lang } from './types.js';

export const MAX_PHRASE_LENGTH = 200;

export const PHRASE_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['charge', 'payment', 'unknown'] },
    customerRef: { type: 'string' },
    amountCop: { type: 'integer' },
    note: { type: 'string' },
  },
  required: ['kind'],
} as const;

const INSTRUCTION = [
  'Extract one credit-notebook entry from a shopkeeper phrase (Colombian Spanish or English). Reply with JSON only.',
  'kind: "charge" for fíele, fiado, anótele, apúntele, póngale, cárguele, lend, put on tab. "payment" for abonó, pagó, canceló, pay, paid. Otherwise "unknown".',
  'customerRef: the customer name exactly as said, without titles (doña, don, señora). Omit if no name. Never invent one.',
  'amountCop: integer pesos. "doce mil"=12000, "3.500"=3500, "veinte mil quinientos"=20500, "twelve thousand"=12000.',
  'Omit amountCop for "pagó todo"/"paid everything", for quantities of goods (dos panelas), or when two amounts conflict.',
  'note: optional short item description. Never compute balances.',
].join('\n');

export function buildPrompt(text: string, lang: Lang): string {
  return `${INSTRUCTION}\nPhrase language: ${lang}.\nPhrase: ${text}`;
}
