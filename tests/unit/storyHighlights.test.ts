// Kemuri のハイライト（名前つきのまとまり）のタグ（src/nostr/storyHighlightTags.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canHighlightStory,
  cleanHighlightColor,
  cleanHighlightEmoji,
  cleanHighlightTitle,
  fallbackHighlightColor,
  frontHighlightPos,
  isHighlightNew,
  readHighlightPos,
  sortHighlightSets,
  HIGHLIGHT_NEW_SEC,
  highlightAsStoryTags,
  highlightIds,
  highlightItemKind,
  highlightItemTags,
  highlightOrigin,
  highlightSetTags,
  isHighlightD,
  newHighlightD,
  readHighlightSet,
  withHighlightId,
  HIGHLIGHT_D_PREFIX,
  HIGHLIGHT_TAG,
  LEGACY_HIGHLIGHT_D,
  MAX_HIGHLIGHTS,
  MAX_HIGHLIGHT_TITLE,
} from "../../src/nostr/storyHighlightTags";
import { CUSTOM_D } from "../../src/nostr/customEvents";
import { HIGHLIGHT_COLOR_IDS } from "../../src/theme/highlightLook";

const id = (n: number) => n.toString(16).padStart(64, "0");
const story = { id: id(1), text: "夕焼け", image: { url: "https://example.com/a.jpg", mime: "image/jpeg", dim: "1080x1920", hash: "ab".repeat(32) } };

test("ハイライトにできるのは、みんなに上げた Kemuri（写真・動画・文字）だけ", () => {
  assert.ok(canHighlightStory(story));
  assert.ok(canHighlightStory({ ...story, image: undefined }), "文字だけの Kemuri も入れられる");
  assert.ok(canHighlightStory({ id: id(2), text: "", video: { url: "https://example.com/v.mp4", mime: "video/mp4", duration: 12 } }), "動画の Kemuri も入れられる");
  assert.ok(canHighlightStory({ id: id(3), text: "", texts: [{ id: "a1b2c3d4", text: "置いた文字", x: 500, y: 500, scale: 100, color: "#ffffff", font: "rounded", align: "center", rotate: 0, bg: "none" }] }));
  assert.ok(!canHighlightStory({ ...story, image: undefined, text: "  " }), "中身のないもの");
  assert.ok(!canHighlightStory({ ...story, close: true }));
  assert.ok(!canHighlightStory({ ...story, audience: "chosen" }));
  assert.ok(!canHighlightStory({ ...story, image: { ...story.image, key: "k" } }));
  assert.ok(!canHighlightStory({ id: id(2), text: "", video: { url: "https://example.com/v.mp4", mime: "video/mp4", key: "k" } }));
  assert.ok(!canHighlightStory({ ...story, note: id(9) }));
  assert.ok(!canHighlightStory({ ...story, image: { ...story.image, url: "http://example.com/a.jpg" } }));
  assert.ok(!canHighlightStory({ ...story, id: "xyz" }));
});

test("上げ直す投稿：imeta を写し、元の id を noroshi-highlight に。Kemuri の印と期限は付けない。動画は kind 22", () => {
  const tags = highlightItemTags(story);
  assert.deepEqual(tags[0], ["imeta", "url https://example.com/a.jpg", "m image/jpeg", `x ${"ab".repeat(32)}`, "dim 1080x1920"]);
  assert.deepEqual(tags[1], [HIGHLIGHT_TAG, story.id]);
  assert.ok(!tags.some((t) => t[0] === "expiration" || (t[0] === "t" && t[1] === "noroshi-story")));
  assert.equal(highlightOrigin(tags), story.id);
  assert.equal(highlightOrigin([[HIGHLIGHT_TAG, "nothex"]]), null);
  assert.equal(highlightOrigin([]), null);
  assert.equal(highlightItemKind(story), 20);
  const video = { id: id(2), text: "", video: { url: "https://example.com/v.mp4", mime: "video/mp4", duration: 12, poster: "https://example.com/p.jpg" } };
  assert.equal(highlightItemKind(video), 22);
  assert.deepEqual(highlightItemTags(video)[0], ["imeta", "url https://example.com/v.mp4", "m video/mp4", "duration 12", "image https://example.com/p.jpg"]);
});

test("文字だけの Kemuri：地・置いた文字・ステッカーを写し、メンションの p タグは写さない", () => {
  const pk = "cd".repeat(32);
  const tags = highlightItemTags({
    id: id(3),
    text: "ことば",
    bg: "aurora",
    size: "l",
    stickers: [{ id: "Men00001", type: "mention", x: 500, y: 500, scale: 100, pubkey: pk }],
    texts: [{ id: "Txt00001", text: "置いた文字", x: 500, y: 250, scale: 120, color: "#ffd23f", font: "serif", align: "center", rotate: 0, bg: "soft" }],
  });
  assert.ok(tags.some((t) => t[0] === "noroshi-bg" && t[1] === "aurora"));
  assert.ok(tags.some((t) => t[0] === "noroshi-size" && t[1] === "l"));
  assert.ok(tags.some((t) => t[0] === "noroshi-sticker" && t[2] === "mention"));
  assert.ok(tags.some((t) => t[0] === "noroshi-text" && t[2] === "置いた文字"));
  assert.ok(!tags.some((t) => t[0] === "p"), "メンションの p タグを写した");
  assert.ok(!tags.some((t) => t[0] === "imeta"));
  // Kemuri として読める形に戻す（期限を外し、Kemuri の印を足す）
  const asStory = highlightAsStoryTags([...tags, ["expiration", "1"]]);
  assert.ok(asStory && asStory[0][0] === "t" && asStory[0][1] === "noroshi-story");
  assert.ok(asStory && !asStory.some((t) => t[0] === "expiration"));
  assert.equal(highlightAsStoryTags([["t", "noroshi-story"]]), null, "ハイライトでないもの");
  assert.equal(highlightAsStoryTags([["t", "noroshi-story"], [HIGHLIGHT_TAG, id(1)]]), null, "ふつうの Kemuri に印を付けたもの");
});

test("まとまりの d：新しい形（乱数つき）と前の版の形だけ", () => {
  assert.equal(LEGACY_HIGHLIGHT_D, CUSTOM_D.storyHighlights);
  assert.equal(HIGHLIGHT_D_PREFIX, CUSTOM_D.storyHighlightPrefix);
  let n = 0;
  const d = newHighlightD(() => (n++ % 36) / 36);
  assert.match(d, /^noroshi-highlight-[0-9a-z]{12}$/);
  assert.ok(isHighlightD(d));
  assert.ok(isHighlightD(newHighlightD()));
  assert.ok(isHighlightD(LEGACY_HIGHLIGHT_D));
  assert.ok(!isHighlightD("noroshi-highlight-"));
  assert.ok(!isHighlightD("noroshi-highlight-ABC123"));
  assert.ok(!isHighlightD("vacation"));
  assert.ok(!isHighlightD(undefined));
});

test("まとまりを読む・書く：名前・表紙（https だけ）・並び・知らないタグを残す", () => {
  const d = "noroshi-highlight-abc123def456";
  const tags = highlightSetTags([["description", "旅"]], { d, title: "  旅行\n2026  ", image: "https://example.com/c.jpg", ids: [id(10), id(11), id(10), "bad"] });
  assert.deepEqual(tags[0], ["d", d]);
  assert.deepEqual(tags[1], ["title", "旅行 2026"]);
  assert.deepEqual(tags[2], ["image", "https://example.com/c.jpg"]);
  assert.ok(tags.some((t) => t[0] === "description"));
  assert.deepEqual(highlightIds(tags), [id(10), id(11)]);
  const set = readHighlightSet({ tags, created_at: 5 });
  assert.deepEqual(set, { d, title: "旅行 2026", image: "https://example.com/c.jpg", ids: [id(10), id(11)], legacy: false, createdAt: 5 });
  // 題・表紙を書かないときは前のまま、null の表紙は外す
  const kept = highlightSetTags(tags, { d, ids: [id(11)] });
  assert.equal(readHighlightSet({ tags: kept })?.title, "旅行 2026");
  assert.equal(readHighlightSet({ tags: kept })?.image, "https://example.com/c.jpg");
  assert.equal(readHighlightSet({ tags: highlightSetTags(tags, { d, image: null, ids: [id(11)] }) })?.image, undefined);
  // http の表紙・ハイライトでない d は読まない
  assert.equal(readHighlightSet({ tags: [["d", d], ["image", "http://x.example/a.jpg"]] })?.image, undefined);
  assert.equal(readHighlightSet({ tags: [["d", "vacation"], ["e", id(1)]] }), null);
  // 前の版は名前を持たない（画面で「ハイライト」と出す）
  const legacy = readHighlightSet({ tags: [["d", LEGACY_HIGHLIGHT_D], ["title", "Kemuri のハイライト"], ["e", id(1)]] });
  assert.equal(legacy?.legacy, true);
  assert.equal(legacy?.title, null);
  assert.deepEqual(legacy?.ids, [id(1)]);
});

test("名前は 30 字まで・空は null。並びは先頭に足し、上限まで", () => {
  assert.equal(cleanHighlightTitle(""), null);
  assert.equal(cleanHighlightTitle("   "), null);
  assert.equal([...(cleanHighlightTitle("あ".repeat(50)) ?? "")].length, MAX_HIGHLIGHT_TITLE);
  assert.deepEqual(withHighlightId([id(1), id(2)], id(2)), [id(2), id(1)]);
  let ids: string[] = [];
  for (let i = 0; i < MAX_HIGHLIGHTS + 5; i++) ids = withHighlightId(ids, id(100 + i));
  assert.equal(ids.length, MAX_HIGHLIGHTS);
  assert.equal(ids[0], id(100 + MAX_HIGHLIGHTS + 4));
  // 壊れた e タグ・重なりは読まない
  assert.deepEqual(highlightIds([["e", "bad"], ["e", id(1)], ["e", id(1)], ["p", id(2)]]), [id(1)]);
});

// ─── 色・絵文字・並び順・「NEW」（noroshi-color・noroshi-emoji・noroshi-pos） ───

test("色は表にある id だけ。知らない id は読み飛ばし、d から決めた色（いつも同じ）になる", () => {
  assert.equal(cleanHighlightColor("sakura"), "sakura");
  assert.equal(cleanHighlightColor("rainbow"), null);
  assert.equal(cleanHighlightColor(""), null);
  const d = "noroshi-highlight-abc123def456";
  assert.equal(fallbackHighlightColor(d), fallbackHighlightColor(d));
  assert.ok(HIGHLIGHT_COLOR_IDS.includes(fallbackHighlightColor(d)));
  assert.equal(readHighlightSet({ tags: [["d", d], ["noroshi-color", "rainbow"], ["e", id(1)]] })?.color, undefined, "知らない色を読まない");
  assert.equal(readHighlightSet({ tags: [["d", d], ["noroshi-color", "mint"]] })?.color, "mint");
});

test("表紙の絵文字は 8 文字まで。空白・改行・英数字・向きを変える記号を含むものは捨てる", () => {
  assert.equal(cleanHighlightEmoji(" 🔥 "), "🔥");
  assert.equal(cleanHighlightEmoji("👨‍👩‍👧"), "👨‍👩‍👧");
  assert.equal(cleanHighlightEmoji("🌸🌸🌸🌸🌸🌸🌸🌸🌸"), null);
  assert.equal(cleanHighlightEmoji("ab"), null);
  assert.equal(cleanHighlightEmoji("🔥 🔥"), null);
  assert.equal(cleanHighlightEmoji("🔥‮"), null);
  assert.equal(cleanHighlightEmoji(""), null);
});

test("並び順は整数の文字列だけ。大きいものが先、同じなら新しく書き換えたものが先", () => {
  assert.equal(readHighlightPos("3"), 3);
  assert.equal(readHighlightPos("-2"), -2);
  assert.equal(readHighlightPos("1.5"), null);
  assert.equal(readHighlightPos("9999999999"), null);
  assert.equal(readHighlightPos("x"), null);
  const sorted = sortHighlightSets([
    { d: "a", createdAt: 300 },
    { d: "b", pos: 2, createdAt: 100 },
    { d: "c", createdAt: 400 },
    { d: "e", pos: 1, createdAt: 500 },
  ]);
  assert.deepEqual(sorted.map((s) => s.d), ["b", "e", "c", "a"]);
  assert.equal(frontHighlightPos([{ pos: 2 }, {}]), 3);
  assert.equal(frontHighlightPos([{}, {}]), 1);
  assert.equal(frontHighlightPos([]), 1);
});

test("まとまりのタグ：色・絵文字・並び順を書き、undefined は前のまま、null は外す。形の違う値は書かない", () => {
  const d = "noroshi-highlight-abc123def456";
  const tags = highlightSetTags(undefined, { d, title: "旅", color: "sky", emoji: "✈️", pos: 4, ids: [id(1)] });
  assert.deepEqual(tags.find((t) => t[0] === "noroshi-color"), ["noroshi-color", "sky"]);
  assert.deepEqual(tags.find((t) => t[0] === "noroshi-emoji"), ["noroshi-emoji", "✈️"]);
  assert.deepEqual(tags.find((t) => t[0] === "noroshi-pos"), ["noroshi-pos", "4"]);
  const kept = highlightSetTags(tags, { d, ids: [id(1)] });
  assert.equal(kept.filter((t) => t[0] === "noroshi-color").length, 1, "前のままで重ならない");
  assert.equal(kept.find((t) => t[0] === "noroshi-emoji")?.[1], "✈️");
  const cleared = highlightSetTags(tags, { d, emoji: null, pos: null, color: "rainbow", ids: [id(1)] });
  assert.ok(!cleared.some((t) => ["noroshi-emoji", "noroshi-pos", "noroshi-color"].includes(t[0])));
  assert.ok(!highlightSetTags(undefined, { d, pos: 1.5, ids: [] }).some((t) => t[0] === "noroshi-pos"));
  const set = readHighlightSet({ tags, created_at: 10 });
  assert.equal(set?.color, "sky");
  assert.equal(set?.emoji, "✈️");
  assert.equal(set?.pos, 4);
});

test("「NEW」は 3 日以内に書き換えられ、この端末でそのあと開いていないものだけ", () => {
  const nowSec = 1_800_000_000;
  assert.ok(isHighlightNew(nowSec - 100, undefined, nowSec));
  assert.ok(isHighlightNew(nowSec - 100, nowSec - 200, nowSec), "前の版を開いただけなら NEW");
  assert.ok(!isHighlightNew(nowSec - 100, nowSec - 100, nowSec), "この版を開いた");
  assert.ok(!isHighlightNew(nowSec - HIGHLIGHT_NEW_SEC - 1, undefined, nowSec), "3 日より前");
  assert.ok(!isHighlightNew(nowSec + 3600, undefined, nowSec), "先の時刻");
  assert.ok(!isHighlightNew(0, undefined, nowSec));
});
