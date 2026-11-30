// csv.ts: turns the ledger into a CSV for spreadsheets — one row per movement, running balance from balanceOf.
// Pure and local: the file is built in the browser and never sent anywhere (safe for the private book).

import { balanceOf, type LedgerState } from '../ledger/ledger.js';

const HEADERS = {
  es: ['fecha', 'cliente', 'tipo', 'monto_cop', 'revierte_a', 'saldo_cliente_cop', 'nota', 'id'],
  en: ['date', 'customer', 'type', 'amount_cop', 'reverses', 'customer_balance_cop', 'note', 'id'],
} as const;

const KINDS = {
  es: { charge: 'fiado', payment: 'abono', reversal: 'reversion' },
  en: { charge: 'charge', payment: 'payment', reversal: 'reversal' },
} as const;

function cell(value: string | number): string {
  const text = String(value);
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function ledgerToCsv(ledger: LedgerState, lang: 'es' | 'en'): string {
  const names = new Map(ledger.customers.map((c) => [c.id, c.alias]));
  const rows = ledger.movements.map((m, i) => {
    const balance = balanceOf({ customers: ledger.customers, movements: ledger.movements.slice(0, i + 1) }, m.customerId);
    const kind = m.reversesId ? KINDS[lang].reversal : KINDS[lang][m.kind];
    return [m.createdAt, names.get(m.customerId) ?? m.customerId, kind, m.amountCop, m.reversesId ?? '', balance, m.note ?? '', m.id];
  });
  return '﻿' + [HEADERS[lang], ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function downloadCsv(ledger: LedgerState, lang: 'es' | 'en', filename: string): void {
  const blob = new Blob([ledgerToCsv(ledger, lang)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
