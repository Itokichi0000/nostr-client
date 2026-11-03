// 署名アプリ（bunker://）が返した署名を確かめる（bunker.js の signChecked）。
// NDK は署名者の公開鍵をイベントに書くので、署名アプリが別の鍵で署名しても ev.pubkey は公式アカウントのまま
import assert from "node:assert/strict";
import { after, test } from "node:test";
import NDK, { NDKEvent } from "@nostr-dev-kit/ndk";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";

import { signChecked } from "../src/bunker.js";

// NDK はタイマーを持ち続けるので、テストが終わったらプロセスを閉じる
after(() => setTimeout(() => process.exit(), 200));

const officialSk = generateSecretKey();
const official = getPublicKey(officialSk);
const otherSk = generateSecretKey();
const ndk = new NDK();

/** 署名アプリのまね。user() は公式アカウントと答え、signWith の鍵で署名する */
const fakeSigner = (signWith, pubkey = official) => ({
  user: async () => ({ pubkey }),
  sign: async (ev) => finalizeEvent({ kind: ev.kind, created_at: ev.created_at, tags: ev.tags, content: ev.content }, signWith).sig,
});

const award = () => new NDKEvent(ndk, { kind: 8, content: "", tags: [["a", `30009:${official}:noroshi-radio-taiso-10`], ["p", "b".repeat(64)]] });

test("公式アカウントの鍵で署名されたものだけを通す", async () => {
  const raw = await signChecked(award(), fakeSigner(officialSk), official);
  assert.equal(raw.pubkey, official);
  assert.match(raw.sig, /^[0-9a-f]{128}$/);
});

test("署名アプリが別の鍵で署名したら止める（ev.pubkey は公式アカウントのままでも）", async () => {
  const ev = award();
  await assert.rejects(signChecked(ev, fakeSigner(otherSk), official), /公式アカウントの鍵で署名しませんでした/);
  // NDK は公式アカウントの公開鍵を書いている（だから ev.pubkey を見ても確かめにならない）
  assert.equal(ev.pubkey, official);
});

test("署名アプリが別の人だと名乗ったら止める", async () => {
  await assert.rejects(signChecked(award(), fakeSigner(otherSk, getPublicKey(otherSk)), official), /公式アカウントの鍵で署名しませんでした/);
});

test("署名アプリが壊れた署名を返したら止める", async () => {
  const broken = { user: async () => ({ pubkey: official }), sign: async () => "0".repeat(128) };
  await assert.rejects(signChecked(award(), broken, official), /公式アカウントの鍵で署名しませんでした/);
});
