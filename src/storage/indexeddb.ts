// indexeddb.ts: LedgerStore over IndexedDB. One database, one record per book (demo/private),
// so books never mix; every mutation reads, validates, applies the pure ledger function and writes
// in ONE readwrite transaction, which serializes concurrent callers.

import {
  addCustomer as ledgerAddCustomer,
  confirmDraft,
  reverseMovement,
  type ConfirmableDraft,
  type Customer,
  type LedgerResult,
  type LedgerState,
} from '../ledger/ledger.js';
import { demoSeed } from './seed.js';
import { StorageError, type BookId, type LedgerStore } from './types.js';

const DB_NAME = 'lend4iu';
const DB_VERSION = 1;
const STORE = 'books';

interface BookRecord {
  readonly book: BookId;
  readonly customers: LedgerState['customers'];
  readonly movements: LedgerState['movements'];
}

type Fail = (error: StorageError) => void;

export function newId(): string {
  return crypto.randomUUID();
}

function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const name = (error as { name?: string } | null)?.name;
  if (name === 'QuotaExceededError') return new StorageError('quota_exceeded', name);
  return new StorageError('transaction_failed', name ?? 'transaction_failed');
}

function openDb(factory: IDBFactory | undefined): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!factory) return reject(new StorageError('unavailable', 'IndexedDB is not available'));
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch {
      return reject(new StorageError('unavailable', 'IndexedDB open failed'));
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'book' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new StorageError('unavailable', 'IndexedDB open failed'));
    request.onblocked = () => reject(new StorageError('unavailable', 'IndexedDB open blocked'));
  });
}

/** Runs `work` in one readwrite transaction; `work` must only use IDB requests (no foreign awaits). */
function inTransaction<T>(
  db: IDBDatabase,
  isClosed: () => boolean,
  work: (store: IDBObjectStore, done: (value: T) => void, fail: Fail) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (isClosed()) return reject(new StorageError('unavailable', 'connection closed'));
    let result: T;
    let failure: StorageError | undefined;
    let tx: IDBTransaction;
    try {
      tx = db.transaction(STORE, 'readwrite');
    } catch (error) {
      return reject(toStorageError(error));
    }
    const abort = () => {
      try {
        tx.abort();
      } catch {
        /* already finished */
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? toStorageError(tx.error));
    tx.onerror = () => reject(failure ?? toStorageError(tx.error));
    try {
      work(
        tx.objectStore(STORE),
        (value) => {
          result = value;
        },
        (error) => {
          failure = error;
          abort();
        },
      );
    } catch (error) {
      failure = toStorageError(error);
      abort();
    }
  });
}

function initialState(book: BookId): LedgerState {
  return book === 'demo' ? demoSeed() : { customers: [], movements: [] };
}

function toRecord(book: BookId, state: LedgerState): BookRecord {
  return { book, customers: state.customers, movements: state.movements };
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function validRecord(record: unknown): record is BookRecord {
  if (!isObj(record)) return false;
  const { customers, movements } = record;
  if (!Array.isArray(customers) || !Array.isArray(movements)) return false;
  const okCustomer = (c: unknown) => isObj(c) && isStr(c['id']) && isStr(c['alias']);
  const okMovement = (m: unknown) =>
    isObj(m) &&
    isStr(m['id']) &&
    isStr(m['customerId']) &&
    isStr(m['createdAt']) &&
    (m['kind'] === 'charge' || m['kind'] === 'payment') &&
    typeof m['amountCop'] === 'number' &&
    Number.isSafeInteger(m['amountCop']) &&
    m['amountCop'] > 0 &&
    (m['note'] === undefined || isStr(m['note'])) &&
    (m['reversesId'] === undefined || isStr(m['reversesId']));
  return customers.every(okCustomer) && movements.every(okMovement);
}

function readState(store: IDBObjectStore, book: BookId, fail: Fail, then: (state: LedgerState) => void): void {
  const request = store.get(book);
  request.onsuccess = () => {
    const record: unknown = request.result;
    if (record === undefined) return then(initialState(book));
    if (!validRecord(record)) return fail(new StorageError('transaction_failed', 'corrupted_record'));
    then({ customers: record.customers, movements: record.movements });
  };
}

export async function openLedgerStore(book: BookId, idb?: IDBFactory): Promise<LedgerStore> {
  const factory = idb ?? (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  const db = await openDb(factory);
  let closed = false;
  db.onversionchange = () => {
    closed = true;
    db.close();
  };
  db.onclose = () => {
    closed = true;
  };
  const isClosed = () => closed;

  // Seed on first open only: create the record when it does not exist yet.
  await inTransaction<void>(db, isClosed, (store) => {
    const request = store.get(book);
    request.onsuccess = () => {
      if (!request.result) store.put(toRecord(book, initialState(book)));
    };
  });

  const mutate = (apply: (state: LedgerState) => LedgerResult): Promise<LedgerResult> =>
    inTransaction<LedgerResult>(db, isClosed, (store, done, fail) => {
      readState(store, book, fail, (state) => {
        const result = apply(state);
        if (result.ok && !result.duplicate) store.put(toRecord(book, result.state));
        done(result);
      });
    });

  return {
    book,
    load: () =>
      inTransaction<LedgerState>(db, isClosed, (store, done, fail) => {
        readState(store, book, fail, done);
      }),
    addCustomer: (customer: Customer) =>
      inTransaction<LedgerState>(db, isClosed, (store, done, fail) => {
        readState(store, book, fail, (state) => {
          const next = ledgerAddCustomer(state, customer);
          if (next !== state) store.put(toRecord(book, next));
          done(next);
        });
      }),
    confirm: (draft: ConfirmableDraft, createdAt: string) =>
      mutate((state) => confirmDraft(state, draft, createdAt)),
    reverse: (reversalId: string, targetId: string, createdAt: string) =>
      mutate((state) => reverseMovement(state, reversalId, targetId, createdAt)),
    reset: () => {
      if (book !== 'demo') {
        return Promise.reject(new StorageError('transaction_failed', 'reset is only allowed on the demo book'));
      }
      return inTransaction<LedgerState>(db, isClosed, (store, done) => {
        const seed = demoSeed();
        store.put(toRecord(book, seed));
        done(seed);
      });
    },
  };
}
