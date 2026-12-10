// 翻訳サーバー（src/lib/translateApi.ts）：URL のそろえ方・頼みの組み立て・返事の読み方
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clipText,
  deeplEndpoint,
  deeplPlanOfKey,
  deeplRequest,
  endpointHost,
  isApiKeyShape,
  isServerBackend,
  libreRequest,
  normalizeLibreUrl,
  parseDeeplResponse,
  parseLibreResponse,
  TRANSLATE_MAX_CHARS,
} from "../../src/lib/translateApi";

test("LibreTranslate の URL：https にそろえ、末尾の / と /translate を外す", () => {
  assert.equal(normalizeLibreUrl("https://libre.example.com/"), "https://libre.example.com");
  assert.equal(normalizeLibreUrl("libre.example.com"), "https://libre.example.com");
  assert.equal(normalizeLibreUrl("https://Libre.Example.com:8443/api/translate/"), "https://libre.example.com:8443/api");
  assert.equal(normalizeLibreUrl("  https://libre.example.com/translate  "), "https://libre.example.com");
});

test("LibreTranslate の URL：http・名前とパスワード・クエリ・空白は断る", () => {
  assert.equal(normalizeLibreUrl("http://libre.example.com"), null);
  assert.equal(normalizeLibreUrl("https://user:pass@libre.example.com"), null);
  assert.equal(normalizeLibreUrl("https://libre.example.com/?api_key=x"), null);
  assert.equal(normalizeLibreUrl("https://libre.example.com/#a"), null);
  assert.equal(normalizeLibreUrl("https://libre example.com"), null);
  assert.equal(normalizeLibreUrl("javascript:alert(1)"), null);
  assert.equal(normalizeLibreUrl("ftp://libre.example.com"), null);
  assert.equal(normalizeLibreUrl(""), null);
  assert.equal(normalizeLibreUrl(`https://a.com/${"x".repeat(600)}`), null);
});

test("LibreTranslate の URL：このパソコンの http は、開発の設定のときだけ", () => {
  assert.equal(normalizeLibreUrl("http://localhost:5000"), null);
  assert.equal(normalizeLibreUrl("http://localhost:5000", true), "http://localhost:5000");
  assert.equal(normalizeLibreUrl("http://127.0.0.1:5000/", true), "http://127.0.0.1:5000");
  assert.equal(normalizeLibreUrl("http://192.168.1.2:5000", true), null);
  assert.equal(normalizeLibreUrl("http://localhost.evil.com", true), null);
});

test("末尾に / を長く並べた URL でも止まらない", () => {
  const started = Date.now();
  normalizeLibreUrl(`https://a.com${"/".repeat(400)}`);
  assert.ok(Date.now() - started < 200);
});

test("ホスト名", () => {
  assert.equal(endpointHost("https://libre.example.com:8443/api"), "libre.example.com:8443");
  assert.equal(endpointHost(deeplEndpoint("free")), "api-free.deepl.com");
  assert.equal(endpointHost(deeplEndpoint("pro")), "api.deepl.com");
  assert.equal(endpointHost("not a url"), "");
});

test("LibreTranslate への頼み：JSON の q・source・target・format と、任意の api_key", () => {
  const r = libreRequest("https://libre.example.com", "Hello", "ja", "en", "k123");
  assert.equal(r.url, "https://libre.example.com/translate");
  assert.equal(r.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(r.body), { q: "Hello", source: "en", target: "ja", format: "text", api_key: "k123" });
  const auto = JSON.parse(libreRequest("https://libre.example.com", "Hi", "en").body);
  assert.equal(auto.source, "auto");
  assert.equal("api_key" in auto, false);
  // おかしな元の言葉は auto にする
  assert.equal(JSON.parse(libreRequest("https://x.com", "Hi", "en", "e\"n").body).source, "auto");
});

test("送る文は上限で切る（サロゲートの途中で切らない）", () => {
  assert.equal(clipText("abc"), "abc");
  const long = "a".repeat(TRANSLATE_MAX_CHARS - 1) + "😀" + "b";
  const clipped = clipText(long);
  assert.equal(clipped.length, TRANSLATE_MAX_CHARS - 1);
  assert.equal(JSON.parse(libreRequest("https://x.com", "x".repeat(10_000), "ja").body).q.length, TRANSLATE_MAX_CHARS);
});

test("LibreTranslate の返事：訳と、見分けた言葉", () => {
  assert.deepEqual(parseLibreResponse(200, JSON.stringify({ translatedText: "こんにちは", detectedLanguage: { confidence: 90, language: "en" } })), {
    ok: true,
    text: "こんにちは",
    from: "en",
  });
  assert.deepEqual(parseLibreResponse(200, JSON.stringify({ translatedText: "こんにちは" })), { ok: true, text: "こんにちは", from: undefined });
});

test("LibreTranslate の返事：形が違う・切れた・失敗の返事", () => {
  assert.deepEqual(parseLibreResponse(200, "not json"), { ok: false, failure: "parse" });
  assert.deepEqual(parseLibreResponse(200, JSON.stringify({ translatedText: 5 })), { ok: false, failure: "parse" });
  assert.deepEqual(parseLibreResponse(200, JSON.stringify({ translatedText: "" })), { ok: false, failure: "parse" });
  assert.deepEqual(parseLibreResponse(200, JSON.stringify([{ translatedText: "a" }])), { ok: false, failure: "parse" });
  assert.deepEqual(parseLibreResponse(200, JSON.stringify({ translatedText: "x".repeat(20_001) })), { ok: false, failure: "parse" });
  assert.deepEqual(parseLibreResponse(200, JSON.stringify({ translatedText: "a" }), true), { ok: false, failure: "parse" });
  assert.deepEqual(parseLibreResponse(403, JSON.stringify({ error: "Invalid API key" })), { ok: false, failure: "auth", status: 403 });
  assert.deepEqual(parseLibreResponse(429, ""), { ok: false, failure: "rate", status: 429 });
  assert.deepEqual(parseLibreResponse(400, ""), { ok: false, failure: "unsupported", status: 400 });
  assert.deepEqual(parseLibreResponse(500, ""), { ok: false, failure: "server", status: 500 });
  // 456 は DeepL だけの意味
  assert.deepEqual(parseLibreResponse(456, ""), { ok: false, failure: "server", status: 456 });
  // 見分けた言葉がおかしければ捨てる
  const odd = parseLibreResponse(200, JSON.stringify({ translatedText: "a", detectedLanguage: { language: "<script>" } }));
  assert.equal(odd.ok && odd.from, undefined);
});

test("DeepL への頼み：Free・Pro の場所、DeepL-Auth-Key、言葉の名前", () => {
  const r = deeplRequest("free", " abc:fx ", "Bonjour", "ja", "fr");
  assert.equal(r.url, "https://api-free.deepl.com/v2/translate");
  assert.equal(r.headers.Authorization, "DeepL-Auth-Key abc:fx");
  assert.deepEqual(JSON.parse(r.body), { text: ["Bonjour"], target_lang: "JA", source_lang: "FR" });
  const pro = deeplRequest("pro", "abc", "こんにちは", "en");
  assert.equal(pro.url, "https://api.deepl.com/v2/translate");
  assert.deepEqual(JSON.parse(pro.body), { text: ["こんにちは"], target_lang: "EN-US" });
});

test("DeepL のプランはキーの末尾（:fx）から決める", () => {
  assert.equal(deeplPlanOfKey("1234-abcd:fx"), "free");
  assert.equal(deeplPlanOfKey("1234-abcd"), "pro");
});

test("DeepL の返事：訳と見分けた言葉・失敗の種類", () => {
  assert.deepEqual(parseDeeplResponse(200, JSON.stringify({ translations: [{ detected_source_language: "EN", text: "おはよう" }] })), {
    ok: true,
    text: "おはよう",
    from: "en",
  });
  assert.deepEqual(parseDeeplResponse(200, JSON.stringify({ translations: [] })), { ok: false, failure: "parse" });
  assert.deepEqual(parseDeeplResponse(200, JSON.stringify({ translations: [null] })), { ok: false, failure: "parse" });
  assert.deepEqual(parseDeeplResponse(200, JSON.stringify({ text: "a" })), { ok: false, failure: "parse" });
  assert.deepEqual(parseDeeplResponse(456, ""), { ok: false, failure: "quota", status: 456 });
  assert.deepEqual(parseDeeplResponse(403, ""), { ok: false, failure: "auth", status: 403 });
});

test("API キーの形・サーバーへ送るしかた", () => {
  assert.equal(isApiKeyShape("abc-123:fx"), true);
  assert.equal(isApiKeyShape(""), false);
  assert.equal(isApiKeyShape("has space"), false);
  assert.equal(isApiKeyShape("日本語"), false);
  assert.equal(isApiKeyShape("x".repeat(201)), false);
  assert.equal(isServerBackend("libre"), true);
  assert.equal(isServerBackend("deepl"), true);
  assert.equal(isServerBackend("device"), false);
  assert.equal(isServerBackend("external"), false);
});
