// のろしスタンプ（Noroshi のオリジナル絵文字）。絵はアプリに同梱し（data.ts）、リアクションや投稿で使うときに
// 画像の置き場所（Blossom）へ上げて、その URL を NIP-30 のカスタム絵文字（:noroshi_iine: など）として送る。
// ほかのアプリでも絵で見えるようにするため。Blossom の URL はファイルの SHA-256 で決まるので、
// 同じ絵がすでにサーバーにあれば（ほかの Noroshi の人が上げていれば）上げ直さずにそのまま使う
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { NDKSigner } from "@nostr-dev-kit/ndk";

import { COMEDY_STAMP_IDS } from "@/lib/comedy";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { UploadServerError, uploadMedia } from "@/lib/upload";
import { stripTrailingSlashes } from "@/lib/urlParts";
import { STAMP_DATA } from "./data";
import { t } from "@/i18n";

/** group が moji のものは文字スタンプ（Misskey の文字絵文字の形）。ほかは、けむりのキャラクターののろしスタンプ */
export type Stamp = { id: string; label: string; shortcode: string; uri: string; png: string; group?: "moji" };

export const STAMPS: Stamp[] = STAMP_DATA.map((s) => ({
  id: s.id,
  label: s.label,
  shortcode: `noroshi_${s.id}`,
  uri: `data:image/png;base64,${s.png}`,
  png: s.png,
  group: s.group,
}));

/** けむりのキャラクターのスタンプ */
export const CHARACTER_STAMPS = STAMPS.filter((s) => !s.group);
/** 文字スタンプ */
export const MOJI_STAMPS = STAMPS.filter((s) => s.group === "moji");

/** 読み上げ・ピッカーで使う名前（「文字スタンプ えらい」「のろしスタンプ いいね」「お笑いスタンプ 座布団一枚」）。label は送る中身なので日本語のまま持ち、ここで訳す */
export const stampName = (s: Stamp) =>
  `${s.group === "moji" ? t("文字スタンプ") : COMEDY_STAMP_IDS.includes(s.id) ? t("お笑いスタンプ") : t("のろしスタンプ")} ${t(s.label)}`;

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

/**
 * ほかの Noroshi の人が上げたスタンプが見つかるかもしれない、よく使われる Blossom サーバー。
 * Blossom の URL は中身の SHA-256 で決まるので、どこかにあればそれを使い、自分で上げずに済む
 */
const KNOWN_SERVERS = ["https://blossom.band", "https://blossom.primal.net", "https://cdn.satellite.earth"];

async function exists(server: string, hash: string): Promise<string | undefined> {
  // 遅いサーバーに引きずられないよう、1 つあたり 4 秒で打ち切る
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 4000);
  try {
    const res = await fetch(`${server}/${hash}`, { method: "HEAD", signal: abort.signal });
    return res.ok ? `${server}/${hash}.png` : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** いくつかのサーバーに同時に聞き、最初に見つかったところを返す（どこにもなければ undefined） */
function firstFound(servers: string[], hash: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    let left = servers.length;
    for (const s of servers)
      exists(s, hash).then((url) => {
        left -= 1;
        if (url) resolve(url);
        else if (left === 0) resolve(undefined);
      });
  });
}

/**
 * スタンプの画像の URL。まだどこにもなければ上げる（初めて使うときだけ、署名が 1 回要る）。
 * signer：上げるときの認可に署名するアカウント（ほかのアカウントで投稿するときは、そのアカウント。既定は使用中のアカウント）
 */
export async function ensureStampUrl(stamp: Stamp, signer?: NDKSigner): Promise<string> {
  const server = stripTrailingSlashes(usePrefs.getState().mediaServer);
  const cache = readCache(server);
  if (cache[stamp.shortcode]) return cache[stamp.shortcode];

  const remember = (url: string) => {
    kv.setItem(cacheKey(server), JSON.stringify({ ...readCache(server), [stamp.shortcode]: url }));
    return url;
  };

  const hash = bytesToHex(sha256(base64ToBytes(stamp.png)));
  const servers = [server, ...KNOWN_SERVERS.filter((s) => s !== server)];
  const found = await firstFound(servers, hash);
  if (found) return remember(found);

  // 自分のサーバー、だめならほかのサーバーへ上げる
  let lastError: unknown;
  for (const s of servers) {
    try {
      return remember((await uploadMedia({ uri: stamp.uri, mime: "image/png", base64: stamp.png }, s, undefined, signer)).url);
    } catch (e) {
      lastError = e;
      // 署名できなかった（やめた・署名アプリが返事をしない）ときは、ほかのサーバーでも同じなのでやめる
      if (!(e instanceof UploadServerError)) break;
    }
  }
  throw new Error(
    t("スタンプの画像を置けませんでした（{reason}）。ふつうの絵文字なら送れます", { reason: lastError instanceof Error ? lastError.message : String(lastError) }),
  );
}
