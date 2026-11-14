// 画像をクリップボードにコピーする（DM の写真・スタンプ）。
// Web 版・Mac アプリは PNG にして navigator.clipboard へ（ブラウザは PNG しか受け取らないことが多い）。iPhone・Android は expo-clipboard
import * as Clipboard from "expo-clipboard";
import { Platform } from "react-native";

import { isMediaUrl } from "./mediaUrl";
import { t } from "@/i18n";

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

/** 画像を PNG の Blob に描き直す（JPEG・WebP をそのまま書き込めないブラウザがある） */
async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t("画像を描き直せませんでした")))), "image/png"));
}

/** 画像をコピーできる環境か（Web はクリップボードに画像を書ける API があるときだけ） */
export function canCopyImage(): boolean {
  if (Platform.OS !== "web") return true;
  return typeof navigator !== "undefined" && !!navigator.clipboard?.write && typeof ClipboardItem !== "undefined";
}

/** uri（blob:・data:・file:・https:）の画像をコピーする。iPhone は前は file:・data: だけで、https のスタンプをコピーできなかった */
export async function copyImage(uri: string): Promise<void> {
  if (Platform.OS === "web") {
    if (!canCopyImage()) throw new Error(t("このブラウザでは画像をコピーできません"));
    // 書き込みは押した直後に始める（Safari は押してから時間がたつと許さない）。中身はあとから渡せる
    const png = fetch(uri)
      .then((r) => r.blob())
      .then(toPngBlob);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return;
  }
  let base64: string;
  if (uri.startsWith("data:")) base64 = uri.slice(uri.indexOf(",") + 1);
  else if (/^https?:/i.test(uri)) {
    if (!isMediaUrl(uri)) throw new Error(t("この画像はコピーできません"));
    base64 = await fetchBase64(uri);
  } else {
    const fs = loadFileSystem();
    if (!fs || !uri.startsWith("file:")) throw new Error(t("この画像はコピーできません"));
    base64 = await new fs.File(uri).base64();
  }
  await Clipboard.setImageAsync(base64);
}

/** コピーのために取りに行く画像の大きさの上限 */
const MAX_COPY_BYTES = 20 * 1024 * 1024;

/** https の画像（カスタム絵文字・自分のスタンプ）を取りに行って base64 にする（iPhone・Android） */
async function fetchBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(t("画像を読み込めませんでした（{status}）", { status: res.status }));
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_COPY_BYTES) throw new Error(t("画像が大きすぎてコピーできません"));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
