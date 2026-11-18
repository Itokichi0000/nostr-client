// 署名（src/lib/signatureText.ts）：保存した値の確かめ・imeta・本文への足し方
import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanSignature, signatureImeta, withSignature } from "../../src/lib/signatureText";

const sig = { url: "https://blossom.example/abc.png", sha256: "a".repeat(64), size: 1234, width: 600, height: 240 };

test("保存した値：形のおかしいものは捨て、知らない項目は落とす", () => {
  assert.deepEqual(cleanSignature({ ...sig, extra: 1 }), sig);
  assert.equal(cleanSignature(null), null);
  assert.equal(cleanSignature({ url: "javascript:alert(1)" }), null);
  assert.equal(cleanSignature({ url: "https://a.example/x y.png" }), null);
  assert.equal(cleanSignature({ url: "https://a.example/\nx.png" }), null);
  assert.deepEqual(cleanSignature({ url: sig.url, sha256: "zz", size: -1, width: 10 }), { url: sig.url });
});

test("imeta：わかっている項目だけを NIP-92 の形で書く", () => {
  assert.deepEqual(signatureImeta(sig, " 署名 "), ["imeta", `url ${sig.url}`, "m image/png", `x ${sig.sha256}`, "size 1234", "dim 600x240", "alt 署名"]);
  assert.deepEqual(signatureImeta({ url: sig.url }, ""), ["imeta", `url ${sig.url}`, "m image/png"]);
});

test("本文の最後に URL を足す。2 回付けない・連投に分けられる長さには付けない", () => {
  const out = withSignature({ text: "こんにちは  ", tags: [["t", "x"]] }, sig, "署名");
  assert.equal(out.text, `こんにちは\n${sig.url}`);
  assert.equal(out.tags.length, 2);
  assert.equal(out.tags[1][0], "imeta");
  assert.equal(withSignature(out, sig, "署名"), out);
  const empty = withSignature({ text: "", tags: [] }, sig, "署名");
  assert.equal(empty.text, sig.url);
  const long = { text: "あ".repeat(301), tags: [] };
  assert.equal(withSignature(long, sig, "署名"), long);
});
