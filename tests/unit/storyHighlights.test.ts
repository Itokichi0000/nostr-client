// 遊び機能「ハイライト」のタグ（src/nostr/storyHighlightTags.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { canHighlightStory, highlightIds, highlightOrigin, highlightPictureTags, withHighlight, withoutHighlight, HIGHLIGHT_D, HIGHLIGHT_TAG, MAX_HIGHLIGHTS } from "../../src/nostr/storyHighlightTags";

const id = (n: number) => n.toString(16).padStart(64, "0");
const story = { id: id(1), text: "夕焼け", image: { url: "https://example.com/a.jpg", mime: "image/jpeg", dim: "1080x1920", hash: "ab".repeat(32) } };

test("ハイライトにできるのは、写真のある・みんなに上げた Kemuri だけ", () => {
  assert.ok(canHighlightStory(story));
  assert.ok(!canHighlightStory({ ...story, image: undefined }));
  assert.ok(!canHighlightStory({ ...story, close: true }));
  assert.ok(!canHighlightStory({ ...story, audience: "chosen" }));
  assert.ok(!canHighlightStory({ ...story, image: { ...story.image, key: "k" } }));
  assert.ok(!canHighlightStory({ ...story, note: id(9) }));
  assert.ok(!canHighlightStory({ ...story, image: { ...story.image, url: "http://example.com/a.jpg" } }));
  assert.ok(!canHighlightStory({ ...story, id: "xyz" }));
});

test("上げ直す写真の投稿：imeta を写し、元の id を noroshi-highlight に。Kemuri の印と期限は付けない", () => {
  const tags = highlightPictureTags(story);
  assert.deepEqual(tags[0], ["imeta", "url https://example.com/a.jpg", "m image/jpeg", `x ${"ab".repeat(32)}`, "dim 1080x1920"]);
  assert.deepEqual(tags[1], [HIGHLIGHT_TAG, story.id]);
  assert.ok(!tags.some((t) => t[0] === "expiration" || (t[0] === "t" && t[1] === "noroshi-story")));
  assert.equal(highlightOrigin(tags), story.id);
  assert.equal(highlightOrigin([[HIGHLIGHT_TAG, "nothex"]]), null);
  assert.equal(highlightOrigin([]), null);
});

test("並び（kind 30006）：先頭に足す・同じものは 1 つ・d と題とほかのタグは残す・上限まで", () => {
  const first = withHighlight(undefined, id(10), "Kemuri のハイライト");
  assert.deepEqual(first, [["d", HIGHLIGHT_D], ["title", "Kemuri のハイライト"], ["e", id(10)]]);
  const second = withHighlight([...first, ["description", "旅"]], id(11), "別の題");
  assert.deepEqual(highlightIds(second), [id(11), id(10)]);
  assert.equal(second.filter((t) => t[0] === "title").length, 1);
  assert.ok(second.some((t) => t[0] === "description"));
  const again = withHighlight(second, id(10), "x");
  assert.deepEqual(highlightIds(again), [id(10), id(11)]);
  let many: string[][] = first;
  for (let i = 0; i < MAX_HIGHLIGHTS + 5; i++) many = withHighlight(many, id(100 + i), "x");
  assert.equal(highlightIds(many).length, MAX_HIGHLIGHTS);
  assert.equal(highlightIds(many)[0], id(100 + MAX_HIGHLIGHTS + 4));
  assert.deepEqual(highlightIds(withoutHighlight(second, id(11))), [id(10)]);
  // 壊れた e タグ・重なりは読まない
  assert.deepEqual(highlightIds([["e", "bad"], ["e", id(1)], ["e", id(1)], ["p", id(2)]]), [id(1)]);
});
