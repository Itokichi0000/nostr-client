// Marmot（MLS）のグループの状態・鍵パッケージ・読めたメッセージの置き場。iPhone・Android は端末内の SQLite
// （復号した DM と同じく、アプリの中にだけ置く。Android はバックアップに出さない設定）。
// 値は、バイト列はそのまま BLOB、ほかは codec.ts で文字列にして入れる。ログアウトで、その人の行を全部消す
import * as SQLite from "expo-sqlite";

import { decodeValue, encodeValue } from "./codec";
import type { KeyValueStore, MarmotStores } from "./kvTypes";

let opening: Promise<SQLite.SQLiteDatabase> | null = null;

function db(): Promise<SQLite.SQLiteDatabase> {
  opening ??= (async () => {
    const d = await SQLite.openDatabaseAsync("noroshi-marmot.db");
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv (
        owner TEXT NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL,
        text TEXT, bytes BLOB,
        PRIMARY KEY (owner, name, key)
      );
    `);
    return d;
  })();
  opening.catch(() => {
    opening = null;
  });
  return opening;
}

type Row = { text: string | null; bytes: Uint8Array | null };

function storeOf<T>(owner: string, name: string): KeyValueStore<T> {
  return {
    async getItem(key) {
      const row = await (await db()).getFirstAsync<Row>("SELECT text, bytes FROM kv WHERE owner = ? AND name = ? AND key = ?", owner, name, key);
      if (!row) return null;
      if (row.bytes) return new Uint8Array(row.bytes) as T;
      return row.text === null ? null : decodeValue<T>(row.text);
    },
    async setItem(key, value) {
      const d = await db();
      if (value instanceof Uint8Array) {
        await d.runAsync("INSERT OR REPLACE INTO kv (owner, name, key, text, bytes) VALUES (?, ?, ?, NULL, ?)", owner, name, key, value);
      } else {
        await d.runAsync("INSERT OR REPLACE INTO kv (owner, name, key, text, bytes) VALUES (?, ?, ?, ?, NULL)", owner, name, key, encodeValue(value));
      }
      return value;
    },
    async removeItem(key) {
      await (await db()).runAsync("DELETE FROM kv WHERE owner = ? AND name = ? AND key = ?", owner, name, key);
    },
    async clear() {
      await (await db()).runAsync("DELETE FROM kv WHERE owner = ? AND name = ?", owner, name);
    },
    async keys() {
      const rows = await (await db()).getAllAsync<{ key: string }>("SELECT key FROM kv WHERE owner = ? AND name = ?", owner, name);
      return rows.map((r) => r.key);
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
  try {
    await (await db()).runAsync("DELETE FROM kv WHERE owner = ?", owner);
  } catch {
    // まだ一度も使っていなければ、消すものはない
  }
}
