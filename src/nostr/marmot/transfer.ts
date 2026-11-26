// Marmot のグループの写真・動画（MIP-04 の暗号化メディア v2）と、グループのアイコンの受け渡しの窓口。
// 暗号化・復号・形の確かめは marmot-ts が行い、ここでは Blossom サーバーとの通信だけをこのアプリの決まりで行う：
//   ・置く：lib/upload.ts の putEncryptedBlob（認可 kind 24242 はいまの署名方式。Mac アプリは本体から送る）
//   ・取る：転送を受けない・上限までだけ読む（fetchBlobUpTo。iPhone の fetch は返事の body を流さないので、
//     marmot-ts の createBlossomMediaTransport は使えない）
// marmot-ts の値は import しない（型だけ）
import type { GroupImageTransport, MediaBlobTransport } from "@internet-privacy/marmot-ts/client";

import { desktop } from "@/lib/desktop";
import { isMediaUrl } from "@/lib/mediaUrl";
import { usePrefs } from "@/lib/prefs";
import { fetchBlobUpTo, KNOWN_BLOSSOM_SERVERS, putEncryptedBlob } from "@/lib/upload";
import { stripTrailingSlashes } from "@/lib/urlParts";
import { myBlossomServers } from "../blossomList";
import { t } from "@/i18n";

/** 1 つのファイルの大きさの上限（DM の写真・動画と同じ） */
export const MAX_MARMOT_MEDIA_BYTES = 50 * 1024 * 1024;
/** グループの暗号化メディアの方針に入れるサーバーの数 */
const MAX_ENDPOINTS = 4;

/** グループの写真を置くサーバー：設定のサーバー → 自分の Blossom の一覧 → よく使われるサーバー */
export function marmotMediaEndpoints(): string[] {
  const first = usePrefs.getState().mediaServer;
  const out: string[] = [];
  for (const s of [first, ...myBlossomServers(), ...KNOWN_BLOSSOM_SERVERS]) {
    const url = stripTrailingSlashes(s ?? "");
    if (!isMediaUrl(`${url}/x`) || out.includes(url)) continue;
    out.push(url);
    if (out.length >= MAX_ENDPOINTS) break;
  }
  return out;
}

/** 暗号文を置く・取る（marmot-ts の prepareMediaMessage・downloadMediaAttachment に渡す） */
export function marmotBlobTransport(retryMime?: string): MediaBlobTransport {
  return {
    async upload({ baseUrl, data, maxBytes, signal }) {
      if (data.length > maxBytes) throw new Error(t("大きすぎて送れません"));
      if (signal.aborted) throw new Error(t("やめました"));
      // 認可（kind 24242）は、順に試すサーバーだけで使えるようにする（BUD-11 の server タグ）
      return putEncryptedBlob(stripTrailingSlashes(baseUrl), data, retryMime, marmotMediaEndpoints());
    },
    async fetch({ url, maxBytes, signal }) {
      if (!isMediaUrl(url)) throw new Error(t("ファイルの置き場所が正しくありません"));
      return fetchBlobUpTo(url, maxBytes, signal);
    },
  };
}

/** 上限までだけ読んだ返事の中身 */
async function bodyUpTo(res: Response, maxBytes: number): Promise<Uint8Array> {
  const all = new Uint8Array(await res.arrayBuffer());
  if (all.length > maxBytes) throw new Error(t("大きすぎます"));
  return all;
}

/**
 * グループのアイコンの受け渡し（marmot-ts の GroupImageProfile の transport）。
 * 置くときの認可は marmot-ts がアイコンごとの鍵で作る（自分の鍵では署名しない）
 */
export const marmotImageTransport: GroupImageTransport = async (req) => {
  if (!isMediaUrl(req.url)) throw new Error(t("ファイルの置き場所が正しくありません"));
  if (req.method === "PUT") {
    const bridge = desktop()?.blossomUpload;
    const auth = req.headers.Authorization ?? req.headers.authorization ?? "";
    if (bridge && req.body && auth.startsWith("Nostr ")) {
      // Mac アプリは本体から送る（画面から送ると、CORS を出さないサーバーに断られる）
      const res = await bridge({ base: req.url.replace(/\/upload$/, ""), auth: auth.slice(6), mime: req.headers["Content-Type"] ?? "application/octet-stream", hash: req.headers["X-SHA-256"] ?? "", bytes: req.body });
      return { status: res.status, body: new TextEncoder().encode(res.body.slice(0, req.maxDiagnosticBytes ?? 16_384)) };
    }
    const body = req.body ? (req.body.buffer.slice(req.body.byteOffset, req.body.byteOffset + req.body.byteLength) as ArrayBuffer) : undefined;
    const res = await fetch(req.url, { method: "PUT", headers: req.headers, body, signal: req.signal });
    return { status: res.status, body: await bodyUpTo(res, res.ok ? req.maxBytes : (req.maxDiagnosticBytes ?? 16_384)) };
  }
  const data = await fetchBlobUpTo(req.url, req.maxBytes, req.signal).catch((e: unknown) => {
    throw e instanceof Error ? e : new Error(String(e));
  });
  return { status: 200, body: data };
};

/** 中身だけを持つ Blob の代わり（iPhone の Blob はバイト列から作れないので、marmot-ts が読む size・type・arrayBuffer だけ持つ） */
export function blobLike(bytes: Uint8Array, type: string): Blob {
  return {
    size: bytes.length,
    type,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as Blob;
}
