// types.ts: storage seam for the ledger — the only contract between the UI and IndexedDB.
// Each mutating call runs the pure ledger function inside one transaction and persists the result.

import type { Customer, LedgerResult, LedgerState, ConfirmableDraft } from '../ledger/ledger.js';

/** Two separate books: the public fictional demo and the private test notebook. */
export type BookId = 'demo' | 'private';

export type StorageErrorCode = 'unavailable' | 'quota_exceeded' | 'transaction_failed';

export class StorageError extends Error {
  constructor(readonly code: StorageErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'StorageError';
  }
}

export interface LedgerStore {
  readonly book: BookId;
  /** Full snapshot; balances are always derived from it with balanceOf(). */
  load(): Promise<LedgerState>;
  /** Idempotent by customer id. */
  addCustomer(customer: Customer): Promise<LedgerState>;
  /** Idempotent by draftId; a rejection leaves storage unchanged. Throws StorageError on I/O failure. */
  confirm(draft: ConfirmableDraft, createdAt: string): Promise<LedgerResult>;
  /** Idempotent by reversalId. */
  reverse(reversalId: string, targetId: string, createdAt: string): Promise<LedgerResult>;
  /** Restores the fictional seed (demo book only). */
  reset(): Promise<LedgerState>;
}
