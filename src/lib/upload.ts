// 画像・動画のアップロード（Blossom、BUD-02）。写真を選ぶ部分（expo-image-picker）は、入っていない古いビルドでも
// 落ちないよう、使うときに読み込む。認可のイベント（kind 24242）の署名は NDK に任せ、ハッシュは @noble/hashes を使う
import { gcm } from "@noble/ciphers/aes.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { NDKEvent } from "@nostr-dev-kit/ndk";
import { Platform } from "react-native";

import { ndk } from "@/nostr/ndk";
import { withSignerTimeout } from "@/nostr/signers";

export type PickedMedia = { uri: string; mime: string; base64?: string; width?: number; height?: number };
export type UploadedMedia = { url: string; sha256: string; mime: string; size: number; width?: number; height?: number; alt?: string };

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

/** 長い辺をこれより大きくしない（Web 版。写真をそのまま送ると数 MB になり、見る人も重い） */
const MAX_EDGE = 2048;

/**
 * Web 版（ブラウザ・Mac アプリ）の写真を、送る前に描き直す。大きすぎる写真を縮め、撮った場所（GPS）などの
 * 写真の中の情報（EXIF）を落とす（iPhone 版は写真を選ぶ部品が書き出し直すので要らない）。
 * GIF（動く）と、小さな PNG（透明な絵）はそのまま
 */
async function shrinkOnWeb(media: PickedMedia): Promise<{ bytes: Uint8Array; mime: string; width: number; height: number } | null> {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof createImageBitmap === "undefined") return null;
  if (!/^image\/(jpeg|jpg|png|webp|heic|heif|avif)$/.test(media.mime)) return null;
  const raw = await readBytes(media);
  const blob = new Blob([raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer], { type: media.mime });
  const bmp = await createImageBitmap(blob).catch(() => null);
  if (!bmp) return null;
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
  const png = media.mime === "image/png";
  if (png && scale === 1 && raw.length < 1_500_000) return null;
  const width = Math.max(1, Math.round(bmp.width * scale));
  const height = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(bmp, 0, 0, width, height);
  bmp.close?.();
  const mime = png ? "image/png" : "image/jpeg";
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.86));
  if (!out) return null;
  return { bytes: new Uint8Array(await out.arrayBuffer()), mime, width, height };
}

/** Blossom サーバーへ 1 つ送る。返ってきた URL と、imeta タグに使う情報を返す */
export async function uploadMedia(media: PickedMedia, server: string): Promise<UploadedMedia> {
  const small = await shrinkOnWeb(media).catch(() => null);
  if (small) return uploadBytes(small.bytes, small.mime, server, small);
  return uploadBytes(await readBytes(media), media.mime, server, media);
}

/**
 * DM の画像（NIP-17 の kind 15）：AES-GCM で暗号化してから Blossom サーバーへ送る。
 * サーバーには暗号文しか置かれず、鍵は DM の中（暗号化された封筒）でだけ相手に渡る。暗号化は @noble/ciphers に任せる
 */
export async function uploadEncrypted(media: PickedMedia, server: string) {
  const small = await shrinkOnWeb(media).catch(() => null);
  if (small) media = { ...media, mime: small.mime, width: small.width, height: small.height };
  const plain = small?.bytes ?? (await readBytes(media));
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = gcm(key, nonce).encrypt(plain);
  const up = await uploadBytes(cipher, "application/octet-stream", server, {});
  return {
    url: up.url,
    mime: media.mime,
    key: bytesToHex(key),
    nonce: bytesToHex(nonce),
    hash: up.sha256,
    size: cipher.length,
    dim: media.width && media.height ? `${media.width}x${media.height}` : undefined,
  };
}

/** 暗号化した DM の画像を取ってきて復号する。ハッシュが合わないもの（差し替えられたもの）は読まない */
/** 暗号化した画像として読む大きさの上限（DM・親しい友達のけむりの画像。自動で読むので大きすぎるものは断る） */
const MAX_ENCRYPTED_BYTES = 25 * 1024 * 1024;

export async function fetchDecrypted(file: { url: string; key: string; nonce: string; hash?: string }): Promise<Uint8Array> {
  // 他人が書いた URL なので、転送（redirect）は受けない（家の中の機械へ回されないように）
  const res = await fetch(file.url, { redirect: "error" });
  if (!res.ok) throw new Error(`画像を読めませんでした（${res.status}）`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_ENCRYPTED_BYTES) throw new Error("画像が大きすぎます");
  const cipher = new Uint8Array(await res.arrayBuffer());
  if (cipher.length > MAX_ENCRYPTED_BYTES) throw new Error("画像が大きすぎます");
  if (file.hash && bytesToHex(sha256(cipher)) !== file.hash.toLowerCase()) throw new Error("画像が差し替えられています");
  return gcm(hexToBytes(file.key), hexToBytes(file.nonce)).decrypt(cipher);
}

/** バイト列を画像として出せる形（data: の URI）にする */
export function bytesToDataUri(bytes: Uint8Array, mime: string): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

async function uploadBytes(
  bytes: Uint8Array,
  mime: string,
  server: string,
  dims: { width?: number; height?: number },
): Promise<UploadedMedia> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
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
      "Content-Type": mime,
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
  const ext = mime === "application/octet-stream" ? "" : mime.split("/")[1]?.replace("jpeg", "jpg");
  return {
    url: returned ?? `${base}/${hash}${ext ? `.${ext}` : ""}`,
    sha256: json.sha256 ?? hash,
    mime: json.type ?? mime,
    size: json.size ?? bytes.length,
    width: dims.width,
    height: dims.height,
  };
}

/** NIP-92 の imeta タグ（画像の大きさを先に知らせて、読み込み中に枠がずれないようにする） */
export function imetaTag(m: UploadedMedia): string[] {
  const tag = ["imeta", `url ${m.url}`, `m ${m.mime}`, `x ${m.sha256}`, `size ${m.size}`];
  if (m.width && m.height) tag.push(`dim ${m.width}x${m.height}`);
  if (m.alt?.trim()) tag.push(`alt ${m.alt.trim().replace(/\s+/g, " ")}`);
  return tag;
}
