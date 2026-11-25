// Kemuri のコメント・リアクション・答え（src/nostr/storyCommentMath.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { CUSTOM_TAGS } from "../../src/nostr/customEvents";
import {
  classifyResponse,
  isStoryResponseRumor,
  responseTarget,
  storyAnswerTags,
  storyCommentTags,
  storyReactionTags,
  tallyReactions,
  toAnswer,
} from "../../src/nostr/storyCommentMath";

const S = "1".repeat(64);
const OWNER = "a".repeat(64);
const ME = "b".repeat(64);
const PARENT = "2".repeat(64);
const story = { id: S, pubkey: OWNER, kind: 20 };

test("コメントのタグ：大文字は Kemuri、小文字はすぐ上の親（NIP-22）", () => {
  assert.deepEqual(storyCommentTags(story), [
    ["E", S, "", OWNER],
    ["K", "20"],
    ["P", OWNER],
    ["e", S, "", OWNER],
    ["k", "20"],
    ["p", OWNER],
  ]);
  const reply = storyCommentTags({ ...story, kind: 22 }, { id: PARENT, pubkey: ME, tags: [] });
  assert.deepEqual(reply.slice(0, 3), [
    ["E", S, "", OWNER],
    ["K", "22"],
    ["P", OWNER],
  ]);
  assert.deepEqual(reply.slice(3), [
    ["e", PARENT, "", ME],
    ["k", "1111"],
    ["p", ME],
  ]);
});

test("リアクション・答えのタグ", () => {
  assert.deepEqual(storyReactionTags(story), [
    ["e", S, "", OWNER],
    ["p", OWNER],
    ["k", "20"],
  ]);
  const a = storyAnswerTags(story, [CUSTOM_TAGS.storyAnswer, "Ab3dEf7h", "1"]);
  assert.deepEqual(a[a.length - 1], ["noroshi-answer", "Ab3dEf7h", "1"]);
});

test("読み分け：コメント・返信・答え・リアクション", () => {
  const c = classifyResponse(S, { pubkey: ME, kind: 1111, content: "いいね", tags: storyCommentTags(story) });
  assert.deepEqual(c, { type: "comment", text: "いいね", parent: null });
  const r = classifyResponse(S, { pubkey: ME, kind: 1111, content: "返信", tags: storyCommentTags(story, { id: PARENT, pubkey: OWNER, tags: [] }) });
  assert.deepEqual(r, { type: "comment", text: "返信", parent: PARENT });
  const a = classifyResponse(S, { pubkey: ME, kind: 1111, content: "📊 犬", tags: storyAnswerTags(story, [CUSTOM_TAGS.storyAnswer, "Ab3dEf7h", "0"]) });
  assert.deepEqual(a, { type: "answer", sticker: "Ab3dEf7h", value: "0", text: "📊 犬" });
  const re = classifyResponse(S, { pubkey: ME, kind: 7, content: ":fire:", tags: [...storyReactionTags(story), ["emoji", "fire", "https://example.com/f.png"]] });
  assert.deepEqual(re, { type: "reaction", content: ":fire:", emojiUrl: "https://example.com/f.png" });
  const plain = classifyResponse(S, { pubkey: ME, kind: 7, content: "", tags: storyReactionTags(story) });
  assert.ok(plain && plain.type === "reaction" && plain.content === "+");
});

test("読み分け：ほかの Kemuri・空のコメント・http の絵文字・おかしな公開鍵は捨てる", () => {
  const other = "3".repeat(64);
  assert.equal(classifyResponse(S, { pubkey: ME, kind: 1111, content: "x", tags: storyCommentTags({ ...story, id: other }) }), null);
  assert.equal(classifyResponse(S, { pubkey: ME, kind: 1111, content: "  ", tags: storyCommentTags(story) }), null);
  assert.equal(classifyResponse(S, { pubkey: "zz", kind: 1111, content: "x", tags: storyCommentTags(story) }), null);
  assert.equal(classifyResponse(S, { pubkey: ME, kind: 1, content: "x", tags: storyCommentTags(story) }), null);
  const re = classifyResponse(S, { pubkey: ME, kind: 7, content: ":x:", tags: [...storyReactionTags(story), ["emoji", "x", "http://e.com/x.png"]] });
  assert.ok(re && re.type === "reaction" && re.emojiUrl === null);
});

test("封をして届いた rumor の見分け：kind 7 は k が 20・22 のものだけ（DM のリアクションと分ける）", () => {
  assert.ok(isStoryResponseRumor({ kind: 1111, tags: storyCommentTags(story) }));
  assert.ok(isStoryResponseRumor({ kind: 7, tags: storyReactionTags(story) }));
  assert.ok(!isStoryResponseRumor({ kind: 7, tags: [["e", S], ["p", OWNER]] }));
  assert.ok(!isStoryResponseRumor({ kind: 1111, tags: [["E", S], ["K", "1"]] }));
  assert.ok(!isStoryResponseRumor({ kind: 14, tags: storyCommentTags(story) }));
  assert.equal(responseTarget({ kind: 1111, tags: storyCommentTags(story, { id: PARENT, pubkey: ME, tags: [] }) }), S);
  assert.equal(responseTarget({ kind: 7, tags: storyReactionTags(story) }), S);
});

test("リアクションの数：1 人につき同じ中身は 1 つ。他人が書いた中身で壊れない", () => {
  const t = tallyReactions(
    [
      { pubkey: ME, content: "❤️" },
      { pubkey: ME, content: "❤️" },
      { pubkey: ME, content: "🔥" },
      { pubkey: OWNER, content: "❤️" },
      { pubkey: OWNER, content: "__proto__" },
      { pubkey: OWNER, content: "constructor", emojiUrl: "https://e.com/c.png" },
    ],
    ME,
  );
  assert.equal(t.counts["❤️"], 2);
  assert.equal(t.counts["__proto__"], 1);
  assert.equal(t.counts["constructor"], 1);
  assert.equal(t.total, 5);
  assert.equal(t.people, 2);
  assert.deepEqual(t.mine.sort(), ["❤️", "🔥"].sort());
  assert.equal(t.urls["constructor"], "https://e.com/c.png");
});

test("答えの形にする", () => {
  assert.deepEqual(toAnswer({ id: "x", pubkey: ME, createdAt: 5 }, { type: "answer", sticker: "Ab3dEf7h", value: "1", text: "t" }), {
    id: "x",
    pubkey: ME,
    createdAt: 5,
    sticker: "Ab3dEf7h",
    value: "1",
    text: "t",
  });
});
