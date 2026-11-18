// 表示モード（modes2）の計算（src/components/modes/modes2Math.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cascadeAt,
  channelName,
  clampWindow,
  countByDay,
  dayKeyRange,
  discordHeads,
  ffClock,
  ffIndex,
  ffProgress,
  fishSwim,
  hankoChar,
  hoursLeft,
  kusaGrid,
  kusaLevel,
  localDayKey,
  localDayRange,
  parseDelays,
  sortLetters,
  starGlow,
  starPositions,
  unitOf,
  windowsByAuthor,
  withDelay,
} from "../../src/components/modes/modes2Math";

const PK = (c: string) => c.repeat(64);

test("localDayKey・localDayRange・dayKeyRange：端末の日付と、その日の 0 時から次の日の 0 時まで", () => {
  const noon = Math.floor(new Date(2026, 10, 17, 12, 30).getTime() / 1000);
  assert.equal(localDayKey(noon), "2026-11-17");
  const r = localDayRange(noon);
  assert.equal(localDayKey(r.start), "2026-11-17");
  assert.equal(localDayKey(r.end), "2026-11-18");
  assert.equal(localDayKey(r.end - 1), "2026-11-17");
  assert.deepEqual(dayKeyRange("2026-11-17"), r);
  assert.equal(dayKeyRange("2026/11/17"), null);
  assert.equal(dayKeyRange("x"), null);
});

test("kusaLevel：いちばん多い日に対する割合で 0〜4", () => {
  assert.equal(kusaLevel(0, 10), 0);
  assert.equal(kusaLevel(1, 0), 0);
  assert.equal(kusaLevel(1, 10), 1);
  assert.equal(kusaLevel(3, 10), 2);
  assert.equal(kusaLevel(6, 10), 3);
  assert.equal(kusaLevel(10, 10), 4);
});

test("kusaGrid：週ごとの列（日曜が上）で、いちばん右の列が今週。きょうより先の日は future", () => {
  // 2026-11-18 は水曜日
  const now = Math.floor(new Date(2026, 10, 18, 9, 0).getTime() / 1000);
  const counts = new Map([
    ["2026-11-18", 4],
    ["2026-11-16", 2],
    ["2026-11-01", 1],
  ]);
  const grid = kusaGrid(counts, now, 4);
  assert.equal(grid.length, 4);
  for (const col of grid) assert.equal(col.length, 7);
  const last = grid[3];
  assert.equal(last[0].key, "2026-11-15"); // 日曜
  assert.equal(last[3].key, "2026-11-18");
  assert.equal(last[3].n, 4);
  assert.equal(last[3].level, 4);
  assert.equal(last[1].n, 2);
  assert.equal(last[1].level, 2);
  assert.equal(last[3].future, false);
  assert.equal(last[4].future, true);
  assert.equal(last[4].n, 0);
  // 3 週前の日曜（11/1）も入る
  assert.equal(grid[1][0].key, "2026-11-01");
  assert.equal(grid[1][0].n, 1);
});

test("countByDay：日付ごとに数える", () => {
  const a = Math.floor(new Date(2026, 0, 2, 1).getTime() / 1000);
  const b = Math.floor(new Date(2026, 0, 2, 23).getTime() / 1000);
  const c = Math.floor(new Date(2026, 0, 3, 0, 5).getTime() / 1000);
  const m = countByDay([a, b, c]);
  assert.equal(m.get("2026-01-02"), 2);
  assert.equal(m.get("2026-01-03"), 1);
});

test("ffClock・ffIndex・ffProgress：1 日分を 1 分で。速さで進み方が変わり、終わりを超えない", () => {
  const start = 1000;
  const end = 1000 + 86400;
  assert.equal(ffClock(start, end, 0), start);
  assert.equal(ffClock(start, end, 30_000), start + 43200);
  assert.equal(ffClock(start, end, 30_000, 2), end);
  assert.equal(ffClock(start, end, 90_000), end);
  assert.equal(ffClock(start, end, 15_000, 0.5), start + 10800);
  assert.equal(ffClock(end, start, 10), start);
  const times = [1100, 1200, 1200, 5000];
  assert.equal(ffIndex(times, 1000), -1);
  assert.equal(ffIndex(times, 1100), 0);
  assert.equal(ffIndex(times, 1250), 2);
  assert.equal(ffIndex(times, 99999), 3);
  assert.equal(ffIndex([], 5), -1);
  assert.equal(ffProgress(start, end, start + 43200), 0.5);
  assert.equal(ffProgress(start, end, end + 1), 1);
});

test("unitOf・starPositions・starGlow：公開鍵から決まる場所（同じ人は同じ場所・近すぎる星はずらす）と明るさ", () => {
  assert.equal(unitOf(PK("f"), 0), 1);
  assert.equal(unitOf(PK("0"), 0), 0);
  const a = starPositions([PK("1"), PK("2")]);
  const b = starPositions([PK("1"), PK("2")]);
  assert.deepEqual(a, b);
  for (const p of a) {
    assert.ok(p.x >= 0.06 && p.x <= 0.94);
    assert.ok(p.y >= 0.08 && p.y <= 0.92);
  }
  // 同じ場所になる 2 人は、ずらされる
  const same = starPositions([`${"a".repeat(16)}${"1".repeat(48)}`, `${"a".repeat(16)}${"2".repeat(48)}`]);
  assert.ok(Math.abs(same[0].x - same[1].x) >= 0.07 || Math.abs(same[0].y - same[1].y) >= 0.07);
  assert.equal(starGlow(0, 10), 0.3);
  assert.equal(starGlow(10, 10), 1);
  assert.ok(starGlow(1, 10) > 0.3 && starGlow(1, 10) < 1);
});

test("fishSwim：深さは 0.06〜0.92、片道 8〜16 秒（人ごとに決まる）", () => {
  for (let i = 0; i < 5; i++) {
    const f = fishSwim(PK(String(i)), i, 5);
    assert.ok(f.depth >= 0.06 && f.depth <= 0.92);
    assert.ok(f.seconds >= 8 && f.seconds <= 16);
  }
  assert.deepEqual(fishSwim(PK("3"), 0, 1), fishSwim(PK("3"), 0, 1));
});

test("discordHeads：同じ人が 7 分以内に続けて書いたものは見出しを出さない", () => {
  const heads = discordHeads([
    { pubkey: "a", createdAt: 0 },
    { pubkey: "a", createdAt: 60 },
    { pubkey: "a", createdAt: 60 + 8 * 60 },
    { pubkey: "b", createdAt: 600 },
  ]);
  assert.deepEqual(heads, [true, false, true, true]);
});

test("channelName：# を外し小文字に。空白・長すぎるものは null", () => {
  assert.equal(channelName("#Nostr"), "nostr");
  assert.equal(channelName("bitcoin"), "bitcoin");
  assert.equal(channelName("a b"), null);
  assert.equal(channelName(""), null);
  assert.equal(channelName("x".repeat(65)), null);
});

test("windowsByAuthor・cascadeAt・clampWindow：人ごとのウィンドウ（新しく書いた人から・1 人 perWindow 件）と置き場所", () => {
  const ev = [
    { pubkey: "a", id: 1 },
    { pubkey: "b", id: 2 },
    { pubkey: "a", id: 3 },
    { pubkey: "c", id: 4 },
    { pubkey: "a", id: 5 },
  ];
  const w = windowsByAuthor(ev, 2, 2);
  assert.deepEqual(
    w.map((x) => [x.pubkey, x.items.map((i) => i.id)]),
    [
      ["a", [1, 3]],
      ["b", [2]],
    ],
  );
  const p0 = cascadeAt(0, 1000, 700, 300, 280, 40);
  const p1 = cascadeAt(1, 1000, 700, 300, 280, 40);
  assert.deepEqual(p0, { x: 8, y: 8 });
  assert.deepEqual(p1, { x: 48, y: 48 });
  // はみ出したら左上へ戻る
  const far = cascadeAt(50, 1000, 700, 300, 280, 40);
  assert.ok(far.x <= 1000 - 300 && far.y <= 700 - 280);
  assert.deepEqual(clampWindow(-1000, -50, 1000, 700, 300), { x: -220, y: 0 });
  assert.deepEqual(clampWindow(5000, 5000, 1000, 700, 300), { x: 920, y: 660 });
});

test("parseDelays・withDelay：「公開鍵:時間」の並び。1〜24 の整数だけ、初期の 3 時間は覚えない", () => {
  const a = PK("a");
  const b = PK("b");
  const m = parseDelays([`${a}:6`, `${b}:30`, "bad:3", `${b}:x`]);
  assert.equal(m.get(a), 6);
  assert.equal(m.has(b), false);
  let list = withDelay([], a, 12);
  assert.deepEqual(list, [`${a}:12`]);
  list = withDelay(list, b, 1);
  list = withDelay(list, a, 24);
  assert.deepEqual(list, [`${b}:1`, `${a}:24`]);
  assert.deepEqual(withDelay(list, a, 3), [`${b}:1`]);
  assert.deepEqual(withDelay(list, a, 99), [`${b}:1`]);
  assert.equal(withDelay([], "nothex", 6).length, 0);
});

test("sortLetters・hoursLeft：届いた手紙（新しく届いた順）と、運ばれている人ごとの残り時間", () => {
  const now = 100_000;
  const a = PK("a");
  const b = PK("b");
  const delays = new Map([[b, 1]]);
  const items = [
    { pubkey: a, createdAt: now - 3600 }, // a は 3 時間：あと 2 時間
    { pubkey: a, createdAt: now - 2 * 3600 }, // あと 1 時間
    { pubkey: a, createdAt: now - 4 * 3600 }, // 1 時間前に届いた
    { pubkey: b, createdAt: now - 2 * 3600 }, // b は 1 時間：1 時間前に届いた
    { pubkey: b, createdAt: now - 30 * 60 }, // あと 30 分
  ];
  const { arrived, coming } = sortLetters(items, delays, now);
  assert.equal(arrived.length, 2);
  assert.deepEqual(
    coming.map((c) => [c.pubkey, c.hoursLeft, c.count]),
    [
      [b, 1, 1],
      [a, 1, 2],
    ],
  );
  assert.equal(hoursLeft(now - 3600, 3, now), 2);
  assert.equal(hoursLeft(now - 3 * 3600, 3, now), 0);
});

test("hankoChar：名前のはじめの文字（記号・絵文字だけなら「印」）", () => {
  assert.equal(hankoChar("のろし"), "の");
  assert.equal(hankoChar("  alice"), "A");
  assert.equal(hankoChar("🔥🔥"), "印");
  assert.equal(hankoChar("✨bob"), "B");
});
