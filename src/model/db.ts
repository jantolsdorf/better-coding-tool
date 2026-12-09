// The browser database (IndexedDB) the project and its pictures are saved in. localStorage only
// holds a few MB; IndexedDB holds hundreds of MB or more. Without IndexedDB (e.g. in tests) a
// map in memory takes its place.

const DB_NAME = 'bct';
export type StoreName = 'project' | 'images';

const memory: Record<StoreName, Map<string, unknown>> = { project: new Map(), images: new Map() };
let dbPromise: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        for (const name of ['project', 'images']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

async function request<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  if (!db) throw new NoDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    // Resolved when the transaction is done, so a write has really been stored.
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('The browser database refused the change.'));
  });
}

class NoDatabase extends Error {}

export async function dbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  try {
    return await request<T | undefined>(store, 'readonly', (s) => s.get(key));
  } catch (e) {
    if (e instanceof NoDatabase) return memory[store].get(key) as T | undefined;
    throw e;
  }
}

/** Stores a value; rejects if the browser refuses (e.g. the disk is full). */
export async function dbPut(store: StoreName, key: string, value: unknown): Promise<void> {
  try {
    await request(store, 'readwrite', (s) => s.put(value, key));
  } catch (e) {
    if (!(e instanceof NoDatabase)) throw e;
    memory[store].set(key, value);
  }
}

export async function dbDelete(store: StoreName, key: string): Promise<void> {
  try {
    await request(store, 'readwrite', (s) => s.delete(key));
  } catch (e) {
    if (!(e instanceof NoDatabase)) throw e;
    memory[store].delete(key);
  }
}

export async function dbKeys(store: StoreName): Promise<string[]> {
  try {
    return (await request<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys())) as string[];
  } catch (e) {
    if (e instanceof NoDatabase) return [...memory[store].keys()];
    throw e;
  }
}
