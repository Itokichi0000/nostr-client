// 画像・動画のアップロード（Blossom、BUD-02）。写真を選ぶ部分（expo-image-picker）は、入っていない古いビルドでも
// 落ちないよう、使うときに読み込む。認可のイベント（kind 24242）の署名は NDK に任せ、ハッシュは @noble/hashes を使う
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { NDKEvent } from "@nostr-dev-kit/ndk";
import { Platform } from "react-native";

import { decryptFile, encryptFile } from "@/lib/fileCrypto";
import { ndk } from "@/nostr/ndk";
import { withSignerTimeout } from "@/nostr/signers";

export type PickedMedia = {
  uri: string;
  mime: string;
  base64?: string;
  width?: number;
  height?: number;
  /** ファイルの大きさ（わかるときだけ） */
  size?: number;
  /** Web 版で選んだファイルそのもの（base64 にせずに読む） */
  file?: Blob;
};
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

/**
 * 写真ライブラリから画像・動画を選ぶ（最大 4 つ）。やめたときは空の配列。
 * base64：画像の中身を一緒にもらう（DM は大きな動画を 2 重に持たないよう false にして、ファイルから読む）
 */
export async function pickMedia({ base64 = true }: { base64?: boolean } = {}): Promise<PickedMedia[]> {
  const picker = loadPicker();
  if (!picker) throw new Error("このビルドには写真の選択が入っていません。新しいビルドに更新してください");
  const res = await picker
    .launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsMultipleSelection: true,
      selectionLimit: 4,
      orderedSelection: true,
      // 0.85 で JPEG に書き出し直す（位置情報などのメタデータも落ちる）
      quality: 0.85,
      base64,
      exif: false,
      // iCloud にだけある写真・動画（「iPhone のストレージを最適化」）も取りに行く。前は取りに行かず、選ぶと失敗していた
      shouldDownloadFromNetwork: true,
      // HEIC などは、ほかのアプリ・ブラウザでも見られる形（JPEG）でもらう
      preferredAssetRepresentationMode: picker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      // 動画は 720p の H.264 に書き出し直す（そのままだと 1 分で 100MB を超え、送るのも読むのも重い）
      videoExportPreset: picker.VideoExportPreset.H264_1280x720,
    })
    .catch((e: unknown) => {
      throw new Error(`写真を読み込めませんでした（${e instanceof Error ? e.message : String(e)}）`);
    });
  if (res.canceled) return [];
  return res.assets.map((a) => ({
    uri: a.uri,
    mime: a.mimeType ?? (a.type === "video" ? "video/mp4" : "image/jpeg"),
    base64: a.base64 ?? undefined,
    width: a.width || undefined,
    height: a.height || undefined,
    size: a.fileSize || undefined,
    file: a.file ?? undefined,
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

type FileSystemModule = typeof import("expo-file-system");

function loadFileSystem(): FileSystemModule | null {
  if (Platform.OS === "web") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-file-system") as FileSystemModule;
  } catch {
    return null;
  }
}

/** 選んだ写真・動画の中身。iPhone はファイルから直接読む（fetch で読むと、いったん base64 の文字にして 2 倍の大きさを持つ） */
export async function readBytes(media: PickedMedia): Promise<Uint8Array> {
  if (media.base64) return base64ToBytes(media.base64);
  if (media.file) return new Uint8Array(await media.file.arrayBuffer());
  const fs = loadFileSystem();
  if (fs && media.uri.startsWith("file:")) {
    try {
      return await new fs.File(media.uri).bytes();
    } catch {
      // 読めなければ fetch で試す
    }
  }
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
 * よく使われる Blossom サーバー。自分のサーバー（設定）が受け取らないときに、順に試す
 */
export const KNOWN_BLOSSOM_SERVERS = ["https://blossom.band", "https://blossom.primal.net", "https://cdn.satellite.earth"];

/**
 * 自分のサーバー（設定）に送り、受け取らなければほかのよく使われるサーバーで試す。
 * 署名できなかった（やめた・署名アプリが返事をしない）ときは、ほかのサーバーでも同じなのでやめる
 */
async function uploadBytesAnywhere(bytes: Uint8Array, mime: string, preferred: string, dims: { width?: number; height?: number }): Promise<UploadedMedia> {
  const first = preferred.replace(/\/+$/, "");
  const servers = [first, ...KNOWN_BLOSSOM_SERVERS.filter((s) => s !== first)];
  const reasons: string[] = [];
  for (const s of servers) {
    try {
      return await uploadBytes(bytes, mime, s, dims);
    } catch (e) {
      if (!(e instanceof UploadServerError)) throw e;
      reasons.push(e.message);
    }
  }
  throw new UploadServerError(`アップロードできませんでした。${reasons.join("、")}`);
}

/** DM で送れるファイルの大きさの上限（暗号化・アップロードのあいだ、これより大きいと待ちすぎる） */
export const MAX_DM_FILE_BYTES = 50 * 1024 * 1024;

export const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.ceil(bytes / 1024))}KB`);

/**
 * DM の写真・動画（NIP-17 の kind 15）：AES-GCM で暗号化してから Blossom サーバーへ送る。
 * サーバーには暗号文しか置かれず、鍵は DM の中（暗号化された封筒）でだけ相手に渡る。
 * 暗号化は lib/fileCrypto.ts（ブラウザは WebCrypto、iPhone は @noble/ciphers）。鍵 32 バイト・nonce 16 バイト（Amethyst と同じ）。
 * onStage：暗号化が終わってアップロードを始めたとき
 */
export async function uploadEncrypted(media: PickedMedia, server: string, onStage?: (stage: "upload") => void) {
  const small = await shrinkOnWeb(media).catch(() => null);
  if (small) media = { ...media, mime: small.mime, width: small.width, height: small.height };
  if (!small && media.size && media.size > MAX_DM_FILE_BYTES) throw new Error(`大きすぎて送れません（${sizeText(media.size)}。${sizeText(MAX_DM_FILE_BYTES)} まで）`);
  const plain = small?.bytes ?? (await readBytes(media));
  if (plain.length > MAX_DM_FILE_BYTES) throw new Error(`大きすぎて送れません（${sizeText(plain.length)}。${sizeText(MAX_DM_FILE_BYTES)} まで）`);
  const enc = await encryptFile(plain);
  onStage?.("upload");
  const up = await uploadBytesAnywhere(enc.data, "application/octet-stream", server, {});
  return {
    url: up.url,
    mime: media.mime,
    key: enc.key,
    nonce: enc.nonce,
    hash: up.sha256,
    size: enc.data.length,
    dim: media.width && media.height ? `${media.width}x${media.height}` : undefined,
  };
}

/** 暗号化した画像として読む大きさの上限（けむりの画像。自動で読むので大きすぎるものは断る） */
const MAX_ENCRYPTED_BYTES = 25 * 1024 * 1024;

/**
 * 暗号化した画像・動画を取ってきて復号する。中身の確かめは AES-GCM の認証タグに任せる（置き場所で差し替えられても、鍵で開けない）。
 * x（ハッシュ）は、ちがうものを書くアプリもあるので、合わなくても復号を試す
 */
export async function fetchDecrypted(file: { url: string; key: string; nonce: string; hash?: string }, maxBytes = MAX_ENCRYPTED_BYTES): Promise<Uint8Array> {
  // 他人が書いた URL なので、転送（redirect）は受けない（家の中の機械へ回されないように）
  const res = await fetch(file.url, { redirect: "error" });
  if (!res.ok) throw new Error(`読み込めませんでした（${res.status}）`);
  if (Number(res.headers.get("content-length") ?? 0) > maxBytes) throw new Error("大きすぎます");
  const cipher = new Uint8Array(await res.arrayBuffer());
  if (cipher.length > maxBytes) throw new Error("大きすぎます");
  return decryptFile(cipher, file.key, file.nonce);
}

/** バイト列を画像として出せる形（data: の URI）にする */
export function bytesToDataUri(bytes: Uint8Array, mime: string): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

/** 1 つのサーバーへの送信を待つ上限 */
const UPLOAD_TIMEOUT_MS = 120_000;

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

  // 大きな動画もあるので長めに待つ。返事がなければ、ほかのサーバーで試せるようにする
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), UPLOAD_TIMEOUT_MS);
  const host = base.replace(/^https?:\/\//, "");
  const res = await fetch(`${base}/upload`, {
    method: "PUT",
    headers: {
      Authorization: `Nostr ${utf8ToBase64(JSON.stringify(auth.rawEvent()))}`,
      "Content-Type": mime,
      "X-SHA-256": hash,
    },
    body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    signal: abort.signal,
  })
    .catch((e: unknown) => {
      throw new UploadServerError(
        abort.signal.aborted ? `${host} が時間内に受け取りませんでした` : `${host} につながりませんでした（${e instanceof Error ? e.message : String(e)}）`,
      );
    })
    .finally(() => clearTimeout(timer));
  if (!res.ok) {
    const reason = res.headers.get("x-reason");
    throw new UploadServerError(`${host} が受け取りませんでした（${res.status}${reason ? `: ${reason}` : ""}）`);
  }
  const json = (await res.json().catch(() => ({}))) as { url?: string; sha256?: string; type?: string; size?: number };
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
