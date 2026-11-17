// 合言葉投稿（src/lib/play/secretWord.ts）：包む・開ける・本文から取り出す
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cleanHint,
  findSecretPayload,
  fitsSecret,
  hasSecretTag,
  hintOf,
  normalizeWord,
  openSecret,
  sealSecret,
  SECRET_HINT_MAX,
  SECRET_MAX_BYTES,
  SECRET_MAX_PAYLOAD_CHARS,
  SECRET_PREFIX,
  secretDraft,
  wordProblem,
} from "../../src/lib/play/secretWord";
import { CUSTOM_TAGS } from "../../src/nostr/customEvents";

const NOTICE = "🔑 合言葉で読める投稿です（Noroshi）";
const TAGS = { secret: CUSTOM_TAGS.secret, hint: CUSTOM_TAGS.secretHint };

test("正しい合言葉で開く（日本語・絵文字・改行もそのまま）", async () => {
  const text = "集合は 19 時、駅前の丘で 🔥\n合図は三回";
  const payload = await sealSecret(text, "のろし台");
  assert.match(payload, /^[A-Za-z0-9_-]+$/);
  assert.equal(await openSecret(payload, "のろし台"), text);
});

test("違う合言葉では開かない（null。投げない）", async () => {
  const payload = await sealSecret("ひみつ", "open sesame");
  assert.equal(await openSecret(payload, "open sesamE"), null);
  assert.equal(await openSecret(payload, ""), null);
  assert.equal(await openSecret(payload, "x".repeat(500)), null);
});

test("合言葉は、全角・半角のちがい（NFKC）と前後の空白をそろえてから使う", async () => {
  assert.equal(normalizeWord("  ＡＢＣ１２３　"), "ABC123");
  const payload = await sealSecret("ひみつ", "ＡＢＣ１２３");
  assert.equal(await openSecret(payload, " ABC123 "), "ひみつ");
});

test("同じ文・同じ合言葉でも、毎回ちがう暗号文になる（塩と nonce は乱数）", async () => {
  const a = await sealSecret("同じ文", "同じ合言葉");
  const b = await sealSecret("同じ文", "同じ合言葉");
  assert.notEqual(a, b);
});

test("壊れた文・切れた文・関係ない文で投げない（null）", async () => {
  const payload = await sealSecret("ひみつの文", "あいことば");
  // 1 文字変える（認証タグが合わない）
  const flipped = payload.slice(0, -1) + (payload.endsWith("A") ? "B" : "A");
  assert.equal(await openSecret(flipped, "あいことば"), null);
  assert.equal(await openSecret(payload.slice(0, 40), "あいことば"), null);
  assert.equal(await openSecret("", "あいことば"), null);
  assert.equal(await openSecret("!!!not base64!!!", "あいことば"), null);
  assert.equal(await openSecret("A".repeat(SECRET_MAX_PAYLOAD_CHARS + 1), "あいことば"), null);
  assert.equal(await openSecret(undefined as unknown as string, "あいことば"), null);
});

test("長さの上限：合言葉は 4〜200 文字、本文は 8,192 バイトまで", async () => {
  assert.equal(wordProblem("abc"), "short");
  assert.equal(wordProblem("  abc  "), "short");
  assert.equal(wordProblem("abcd"), null);
  assert.equal(wordProblem("合言葉です"), null);
  assert.equal(wordProblem("x".repeat(201)), "long");
  assert.equal(fitsSecret("a".repeat(SECRET_MAX_BYTES)), true);
  assert.equal(fitsSecret("a".repeat(SECRET_MAX_BYTES + 1)), false);
  // 日本語は 1 文字 3 バイト
  assert.equal(fitsSecret("あ".repeat(Math.floor(SECRET_MAX_BYTES / 3) + 1)), false);
  await assert.rejects(() => sealSecret("本文", "abc"));
  await assert.rejects(() => sealSecret("", "abcd"));
  await assert.rejects(() => sealSecret("a".repeat(SECRET_MAX_BYTES + 1), "abcd"));
  // いちばん長い本文も、包んで開ける（読む側の上限に収まる）
  const longest = "a".repeat(SECRET_MAX_BYTES);
  const payload = await sealSecret(longest, "abcd");
  assert.ok(payload.length <= SECRET_MAX_PAYLOAD_CHARS);
  assert.equal(await openSecret(payload, "abcd"), longest);
});

test("本文とタグの組み立て：案内の文＋包んだ文の 2 行、印とヒントのタグ", async () => {
  const payload = await sealSecret("ひみつ", "あいことば");
  const made = secretDraft(NOTICE, payload, "  犬の名前  ", TAGS);
  assert.equal(made.text, `${NOTICE}\n${SECRET_PREFIX}${payload}`);
  assert.deepEqual(made.tags, [
    ["noroshi-secret", "v1"],
    ["noroshi-secret-hint", "犬の名前"],
  ]);
  // ヒントなし：印だけ
  assert.deepEqual(secretDraft(NOTICE, payload, "   ", TAGS).tags, [["noroshi-secret", "v1"]]);
  // 組み立てた本文から取り出して、開ける
  const found = findSecretPayload(made.text);
  assert.equal(found, payload);
  assert.equal(await openSecret(found!, "あいことば"), "ひみつ");
});

test("本文から取り出す：うしろに別の行（写真の URL など）が続いても、包んだ文だけを取る", async () => {
  const payload = await sealSecret("ひみつ", "あいことば");
  assert.equal(findSecretPayload(`案内\n${SECRET_PREFIX}${payload}\nhttps://example.com/a.png`), payload);
  assert.equal(findSecretPayload(`${SECRET_PREFIX}${payload} つづき`), payload);
});

test("本文から取り出す：印がない・短すぎる・長すぎるものは null（止まらない）", () => {
  assert.equal(findSecretPayload("ふつうの投稿"), null);
  assert.equal(findSecretPayload(SECRET_PREFIX), null);
  assert.equal(findSecretPayload(`${SECRET_PREFIX}abc`), null);
  assert.equal(findSecretPayload(`${SECRET_PREFIX}${"A".repeat(SECRET_MAX_PAYLOAD_CHARS + 50)}`), null);
  assert.equal(findSecretPayload(undefined as unknown as string), null);
  // とても長い本文でも、すぐ終わる
  const t0 = Date.now();
  assert.equal(findSecretPayload(`${"あ".repeat(200_000)}${SECRET_PREFIX}${"A".repeat(200_000)}`), null);
  assert.ok(Date.now() - t0 < 500);
});

test("印とヒントを読む：版の合う印だけ。ヒントは長さを切る", () => {
  assert.equal(hasSecretTag([["noroshi-secret", "v1"]], CUSTOM_TAGS.secret), true);
  assert.equal(hasSecretTag([["noroshi-secret", "v2"]], CUSTOM_TAGS.secret), false);
  assert.equal(hasSecretTag([["noroshi-secret"]], CUSTOM_TAGS.secret), false);
  assert.equal(hasSecretTag([["t", "noroshi-secret"]], CUSTOM_TAGS.secret), false);
  assert.equal(hintOf([["noroshi-secret-hint", "あ".repeat(500)]], CUSTOM_TAGS.secretHint).length, SECRET_HINT_MAX);
  assert.equal(hintOf([["noroshi-secret-hint"]], CUSTOM_TAGS.secretHint), "");
  assert.equal(hintOf([], CUSTOM_TAGS.secretHint), "");
  assert.equal(cleanHint("  "), null);
  assert.equal(cleanHint("あ".repeat(100))!.length, SECRET_HINT_MAX);
});

test("乱数を差し替えると、同じ結果になる（塩 16・nonce 24 を順に使う）", async () => {
  const fixed = (n: number) => new Uint8Array(n).fill(n);
  const a = await sealSecret("同じ", "abcd", fixed);
  const b = await sealSecret("同じ", "abcd", fixed);
  assert.equal(a, b);
  assert.equal(await openSecret(a, "abcd"), "同じ");
  // 長さの違う乱数を返す部品では包まない
  await assert.rejects(() => sealSecret("同じ", "abcd", () => new Uint8Array(3)));
});
