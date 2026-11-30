// csv.spec.ts: CSV export of the ledger — headers per language, running balance from balanceOf, reversals, escaping.

import { describe, expect, it } from 'vitest';
import { ledgerToCsv } from '../../src/ui/csv.js';
import type { LedgerState } from '../../src/ledger/ledger.js';

const ledger: LedgerState = {
  customers: [{ id: 'rosa', alias: 'Rosa, la de "arriba"' }, { id: 'julio', alias: 'Don Julio' }],
  movements: [
    { id: 'm1', customerId: 'rosa', kind: 'charge', amountCop: 12000, createdAt: '2026-11-03T10:00:00.000Z' },
    { id: 'm2', customerId: 'julio', kind: 'charge', amountCop: 3000, createdAt: '2026-11-04T10:00:00.000Z', note: '=SUM(A1)' },
    { id: 'm3', customerId: 'rosa', kind: 'payment', amountCop: 5000, createdAt: '2026-11-11T10:00:00.000Z' },
    { id: 'm4', customerId: 'rosa', kind: 'payment', amountCop: 12000, createdAt: '2026-11-12T10:00:00.000Z', reversesId: 'm1' },
  ],
};

describe('ledgerToCsv', () => {
  const lines = ledgerToCsv(ledger, 'es').replace('\uFEFF', '').trim().split('\r\n');

  it('writes Spanish headers and one row per movement', () => {
    expect(lines[0]).toBe('fecha,cliente,tipo,monto_cop,revierte_a,saldo_cliente_cop,nota,id');
    expect(lines).toHaveLength(5);
  });

  it('keeps a per-customer running balance and marks reversals', () => {
    expect(lines[1]).toContain(',fiado,12000,,12000,');
    expect(lines[2]).toContain(',fiado,3000,,3000,');
    expect(lines[3]).toContain(',abono,5000,,7000,');
    expect(lines[4]).toContain(',reversion,12000,m1,-5000,');
  });

  it('escapes quotes and commas and neutralizes spreadsheet formulas', () => {
    expect(lines[1]).toContain('"Rosa, la de ""arriba"""');
    expect(lines[2]).toContain(",'=SUM(A1),");
  });

  it('uses English headers and kinds', () => {
    const en = ledgerToCsv(ledger, 'en').split('\r\n');
    expect(en[0]).toContain('date,customer,type');
    expect(en[1]).toContain(',charge,');
  });
});
