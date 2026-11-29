// 転送の確かめ（src/lib/redirectCheck.ts）：返事の URL が頼んだ URL と同じ場所か・ホスト名の punycode
import assert from "node:assert/strict";
import { test } from "node:test";

import { asciiHost, sameTarget } from "../../src/lib/redirectCheck";

test("punycode：RFC 3492 の例と同じになる", () => {
  assert.equal(asciiHost("bücher.de"), "xn--bcher-kva.de");
  assert.equal(asciiHost("münchen.de"), "xn--mnchen-3ya.de");
  assert.equal(asciiHost("日本.jp"), "xn--wgv71a.jp");
  assert.equal(asciiHost("例え.テスト"), "xn--r8jz45g.xn--zckzah");
  assert.equal(asciiHost("ＥＸＡＭＰＬＥ。com"), "example.com");
  assert.equal(asciiHost("example.com"), "example.com");
});

test("同じ場所：末尾の / ・%xx・既定のポートの違いは同じ", () => {
  assert.equal(sameTarget("https://a.com/x/", "https://a.com/x"), true);
  assert.equal(sameTarget("https://a.com/%7Ex", "https://a.com/~x"), true);
  assert.equal(sameTarget("https://a.com:443/x", "https://a.com/x"), true);
  assert.equal(sameTarget("https://a.com/x?q=%E6%97%A5", "https://a.com/x?q=日"), true);
  assert.equal(sameTarget("https://日本.jp/.well-known/lnurlp/a", "https://xn--wgv71a.jp/.well-known/lnurlp/a"), true);
});

test("別の場所：ホスト名・ポート・パス・クエリ・プロトコルが違えば違う", () => {
  assert.equal(sameTarget("https://a.com/x", "https://b.com/x"), false);
  assert.equal(sameTarget("https://a.com/x", "https://a.com:8443/x"), false);
  assert.equal(sameTarget("https://a.com/x", "https://a.com/y"), false);
  assert.equal(sameTarget("https://a.com/x?a=1", "https://a.com/x?a=2"), false);
  assert.equal(sameTarget("https://a.com/x", "https://a.com/x?a=1"), false);
  assert.equal(sameTarget("https://a.com/x", "http://a.com/x"), false);
  // 日本語のドメインでも、ホスト名を比べる（前は比べていなかった）
  assert.equal(sameTarget("https://日本.jp/x", "https://xn--evil.jp/x"), false);
  assert.equal(sameTarget("https://日本.jp/x", "https://例え.jp/x"), false);
  assert.equal(sameTarget("https://a.com/x", "not a url"), false);
});
