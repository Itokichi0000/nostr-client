// 俳句モード（src/lib/play/haiku.ts）：音（モーラ）の数え方・句の分け方・短冊に出す句
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkHaiku, countMora, haikuBody, haikuLines, hasVerseTag, joinHaiku, lineMora, needsReading, tanzakuColumns, tanzakuLines } from "../../src/lib/play/haiku";
import { CUSTOM_TAGS } from "../../src/nostr/customEvents";

test("かなは 1 字 1 音。小さな ゃゅょぁぃぅぇぉゎ は数えない", () => {
  assert.deepEqual(countMora("ふるいけや"), { mora: 5, unknown: false });
  assert.equal(countMora("きょうと").mora, 3);
  assert.equal(countMora("しゃしん").mora, 3);
  assert.equal(countMora("ふぁいる").mora, 3);
  assert.equal(countMora("くゎい").mora, 2);
});

test("っ・ん・ー は 1 音", () => {
  assert.equal(countMora("きって").mora, 3);
  assert.equal(countMora("しんぶん").mora, 4);
  assert.equal(countMora("コーヒー").mora, 4);
  assert.equal(countMora("がっこう").mora, 4);
});

test("カタカナ・半角カタカナ・濁点も数える。記号・空白・絵文字は数えない", () => {
  assert.equal(countMora("カワズトビコム").mora, 7);
  assert.equal(countMora("ｶﾞｯｺｳ").mora, 4);
  assert.equal(countMora("チョコレート").mora, 5);
  assert.deepEqual(countMora("みずの おと、！🔥"), { mora: 5, unknown: false });
  assert.deepEqual(countMora(""), { mora: 0, unknown: false });
});

test("漢字・英数字は数えられない（unknown）。かなの分だけ数える", () => {
  assert.deepEqual(countMora("古池や"), { mora: 1, unknown: true });
  assert.deepEqual(countMora("Nostrの"), { mora: 1, unknown: true });
  assert.deepEqual(countMora("21さい"), { mora: 2, unknown: true });
  assert.equal(needsReading("古池や"), true);
  assert.equal(needsReading("ふるいけや"), false);
  assert.equal(needsReading("人々"), true);
});

test("漢字の句は、よみ（かな）で数える。よみがなければ unknown のまま", () => {
  assert.deepEqual(lineMora("古池や", "ふるいけや"), { mora: 5, unknown: false });
  assert.deepEqual(lineMora("古池や", "   "), { mora: 1, unknown: true });
  assert.deepEqual(lineMora("古池や"), { mora: 1, unknown: true });
  // かなだけの句は、よみがあっても句そのもので数える
  assert.deepEqual(lineMora("ふるいけや", "ちがうよみ"), { mora: 5, unknown: false });
  // よみにも漢字が入っていたら、まだ数えきれていない
  assert.equal(lineMora("古池や", "古いけや").unknown, true);
});

test("5・7・5 にそろっているか", () => {
  const ok = checkHaiku("ふるいけや\nかわずとびこむ\nみずのおと");
  assert.equal(ok.ok, true);
  assert.deepEqual(
    ok.parts.map((p) => p.mora),
    [5, 7, 5],
  );
  assert.equal(checkHaiku("ふるいけや\nかわずとぶ\nみずのおと").ok, false);
  // 漢字の句：よみを入れるまでは「数えきれていない」
  const kanji = checkHaiku("古池や\n蛙飛び込む\n水の音");
  assert.equal(kanji.ok, false);
  assert.equal(kanji.unknown, true);
  assert.equal(checkHaiku("古池や\n蛙飛び込む\n水の音", ["ふるいけや", "かわずとびこむ", "みずのおと"]).ok, true);
  // 字余り
  assert.equal(checkHaiku("ふるいけやあ\nかわずとびこむ\nみずのおと").ok, false);
  // 句が足りない
  assert.equal(checkHaiku("ふるいけや").ok, false);
  assert.equal(checkHaiku("").ok, false);
});

test("本文を 3 つの句に分ける・戻す（3 行目より後ろは 3 つ目にまとめる）", () => {
  assert.deepEqual(haikuLines("あ\nい\nう"), ["あ", "い", "う"]);
  assert.deepEqual(haikuLines("あ"), ["あ", "", ""]);
  assert.deepEqual(haikuLines(""), ["", "", ""]);
  assert.deepEqual(haikuLines("あ\nい\nう\nえ"), ["あ", "い", "う え"]);
  assert.equal(joinHaiku(["あ", "い", "う"]), "あ\nい\nう");
  // うしろの空の句は付けない（上の入力欄に、空の行を残さない）。あいだの空の句は残す
  assert.equal(joinHaiku(["あ", "", ""]), "あ");
  assert.equal(joinHaiku(["", "い", ""]), "\nい");
  assert.equal(joinHaiku(["", "", ""]), "");
  // 欄で打った文と、本文は行き来できる
  for (const text of ["あ", "あ\nい", "あ\nい\nう", "\nい", "\n\nう"]) assert.equal(joinHaiku(haikuLines(text)), text);
});

test("送る本文：句ごとに前後の空白を落とし、空の句を詰める", () => {
  assert.equal(haikuBody("  ふるいけや \n\n かわずとびこむ\nみずのおと  "), "ふるいけや\nかわずとびこむ\nみずのおと");
  assert.equal(haikuBody("あ\nい\nう\nえ"), "あ\nい\nう え");
  assert.equal(haikuBody("  \n \n"), "");
});

test("印を読む：形が 5-7-5 のものだけ", () => {
  assert.equal(hasVerseTag([["noroshi-verse", "5-7-5"]], CUSTOM_TAGS.verse), true);
  assert.equal(hasVerseTag([["noroshi-verse", "5-7-5-7-7"]], CUSTOM_TAGS.verse), false);
  assert.equal(hasVerseTag([["noroshi-verse"]], CUSTOM_TAGS.verse), false);
  assert.equal(hasVerseTag([["t", "haiku"]], CUSTOM_TAGS.verse), false);
});

test("短冊に出す句：3 行までの短い文だけ。リンク・参照・タグ・長い行・4 行より多いものは出さない（ふつうの本文で出す）", () => {
  assert.deepEqual(tanzakuLines("古池や\n蛙飛び込む\n水の音"), ["古池や", "蛙飛び込む", "水の音"]);
  assert.deepEqual(tanzakuLines("  古池や \n\n水の音\n"), ["古池や", "水の音"]);
  assert.equal(tanzakuLines("古池や\n蛙飛び込む\n水の音\nhttps://example.com/a.png"), null);
  assert.equal(tanzakuLines("古池や\nhttps://example.com"), null);
  assert.equal(tanzakuLines("古池や\nnostr:npub1xyz"), null);
  assert.equal(tanzakuLines("古池や #haiku"), null);
  assert.equal(tanzakuLines("あ".repeat(25)), null);
  assert.equal(tanzakuLines("あ\nい\nう\nえ"), null);
  assert.equal(tanzakuLines(""), null);
  assert.equal(tanzakuLines("あ".repeat(5000)), null);
  assert.equal(tanzakuLines(undefined as unknown as string), null);
});

test("短冊の列：句ごとに 1 列。長い句は折り返し、句読点・小さなかなは列の頭に置かない", () => {
  assert.deepEqual(tanzakuColumns(["あい", "うえお"]), [
    ["あ", "い"],
    ["う", "え", "お"],
  ]);
  const cols = tanzakuColumns(["あいうえお、かきく"], 5);
  assert.deepEqual(
    cols.map((c) => c.join("")),
    ["あいうえお、", "かきく"],
  );
  // 列は 6 つまで
  assert.equal(tanzakuColumns(["あ".repeat(24), "い".repeat(24), "う".repeat(24)], 4).length, 6);
});
