/**
 * Where cases are kept: this device's IndexedDB, in a database of their own.
 *
 * Their own database, not a store beside the chip records, on purpose: `m35080-odo` is what SYNC
 * uploads and what a record import writes (lib/sync), and a case must not travel that way by
 * accident. Nothing in this file sends anything, and nothing outside lib/diagnosis opens this
 * database. A case holds no VIN and no chip bytes (case.ts), and it stays on the device until the
 * privacy policy says otherwise and a later change adds the path (docs/DIAGNOSIS.md).
 *
 * The whole case is written on every change. A case is a few hundred small entries at most, and
 * one put per entry is what makes "the record only grows" true on disk too: there is no partial
 * update to get wrong.
 */

import type { Case } from './case';

const DB_NAME = 'm35080-cases';
const DB_VERSION = 1;
const STORE = 'cases';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this context'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('could not open the case store'));
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('case store operation failed'));
        t.oncomplete = () => db.close();
      }),
  );
}

/** Every case, newest first. */
export async function listCases(): Promise<Case[]> {
  const all = await tx<Case[]>('readonly', (s) => s.getAll() as IDBRequest<Case[]>);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function putCase(c: Case): Promise<void> {
  await tx('readwrite', (s) => s.put(c));
}

/** Removes a case from this device. Only the screen offers it; no assistant tool does. */
export async function deleteCase(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
}

export function newCaseId(now: number): string {
  let tail: string;
  try {
    tail = crypto.randomUUID().slice(0, 8);
  } catch {
    tail = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  }
  return `case-${new Date(now).toISOString().slice(0, 10)}-${tail}`;
}
