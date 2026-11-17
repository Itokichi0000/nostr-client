// 21 文字チャレンジの数え方（src/lib/play/challenge21.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { CHALLENGE_LEN, challengeCount, isChallenge21 } from "../../src/lib/play/challenge21";

const TWENTY_ONE = "のろしを上げて、遠くの丘の仲間へ知らせよう"; // i18n-ignore
const npub = `npub1${"q".repeat(58)}`;

test("ふつうの文：符号位置で数える。空白・改行は数えない", () => {
  assert.equal(CHALLENGE_LEN, 21);
  assert.equal([...TWENTY_ONE].length, 21);
  assert.equal(challengeCount(TWENTY_ONE), 21);
  assert.equal(isChallenge21(TWENTY_ONE), true);
  assert.equal(challengeCount(""), 0);
  assert.equal(challengeCount("abc"), 3);
  assert.equal(challengeCount(" a b\nc　d\t"), 4);
  assert.equal(isChallenge21(`${TWENTY_ONE}！`), false);
  assert.equal(isChallenge21(TWENTY_ONE.slice(1)), false);
  // 空白・改行をはさんでも 21 文字
  assert.equal(isChallenge21(`のろしを上げて、\n遠くの丘の 仲間へ 知らせよう`), true);
});

test("絵文字：1 つの符号位置は 1 文字。つないだ絵文字は中の絵文字の数。見えない文字は数えない", () => {
  assert.equal(challengeCount("🔥"), 1);
  assert.equal(challengeCount("🔥🔥🔥"), 3);
  // 家族（3 人をつなぎでつないだもの）は 3、国旗は 2、❤️（異体字の印つき）は 1
  assert.equal(challengeCount("👨‍👩‍👧"), 3);
  assert.equal(challengeCount("🇯🇵"), 2);
  assert.equal(challengeCount("❤️"), 1);
  // ゼロ幅の文字で、見た目を変えずに数を合わせることはできない
  assert.equal(challengeCount(`abc${"​".repeat(18)}`), 3);
  assert.equal(challengeCount("a‍﻿⁠­b"), 2);
});

test("送るときに書き足す・書き換えるもの（添付の URL・メンション・引用）は数えない：送る前と送ったあとで同じ数", () => {
  // 打っているとき：@ の言葉。送ったあと：nostr:npub1…
  assert.equal(challengeCount(`@mika ${TWENTY_ONE}`), 21);
  assert.equal(challengeCount(`nostr:${npub} ${TWENTY_ONE}`), 21);
  assert.equal(challengeCount(`${TWENTY_ONE}\n@mika`), 21);
  // 添付の URL は、送るときに本文のうしろへ足される
  assert.equal(challengeCount(`${TWENTY_ONE}\nhttps://blossom.example/abc.png\nhttps://blossom.example/def.jpg`), 21);
  // 引用（nevent）・投稿への参照
  assert.equal(challengeCount(`${TWENTY_ONE}\n\nnostr:nevent1${"q".repeat(80)}`), 21);
  assert.equal(challengeCount(`${TWENTY_ONE} note1${"q".repeat(58)}`), 21);
  // 文の中の @（メールアドレスなど）は、ふつうの文字
  assert.equal(challengeCount("a@b"), 3);
  assert.equal(challengeCount("@"), 1);
});

test("長すぎる文は 21 文字ではない（数えない）。意地悪な文でも、すぐ終わる", () => {
  assert.equal(isChallenge21("あ".repeat(5000)), false);
  assert.ok(challengeCount("あ".repeat(5000)) > 21);
  const t0 = Date.now();
  for (const text of [" @".repeat(1500), "http://".repeat(400), "nostr:npub1".repeat(270), `${"@a ".repeat(900)}`, `https://${"a".repeat(2990)}`]) challengeCount(text);
  assert.ok(Date.now() - t0 < 300);
});
