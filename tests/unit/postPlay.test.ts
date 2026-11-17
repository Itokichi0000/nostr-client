// 投稿の遊びのタグ（src/lib/play/postPlay.ts）と、スクラッチの面の計算（src/lib/play/scratchGrid.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  challenge21Tag,
  hasChallenge21,
  hasPersonRef,
  isLetter,
  isPostSound,
  isScratch,
  letterRecipients,
  letterTag,
  looksAddressed,
  MAX_LETTER_TO,
  POST_SOUNDS,
  SCRATCH_REASONS,
  scratchTags,
  soundOf,
  soundTag,
  withoutScratchWarning,
} from "../../src/lib/play/postPlay";
import { clearedRatio, COLS_MAX, gridFor, REVEAL_AT, ROWS_MAX, rubCells, rubIntent } from "../../src/lib/play/scratchGrid";

const pk = (n: number) => n.toString(16).padStart(64, "0");

test("スクラッチ：閲覧注意（NIP-36）と印のタグを付ける。理由は画面の言葉", () => {
  assert.deepEqual(scratchTags(), [["content-warning", "スクラッチ"], ["noroshi-scratch", "1"]]);
  assert.deepEqual(scratchTags(true), [["content-warning", "Scratch card"], ["noroshi-scratch", "1"]]);
  assert.equal(isScratch(scratchTags()), true);
  // 閲覧注意だけ・値の違う印は、スクラッチではない
  assert.equal(isScratch([["content-warning", "スクラッチ"]]), false);
  assert.equal(isScratch([["noroshi-scratch", "0"]]), false);
  assert.equal(isScratch([["noroshi-scratch"]]), false);
  assert.equal(isScratch([]), false);
});

test("スクラッチ：スクラッチのための閲覧注意だけを外す。本人が付けた閲覧注意・ほかのタグは残す", () => {
  const tags = [["p", pk(1)], ["content-warning", "ネタバレ"], ...scratchTags(), ["t", "x"]];
  assert.deepEqual(withoutScratchWarning(tags), [["p", pk(1)], ["content-warning", "ネタバレ"], ["noroshi-scratch", "1"], ["t", "x"]]);
  // もとのタグは書き換えない
  assert.equal(tags.length, 5);
  for (const reason of SCRATCH_REASONS) assert.deepEqual(withoutScratchWarning([["content-warning", reason]]), []);
  // 理由のない閲覧注意は、本人が付けたものとして残す
  assert.deepEqual(withoutScratchWarning([["content-warning"]]), [["content-warning"]]);
});

test("手紙：印と宛先。宛先は p タグの人（本人を除く・重ねない・おかしな値は捨てる・上限まで）", () => {
  assert.deepEqual(letterTag(), ["noroshi-letter", "1"]);
  assert.equal(isLetter([letterTag()]), true);
  assert.equal(isLetter([["noroshi-letter", "yes"]]), false);
  const tags = [["p", pk(1)], ["p", pk(2), "wss://relay"], ["p", pk(1)], ["p", "npub1xyz"], ["p"], ["e", pk(3)], ["p", pk(9)]];
  assert.deepEqual(letterRecipients(tags, pk(9)), [pk(1), pk(2)]);
  assert.deepEqual(letterRecipients([], pk(9)), []);
  // 自分への返信だけ（宛先が本人だけ）なら、宛先なし
  assert.deepEqual(letterRecipients([["p", pk(9)]], pk(9)), []);
  const many = Array.from({ length: 50 }, (_x, i) => ["p", pk(i + 100)]);
  assert.equal(letterRecipients(many).length, MAX_LETTER_TO);
});

test("手紙：宛先があるか（送る直前の文は nostr:npub1…、打っている途中は @ の言葉）", () => {
  const npub = `npub1${"q".repeat(58)}`;
  assert.equal(hasPersonRef(`こんにちは nostr:${npub}`), true);
  assert.equal(hasPersonRef(`nprofile1${"q".repeat(80)} さんへ`), true);
  assert.equal(hasPersonRef("@mika こんにちは"), false);
  assert.equal(hasPersonRef("npub1short"), false);
  assert.equal(looksAddressed("@mika こんにちは"), true);
  assert.equal(looksAddressed("こんにちは\n@mika"), true);
  assert.equal(looksAddressed(`nostr:${npub}`), true);
  // メールアドレスの @・@ だけ、は宛先ではない
  assert.equal(looksAddressed("foo@example.com に送って"), false);
  assert.equal(looksAddressed("@ だけ"), false);
  assert.equal(looksAddressed(""), false);
  // 長い文でも、すぐ終わる
  const t0 = Date.now();
  looksAddressed(`${" @".repeat(20000)}`);
  hasPersonRef("npub1".repeat(20000));
  assert.ok(Date.now() - t0 < 200);
});

test("効果音：付けられるのは演出用の 4 つだけ。知らない名前（通知・Zap の音など）は捨てる", () => {
  assert.deepEqual([...POST_SOUNDS], ["coin", "puff", "crackle", "pop"]);
  assert.deepEqual(soundTag("pop"), ["noroshi-sound", "pop"]);
  assert.equal(soundOf([soundTag("crackle")]), "crackle");
  for (const bad of ["alert", "zap", "send", "", "POP", "https://example.com/a.wav", "constructor", "__proto__"]) {
    assert.equal(isPostSound(bad), false, bad);
    assert.equal(soundOf([["noroshi-sound", bad]]), null, bad);
  }
  assert.equal(isPostSound(undefined), false);
  assert.equal(soundOf([["noroshi-sound"]]), null);
  // 知らない名前のあとに知っている名前があれば、それを使う
  assert.equal(soundOf([["noroshi-sound", "alert"], ["noroshi-sound", "coin"]]), "coin");
});

test("21 文字チャレンジ：印のタグ", () => {
  assert.deepEqual(challenge21Tag(), ["noroshi-challenge21", "1"]);
  assert.equal(hasChallenge21([challenge21Tag()]), true);
  assert.equal(hasChallenge21([["noroshi-challenge21"]]), false);
  assert.equal(hasChallenge21([["t", "noroshi-challenge21"]]), false);
});

test("スクラッチの面：大きさからマス目を決める（数に上限・下限）", () => {
  assert.equal(gridFor(0, 100), null);
  assert.equal(gridFor(100, 0), null);
  assert.equal(gridFor(Number.NaN, 100), null);
  assert.equal(gridFor(Number.POSITIVE_INFINITY, 100), null);
  const small = gridFor(120, 40)!;
  assert.deepEqual([small.cols, small.rows], [6, 2]);
  const phone = gridFor(300, 120)!;
  assert.deepEqual([phone.cols, phone.rows], [10, 4]);
  assert.equal(phone.cellW, 30);
  assert.equal(phone.cellH, 30);
  // とても大きな面でも、マスの数は増えすぎない
  const huge = gridFor(3000, 5000)!;
  assert.deepEqual([huge.cols, huge.rows], [COLS_MAX, ROWS_MAX]);
});

test("スクラッチの面：こすったところのマスだけをはがす。同じところは 2 回数えない。面の外は数えない", () => {
  const grid = gridFor(300, 120)!;
  const cleared: boolean[] = [];
  // 真ん中の行を、左から右へ（半径 0 なら、通った行だけ）
  const fresh = rubCells(grid, cleared, { x: 0, y: 45 }, { x: 299, y: 45 }, 0);
  assert.equal(fresh, 10);
  assert.equal(clearedRatio(grid, cleared), 10 / 40);
  assert.equal(rubCells(grid, cleared, { x: 0, y: 45 }, { x: 299, y: 45 }, 0), 0);
  // 面の外をこすっても、はがれない
  assert.equal(rubCells(grid, cleared, { x: -500, y: -500 }, { x: -400, y: -400 }), 0);
  assert.equal(rubCells(grid, cleared, { x: Number.NaN, y: 0 }, { x: 10, y: 10 }), 0);
  // 指の太さの分、となりの行もはがれる
  const wide: boolean[] = [];
  rubCells(grid, wide, { x: 0, y: 60 }, { x: 299, y: 60 });
  assert.equal(clearedRatio(grid, wide), 20 / 40);
  assert.ok(clearedRatio(grid, wide) >= REVEAL_AT);
  // 指が遠くへ飛んでも、長いループにしない
  const t0 = Date.now();
  rubCells(grid, [], { x: 0, y: 0 }, { x: 1e9, y: 1e9 });
  assert.ok(Date.now() - t0 < 100);
});

test("スクラッチの面：横に動かしはじめたときだけ、こすったと数える（縦はスクロール）", () => {
  assert.equal(rubIntent(2, 3), null);
  assert.equal(rubIntent(12, 3), true);
  assert.equal(rubIntent(-12, 3), true);
  assert.equal(rubIntent(3, 12), false);
  assert.equal(rubIntent(3, -12), false);
  // ななめは、横として数える
  assert.equal(rubIntent(8, 8), true);
});
