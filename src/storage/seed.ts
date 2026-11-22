// seed.ts: fictional demo data for the public demo book — three customers, no movements.
// The demo starts at zero so the 12.000 - 5.000 = 7.000 flow is shown live.

import type { LedgerState } from '../ledger/ledger.js';

export function demoSeed(): LedgerState {
  return {
    customers: [
      { id: 'c-rosa-perez', alias: 'Rosa Pérez' },
      { id: 'c-carlos-diaz', alias: 'Carlos Díaz' },
      { id: 'c-marta-ruiz', alias: 'Marta Ruiz' },
    ],
    movements: [],
  };
}
