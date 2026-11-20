import assert from "node:assert/strict";
import { test } from "node:test";

import { bolt11Sats, buildMessage, buildReactionSummary, notifyType, snippet, zapRequest } from "../src/format.js";

const ME = "a".repeat(64);
const MIKA = "b".repeat(64);
const NOTE = "c".repeat(64);
const lookup = {
  name: (pk) => ({ [MIKA]: "hodler_mika" })[pk] ?? "someone",
  note: (id) => (id === NOTE ? "今夜は駅前でハードウェアウォレットの勉強会。セルフカストディ始めたい人ぜひ。" : undefined),
};
const ev = (kind, extra = {}) => ({ id: "d".repeat(64), kind, pubkey: MIKA, content: "", tags: [["p", ME]], ...extra });

test("BOLT11 の金額を読む", () => {
  assert.equal(bolt11Sats("lnbc21u1p4dv80"), 2100);
  assert.equal(bolt11Sats("lnbc2100n1p4dv"), 210);
  assert.equal(bolt11Sats("lnbc1m1xyz"), 100000);
  assert.equal(bolt11Sats("garbage"), 0);
});

test("いいね", () => {
  const m = buildMessage(ev(7, { content: "+", tags: [["e", NOTE], ["p", ME]] }), ME, lookup);
  assert.equal(m.type, "reaction");
  assert.equal(m.title, "hodler_mikaさんがいいねしました");
  assert.equal(m.body, "「今夜は駅前でハードウェアウォレットの勉強会…」");
  assert.equal(m.url, `/thread/${NOTE}`);
});

test("よくないね（-）と自分の操作は通知しない", () => {
  assert.equal(notifyType(ev(7, { content: "-" }), ME), null);
  assert.equal(notifyType(ev(7, { pubkey: ME, content: "+" }), ME), null);
});

test("返信とメンションを分ける", () => {
  assert.equal(notifyType(ev(1, { tags: [["e", NOTE, "", "root"], ["p", ME]] }), ME), "reply");
  assert.equal(notifyType(ev(1), ME), "mention");
  const m = buildMessage(ev(1, { content: "参加します！初心者でも大丈夫ですか？", tags: [["e", NOTE], ["p", ME]] }), ME, lookup);
  assert.equal(m.title, "hodler_mikaさんが返信しました");
  assert.equal(m.body, "参加します！初心者でも大丈夫ですか？");
});

test("Zap は送り主（zap request の pubkey）と金額・コメントを出す", () => {
  const request = { pubkey: MIKA, content: "勉強会の資料ありがとう！", kind: 9734, tags: [] };
  const zap = {
    ...ev(9735, { pubkey: "e".repeat(64) }),
    tags: [["p", ME], ["e", NOTE], ["bolt11", "lnbc21u1p4dv80"], ["description", JSON.stringify(request)]],
  };
  const m = buildMessage(zap, ME, lookup);
  assert.equal(m.title, "hodler_mikaさんから2,100 satsのZap");
  assert.equal(m.body, "「勉強会の資料ありがとう！」");
});

test("DM は本文を載せない", () => {
  const m = buildMessage(ev(1059, { content: "暗号文", pubkey: "f".repeat(64) }), ME, lookup);
  assert.deepEqual(m, { type: "dm", title: "新しいDMが届きました", body: "本文はアプリを開くと表示されます", url: "/dm" });
});

test("アプリの足あと（k タグの付いた封筒）は DM として知らせない", () => {
  const footprint = ev(1059, { content: "暗号文", pubkey: "f".repeat(64), tags: [["k", "2771"], ["p", ME]] });
  assert.equal(buildMessage(footprint, ME, lookup), null);
});

test("けむりの「見ました」（k タグ 2772 の封筒）も DM として知らせない", () => {
  const view = ev(1059, { content: "暗号文", pubkey: "f".repeat(64), tags: [["k", "2772"], ["p", ME]] });
  assert.equal(buildMessage(view, ME, lookup), null);
});

test("DM の既読・入力中（k タグ 2781・2782 の封筒）も DM として知らせない", () => {
  for (const k of ["2781", "2782"]) {
    const signal = ev(1059, { content: "暗号文", pubkey: "f".repeat(64), tags: [["k", k], ["p", ME]] });
    assert.equal(buildMessage(signal, ME, lookup), null);
  }
  // 知らない k の封筒は、今までどおり DM として知らせる
  const other = ev(1059, { content: "暗号文", pubkey: "f".repeat(64), tags: [["k", "14"], ["p", ME]] });
  assert.equal(buildMessage(other, ME, lookup)?.type, "dm");
});

test("snippet は改行をつめて切る", () => {
  assert.equal(snippet("あ\nい  う", 10), "あ い う");
  assert.equal(snippet("1234567890abc", 10), "1234567890…");
});

test("Zap の金額は 2,100 万 BTC で頭打ち、description が壊れていても落ちない", () => {
  assert.equal(bolt11Sats("lnbc999999999999999999991xyz"), 21e14);
  assert.equal(bolt11Sats("lnbc0m1xyz"), 0);
  for (const description of [undefined, 42, "{", "[]", "null", JSON.stringify({ kind: 9734, pubkey: "npub1x" }), JSON.stringify({ kind: 9734, pubkey: MIKA, tags: "x" })]) {
    const tags = [["p", ME], ["bolt11", "lnbc21u1p4dv80"], ...(description === undefined ? [] : [["description", description]])];
    assert.equal(zapRequest({ tags }), null);
    const m = buildMessage({ ...ev(9735, { pubkey: "e".repeat(64) }), tags }, ME, lookup);
    assert.equal(m.title, "Zap が届いたかもしれません");
  }
  const ok = zapRequest({ tags: [["description", JSON.stringify({ kind: 9734, pubkey: MIKA, content: "hi", tags: [["p", ME]] })]] });
  assert.equal(ok.pubkey, MIKA);
});

test("出どころを確かめられなかった Zap は、送り主と金額を出さない", () => {
  const request = { pubkey: MIKA, content: "ありがとう", kind: 9734, tags: [] };
  const zap = { ...ev(9735, { pubkey: "e".repeat(64) }), tags: [["p", ME], ["e", NOTE], ["bolt11", "lnbc21u1p4dv80"], ["description", JSON.stringify(request)]] };
  const m = buildMessage(zap, ME, lookup, { zapVerified: false });
  assert.deepEqual(m, { type: "zap", title: "Zap が届いたかもしれません", body: "", url: `/thread/${NOTE}` });
});

test("e タグが 64 桁の hex でなければ、リンクは /alerts", () => {
  const m = buildMessage(ev(7, { content: "+", tags: [["e", "../../etc"], ["p", ME]] }), ME, { ...lookup, note: () => assert.fail("取りに行かない") });
  assert.equal(m.url, "/alerts");
  assert.equal(m.body, "");
  const reply = buildMessage({ ...ev(1, { content: "x", tags: [["e", NOTE], ["p", ME]] }), id: "bad" }, ME, lookup);
  assert.equal(reply.url, "/alerts");
  const zap = buildMessage({ ...ev(9735, { pubkey: "e".repeat(64) }), tags: [["p", ME], ["e", "x"], ["description", JSON.stringify({ kind: 9734, pubkey: MIKA, tags: [] })]] }, ME, lookup);
  assert.equal(zap.url, "/alerts");
});

test("いいねのまとめ", () => {
  assert.equal(buildReactionSummary("mika", 3, NOTE, lookup).title, "mikaさんほか 2 人がいいねしました");
  assert.equal(buildReactionSummary("mika", 1, undefined, lookup).title, "mikaさんがいいねしました");
  assert.equal(buildReactionSummary("mika", 1, undefined, lookup).url, "/alerts");
});
