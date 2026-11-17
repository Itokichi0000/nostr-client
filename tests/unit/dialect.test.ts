// 語尾フィルター（src/lib/dialect.ts）：口調の置き換え。URL・nostr:・タグ・メンション・絵文字は変えない
import assert from "node:assert/strict";
import { test } from "node:test";

import { convertDialect, DIALECTS, isDialect } from "../../src/lib/dialect";

test("口調の表：関西弁・武士語・お嬢様言葉・ギャル", () => {
  assert.deepEqual(
    DIALECTS.map((d) => d.id),
    ["kansai", "bushi", "ojou", "gyaru"],
  );
  assert.equal(isDialect("kansai"), true);
  assert.equal(isDialect("tokyo"), false);
  assert.equal(isDialect(undefined), false);
});

test("語尾とよく使う言葉を変える", () => {
  assert.equal(convertDialect("ありがとう", "kansai"), "おおきに");
  assert.equal(convertDialect("今日は雨です。", "bushi"), "今日は雨でござる。");
  assert.equal(convertDialect("行きます", "ojou"), "行きますわ");
  assert.equal(convertDialect("本当にすごい", "gyaru"), "マジでヤバい✨");
  assert.equal(convertDialect("私は元気です", "bushi"), "拙者は元気でござる");
});

test("同じところを 2 回置き換えない（変えた言葉を、もう一度変えない）", () => {
  // 「ありがとうございます」→「おおきに」。残った「ます」を語尾として変えない
  assert.equal(convertDialect("ありがとうございます", "kansai"), "おおきに");
  // 「まだ」「ただ」の「だ」を語尾と見まちがえない
  assert.equal(convertDialect("まだ", "bushi"), "まだ");
  assert.equal(convertDialect("ただ", "ojou"), "ただ");
});

test("URL・nostr: の参照・ハッシュタグ・メンション・絵文字・カスタム絵文字は変えない", () => {
  const url = "https://example.com/本当です";
  assert.equal(convertDialect(`見て ${url}`, "bushi").includes(url), true);
  const ref = "nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
  assert.equal(convertDialect(`${ref} ありがとう`, "kansai"), `${ref} おおきに`);
  assert.equal(convertDialect("#本当です ありがとう", "kansai"), "#本当です おおきに");
  assert.equal(convertDialect("@私です ありがとう", "kansai"), "@私です おおきに");
  assert.equal(convertDialect(":arigatou_desu: ありがとう", "kansai"), ":arigatou_desu: おおきに");
  assert.equal(convertDialect("ありがとう🔥", "kansai"), "おおきに🔥");
});

test("ギャルの ✨ は、文で終わるときだけ足す（URL で終わるときは足さない）", () => {
  assert.equal(convertDialect("すごい", "gyaru"), "ヤバい✨");
  assert.equal(convertDialect("すごい https://example.com", "gyaru"), "ヤバい https://example.com");
});

test("空の文・変えるところのない文は、そのまま", () => {
  assert.equal(convertDialect("", "kansai"), "");
  assert.equal(convertDialect("abc 123", "kansai"), "abc 123");
});

test("長い文・意地悪な文でも、すぐ終わる（他人の文には当てないが、貼り付けた文で止まらないように）", () => {
  const t0 = Date.now();
  for (const d of DIALECTS) {
    convertDialect("です".repeat(20_000), d.id);
    convertDialect("#".repeat(20_000), d.id);
    convertDialect(`${"あ".repeat(20_000)}:`, d.id);
    convertDialect("https://".repeat(5_000), d.id);
  }
  assert.ok(Date.now() - t0 < 3000, `遅い（${Date.now() - t0}ms）`);
});
