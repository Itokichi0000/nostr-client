// グループチャット（Marmot）の履歴のまとめ方（src/components/marmot/chatModel.ts）：リアクション・取り消し・消えるメッセージ
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildChatModel, cleanEmoji, type ChatRumor } from "../../src/components/marmot/chatModel";

const ME = "a".repeat(64);
const BOB = "b".repeat(64);
const CAROL = "c".repeat(64);
let seq = 0;
const rumor = (pubkey: string, kind: number, content: string, tags: string[][] = [], at = 1000): ChatRumor => ({ id: (++seq).toString(16).padStart(64, "0"), pubkey, created_at: at, kind, tags, content });

test("ひとことは新しいものから並び、リアクションは絵文字ごとに数え、自分のものに印", () => {
  const m1 = rumor(BOB, 9, "やあ", [], 100);
  const m2 = rumor(ME, 9, "こんにちは", [], 200);
  const lines = [m1, m2, rumor(ME, 7, "❤️", [["e", m1.id]]), rumor(CAROL, 7, "❤️", [["e", m1.id]]), rumor(CAROL, 7, "😂", [["e", m1.id]])];
  const model = buildChatModel(lines, ME, new Set(), 0, 2000);
  assert.deepEqual(model.rows.map((r) => r.id), [m2.id, m1.id]);
  const list = model.reactions.get(m1.id)!;
  assert.equal(list.find((r) => r.emoji === "❤️")?.count, 2);
  assert.ok(list.find((r) => r.emoji === "❤️")?.mine);
  assert.equal(list.find((r) => r.emoji === "😂")?.mine, null);
});

test("同じ人の同じ絵文字は 1 つだけ数え、相手は最後の e タグ（NIP-25）", () => {
  const m = rumor(BOB, 9, "やあ");
  const other = rumor(BOB, 9, "べつ");
  const lines = [m, other, rumor(CAROL, 7, "👍", [["e", other.id], ["e", m.id]]), rumor(CAROL, 7, "👍", [["e", m.id]])];
  const model = buildChatModel(lines, ME, new Set(), 0, 2000);
  assert.equal(model.reactions.get(m.id)?.[0].count, 1);
  assert.equal(model.reactions.get(other.id), undefined);
});

test("取り消し（kind 5）は書いた本人のものだけに効く", () => {
  const mine = rumor(ME, 9, "まちがえた");
  const bobs = rumor(BOB, 9, "ぼくの");
  const myLike = rumor(ME, 7, "❤️", [["e", bobs.id]]);
  const lines = [mine, bobs, myLike, rumor(ME, 5, "", [["e", mine.id]]), rumor(ME, 5, "", [["e", myLike.id]]), rumor(CAROL, 5, "", [["e", bobs.id]])];
  const model = buildChatModel(lines, ME, new Set(), 0, 2000);
  assert.deepEqual(model.rows.map((r) => r.id), [bobs.id]);
  assert.equal(model.reactions.get(bobs.id), undefined);
});

test("消えるメッセージ：期限を過ぎたひとことは出さない。ミュートした人のひとこと・リアクションも出さない", () => {
  const old = rumor(BOB, 9, "むかし", [], 100);
  const fresh = rumor(BOB, 9, "いま", [], 1900);
  const muted = rumor(CAROL, 9, "ミュート", [], 1950);
  const model = buildChatModel([old, fresh, muted, rumor(CAROL, 7, "❤️", [["e", fresh.id]], 1960)], ME, new Set([CAROL]), 3600, 4000);
  assert.deepEqual(model.rows.map((r) => r.id), [fresh.id]);
  assert.equal(model.reactions.get(fresh.id), undefined);
});

test("絵文字の中身は短く整え、空・「-」は「+」", () => {
  assert.equal(cleanEmoji(" 🎉 "), "🎉");
  assert.equal(cleanEmoji(""), "+");
  assert.equal(cleanEmoji("-"), "+");
  assert.equal(cleanEmoji("あ".repeat(40)).length, 16);
});
