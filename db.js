// IndexedDB wrapper. All data stays on this device.
const DB_NAME = 'laperla-inventory';
const DB_VERSION = 1;
export const STORES = ['products', 'inventories', 'counts', 'log', 'settings'];
let db = null;

export function openDB() {
  if (db) return Promise.resolve(db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('products')) d.createObjectStore('products', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('inventories')) d.createObjectStore('inventories', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('counts')) d.createObjectStore('counts', { keyPath: 'key' }).createIndex('inv', 'inv');
      if (!d.objectStoreNames.contains('log')) d.createObjectStore('log', { keyPath: 'seq', autoIncrement: true }).createIndex('inv', 'inv');
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'k' });
    };
    req.onsuccess = () => {
      db = req.result;
      db.onversionchange = () => { db.close(); db = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database is open in another tab. Close other copies of the app and retry.'));
  });
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/** Run fn(storeMap) inside one transaction; resolves when committed. */
export function tx(stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const map = {};
    for (const s of [].concat(stores)) map[s] = t.objectStore(s);
    let result;
    try { result = fn(map, t); } catch (e) { try { t.abort(); } catch (_) {} reject(e); return; }
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}

export const getAll = (store) => reqP(db.transaction(store).objectStore(store).getAll());
export const getAllByIndex = (store, index, key) => reqP(db.transaction(store).objectStore(store).index(index).getAll(key));
export const get = (store, key) => reqP(db.transaction(store).objectStore(store).get(key));
export const put = (store, val) => tx(store, 'readwrite', (s) => { s[store].put(val); });
export const del = (store, key) => tx(store, 'readwrite', (s) => { s[store].delete(key); });
export const putMany = (store, vals) => tx(store, 'readwrite', (s) => { for (const v of vals) s[store].put(v); });
