// 復号した DM は端末内の SQLite にだけ保存する（5-2章）。サーバーやリレーには平文を出さない
import * as SQLite from "expo-sqlite";

import { metaOf, type DmMessage } from "./types";

let db: SQLite.SQLiteDatabase | null = null;

function open(): SQLite.SQLiteDatabase {
  if (db) return db;
  db = SQLite.openDatabaseSync("sats-os-dm.db");
  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS messages (
      owner TEXT NOT NULL, id TEXT NOT NULL, peer TEXT NOT NULL, sender TEXT NOT NULL,
      created_at INTEGER NOT NULL, content TEXT NOT NULL, proto TEXT NOT NULL,
      PRIMARY KEY (owner, id)
    );
    CREATE INDEX IF NOT EXISTS messages_peer ON messages (owner, peer, created_at);
    CREATE TABLE IF NOT EXISTS processed (owner TEXT NOT NULL, event_id TEXT NOT NULL, PRIMARY KEY (owner, event_id));
  `);
  // グループ・返信・リアクション・暗号化した画像の情報（JSON）。以前の版の DB には列がないので足す
  const columns = db.getAllSync<{ name: string }>("PRAGMA table_info(messages)");
  if (!columns.some((c) => c.name === "meta")) db.execSync("ALTER TABLE messages ADD COLUMN meta TEXT");
  return db;
}

/** Web 版は暗号化した記録を開くのを待つ（db.web.ts）。SQLite はすぐ読めるので、いつでも読める */
export function prepareDb(_owner: string): Promise<void> {
  return Promise.resolve();
}
export function dbReady(_owner: string): boolean {
  return true;
}

type Row = Omit<DmMessage, "members"> & { meta: string | null };

export function loadMessages(owner: string): DmMessage[] {
  const rows = open().getAllSync<Row>(
    "SELECT id, peer, sender, created_at AS createdAt, content, proto, meta FROM messages WHERE owner = ? ORDER BY created_at",
    owner,
  );
  return rows.map(({ meta, ...m }) => {
    if (!meta) return m;
    try {
      return { ...m, ...(JSON.parse(meta) as object) };
    } catch {
      return m;
    }
  });
}

export function loadProcessed(owner: string): Set<string> {
  const rows = open().getAllSync<{ event_id: string }>("SELECT event_id FROM processed WHERE owner = ?", owner);
  return new Set(rows.map((r) => r.event_id));
}

export function saveMessage(owner: string, m: DmMessage) {
  const meta = metaOf(m);
  open().runSync(
    "INSERT OR IGNORE INTO messages (owner, id, peer, sender, created_at, content, proto, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    owner,
    m.id,
    m.peer,
    m.sender,
    m.createdAt,
    m.content,
    m.proto,
    meta ? JSON.stringify(meta) : null,
  );
}

export function markProcessed(owner: string, eventId: string) {
  open().runSync("INSERT OR IGNORE INTO processed (owner, event_id) VALUES (?, ?)", owner, eventId);
}

/** ログアウト時に、その人の DM を端末から消す */
export function clearOwner(owner: string) {
  open().runSync("DELETE FROM messages WHERE owner = ?", owner);
  open().runSync("DELETE FROM processed WHERE owner = ?", owner);
}

/** 「読んだ」の記録だけを消す（読めた本文は残す）。DM を最初から読み直すとき */
export function clearProcessed(owner: string) {
  open().runSync("DELETE FROM processed WHERE owner = ?", owner);
}
