// 投稿ルーレット（src/lib/play/roulette.ts）・タイプライター音（typeSound.ts）・使い捨て投稿（burner.ts）の小さな決まり
import assert from "node:assert/strict";
import { test } from "node:test";

import { BURNER_GAP_MS, BURNER_MAX_CHARS, burnerBody, burnerWaitMs } from "../../src/lib/play/burner";
import { playFeature } from "../../src/lib/play/features";
import { spinIndex } from "../../src/lib/play/roulette";
import { shouldTick, TYPE_GAP_MS } from "../../src/lib/play/typeSound";

test("ルーレット：0〜count-1 から選ぶ。下書きがなければ -1、1 つならそれ", () => {
  assert.equal(spinIndex(0), -1);
  assert.equal(spinIndex(-3), -1);
  assert.equal(spinIndex(1.5), -1);
  assert.equal(spinIndex(1, () => 0.9), 0);
  assert.equal(spinIndex(4, () => 0), 0);
  assert.equal(spinIndex(4, () => 0.5), 2);
  assert.equal(spinIndex(4, () => 0.999999), 3);
  // 乱数が 1 を返しても、範囲の外に出ない
  assert.equal(spinIndex(4, () => 1), 3);
});

test("ルーレット：前に当たったものは、続けて選ばない（ほかにあれば）", () => {
  for (let last = 0; last < 5; last++)
    for (let i = 0; i < 100; i++) {
      const got = spinIndex(5, () => i / 100, last);
      assert.ok(got >= 0 && got < 5);
      assert.notEqual(got, last);
    }
  // どれも選ばれうる
  const seen = new Set<number>();
  for (let i = 0; i < 100; i++) seen.add(spinIndex(5, () => i / 100, 2));
  assert.deepEqual([...seen].sort(), [0, 1, 3, 4]);
  // 前のものが範囲の外（消した下書き）なら、気にしない
  assert.equal(spinIndex(3, () => 0, 7), 0);
});

test("打鍵の音：文が変わったときだけ。鳴らすのは 60ms に 1 回まで", () => {
  assert.equal(TYPE_GAP_MS, 60);
  assert.equal(shouldTick("あ", "あ", 1000, 0), false);
  assert.equal(shouldTick("あ", "あい", 1000, 0), true);
  // 消したときも鳴る
  assert.equal(shouldTick("あい", "あ", 1000, 0), true);
  assert.equal(shouldTick("あ", "あい", 1000, 990), false);
  assert.equal(shouldTick("あ", "あい", 1059, 1000), false);
  assert.equal(shouldTick("あ", "あい", 1060, 1000), true);
  // 時計が戻っても、鳴らなくならない
  assert.equal(shouldTick("あ", "あい", 500, 1000), true);
});

test("使い捨て投稿：1 分に 1 回まで", () => {
  assert.equal(BURNER_GAP_MS, 60_000);
  assert.equal(burnerWaitMs(100_000, 0), 0);
  assert.equal(burnerWaitMs(100_000, 100_000), 60_000);
  assert.equal(burnerWaitMs(130_000, 100_000), 30_000);
  assert.equal(burnerWaitMs(160_000, 100_000), 0);
  assert.equal(burnerWaitMs(999_999, 100_000), 0);
  // 時計が戻った・壊れた値では、待たせない
  assert.equal(burnerWaitMs(50_000, 100_000), 0);
  assert.equal(burnerWaitMs(100_000, Number.NaN), 0);
});

test("使い捨て投稿：本文は前後の空白を落とす。空・長すぎるものは送らない", () => {
  assert.equal(burnerBody("  こんにちは \n"), "こんにちは");
  assert.equal(burnerBody("   \n "), null);
  assert.equal(burnerBody("あ".repeat(BURNER_MAX_CHARS))!.length, BURNER_MAX_CHARS);
  assert.equal(burnerBody("あ".repeat(BURNER_MAX_CHARS + 1)), null);
});

test("使い捨て投稿は、ブラウザと Mac アプリ（web）だけ。iPhone・Android には出さない。この 7 つはどれも初期オフ", () => {
  assert.deepEqual(playFeature("burner")?.platforms, ["web"]);
  for (const id of ["secretWord", "haiku", "dialect", "drunkGuard", "typeSound", "draftRoulette", "burner"]) {
    const f = playFeature(id);
    assert.ok(f, `${id} が機能の表にない`);
    assert.equal(f.defaultOn, false, `${id} が初期オン`);
    assert.equal(f.group, "post");
  }
});
