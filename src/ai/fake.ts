// fake.ts: deterministic rule-based extractor for tests and e2e ONLY. It always reports origin
// 'unverified' so it can never pass as on-device or cloud inference.

import type { ExtractRequest, ExtractResult, PhraseExtractor } from './types.js';

const UNITS: Record<string, number> = {
  uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18,
  diecinueve: 19, veinte: 20, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24,
  veinticinco: 25, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80,
  noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400,
  quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
};
const THOUSAND = new Set(['mil', 'thousand']);
const CONNECTOR = new Set(['y', 'and']);
const NAME_SKIP = new Set([
  'fiele', 'fiado', 'abono', 'anotele', 'anotale', 'apuntele', 'apuntale', 'cargue', 'carguele', 'pongale',
  'put', 'lend', 'don', 'dona', 'la', 'el', 'senora', 'senor', 'sra', 'sr', 'pay', 'paid',
]);

function strip(word: string): string {
  return word.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function isNumberToken(t: string): boolean {
  return /^\d[\d.]*$/.test(t) || t in UNITS || THOUSAND.has(t);
}

function amounts(text: string): number[] {
  const tokens = strip(text).replace(/'s\b/g, '').split(/[^a-z0-9.]+/).filter(Boolean);
  const found: number[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (!isNumberToken(tokens[i]!)) {
      i += 1;
      continue;
    }
    let total = 0;
    let current = 0;
    let hasThousand = false;
    while (i < tokens.length) {
      const w = tokens[i]!;
      if (/^\d[\d.]*$/.test(w)) current += Number(w.replace(/\./g, ''));
      else if (w in UNITS) current += UNITS[w]!;
      else if (THOUSAND.has(w)) {
        total += (current || 1) * 1000;
        current = 0;
        hasThousand = true;
      } else if (CONNECTOR.has(w) && tokens[i + 1] !== undefined && isNumberToken(tokens[i + 1]!)) {
        i += 1;
        continue;
      } else break;
      i += 1;
    }
    const value = total + current;
    if (Number.isFinite(value) && (hasThousand || value >= 100)) found.push(value);
  }
  return found;
}

function customer(text: string): string | undefined {
  const words = text.replace(/'s\b/g, '').split(/[^\p{L}]+/u).filter(Boolean);
  const named = words.find((w) => /^\p{Lu}/u.test(w) && !NAME_SKIP.has(strip(w)) && !(strip(w) in UNITS));
  if (named) return named;
  const m = strip(text).match(/\b(?:a|para|to|on)\s+(?:(?:dona|don|la senora|el senor)\s+)?([a-z]+)/);
  return m && m[1] !== undefined && !(m[1] in UNITS) ? m[1] : undefined;
}

export function extractWithRules(text: string): Record<string, unknown> {
  const s = strip(text);
  const kind = /abon|pag[oa]|cancel|\bpaid\b|\bpay\b/.test(s)
    ? 'payment'
    : /fie|fiado|anot|apunt|cargu|pongale|a la cuenta|\blend\b|\bput\b|\btab\b/.test(s)
      ? 'charge'
      : 'unknown';
  const found = amounts(text);
  const name = customer(text);
  return {
    kind,
    ...(name ? { customerRef: name } : {}),
    ...(found.length === 1 ? { amountCop: found[0] } : {}),
  };
}

export function createFakeExtractor(): PhraseExtractor {
  return {
    configured: true,
    deviceStatus: async () => 'unsupported',
    prepareDevice: async () => 'unsupported',
    async extract(request: ExtractRequest): Promise<ExtractResult> {
      return { ok: true, raw: extractWithRules(request.text), origin: 'unverified', latencyMs: 0 };
    },
  };
}
