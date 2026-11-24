// グループ・イベント（group9）：NIP-29 の管理・ピン留め・部屋の絵文字のタグ（src/lib/groupChatModel.ts）と、予定の月の表（src/lib/calendarMonth.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { dayKey, eventDays, monthGrid, shiftMonth, shiftPicked } from "../../src/lib/calendarMonth";
import {
  adminRoles,
  deletedByAdmins,
  deleteEventTags,
  MAX_GROUP_PINS,
  parsePins,
  pinListTags,
  putUserTags,
  reactionLabel,
  removeUserTags,
  roleNames,
  roomEmojis,
  withPin,
} from "../../src/lib/groupChatModel";

const hex = (n: number) => n.toString(16).padStart(64, "0");
const ev = (o: { id?: number; pubkey?: number; kind: number; tags: string[][]; content?: string; created_at?: number }) => ({
  id: hex(o.id ?? 1),
  pubkey: hex(o.pubkey ?? 2),
  kind: o.kind,
  created_at: o.created_at ?? 100,
  content: o.content ?? "",
  tags: o.tags,
});

test("管理者の一覧（39001）：公開鍵と役。おかしな公開鍵・役は捨て、同じ人は役をまとめる", () => {
  const roles = adminRoles([["d", "g"], ["p", hex(1), "admin"], ["p", hex(2), "ceo", "gardener"], ["p", "bad", "admin"], ["p", hex(1), "moderator", "x".repeat(40)], ["p", hex(3)]]);
  assert.deepEqual([...roles.keys()], [hex(1), hex(2), hex(3)]);
  assert.deepEqual(roles.get(hex(1)), ["admin", "moderator"]);
  assert.deepEqual(roles.get(hex(2)), ["ceo", "gardener"]);
  assert.deepEqual(roles.get(hex(3)), []);
  assert.deepEqual(roleNames([["d", "g"], ["role", "admin", "説明"], ["role", "moderator"], ["role", "admin"], ["role", ""]]), ["admin", "moderator"]);
});

test("ピン留め：39005 の e を並びのまま読み、付ける（前へ）・外す・上限。9010 は一覧を全部送る", () => {
  assert.deepEqual(parsePins([["d", "g"], ["e", hex(1)], ["a", "30023:pk:d"], ["e", hex(2)], ["e", hex(1)], ["e", "bad"]]), [hex(1), hex(2)]);
  assert.deepEqual(withPin([hex(1), hex(2)], hex(3), true), [hex(3), hex(1), hex(2)]);
  assert.deepEqual(withPin([hex(1), hex(2)], hex(2), true), [hex(2), hex(1)]);
  assert.deepEqual(withPin([hex(1), hex(2)], hex(1), false), [hex(2)]);
  const many = Array.from({ length: MAX_GROUP_PINS }, (_, i) => hex(i + 10));
  assert.equal(withPin(many, hex(1), true).length, MAX_GROUP_PINS);
  assert.equal(withPin(many, hex(1), true)[0], hex(1));
  assert.deepEqual(pinListTags("room", [hex(1), hex(2), hex(1)]), [["h", "room"], ["e", hex(1)], ["e", hex(2)]]);
  // 全部外すときも h だけの 9010 を送る（空の一覧）
  assert.deepEqual(pinListTags("room", []), [["h", "room"]]);
});

test("管理の操作のタグ：9000 は p と役、9001 は p、9005 は e（どれも h が先頭）。おかしな値は投げる", () => {
  assert.deepEqual(putUserTags("room", hex(5), ["moderator"]), [["h", "room"], ["p", hex(5), "moderator"]]);
  assert.deepEqual(putUserTags("room", hex(5), []), [["h", "room"], ["p", hex(5)]]);
  assert.deepEqual(removeUserTags("room", hex(5)), [["h", "room"], ["p", hex(5)]]);
  assert.deepEqual(deleteEventTags("room", hex(9)), [["h", "room"], ["e", hex(9)]]);
  assert.throws(() => putUserTags("room", "npub1x", []));
  assert.throws(() => deleteEventTags("room", "zz"));
});

test("消した発言：この部屋の、管理者が書いた 9005 だけ", () => {
  const admin = hex(7);
  const list = [
    ev({ id: 11, pubkey: 7, kind: 9005, tags: [["h", "room"], ["e", hex(100)]] }),
    ev({ id: 12, pubkey: 8, kind: 9005, tags: [["h", "room"], ["e", hex(101)]] }), // 管理者でない
    ev({ id: 13, pubkey: 7, kind: 9005, tags: [["h", "other"], ["e", hex(102)]] }), // ほかの部屋
    ev({ id: 14, pubkey: 7, kind: 9, tags: [["h", "room"], ["e", hex(103)]] }), // 9005 でない
  ];
  assert.deepEqual([...deletedByAdmins(list, new Set([admin]), "room")], [hex(100)]);
});

test("部屋の絵文字：新しい順・同じ名前は 1 つ・https だけ・この部屋・ミュートした人を除く", () => {
  const list = [
    ev({ id: 1, kind: 9, created_at: 10, tags: [["h", "room"], ["emoji", "old", "https://x.example/old.png"], ["emoji", "neko", "https://x.example/neko-old.png"]] }),
    ev({ id: 2, kind: 7, created_at: 20, tags: [["h", "room"], ["emoji", "neko", "https://x.example/neko.png"]] }),
    ev({ id: 3, kind: 9, created_at: 30, tags: [["h", "room"], ["emoji", "bad", "http://x.example/a.png"], ["emoji", "bad name", "https://x.example/b.png"]] }),
    ev({ id: 4, kind: 9, created_at: 40, tags: [["h", "other"], ["emoji", "elsewhere", "https://x.example/e.png"]] }),
    ev({ id: 5, pubkey: 9, kind: 9, created_at: 50, tags: [["h", "room"], ["emoji", "muted", "https://x.example/m.png"]] }),
  ];
  assert.deepEqual(roomEmojis(list, "room", new Set([hex(9)])), [
    { shortcode: "neko", url: "https://x.example/neko.png" },
    { shortcode: "old", url: "https://x.example/old.png" },
  ]);
  assert.equal(roomEmojis(list, "room", new Set(), 1).length, 1);
});

test("リアクションの見出し：+ は ♥、カスタム絵文字は画像つき（https だけ）", () => {
  assert.deepEqual(reactionLabel(ev({ kind: 7, tags: [], content: "+" })), { label: "♥" });
  assert.deepEqual(reactionLabel(ev({ kind: 7, tags: [], content: "" })), { label: "♥" });
  assert.deepEqual(reactionLabel(ev({ kind: 7, tags: [["emoji", "neko", "https://x.example/n.png"]], content: ":neko:" })), { label: ":neko:", url: "https://x.example/n.png" });
  assert.deepEqual(reactionLabel(ev({ kind: 7, tags: [["emoji", "neko", "javascript:alert(1)"]], content: ":neko:" })), { label: ":neko:" });
  assert.equal(reactionLabel(ev({ kind: 7, tags: [], content: "x".repeat(20) })), null);
});

test("月の表：日曜はじまり・7 日ずつ・前後の月の日は inMonth でない", () => {
  // 2026 年 11 月：1 日は日曜、30 日は月曜 → 5 週
  const weeks = monthGrid(2026, 10);
  assert.equal(weeks.length, 5);
  assert.ok(weeks.every((w) => w.length === 7));
  assert.deepEqual(weeks[0][0], { key: "2026-11-01", day: 1, inMonth: true });
  assert.deepEqual(weeks[4][1], { key: "2026-11-30", day: 30, inMonth: true });
  assert.equal(weeks[4][2].inMonth, false);
  // 2026 年 8 月：1 日は土曜 → 6 週
  const aug = monthGrid(2026, 7);
  assert.equal(aug.length, 6);
  assert.equal(aug[0][6].key, "2026-08-01");
  assert.equal(aug[0][0].inMonth, false);
  assert.deepEqual(shiftMonth(2026, 11, 1), { year: 2027, month: 0 });
  assert.deepEqual(shiftMonth(2026, 0, -1), { year: 2025, month: 11 });
  // 月を移すと、選んでいた日も同じ日付で移る（ない日は月末・年またぎ）
  assert.equal(shiftPicked("2026-11-24", 2026, 11), "2026-12-24");
  assert.equal(shiftPicked("2027-01-31", 2027, 1), "2027-02-28");
  assert.equal(shiftPicked("2026-12-31", 2027, 0), "2027-01-31");
});

test("予定のある日：始まりから終わりの前まで・終わりのない予定はその日だけ・長すぎる予定は 31 日まで", () => {
  const at = (y: number, m: number, d: number, h = 0) => Math.floor(new Date(y, m, d, h).getTime() / 1000);
  const days = eventDays([
    { start: at(2026, 10, 3, 19) }, // 時刻の予定（終わりなし）
    { start: at(2026, 10, 5), end: at(2026, 10, 7) }, // 日付の予定：5・6 日（7 日は含まない）
    { start: at(2026, 10, 3, 23), end: at(2026, 10, 4, 1) }, // 夜をまたぐ
    { start: at(2026, 0, 1), end: at(2030, 0, 1) }, // おかしく長い
  ]);
  assert.deepEqual(days.get("2026-11-03"), [0, 2]);
  assert.deepEqual(days.get("2026-11-04"), [2]);
  assert.deepEqual(days.get("2026-11-05"), [1]);
  assert.deepEqual(days.get("2026-11-06"), [1]);
  assert.equal(days.get("2026-11-07"), undefined);
  assert.equal([...days.values()].filter((l) => l.includes(3)).length, 31);
  assert.equal(dayKey(new Date(2026, 0, 9)), "2026-01-09");
});
