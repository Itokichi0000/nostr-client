// Marmot（MLS）のグループの状態・鍵パッケージ・読めたメッセージの置き場。Web 版・Mac アプリはブラウザの IndexedDB
// （Uint8Array・bigint をそのまま保存できる）。アカウントごとに別のデータベースにして、ログアウトで丸ごと消す。
// 中身は MLS の秘密（グループの鍵）と平文のメッセージなので、DM の保存先と同じく端末の外には出さない
import type { KeyValueStore, MarmotStores } from "./kvTypes";
import { t } from "@/i18n";

const DB_PREFIX = "noroshi-marmot-";
const STORE = "kv";
const SEP = "\u0000";

function ask<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(t("保存に失敗しました")));
  });
}

function openDb(owner: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb = globalThis.indexedDB;
    if (!idb) return reject(new Error(t("このブラウザでは端末に保存できないので、Marmot のグループを使えません")));
    const request = idb.open(DB_PREFIX + owner, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(t("保存先を開けませんでした")));
    request.onblocked = () => reject(new Error(t("保存先を開けませんでした（ほかのタブが使っています）")));
  });
}

const open = new Map<string, Promise<IDBDatabase>>();

function dbOf(owner: string): Promise<IDBDatabase> {
  let db = open.get(owner);
  if (!db) {
    db = openDb(owner);
    open.set(owner, db);
    db.catch(() => open.delete(owner));
  }
  return db;
}

const rangeOf = (name: string) => IDBKeyRange.bound(name + SEP, name + SEP + "￿");

function storeOf<T>(owner: string, name: string): KeyValueStore<T> {
  const tx = async (mode: IDBTransactionMode) => (await dbOf(owner)).transaction(STORE, mode).objectStore(STORE);
  return {
    async getItem(key) {
      return ((await ask((await tx("readonly")).get(name + SEP + key))) as T | undefined) ?? null;
    },
    async setItem(key, value) {
      const store = await tx("readwrite");
      await new Promise<void>((resolve, reject) => {
        store.put(value, name + SEP + key);
        // 書き終わる（トランザクションが済む）まで待つ。途中で閉じても、済んだと答えない
        store.transaction.oncomplete = () => resolve();
        store.transaction.onerror = () => reject(store.transaction.error ?? new Error(t("保存に失敗しました")));
        store.transaction.onabort = () => reject(store.transaction.error ?? new Error(t("保存に失敗しました")));
      });
      return value;
    },
    async removeItem(key) {
      const store = await tx("readwrite");
      await new Promise<void>((resolve, reject) => {
        store.delete(name + SEP + key);
        store.transaction.oncomplete = () => resolve();
        store.transaction.onerror = () => reject(store.transaction.error ?? new Error(t("保存に失敗しました")));
        store.transaction.onabort = () => reject(store.transaction.error ?? new Error(t("保存に失敗しました")));
      });
    },
    async clear() {
      const store = await tx("readwrite");
      await new Promise<void>((resolve, reject) => {
        store.delete(rangeOf(name));
        store.transaction.oncomplete = () => resolve();
        store.transaction.onerror = () => reject(store.transaction.error ?? new Error(t("保存に失敗しました")));
        store.transaction.onabort = () => reject(store.transaction.error ?? new Error(t("保存に失敗しました")));
      });
    },
    async keys() {
      const all = await ask((await tx("readonly")).getAllKeys(rangeOf(name)));
      return all.map((k) => String(k).slice(name.length + 1));
    },
  };
}

export function openMarmotStores(owner: string): MarmotStores {
  const made = new Map<string, KeyValueStore<unknown>>();
  return {
    store<T>(name: string) {
      let s = made.get(name);
      if (!s) {
        s = storeOf<unknown>(owner, name);
        made.set(name, s);
      }
      return s as KeyValueStore<T>;
    },
  };
}

/** そのアカウントの Marmot のデータを、この端末から全部消す（ログアウト・アカウントを消すとき） */
export async function forgetMarmotStores(owner: string): Promise<void> {
  const db = open.get(owner);
  open.delete(owner);
  try {
    (await db)?.close();
  } catch {}
  await new Promise<void>((resolve) => {
    const idb = globalThis.indexedDB;
    if (!idb) return resolve();
    const request = idb.deleteDatabase(DB_PREFIX + owner);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}
