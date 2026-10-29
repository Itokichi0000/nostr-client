// DM で届いた写真・動画（NIP-17 の kind 15）を読む：暗号文を取りに行き、この端末の中で復号して、表示に使える URI にする。
// 復号したものは端末の中にだけ置く（iPhone はアプリのキャッシュのフォルダ、Web 版はこのタブの中の Blob）。ログアウトで消す
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Platform } from "react-native";

import { fetchDecrypted } from "./upload";
import { isMediaUrl } from "./mediaUrl";
import type { DmFile } from "@/nostr/dm/types";

/** 読む暗号文の大きさの上限（これより大きいものは取りに行かない） */
export const MAX_DM_MEDIA_BYTES = 100 * 1024 * 1024;
/** 同時に取りに行く数（会話を開いたときに、全部の写真を一度に読まない） */
const PARALLEL = 2;
/** Web 版で、復号した Blob を持っておく数（古いものから手放す） */
const MAX_WEB_BLOBS = 60;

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
const fs = loadFileSystem();
const FOLDER = "noroshi-dm-media";

/** 同じファイルは 1 回だけ読む（url・鍵ごと。同じ url でも鍵がちがえば別のもの） */
const loading = new Map<string, Promise<string>>();
const webBlobs = new Map<string, string>();

const keyOf = (file: DmFile) => bytesToHex(sha256(new TextEncoder().encode(`${file.url}\n${file.key}\n${file.nonce}`))).slice(0, 40);

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/webm": "weba",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/opus": "opus",
  "video/3gpp": "3gp",
  "video/3gpp2": "3g2",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "text/plain": "txt",
};
// iPhone の再生・共有シートは、ファイルの種類を拡張子で決める（.bin だと再生・プレビューできない）。
// 表にない写真・動画・音声は「/」のあとを使う（英数字 5 文字までのときだけ。他人が書いた種類をファイル名に入れるので）
const extOf = (mime: string) => {
  const m = mime.toLowerCase();
  if (EXT[m]) return EXT[m];
  const [type, sub = ""] = m.split("/");
  const ext = sub.replace(/^x-/, "");
  return /^(image|video|audio)$/.test(type) && /^[a-z0-9]{1,5}$/.test(ext) ? ext : "bin";
};

function cachedFile(file: DmFile) {
  if (!fs) return null;
  return new fs.File(fs.Paths.cache, FOLDER, `${keyOf(file)}.${extOf(file.mime)}`);
}

/** この端末の中にもう復号したものがあれば、その URI（なければ null） */
export function cachedDmMedia(file: DmFile): string | null {
  const k = keyOf(file);
  const blob = webBlobs.get(k);
  if (blob) return blob;
  try {
    const f = cachedFile(file);
    return f?.exists ? f.uri : null;
  } catch {
    return null;
  }
}

/** 自分が送ったファイル：選んだ写真をそのまま使う（送ったあとに取りに行き直さない） */
export function seedDmMedia(file: DmFile, uri: string) {
  const k = keyOf(file);
  if (!loading.has(k)) loading.set(k, Promise.resolve(uri));
}

let running = 0;
const waiting: (() => void)[] = [];
async function turn<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= PARALLEL) await new Promise<void>((r) => waiting.push(r));
  running += 1;
  try {
    return await fn();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

async function load(file: DmFile): Promise<string> {
  const cached = cachedDmMedia(file);
  if (cached) return cached;
  if (!isMediaUrl(file.url)) throw new Error("ファイルの置き場所が正しくありません");
  return turn(async () => {
    try {
      return toUri(file, await fetchDecrypted(file, MAX_DM_MEDIA_BYTES));
    } catch (e) {
      throw new Error(`ファイルを読み込めませんでした（${e instanceof Error ? e.message : String(e)}）`);
    }
  });
}

function toUri(file: DmFile, plain: Uint8Array): string {
  const k = keyOf(file);
  if (!fs) {
    const url = URL.createObjectURL(new Blob([plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer], { type: file.mime }));
    webBlobs.set(k, url);
    if (webBlobs.size > MAX_WEB_BLOBS) {
      const [oldKey, oldUrl] = webBlobs.entries().next().value!;
      webBlobs.delete(oldKey);
      loading.delete(oldKey);
      URL.revokeObjectURL(oldUrl);
    }
    return url;
  }
  const dir = new fs.Directory(fs.Paths.cache, FOLDER);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const f = cachedFile(file)!;
  f.create({ overwrite: true });
  f.write(plain);
  return f.uri;
}

/** 復号した写真・動画の URI。同じものを何度呼んでも 1 回だけ読む（失敗したら、次に呼んだときにやり直す） */
export function loadDmMedia(file: DmFile): Promise<string> {
  const k = keyOf(file);
  let p = loading.get(k);
  if (!p) {
    p = load(file);
    loading.set(k, p);
    p.catch(() => loading.delete(k));
  }
  return p;
}

/** ログアウト・アカウントを消すとき：復号した写真・動画を端末から消す */
export function clearDmMedia() {
  loading.clear();
  for (const url of webBlobs.values()) URL.revokeObjectURL(url);
  webBlobs.clear();
  if (!fs) return;
  try {
    const dir = new fs.Directory(fs.Paths.cache, FOLDER);
    if (dir.exists) dir.delete();
  } catch {
    // 消せなくても続ける（キャッシュのフォルダなので、端末が空きを作るときにも消える）
  }
}
