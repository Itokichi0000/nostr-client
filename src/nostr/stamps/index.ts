// のろしスタンプ（Noroshi のオリジナル絵文字）。絵はアプリに同梱し（data.ts）、リアクションや投稿で使うときに
// 画像の置き場所（Blossom）へ上げて、その URL を NIP-30 のカスタム絵文字（:noroshi_iine: など）として送る。
// ほかのアプリでも絵で見えるようにするため。Blossom の URL はファイルの SHA-256 で決まるので、
// 同じ絵がすでにサーバーにあれば（ほかの Noroshi の人が上げていれば）上げ直さずにそのまま使う
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { uploadMedia } from "@/lib/upload";
import { STAMP_DATA } from "./data";

export type Stamp = { id: string; label: string; shortcode: string; uri: string; png: string };

export const STAMPS: Stamp[] = STAMP_DATA.map((s) => ({
  id: s.id,
  label: s.label,
  shortcode: `noroshi_${s.id}`,
  uri: `data:image/png;base64,${s.png}`,
  png: s.png,
}));

export function stampByShortcode(shortcode: string): Stamp | undefined {
  return STAMPS.find((s) => s.shortcode === shortcode);
}

const cacheKey = (server: string) => `noroshi.stampUrls.${server}`;

function readCache(server: string): Record<string, string> {
  try {
    return JSON.parse(kv.getItem(cacheKey(server)) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** スタンプの画像の URL。まだ置き場所になければ上げる（初めて使うときだけ、署名が 1 回要る） */
export async function ensureStampUrl(stamp: Stamp): Promise<string> {
  const server = usePrefs.getState().mediaServer.replace(/\/+$/, "");
  const cache = readCache(server);
  if (cache[stamp.shortcode]) return cache[stamp.shortcode];

  const hash = bytesToHex(sha256(base64ToBytes(stamp.png)));
  let url: string | undefined;
  try {
    const res = await fetch(`${server}/${hash}`, { method: "HEAD" });
    if (res.ok) url = `${server}/${hash}.png`;
  } catch {
    // 調べられなければ上げてみる
  }
  if (!url) url = (await uploadMedia({ uri: stamp.uri, mime: "image/png", base64: stamp.png }, server)).url;
  kv.setItem(cacheKey(server), JSON.stringify({ ...readCache(server), [stamp.shortcode]: url }));
  return url;
}
