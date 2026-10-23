// 復号した DM は端末内の SQLite にだけ保存する（5-2章）。サーバーやリレーには平文を出さない
import * as SQLite from "expo-sqlite";

import type { DmMessage } from "./types";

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
  return db;
}

export function loadMessages(owner: string): DmMessage[] {
  return open().getAllSync<DmMessage>(
    "SELECT id, peer, sender, created_at AS createdAt, content, proto FROM messages WHERE owner = ? ORDER BY created_at",
    owner,
  );
}

export function loadProcessed(owner: string): Set<string> {
  const rows = open().getAllSync<{ event_id: string }>("SELECT event_id FROM processed WHERE owner = ?", owner);
  return new Set(rows.map((r) => r.event_id));
}

export function saveMessage(owner: string, m: DmMessage) {
  open().runSync(
    "INSERT OR IGNORE INTO messages (owner, id, peer, sender, created_at, content, proto) VALUES (?, ?, ?, ?, ?, ?, ?)",
    owner,
    m.id,
    m.peer,
    m.sender,
    m.createdAt,
    m.content,
    m.proto,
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
