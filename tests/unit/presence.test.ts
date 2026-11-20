// 今ひま・オンライン（src/nostr/presenceMath.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { CUSTOM_D } from "../../src/nostr/customEvents";
import {
  CHAT_D,
  chatUntil,
  newerPresence,
  ONLINE_D,
  ONLINE_TTL_SEC,
  presenceAlive,
  presenceFaces,
  readPresence,
  type Presence,
} from "../../src/nostr/presenceMath";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const NOW = 1_800_000_000;

const ev = (over: Partial<{ pubkey: string; content: string; created_at: number; tags: string[][] }> = {}) => ({
  pubkey: A,
  content: "話しかけて OK",
  created_at: NOW - 10,
  tags: [
    ["d", CHAT_D],
    ["expiration", String(NOW + 1800)],
  ],
  ...over,
});

test("d タグは customEvents.ts と同じ", () => {
  assert.equal(CHAT_D, CUSTOM_D.chatStatus);
  assert.equal(ONLINE_D, CUSTOM_D.onlineStatus);
});

test("今ひまを読む：ひとことと期限", () => {
  const p = readPresence(ev(), CHAT_D, NOW);
  assert.deepEqual(p, { pubkey: A, text: "話しかけて OK", at: NOW - 10, expires: NOW + 1800 });
  assert.ok(presenceAlive(p!, NOW));
  assert.ok(!presenceAlive(p!, NOW + 1800));
});

test("ほかの d タグ・壊れた公開鍵・先の時刻は読まない", () => {
  assert.equal(readPresence(ev({ tags: [["d", "general"], ["expiration", String(NOW + 60)]] }), CHAT_D, NOW), null);
  assert.equal(readPresence(ev(), ONLINE_D, NOW), null);
  assert.equal(readPresence(ev({ pubkey: "xyz" }), CHAT_D, NOW), null);
  assert.equal(readPresence(ev({ created_at: NOW + 3600 }), CHAT_D, NOW), null);
});

test("期限のないもの・遠い先の期限は信じない（ずっと「いる」に見せかけない）", () => {
  assert.equal(readPresence(ev({ tags: [["d", CHAT_D]] }), CHAT_D, NOW), null);
  assert.equal(readPresence(ev({ tags: [["d", CHAT_D], ["expiration", String(NOW + 30 * 86400)]] }), CHAT_D, NOW), null);
  assert.equal(readPresence(ev({ tags: [["d", CHAT_D], ["expiration", "abc"]] }), CHAT_D, NOW), null);
  // オンラインは 10 分ほどまで
  const online = (exp: number) => ev({ content: "online", tags: [["d", ONLINE_D], ["expiration", String(exp)]] });
  assert.ok(readPresence(online(NOW - 10 + ONLINE_TTL_SEC), ONLINE_D, NOW));
  assert.equal(readPresence(online(NOW + 3 * 3600), ONLINE_D, NOW), null);
});

test("空の本文は下ろしたもの（期限なしでよい）。新しいほうだけ残す", () => {
  const off = readPresence(ev({ content: "  ", created_at: NOW, tags: [["d", CHAT_D]] }), CHAT_D, NOW);
  assert.deepEqual(off, { pubkey: A, text: "", at: NOW, expires: 0 });
  assert.ok(!presenceAlive(off!, NOW));
  const on = readPresence(ev(), CHAT_D, NOW)!;
  assert.ok(newerPresence(on, off!));
  assert.ok(!newerPresence(off!, on));
});

test("ひとことは 60 文字まで", () => {
  const p = readPresence(ev({ content: "あ".repeat(200) }), CHAT_D, NOW)!;
  assert.equal(p.text.length, 60);
});

test("今ひまの期限：30 分・1 時間・3 時間・今日いっぱい（0 時まで、30 分より短くしない）", () => {
  const noon = new Date(2026, 10, 20, 12, 0, 0);
  const s = Math.floor(noon.getTime() / 1000);
  assert.equal(chatUntil("30m", noon), s + 1800);
  assert.equal(chatUntil("1h", noon), s + 3600);
  assert.equal(chatUntil("3h", noon), s + 3 * 3600);
  assert.equal(chatUntil("today", noon), s + 12 * 3600);
  const late = new Date(2026, 10, 20, 23, 50, 0);
  assert.equal(chatUntil("today", late), Math.floor(late.getTime() / 1000) + 1800);
});

test("DM の上の列：今ひまの人が先、オンラインだけの人があと。絞り込みと期限切れ", () => {
  const p = (pubkey: string, at: number, expires: number, text = "x"): Presence => ({ pubkey, text, at, expires });
  const chat = { [A]: p(A, NOW - 100, NOW + 100), [C]: p(C, NOW - 50, NOW - 1) };
  const online = { [A]: p(A, NOW - 20, NOW + 500), [B]: p(B, NOW - 30, NOW + 500), [C]: p(C, NOW - 10, NOW + 500) };
  const faces = presenceFaces(chat, online, () => true, NOW);
  assert.deepEqual(
    faces.map((f) => [f.pubkey, !!f.chat, f.online]),
    [
      [A, true, true],
      [C, false, true],
      [B, false, true],
    ],
  );
  const onlyB = presenceFaces(chat, online, (pk) => pk === B, NOW);
  assert.deepEqual(onlyB.map((f) => f.pubkey), [B]);
  assert.equal(presenceFaces(chat, online, () => true, NOW, 1).length, 1);
});
