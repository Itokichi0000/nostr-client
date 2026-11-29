// Web 版・Mac アプリ：localStorage に置くものを暗号化する鍵（lib/atRest.ts）の置き場。IndexedDB に、取り出せない CryptoKey のまま置く
import { createSealer, type KeyStore, type Sealer } from "./atRest";

const DB = "noroshi-keys";
const STORE = "keys";
const ID = "at-rest-v1";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb = globalThis.indexedDB;
    if (!idb) return reject(new Error("IndexedDB is not available"));
    const req = idb.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    req.onblocked = () => reject(new Error("IndexedDB open blocked"));
  });
}

/** IndexedDB の鍵の置き場。ほかのタブと同時に作っても、1 つの読み書きのまとまり（transaction）の中で確かめるので、鍵は 1 つになる */
export const indexedDbKeyStore: KeyStore = {
  async get() {
    const db = await openDb();
    try {
      return await new Promise<CryptoKey | null>((resolve, reject) => {
        const req = db.transaction(STORE, "readonly").objectStore(STORE).get(ID);
        req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
      });
    } finally {
      db.close();
    }
  },
  async putIfAbsent(key) {
    const db = await openDb();
    try {
      return await new Promise<CryptoKey>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        let chosen: CryptoKey = key;
        const req = store.get(ID);
        req.onsuccess = () => {
          const have = req.result as CryptoKey | undefined;
          if (have) chosen = have;
          else store.put(key, ID);
        };
        tx.oncomplete = () => resolve(chosen);
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
        tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write aborted"));
      });
    } finally {
      db.close();
    }
  },
};

/** このブラウザの中で 1 つだけ使う、暗号化と復号の窓口 */
export const atRest: Sealer = createSealer(indexedDbKeyStore);
