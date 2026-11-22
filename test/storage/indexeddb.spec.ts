// indexeddb.spec.ts: tests for the IndexedDB LedgerStore — persistence, idempotency, concurrency,
// book isolation, seeding and failure mapping, all against fake-indexeddb.

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { balanceOf } from '../../src/ledger/ledger.js';
import { openLedgerStore, newId } from '../../src/storage/indexeddb.js';
import { StorageError } from '../../src/storage/types.js';

const ROSA = 'c-rosa-perez';
const T = '2026-11-22T10:00:00.000Z';
const charge = (amountCop: number, draftId = newId()) => ({ draftId, customerId: ROSA, kind: 'charge' as const, amountCop });
const payment = (amountCop: number, draftId = newId()) => ({ draftId, customerId: ROSA, kind: 'payment' as const, amountCop });

describe('LedgerStore (IndexedDB)', () => {
  it('A1: 12000 charge + 5000 payment gives balance 7000', async () => {
    const store = await openLedgerStore('demo', new IDBFactory());
    expect((await store.confirm(charge(12000), T)).ok).toBe(true);
    expect((await store.confirm(payment(5000), T)).ok).toBe(true);
    expect(balanceOf(await store.load(), ROSA)).toBe(7000);
  });

  it('A2: data survives reopening with a new store instance', async () => {
    const factory = new IDBFactory();
    const first = await openLedgerStore('demo', factory);
    await first.confirm(charge(12000), T);
    await first.addCustomer({ id: 'c-new', alias: 'Nuevo' });
    const second = await openLedgerStore('demo', factory);
    const state = await second.load();
    expect(balanceOf(state, ROSA)).toBe(12000);
    expect(state.customers.some((c) => c.id === 'c-new')).toBe(true);
    expect(state.movements).toHaveLength(1);
  });

  it('duplicate confirm with the same draftId stores one movement', async () => {
    const store = await openLedgerStore('demo', new IDBFactory());
    const draft = charge(3000, 'draft-1');
    const a = await store.confirm(draft, T);
    const b = await store.confirm(draft, T);
    expect(a.ok && !a.duplicate).toBe(true);
    expect(b.ok && b.duplicate).toBe(true);
    expect((await store.load()).movements).toHaveLength(1);
  });

  it('rejections leave storage unchanged', async () => {
    const store = await openLedgerStore('demo', new IDBFactory());
    const result = await store.confirm(payment(100), T);
    expect(result).toEqual({ ok: false, reason: 'exceeds_balance' });
    expect((await store.load()).movements).toHaveLength(0);
  });

  it('reversal is idempotent and restores the balance', async () => {
    const store = await openLedgerStore('demo', new IDBFactory());
    const c = await store.confirm(charge(8000, 'c1'), T);
    expect(c.ok).toBe(true);
    const r1 = await store.reverse('rev-1', 'c1', T);
    const r2 = await store.reverse('rev-1', 'c1', T);
    expect(r1.ok && !r1.duplicate).toBe(true);
    expect(r2.ok && r2.duplicate).toBe(true);
    const state = await store.load();
    expect(state.movements).toHaveLength(2);
    expect(balanceOf(state, ROSA)).toBe(0);
  });

  it('concurrent payments that together exceed the balance yield exactly one ok', async () => {
    const store = await openLedgerStore('demo', new IDBFactory());
    await store.confirm(charge(10000), T);
    const results = await Promise.all([store.confirm(payment(7000), T), store.confirm(payment(7000), T)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toHaveLength(1);
    expect(balanceOf(await store.load(), ROSA)).toBe(3000);
  });

  it('concurrent confirms from two store instances also serialize', async () => {
    const factory = new IDBFactory();
    const a = await openLedgerStore('demo', factory);
    const b = await openLedgerStore('demo', factory);
    await a.confirm(charge(10000), T);
    const results = await Promise.all([a.confirm(payment(6000), T), b.confirm(payment(6000), T)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(balanceOf(await a.load(), ROSA)).toBe(4000);
  });

  it('books are isolated', async () => {
    const factory = new IDBFactory();
    const demo = await openLedgerStore('demo', factory);
    const priv = await openLedgerStore('private', factory);
    await demo.confirm(charge(5000), T);
    expect((await priv.load()).customers).toHaveLength(0);
    expect((await priv.load()).movements).toHaveLength(0);
    await priv.addCustomer({ id: 'p1', alias: 'Privado' });
    expect((await demo.load()).customers.some((c) => c.id === 'p1')).toBe(false);
  });

  it('seeds the demo book on first open only', async () => {
    const factory = new IDBFactory();
    const first = await openLedgerStore('demo', factory);
    const state = await first.load();
    expect(state.customers.map((c) => c.id)).toEqual(['c-rosa-perez', 'c-carlos-diaz', 'c-marta-ruiz']);
    expect(state.movements).toHaveLength(0);
    await first.confirm(charge(1000), T);
    const reopened = await openLedgerStore('demo', factory);
    expect((await reopened.load()).movements).toHaveLength(1);
  });

  it('reset restores the demo seed', async () => {
    const store = await openLedgerStore('demo', new IDBFactory());
    await store.confirm(charge(1000), T);
    const state = await store.reset();
    expect(state.movements).toHaveLength(0);
    expect(state.customers).toHaveLength(3);
    expect((await store.load()).movements).toHaveLength(0);
  });

  it('reset on the private book rejects and never wipes it (documented choice)', async () => {
    const store = await openLedgerStore('private', new IDBFactory());
    await store.addCustomer({ id: 'p1', alias: 'Privado' });
    await expect(store.reset()).rejects.toBeInstanceOf(StorageError);
    expect((await store.load()).customers).toHaveLength(1);
  });

  it('IndexedDB unavailable gives StorageError(unavailable)', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    try {
      await expect(openLedgerStore('demo')).rejects.toMatchObject({ name: 'StorageError', code: 'unavailable' });
    } finally {
      if (original) Object.defineProperty(globalThis, 'indexedDB', original);
      else delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
  });

  it('a factory whose open throws gives StorageError(unavailable)', async () => {
    const broken = {
      open: () => {
        throw new Error('boom');
      },
    } as unknown as IDBFactory;
    await expect(openLedgerStore('demo', broken)).rejects.toMatchObject({ code: 'unavailable' });
  });

  describe('corrupted records (F4)', () => {
    const withDb = <R>(factory: IDBFactory, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> =>
      new Promise((resolve, reject) => {
        const open = factory.open('lend4iu', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = run(db.transaction('books', mode).objectStore('books'));
          req.onsuccess = () => {
            db.close();
            resolve(req.result);
          };
        };
      });
    const good = { id: 'm1', customerId: 'c', kind: 'charge', amountCop: 100, createdAt: T };
    const cases: [string, unknown][] = [
      ['customers null', { book: 'private', customers: null, movements: [] }],
      ['negative amount', { book: 'private', customers: [], movements: [{ ...good, amountCop: -5 }] }],
      ['kind gift', { book: 'private', customers: [], movements: [{ ...good, kind: 'gift' }] }],
    ];
    for (const [name, record] of cases) {
      it(`${name} rejects and leaves the record untouched`, async () => {
        const factory = new IDBFactory();
        const store = await openLedgerStore('private', factory);
        await withDb(factory, 'readwrite', (s) => s.put(record));
        const expected = { name: 'StorageError', code: 'transaction_failed', message: 'corrupted_record' };
        await expect(store.load()).rejects.toMatchObject(expected);
        await expect(store.confirm({ draftId: 'd', customerId: 'c', kind: 'charge', amountCop: 1 }, T)).rejects.toMatchObject(expected);
        await expect(store.addCustomer({ id: 'x', alias: 'X' })).rejects.toMatchObject(expected);
        expect(await withDb(factory, 'readonly', (s) => s.get('private'))).toEqual(record);
      });
    }
  });

  it('F9: versionchange closes the connection; later calls fail with unavailable', async () => {
    const factory = new IDBFactory();
    const store = await openLedgerStore('demo', factory);
    await new Promise<void>((resolve, reject) => {
      const up = factory.open('lend4iu', 2);
      up.onsuccess = () => {
        up.result.close();
        resolve();
      };
      up.onerror = () => reject(up.error);
    });
    await expect(store.load()).rejects.toMatchObject({ code: 'unavailable' });
  });
});
