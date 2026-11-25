// Kemuri の重ねるもの（src/nostr/storyStickers.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { encodeDoodle } from "../../src/lib/doodleCodec";
import { CUSTOM_TAGS } from "../../src/nostr/customEvents";
import {
  ADDYOURS_TAG,
  addYoursTag,
  answerContent,
  answerTag,
  COMMENTS_TAG,
  countdownLeft,
  inkTag,
  INK_TAG,
  MAX_INK_CHARS,
  MAX_STICKERS,
  MAX_TEXT_CHARS,
  newPlacedId,
  percentOf,
  readAddYours,
  readAnswerTag,
  readCommentsMode,
  readInk,
  readStickers,
  readStickerTag,
  readTexts,
  STICKER_TAG,
  stickerTag,
  stickerTags,
  tallySticker,
  TEXT_TAG,
  textTag,
  textTags,
  type StickerAnswer,
  type StorySticker,
  type StoryText,
} from "../../src/nostr/storyStickers";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const ID = "Ab3dEf7h";

test("タグの名前は customEvents.ts と同じ", () => {
  assert.equal(STICKER_TAG, CUSTOM_TAGS.storySticker);
  assert.equal(TEXT_TAG, CUSTOM_TAGS.storyText);
  assert.equal(INK_TAG, CUSTOM_TAGS.storyInk);
  assert.equal(COMMENTS_TAG, CUSTOM_TAGS.storyComments);
  assert.equal(ADDYOURS_TAG, CUSTOM_TAGS.storyAddYours);
  assert.equal(STICKER_TAG, "noroshi-sticker");
});

test("id は 8 文字の英数", () => {
  let i = 0;
  const seq = [0, 0.5, 0.99, 0.1, 0.2, 0.3, 0.4, 0.6];
  const id = newPlacedId(() => seq[i++ % seq.length]);
  assert.match(id, /^[A-Za-z0-9]{8}$/);
  assert.match(newPlacedId(), /^[A-Za-z0-9]{8}$/);
});

test("投票：書いて読むと同じ。選択肢は 2〜4", () => {
  const s: StorySticker = { id: ID, type: "poll", x: 500, y: 300, scale: 120, question: "どっち？", options: ["犬", "猫"] };
  const tag = stickerTag(s);
  assert.deepEqual(tag, [STICKER_TAG, ID, "poll", "500", "300", "120", "どっち？", "犬", "猫"]);
  assert.deepEqual(readStickerTag(tag!), s);
  assert.equal(readStickerTag([STICKER_TAG, ID, "poll", "1", "1", "100", "Q", "only"]), null);
  // 5 つ目からは捨てる
  const five = readStickerTag([STICKER_TAG, ID, "poll", "1", "1", "100", "Q", "a", "b", "c", "d", "e"]);
  assert.equal(five && five.type === "poll" ? five.options.length : 0, 4);
  // 空の選択肢があれば捨てる
  assert.equal(readStickerTag([STICKER_TAG, ID, "poll", "1", "1", "100", "Q", "a", "  "]), null);
});

test("クイズ：正解の番号は選択肢の中だけ", () => {
  const ok = readStickerTag([STICKER_TAG, ID, "quiz", "10", "20", "100", "1+1は", "1", "1", "2", "3"]);
  assert.ok(ok && ok.type === "quiz" && ok.correct === 1 && ok.options.length === 3);
  assert.equal(readStickerTag([STICKER_TAG, ID, "quiz", "10", "20", "100", "Q", "2", "a", "b"]), null);
  assert.equal(readStickerTag([STICKER_TAG, ID, "quiz", "10", "20", "100", "Q", "x", "a", "b"]), null);
});

test("ほかの種類：質問・スライダー・カウントダウン・メンション・リンク・あなたも", () => {
  const q = readStickerTag([STICKER_TAG, ID, "question", "1", "2", "100", "聞いて"]);
  assert.ok(q && q.type === "question" && q.prompt === "聞いて");
  const sl = readStickerTag([STICKER_TAG, ID, "slider", "1", "2", "100", "😍", "好き？"]);
  assert.ok(sl && sl.type === "slider" && sl.emoji === "😍");
  assert.equal(readStickerTag([STICKER_TAG, ID, "slider", "1", "2", "100", ""]), null);
  const cd = readStickerTag([STICKER_TAG, ID, "countdown", "1", "2", "100", "発売", "1800000000"]);
  assert.ok(cd && cd.type === "countdown" && cd.endsAt === 1800000000);
  assert.equal(readStickerTag([STICKER_TAG, ID, "countdown", "1", "2", "100", "発売", "-5"]), null);
  const m = readStickerTag([STICKER_TAG, ID, "mention", "1", "2", "100", A]);
  assert.ok(m && m.type === "mention" && m.pubkey === A);
  assert.equal(readStickerTag([STICKER_TAG, ID, "mention", "1", "2", "100", "npub1xyz"]), null);
  const l = readStickerTag([STICKER_TAG, ID, "link", "1", "2", "100", "https://example.com/a", "見て"]);
  assert.ok(l && l.type === "link" && l.label === "見て");
  for (const bad of ["http://example.com", "javascript:alert(1)", "https://exa mple.com"]) assert.equal(readStickerTag([STICKER_TAG, ID, "link", "1", "2", "100", bad, "x"]), null);
  const ay = readStickerTag([STICKER_TAG, ID, "addyours", "1", "2", "100", "今日のごはん"]);
  assert.ok(ay && ay.type === "addyours");
});

test("知らない種類・おかしな id・数でない座標は捨てる。範囲の外は寄せる", () => {
  assert.equal(readStickerTag([STICKER_TAG, ID, "music", "1", "2", "100", "x"]), null);
  assert.equal(readStickerTag([STICKER_TAG, "short", "question", "1", "2", "100", "x"]), null);
  assert.equal(readStickerTag([STICKER_TAG, ID, "question", "x", "2", "100", "x"]), null);
  const c = readStickerTag([STICKER_TAG, ID, "question", "-50", "2000", "999", "x"]);
  assert.ok(c);
  assert.equal(c.x, 0);
  assert.equal(c.y, 1000);
  assert.equal(c.scale, 300);
  assert.equal(readStickerTag([STICKER_TAG, ID, "question", "1", "1", "1", "x"])?.scale, 50);
});

test("ステッカーは 10 個まで、同じ id ははじめのもの。メンションには p タグ", () => {
  const tags: string[][] = [];
  for (let i = 0; i < 14; i++) tags.push([STICKER_TAG, `abcdefg${i.toString(36)}`.slice(0, 8), "question", "1", "1", "100", `q${i}`]);
  assert.equal(readStickers(tags).length, MAX_STICKERS);
  const dup = readStickers([
    [STICKER_TAG, ID, "question", "1", "1", "100", "first"],
    [STICKER_TAG, ID, "question", "1", "1", "100", "second"],
  ]);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].type === "question" && dup[0].prompt, "first");
  const out = stickerTags([
    { id: ID, type: "mention", x: 1, y: 1, scale: 100, pubkey: B },
    { id: "zzzzzzzz", type: "question", x: 1, y: 1, scale: 100, prompt: "" },
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[1], ["p", B]);
});

test("文字：書いて読むと同じ・知らない書体は rounded・色は #rrggbb・200 字まで", () => {
  const s: StoryText = { id: ID, text: "こんにちは\n世界", x: 500, y: 500, scale: 150, color: "#ff8a3d", font: "serif", align: "left", rotate: -12, bg: "solid" };
  const tag = textTag(s);
  assert.ok(tag);
  assert.deepEqual(readTexts([tag]), [s]);
  const odd = readTexts([[TEXT_TAG, ID, "x", "1", "1", "100", "red", "comic", "middle", "999", "glow"]])[0];
  assert.equal(odd.color, "#ffffff");
  assert.equal(odd.font, "rounded");
  assert.equal(odd.align, "center");
  assert.equal(odd.rotate, 180);
  assert.equal(odd.bg, "none");
  const long = readTexts([[TEXT_TAG, ID, "あ".repeat(500), "1", "1", "100"]])[0];
  assert.equal([...long.text].length, MAX_TEXT_CHARS);
  assert.equal(readTexts([[TEXT_TAG, ID, "   ", "1", "1", "100"]]).length, 0);
  assert.equal(textTags([s, s]).length, 1);
});

test("手描きの線：読める形・30KB まで", () => {
  const ink = encodeDoodle({ v: 1, w: 1000, h: 1778, bg: null, strokes: [{ pts: [10, 10, 200, 300, 400, 100], color: "#ff0000", width: 8 }] });
  assert.ok(ink);
  assert.deepEqual(inkTag(ink), [INK_TAG, ink]);
  assert.equal(readInk([[INK_TAG, ink!]]), ink);
  assert.equal(readInk([[INK_TAG, "not json"]]), null);
  assert.equal(readInk([[INK_TAG, "x".repeat(MAX_INK_CHARS + 1)]]), null);
  assert.equal(inkTag("garbage"), null);
  assert.equal(readInk([]), null);
});

test("コメントの見せ方：ないときは everyone、封をしたものはいつも author", () => {
  assert.equal(readCommentsMode([]), "everyone");
  assert.equal(readCommentsMode([[COMMENTS_TAG, "author"]]), "author");
  assert.equal(readCommentsMode([[COMMENTS_TAG, "nobody"]]), "everyone");
  assert.equal(readCommentsMode([[COMMENTS_TAG, "everyone"]], true), "author");
});

test("あなたも：元の id とお題", () => {
  const tag = addYoursTag({ from: A, prompt: " 今日の空 " });
  assert.deepEqual(tag, [ADDYOURS_TAG, A, "今日の空"]);
  assert.deepEqual(readAddYours([tag!]), { from: A, prompt: "今日の空" });
  assert.equal(readAddYours([[ADDYOURS_TAG, "nothex", "x"]]), null);
  assert.equal(addYoursTag({ from: A, prompt: "" }), null);
});

test("答えのタグ：値が合うものだけ", () => {
  const poll: StorySticker = { id: ID, type: "poll", x: 1, y: 1, scale: 100, question: "Q", options: ["a", "b"] };
  assert.deepEqual(answerTag(poll, 1), [CUSTOM_TAGS.storyAnswer, ID, "1"]);
  assert.equal(answerTag(poll, 2), null);
  assert.equal(answerTag(poll, 0.5), null);
  const sl: StorySticker = { id: ID, type: "slider", x: 1, y: 1, scale: 100, emoji: "🔥", prompt: "" };
  assert.deepEqual(answerTag(sl, 140), [CUSTOM_TAGS.storyAnswer, ID, "100"]);
  assert.equal(answerContent(sl, 40), "🔥 40");
  assert.equal(answerContent(poll, 0), "📊 a");
  const cd: StorySticker = { id: ID, type: "countdown", x: 1, y: 1, scale: 100, title: "t", endsAt: 10 };
  assert.equal(answerTag(cd, 1), null);
  assert.deepEqual(readAnswerTag([[CUSTOM_TAGS.storyAnswer, ID, "1"]]), { sticker: ID, value: "1" });
  assert.equal(readAnswerTag([[CUSTOM_TAGS.storyAnswer, "bad", "1"]]), null);
});

const ans = (pubkey: string, value: string, createdAt: number, extra: Partial<StickerAnswer> = {}): StickerAnswer => ({ pubkey, value, createdAt, id: `${pubkey.slice(0, 2)}${createdAt}`, sticker: ID, text: "", ...extra });

test("集計：投票は 1 人いちばん新しい答え・値の合わないもの・ほかのステッカーは数えない", () => {
  const poll: StorySticker = { id: ID, type: "poll", x: 1, y: 1, scale: 100, question: "Q", options: ["a", "b", "c"] };
  const r = tallySticker(poll, [ans(A, "0", 10), ans(A, "2", 20), ans(B, "1", 5), ans(C, "9", 30), ans(C, "1", 1, { sticker: "otherid1" }), ans("nothex", "0", 1)], A);
  assert.deepEqual(r, { type: "poll", counts: [0, 1, 1], total: 2, mine: 2 });
  assert.equal(percentOf(1, 3), 33);
  assert.equal(percentOf(0, 0), 0);
});

test("集計：クイズは正解した人の数・スライダーは平均・質問は答えの一覧", () => {
  const quiz: StorySticker = { id: ID, type: "quiz", x: 1, y: 1, scale: 100, question: "Q", correct: 1, options: ["a", "b"] };
  const q = tallySticker(quiz, [ans(A, "1", 1), ans(B, "0", 1), ans(C, "1", 1)], B);
  assert.ok(q.type === "quiz");
  assert.equal(q.right, 2);
  assert.equal(q.mine, 0);
  const sl: StorySticker = { id: ID, type: "slider", x: 1, y: 1, scale: 100, emoji: "😍", prompt: "" };
  const s = tallySticker(sl, [ans(A, "20", 1), ans(B, "81", 1), ans(C, "101", 1)], null);
  assert.deepEqual(s, { type: "slider", average: 51, total: 2, mine: null });
  const qs: StorySticker = { id: ID, type: "question", x: 1, y: 1, scale: 100, prompt: "Q" };
  const qr = tallySticker(qs, [ans(A, "", 1, { text: "古い" }), ans(A, "", 2, { text: "新しい" }), ans(B, "", 3, { text: "  " })], A);
  assert.ok(qr.type === "question");
  assert.equal(qr.total, 1);
  assert.equal(qr.mine, "新しい");
  // 同じ時刻なら id の大きいほう
  const tie = tallySticker(qs, [ans(A, "", 5, { id: "aa", text: "x" }), ans(A, "", 5, { id: "bb", text: "y" })], A);
  assert.ok(tie.type === "question" && tie.mine === "y");
});

test("カウントダウンの残り", () => {
  assert.equal(countdownLeft(100, 40), 60);
  assert.equal(countdownLeft(100, 140), 0);
});
