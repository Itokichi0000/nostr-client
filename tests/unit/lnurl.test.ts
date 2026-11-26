// LNURL の確かめ（src/lib/lnurl.ts）：lud06 を URL に戻す・送れる額の範囲・請求書の description_hash
import assert from "node:assert/strict";
import { test } from "node:test";

import { sha256 } from "@noble/hashes/sha2.js";
import { bech32 } from "@scure/base";

import { decodeLud06, invoiceDescribes, sendableProblem } from "../../src/lib/lnurl";

const lud06Of = (url: string) => bech32.encode("lnurl", bech32.toWords(new TextEncoder().encode(url)), 2000);

/** 試しの請求書（署名は 0。デコーダは署名を確かめない）。tag は h（description_hash）か d（description） */
function invoice(tag: "h" | "d", data: Uint8Array): string {
  const words: number[] = [];
  // 時刻（35 ビット）
  let ts = 1_700_000_000;
  const tsWords: number[] = [];
  for (let i = 0; i < 7; i++) {
    tsWords.unshift(ts & 31);
    ts = Math.floor(ts / 32);
  }
  words.push(...tsWords);
  const field = (code: number, w: number[]) => words.push(code, w.length >> 5, w.length & 31, ...w);
  field(1, bech32.toWords(new Uint8Array(32).fill(7))); // payment_hash
  field(tag === "h" ? 23 : 13, bech32.toWords(data));
  words.push(...new Array(104).fill(0)); // 署名 + recovery
  return bech32.encode("lnbc10u", words, 4000);
}

test("lud06：bech32 を URL に戻す。大文字・lightning: も読む", () => {
  const url = "https://example.com/lnurlp/alice";
  const enc = lud06Of(url);
  assert.equal(decodeLud06(enc), url);
  assert.equal(decodeLud06(enc.toUpperCase()), url);
  assert.equal(decodeLud06("lightning:" + enc), url);
  assert.equal(decodeLud06(lud06Of("https://日本.jp/x")), "https://日本.jp/x");
});

test("lud06：チェックサムの合わないもの・別の頭・混ざった大文字は読まない", () => {
  const enc = lud06Of("https://example.com/lnurlp/alice");
  const broken = enc.slice(0, -1) + (enc.endsWith("q") ? "p" : "q");
  assert.equal(decodeLud06(broken), null);
  assert.equal(decodeLud06(enc.slice(0, 10) + enc.slice(10).toUpperCase()), null);
  assert.equal(decodeLud06(bech32.encode("lnbc", bech32.toWords(new TextEncoder().encode("https://x.com")), 2000)), null);
  assert.equal(decodeLud06(""), null);
  assert.equal(decodeLud06(undefined), null);
  assert.equal(decodeLud06("alice@example.com"), null);
});

test("送れる額：minSendable〜maxSendable の外は断る。書いていなければ見ない", () => {
  const spec = { minSendable: 1000, maxSendable: 1_000_000 };
  assert.equal(sendableProblem(spec, 999), "low");
  assert.equal(sendableProblem(spec, 1000), null);
  assert.equal(sendableProblem(spec, 1_000_000), null);
  assert.equal(sendableProblem(spec, 1_000_001), "high");
  assert.equal(sendableProblem({ minSendable: "1000", maxSendable: "5000" }, 6000), "high");
  assert.equal(sendableProblem({}, 1), null);
  assert.equal(sendableProblem(null, 1), null);
  assert.equal(sendableProblem({ minSendable: "abc", maxSendable: -1 }, 5), null);
});

test("請求書の description_hash：Zap リクエストの文字列の SHA-256 と同じときだけ", () => {
  const zapRequest = JSON.stringify({ kind: 9734, content: "hi", tags: [["p", "a".repeat(64)]] });
  const good = invoice("h", sha256(new TextEncoder().encode(zapRequest)));
  assert.equal(invoiceDescribes(good, zapRequest), true);
  assert.equal(invoiceDescribes("lightning:" + good.toUpperCase(), zapRequest), true);
  assert.equal(invoiceDescribes(good, zapRequest + " "), false);
  const other = invoice("h", sha256(new TextEncoder().encode("something else")));
  assert.equal(invoiceDescribes(other, zapRequest), false);
});

test("請求書の description：hash がなければ説明の文字列そのものと比べる。読めない請求書は false", () => {
  const desc = "short";
  assert.equal(invoiceDescribes(invoice("d", new TextEncoder().encode(desc)), desc), true);
  assert.equal(invoiceDescribes(invoice("d", new TextEncoder().encode("other")), desc), false);
  assert.equal(invoiceDescribes("lnbc1notaninvoice", desc), false);
  assert.equal(invoiceDescribes("", desc), false);
});
