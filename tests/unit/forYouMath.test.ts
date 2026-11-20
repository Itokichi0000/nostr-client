// ホームの「おすすめ」の点数と並べ方（src/lib/forYouMath.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AUTHOR_PENALTY,
  diversify,
  EMPTY_SIGNALS,
  hashtagsOf,
  MAX_PER_AUTHOR,
  myTagWeights,
  pickFollowSample,
  qualifyScore,
  rankForYou,
  recencyScore,
  scoreCandidate,
  splitArrivals,
  topFof,
  wordsOf,
  type ForYouCandidate,
  type ForYouSignals,
  type ScoredItem,
} from "../../src/lib/forYouMath";

const NOW = 1_800_000_000;
const pk = (n: number) => n.toString(16).padStart(64, "0");
const id = (n: number) => `e${n.toString(16).padStart(63, "0")}`;
const cand = (n: number, over: Partial<ForYouCandidate> = {}): ForYouCandidate => ({
  id: id(n),
  pubkey: pk(n),
  createdAt: NOW - 600,
  tags: [],
  words: [],
  lang: null,
  isReply: false,
  followed: false,
  ...over,
});
const signals = (over: Partial<ForYouSignals> = {}): ForYouSignals => ({ ...EMPTY_SIGNALS, ...over });

test("新しさ：新しいほど高く、8 時間で半分。先の時刻は「いま」と同じ", () => {
  assert.equal(recencyScore(NOW, NOW), 3);
  assert.ok(Math.abs(recencyScore(NOW - 8 * 3600, NOW) - 1.5) < 1e-9);
  assert.equal(recencyScore(NOW + 3600, NOW), 3);
});

test("よくいいねする人の投稿は、知らない人の新しい投稿より上に来て、札は「よくいいねする人」", () => {
  const s = signals({ authors: new Map([[pk(1), { likes: 5, reposts: 0, replies: 0 }]]) });
  const liked = cand(1, { createdAt: NOW - 3600 });
  const stranger = cand(2, { createdAt: NOW - 60 });
  const ranked = rankForYou([stranger, liked], s, NOW);
  assert.deepEqual(
    ranked.map((r) => r.id),
    [liked.id, stranger.id],
  );
  assert.deepEqual(ranked[0].reason, { code: "liked" });
  assert.equal(ranked[1].reason, null);
});

test("返信・リポストした相手は「よく話す人」", () => {
  const s = signals({ authors: new Map([[pk(1), { likes: 1, reposts: 2, replies: 3 }]]) });
  assert.deepEqual(scoreCandidate(cand(1), s, NOW).reason, { code: "talked" });
});

test("フォローのフォロー：人数が多いほど上。札に人数を出す。フォロー中の人には数えない", () => {
  const s = signals({
    fof: new Map([
      [pk(1), 1],
      [pk(2), 5],
      [pk(3), 5],
    ]),
  });
  const r = rankForYou([cand(1), cand(2), cand(3, { followed: true })], s, NOW);
  assert.equal(r[0].id, id(2));
  assert.deepEqual(r[0].reason, { code: "fof", n: 5 });
  // フォロー中の人は、フォローのフォローとして足さず、少し下げる
  assert.equal(r[2].id, id(3));
});

test("タグ：自分がよく使うタグ・フォローしているタグ・いいねした投稿のタグ。札はいちばん効いたタグ", () => {
  const s = signals({ myTags: myTagWeights(["Bitcoin"]), followedTags: new Set(["nostr"]), likedTags: new Map([["coffee", 3]]) });
  const r = scoreCandidate(cand(1, { tags: ["coffee", "bitcoin"] }), s, NOW);
  assert.deepEqual(r.reason, { code: "tag", tag: "bitcoin" });
  const plain = scoreCandidate(cand(2), s, NOW).score;
  assert.ok(scoreCandidate(cand(3, { tags: ["nostr"] }), s, NOW).score > plain);
  assert.ok(scoreCandidate(cand(4, { tags: ["coffee"] }), s, NOW).score > plain);
});

test("言葉：画面の言葉と同じ投稿は上、違う言葉は下。わからないものはそのまま", () => {
  const s = signals({ uiLang: "ja" });
  const ja = scoreCandidate(cand(1, { lang: "ja" }), s, NOW).score;
  const none = scoreCandidate(cand(2, { lang: null }), s, NOW).score;
  const en = scoreCandidate(cand(3, { lang: "en" }), s, NOW).score;
  assert.ok(ja > none && none > en);
});

test("反応の多い投稿は上。多いときは札「よく反応されています」", () => {
  const s = signals();
  const quiet = scoreCandidate(cand(1), s, NOW);
  const loud = scoreCandidate(cand(2, { engagement: { likes: 30, reposts: 5, replies: 4, zapSats: 2100 } }), s, NOW);
  assert.ok(loud.score > quiet.score);
  assert.deepEqual(loud.reason, { code: "popular" });
});

test("返信は弱める", () => {
  const s = signals();
  assert.ok(scoreCandidate(cand(1, { isReply: true }), s, NOW).score < scoreCandidate(cand(2), s, NOW).score);
});

test("同じ人ばかり並ばない：1 人 3 件まで、2 件目からは減点してほかの人をはさむ", () => {
  const items: ScoredItem[] = [];
  for (let i = 0; i < 6; i++) items.push({ id: id(i), pubkey: pk(1), createdAt: NOW - i, score: 10 - i * 0.1, reason: null });
  items.push({ id: id(100), pubkey: pk(2), createdAt: NOW, score: 9.0, reason: null });
  const out = diversify(items);
  assert.equal(out.filter((x) => x.pubkey === pk(1)).length, MAX_PER_AUTHOR);
  // 2 件目は 9.9 - 1.5 = 8.4 になるので、ほかの人（9.0）が 2 番目に入る
  assert.equal(out[1].pubkey, pk(2));
  assert.ok(AUTHOR_PENALTY > 0);
  // すでに近くに 3 件並んでいる人は足さない
  assert.equal(diversify(items, new Map([[pk(1), 3]])).filter((x) => x.pubkey === pk(1)).length, 0);
});

test("同じ id は 1 つ・点数の付けられないものは捨てる", () => {
  const r = rankForYou([cand(1), cand(1), cand(2, { createdAt: Number.NaN })], signals(), NOW);
  assert.deepEqual(
    r.map((x) => x.id),
    [id(1)],
  );
});

test("新しく見つけたもの：いちばん下より古いものは下へ、新しいもので下限を超えたものだけ知らせる", () => {
  const item = (n: number, createdAt: number, score: number): ScoredItem => ({ id: id(n), pubkey: pk(n), createdAt, score, reason: null });
  const { older, newer } = splitArrivals([item(1, 100, 1), item(2, 500, 9), item(3, 500, 2)], 200, 5);
  assert.deepEqual(
    older.map((x) => x.id),
    [id(1)],
  );
  assert.deepEqual(
    newer.map((x) => x.id),
    [id(2)],
  );
  assert.equal(qualifyScore([]), -Infinity);
  assert.equal(qualifyScore([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]), 6);
});

test("本文の言葉：カタカナ・漢字・英字を取り出し、URL・nostr: の参照・よく出る言葉は数えない", () => {
  const w = wordsOf("ビットコインの勉強会 https://example.com/ノード nostr:npub1abcdef this Lightning ノード ノード");
  assert.ok(w.includes("ビットコイン"));
  assert.ok(w.includes("勉強会"));
  assert.ok(w.includes("lightning"));
  assert.ok(!w.includes("this"));
  assert.ok(!w.some((x) => x.includes("npub")));
  assert.equal(w.filter((x) => x === "ノード").length, 1);
  // 長い文でも 30 個まで・頭だけ
  assert.ok(wordsOf("あいうえおカキクケコ漢字テスト ".repeat(5000)).length <= 30);
});

test("ハッシュタグ：t タグを小文字で、重なりなし・10 個まで", () => {
  assert.deepEqual(
    hashtagsOf([
      ["t", "Bitcoin"],
      ["t", "bitcoin"],
      ["p", "x"],
      ["t", ""],
      ["t", "x".repeat(41)],
    ]),
    ["bitcoin"],
  );
});

test("フォローのフォローの選び方：多い順。調べるフォローの人は、やりとりの多い人から", () => {
  const counts = new Map([
    [pk(3), 1],
    [pk(1), 4],
    [pk(2), 4],
  ]);
  assert.deepEqual(topFof(counts, 2), [pk(1), pk(2)]);
  const sample = pickFollowSample([pk(1), pk(2), pk(3)], new Map([[pk(3), { likes: 2, reposts: 0, replies: 0 }]]), 2);
  assert.equal(sample[0], pk(3));
  assert.equal(sample.length, 2);
  // 毎回同じ人を選ぶ
  assert.deepEqual(pickFollowSample([pk(5), pk(4), pk(6)], new Map(), 2), pickFollowSample([pk(6), pk(5), pk(4)], new Map(), 2));
});
