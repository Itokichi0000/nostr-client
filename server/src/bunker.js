// 公式アカウントの署名は、リモート署名（NIP-46、bunker://）に頼む。サーバーに公式アカウントの秘密鍵（nsec）は置かない。
// サーバーが持つのは、署名アプリとやりとりするためだけの鍵（data/taiso-client.key）。この鍵では何にも署名できず、
// 署名アプリの側で、この鍵からの頼みを許したものだけが通る
import fs from "node:fs";
import path from "node:path";

import { NDKNip46Signer, NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";

import { genuine } from "./verify.js";

/** 署名アプリとやりとりする鍵（初めて使うときに作り、data に置く。人に渡さない） */
export function clientSigner(dataDir) {
  const file = path.join(dataDir, "taiso-client.key");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  try {
    const hex = fs.readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{64}$/.test(hex)) {
      // 前の版で作った鍵・手で置いた鍵も、持ち主だけが読めるようにする（この鍵で署名アプリに頼みごとができる）
      try {
        fs.chmodSync(file, 0o600);
      } catch {
        // 変えられない場所（Windows など）でも動かす
      }
      return new NDKPrivateKeySigner(hex);
    }
  } catch {
    // ないときは作る
  }
  const signer = NDKPrivateKeySigner.generate();
  fs.writeFileSync(file, signer.privateKey, { mode: 0o600 });
  return signer;
}

/**
 * 署名アプリに署名してもらい、その署名が本当に pubkey（公式アカウント）のものかを確かめる。
 * NDK は署名者の公開鍵をイベントに書き、署名アプリが返した sig をそのまま付けるので、別の鍵で署名されても
 * ev.pubkey は公式アカウントのまま（ev.pubkey を見ても確かめにならない）。id と sig を中身から確かめ直す
 * @returns {Promise<object>} 署名済みの生のイベント
 */
export async function signChecked(ev, signer, pubkey) {
  await ev.sign(signer);
  const raw = ev.rawEvent();
  if (raw.pubkey !== pubkey || !genuine(raw)) throw new Error("署名アプリが公式アカウントの鍵で署名しませんでした。TAISO_BUNKER を確かめてください");
  return raw;
}

/**
 * bunker:// で署名アプリにつなぐ。初めてのときは、署名アプリに許可を求める知らせが出る
 * @param {import("@nostr-dev-kit/ndk").default} ndk
 * @param {string} url bunker://…
 * @param {string} dataDir
 * @param {(m: string) => void} log
 */
export async function connectBunker(ndk, url, dataDir, log = console.log) {
  if (!/^bunker:\/\//.test(url)) throw new Error("TAISO_BUNKER には bunker:// から始まる接続の文字列を書いてください");
  const signer = NDKNip46Signer.bunker(ndk, url, clientSigner(dataDir));
  signer.on("authUrl", (u) => log(`[taiso] 署名アプリで、このサーバーからの署名を許可してください：${u}`));
  const ready = signer.blockUntilReady();
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("署名アプリが 2 分のあいだ返事をしませんでした")), 120_000));
  await Promise.race([ready, timeout]);
  return signer;
}
