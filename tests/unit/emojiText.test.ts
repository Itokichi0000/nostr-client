// 絵文字だけ投稿：絵文字の判定（src/lib/play/emojiText.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { isEmojiOnly, keepEmoji } from "../../src/lib/play/emojiText";

test("絵文字・空白・改行は残し、文字・数字・記号は落とす", () => {
  assert.equal(keepEmoji("🔥"), "🔥");
  assert.equal(keepEmoji("のろし🔥が上がった🎉"), "🔥🎉");
  assert.equal(keepEmoji("abc 😀 123"), " 😀 ");
  assert.equal(keepEmoji("🍣\n🍵　🍡"), "🍣\n🍵　🍡");
  assert.equal(keepEmoji("hello, world! 100%"), "  ");
  assert.equal(keepEmoji(""), "");
  // タブ・復帰は落とす
  assert.equal(keepEmoji("😀\t😀\r\n😀"), "😀😀\n😀");
});

test("つないだ絵文字・肌の色・国旗・キーキャップ・絵文字の形で出す印は、ひとかたまりで残す", () => {
  for (const emoji of ["👨‍👩‍👧‍👦", "👍🏽", "🇯🇵", "1️⃣", "#️⃣", "*⃣", "❤️", "🏳️‍🌈", "🧑🏻‍💻", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "☺️", "©️", "™️"]) {
    assert.equal(keepEmoji(emoji), emoji, emoji);
    assert.equal(keepEmoji(`a${emoji}b`), emoji, emoji);
    assert.equal(isEmojiOnly(emoji), true, emoji);
  }
});

test("絵文字に付いていない数字・つなぎ・印は落とす", () => {
  // キーキャップになっていない数字・記号
  assert.equal(keepEmoji("1 2 3 # *"), "    ");
  assert.equal(keepEmoji("1️"), "");
  // 文字のうしろの、絵文字の形で出す印・肌の色・つなぎ
  assert.equal(keepEmoji("a\ufe0f"), "");
  assert.equal(keepEmoji("a\u200db"), "");
  // 肌の色の印だけ（絵文字に付いていない）は落とす
  assert.equal(keepEmoji("\u{1f3fd}"), "");
  assert.equal(keepEmoji("a\u{1f3fd}"), "");
  assert.equal(keepEmoji("\u200d\ufe0f"), "");
  // つなぎで終わったまま、つなぐ相手が絵文字でないときは、つなぎを外す
  assert.equal(keepEmoji("👨\u200da"), "👨");
  assert.equal(keepEmoji("👨\u200d"), "👨");
  assert.equal(keepEmoji("👨\u200d 👩"), "👨 👩");
});

test("カスタム絵文字の :shortcode: は残す（閉じていないもの・長すぎるもの・日本語は落とす）", () => {
  assert.equal(keepEmoji(":noroshi_iine:"), ":noroshi_iine:");
  assert.equal(keepEmoji("🔥:blob-cat:🔥"), "🔥:blob-cat:🔥");
  assert.equal(keepEmoji(":a::b:"), ":a::b:");
  assert.equal(keepEmoji(":open"), "");
  assert.equal(keepEmoji("::"), "");
  assert.equal(keepEmoji(":のろし:"), "");
  assert.equal(keepEmoji(`:${"a".repeat(64)}:`), `:${"a".repeat(64)}:`);
  assert.equal(keepEmoji(`:${"a".repeat(65)}:`), "");
  assert.equal(keepEmoji("12:30 に :smile: した"), "  :smile: ");
  // shortcode のすぐうしろの印は、絵文字のものではないので落とす
  assert.equal(keepEmoji(":a:\ufe0f"), ":a:");
});

test("絵文字だけか：1 つ以上の絵文字があって、ほかの文字がない", () => {
  assert.equal(isEmojiOnly("🔥🔥🔥"), true);
  assert.equal(isEmojiOnly("🍣 🍵\n🍡"), true);
  assert.equal(isEmojiOnly(":noroshi_iine: 🔥"), true);
  assert.equal(isEmojiOnly(""), false);
  assert.equal(isEmojiOnly("   \n"), false);
  assert.equal(isEmojiOnly("🔥 fire"), false);
  assert.equal(isEmojiOnly("🔥。"), false);
  assert.equal(isEmojiOnly("21"), false);
});

test("何度かけても同じ（落としたあとの文は、もう変わらない）・長い文でもすぐ終わる", () => {
  for (const text of ["のろし🔥が👨‍👩‍👧上がった 1️⃣ :a: 🇯🇵!", "👨\u200da👩", ":a:b:c:", "🏳️‍🌈x🏳️‍🌈"]) {
    const once = keepEmoji(text);
    assert.equal(keepEmoji(once), once, text);
    assert.equal(once === "" || once.trim() === "" || isEmojiOnly(once), true, text);
  }
  const t0 = Date.now();
  keepEmoji(":".repeat(50_000));
  keepEmoji("👨\u200d".repeat(20_000));
  keepEmoji(`:${"a".repeat(60)}`.repeat(2_000));
  assert.ok(Date.now() - t0 < 1500);
});
