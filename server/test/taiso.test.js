import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { awardTags, jstDay, morningDay, prevDay, streakOf, TaisoStore } from "../src/taiso.js";

const PK = "a".repeat(64);
const PK2 = "b".repeat(64);
/** 日本時間のその日時のミリ秒 */
const jst = (y, m, d, h, min = 0) => Date.UTC(y, m - 1, d, h - 9, min);

test("朝（日本時間 5〜10 時）に届いた kind 1 だけ、その日の日付で数える", () => {
  const at = jst(2026, 11, 1, 6, 30);
  assert.equal(morningDay({ kind: 1, created_at: at / 1000 }, at), "2026-11-01");
  assert.equal(morningDay({ kind: 1, created_at: jst(2026, 11, 1, 5) / 1000 }, jst(2026, 11, 1, 5)), "2026-11-01");
  assert.equal(morningDay({ kind: 1, created_at: jst(2026, 11, 1, 10) / 1000 }, jst(2026, 11, 1, 10)), null, "10 時からは数えない");
  assert.equal(morningDay({ kind: 1, created_at: jst(2026, 11, 1, 4, 59) / 1000 }, jst(2026, 11, 1, 4, 59)), null, "5 時より前は数えない");
  assert.equal(morningDay({ kind: 7, created_at: at / 1000 }, at), null, "リアクションは数えない");
});

test("投稿の時刻を昔にずらしたもの（届いた時刻と 10 分より離れたもの）は数えない", () => {
  const at = jst(2026, 11, 5, 7);
  assert.equal(morningDay({ kind: 1, created_at: at / 1000 - 86400 }, at), null, "昨日の日付の投稿をいま送っても数えない");
  assert.equal(morningDay({ kind: 1, created_at: at / 1000 - 9 * 60 }, at), "2026-11-05", "9 分の差は数える");
  assert.equal(morningDay({ kind: 1, created_at: at / 1000 + 11 * 60 }, at), null, "未来の時刻も数えない");
});

test("続いた日数は、今日か昨日からさかのぼる", () => {
  assert.equal(prevDay("2026-03-01"), "2026-02-28");
  const days = ["2026-11-01", "2026-11-02", "2026-11-03"];
  assert.equal(streakOf(days, "2026-11-03"), 3);
  assert.equal(streakOf(days, "2026-11-04"), 3, "今朝まだなら、昨日まで続いている");
  assert.equal(streakOf(days, "2026-11-05"), 0, "1 日あいたら 0");
  assert.equal(streakOf(["2026-11-01", "2026-11-03"], "2026-11-03"), 1);
  assert.equal(jstDay(jst(2026, 11, 1, 0, 30)), "2026-11-01", "日本時間の真夜中すぎは、その日");
});

test("記録：10 日続いた人だけが候補、贈った人は二度と候補にならない。開き直しても残る", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "taiso-"));
  const store = new TaisoStore(dir);
  for (let d = 1; d <= 10; d++) store.mark(PK, `2026-11-${String(d).padStart(2, "0")}`);
  for (let d = 1; d <= 9; d++) store.mark(PK2, `2026-11-${String(d).padStart(2, "0")}`);
  assert.equal(store.mark(PK, "2026-11-10"), false, "同じ日は 1 回");
  assert.deepEqual(store.candidates("2026-11-10", 10), [PK]);
  store.markAwarded([PK]);
  assert.deepEqual(store.candidates("2026-11-10", 10), []);
  store.flush();
  const again = new TaisoStore(dir);
  assert.equal(again.isAwarded(PK), true);
  assert.equal(again.streak(PK2, "2026-11-10"), 9);
  assert.equal(again.mark("not-a-key", "2026-11-10"), false);
});

test("贈りもの（kind 8）のタグ：a にバッジ、p に人（100 人まで）", () => {
  const coord = `30009:${PK}:noroshi-radio-taiso-10`;
  const many = Array.from({ length: 120 }, (_, i) => i.toString(16).padStart(64, "0"));
  const tags = awardTags(coord, many);
  assert.deepEqual(tags[0], ["a", coord]);
  assert.equal(tags.filter((t) => t[0] === "p").length, 100);
});
