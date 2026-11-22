// memoryStore.ts: in-memory LedgerStore wrapping the pure ledger functions, for UI tests only.
// Optionally fails the next N confirm() calls with a StorageError to exercise the retry path.

import {
  addCustomer,
  confirmDraft,
  reverseMovement,
  type ConfirmableDraft,
  type Customer,
  type LedgerResult,
  type LedgerState,
} from '../../ledger/ledger.js';
import { StorageError, type BookId, type LedgerStore } from '../../storage/types.js';

export interface MemoryStoreOptions {
  readonly book?: BookId;
  readonly customers?: readonly Customer[];
  readonly failConfirmTimes?: number;
}

export interface MemoryStore extends LedgerStore {
  readonly confirmCalls: ConfirmableDraft[];
}

export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryStore {
  const seed: LedgerState = { customers: options.customers ?? [], movements: [] };
  let state = seed;
  let failures = options.failConfirmTimes ?? 0;
  const confirmCalls: ConfirmableDraft[] = [];

  return {
    book: options.book ?? 'demo',
    confirmCalls,
    async load() {
      return state;
    },
    async addCustomer(customer) {
      state = addCustomer(state, customer);
      return state;
    },
    async confirm(draft, createdAt): Promise<LedgerResult> {
      confirmCalls.push(draft);
      if (failures > 0) {
        failures -= 1;
        throw new StorageError('transaction_failed');
      }
      const result = confirmDraft(state, draft, createdAt);
      if (result.ok) state = result.state;
      return result;
    },
    async reverse(reversalId, targetId, createdAt) {
      const result = reverseMovement(state, reversalId, targetId, createdAt);
      if (result.ok) state = result.state;
      return result;
    },
    async reset() {
      state = seed;
      return state;
    },
  };
}
