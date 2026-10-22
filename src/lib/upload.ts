// 画像・動画のアップロード（Blossom、BUD-02）。写真を選ぶ部分（expo-image-picker）は、入っていない古いビルドでも
// 落ちないよう、使うときに読み込む。認可のイベント（kind 24242）の署名は NDK に任せ、ハッシュは @noble/hashes を使う
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { NDKEvent } from "@nostr-dev-kit/ndk";

import { ndk } from "@/nostr/ndk";
import { withSignerTimeout } from "@/nostr/signers";

export type PickedMedia = { uri: string; mime: string; base64?: string; width?: number; height?: number };
export type UploadedMedia = { url: string; sha256: string; mime: string; size: number; width?: number; height?: number };

type ImagePickerModule = typeof import("expo-image-picker");

function loadPicker(): ImagePickerModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-image-picker") as ImagePickerModule;
  } catch {
    return null;
  }
}

/** 写真ライブラリから画像・動画を選ぶ（最大 4 つ）。やめたときは空の配列 */
export async function pickMedia(): Promise<PickedMedia[]> {
  const picker = loadPicker();
  if (!picker) throw new Error("このビルドには写真の選択が入っていません。新しいビルドに更新してください");
  const res = await picker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    selectionLimit: 4,
    // 0.85 で JPEG に書き出し直す（位置情報などのメタデータも落ちる）
    quality: 0.85,
    base64: true,
    exif: false,
  });
  if (res.canceled) return [];
  return res.assets.map((a) => ({
    uri: a.uri,
    mime: a.mimeType ?? (a.type === "video" ? "video/mp4" : "image/jpeg"),
    base64: a.base64 ?? undefined,
    width: a.width || undefined,
    height: a.height || undefined,
  }));
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function readBytes(media: PickedMedia): Promise<Uint8Array> {
  if (media.base64) return base64ToBytes(media.base64);
  const res = await fetch(media.uri);
  return new Uint8Array(await res.arrayBuffer());
}

/** サーバーが受け取らなかった・つながらなかった（署名の失敗とは分けて、別のサーバーで試せるように） */
export class UploadServerError extends Error {}

/** Blossom サーバーへ 1 つ送る。返ってきた URL と、imeta タグに使う情報を返す */
export async function uploadMedia(media: PickedMedia, server: string): Promise<UploadedMedia> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const bytes = await readBytes(media);
  const hash = bytesToHex(sha256(bytes));
  const base = server.replace(/\/+$/, "");

  const auth = new NDKEvent(ndk, {
    kind: 24242,
    content: "Upload media",
    tags: [
      ["t", "upload"],
      ["x", hash],
      ["expiration", String(Math.floor(Date.now() / 1000) + 300)],
    ],
  });
  await withSignerTimeout(auth.sign());

  const put = fetch(`${base}/upload`, {
    method: "PUT",
    headers: {
      Authorization: `Nostr ${utf8ToBase64(JSON.stringify(auth.rawEvent()))}`,
      "Content-Type": media.mime,
      "X-SHA-256": hash,
    },
    body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  });
  const res = await put.catch((e: unknown) => {
    throw new UploadServerError(`${base} につながりませんでした（${e instanceof Error ? e.message : String(e)}）`);
  });
  if (!res.ok) {
    const reason = res.headers.get("x-reason");
    throw new UploadServerError(`アップロードできませんでした（${res.status}${reason ? `: ${reason}` : ""}）`);
  }
  const json = (await res.json()) as { url?: string; sha256?: string; type?: string; size?: number };
  // サーバーの返事の URL は、https で、このファイルのハッシュが入っているものだけ信じる
  // （差し替えられた URL を、署名した投稿に入れてしまわないように）。そうでなければ Blossom の決まりの形で組み立てる
  const returned = typeof json.url === "string" && /^https:\/\//.test(json.url) && json.url.includes(hash) ? json.url : null;
  const ext = media.mime.split("/")[1]?.replace("jpeg", "jpg");
  return {
    url: returned ?? `${base}/${hash}${ext ? `.${ext}` : ""}`,
    sha256: json.sha256 ?? hash,
    mime: json.type ?? media.mime,
    size: json.size ?? bytes.length,
    width: media.width,
    height: media.height,
  };
}

/** NIP-92 の imeta タグ（画像の大きさを先に知らせて、読み込み中に枠がずれないようにする） */
export function imetaTag(m: UploadedMedia): string[] {
  const tag = ["imeta", `url ${m.url}`, `m ${m.mime}`, `x ${m.sha256}`, `size ${m.size}`];
  if (m.width && m.height) tag.push(`dim ${m.width}x${m.height}`);
  return tag;
}
