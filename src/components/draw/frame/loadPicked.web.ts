// 自分で選んだ写真と、ステッカーにする画像を、写真フレームで使えるように取り込む（Web 版・Mac アプリ）。
// 選んだ写真は、ファイルそのもの（Blob）から読むので、ほかのサイトの画像のような「中身を読ませない」（CORS）ことは起きない。
// 長い辺を 1080 までに縮めた写し（このページの blob:）にする
import { t } from "@/i18n";
import { isMediaUrl } from "@/lib/mediaUrl";
import { timeoutSignal } from "@/lib/safeFetch";
import { readBytes, type PickedMedia } from "@/lib/upload";
import { EXPORT_PX } from "../ink";

export type LoadedImage = { uri: string; width: number; height: number };

export async function loadPickedImage(media: PickedMedia): Promise<LoadedImage> {
  if (typeof document === "undefined" || typeof createImageBitmap === "undefined") throw new Error(t("この画像は読み込めません"));
  const raw = await readBytes(media);
  const blob = new Blob([raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer], { type: media.mime });
  const bmp = await createImageBitmap(blob).catch(() => null);
  if (!bmp) throw new Error(t("画像を読み込めませんでした"));
  try {
    const scale = Math.min(1, EXPORT_PX / Math.max(bmp.width, bmp.height));
    const width = Math.max(1, Math.round(bmp.width * scale));
    const height = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(t("画像を読み込めませんでした"));
    // 透明なところのある画像（PNG・WebP）は白い地に重ねる
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bmp, 0, 0, width, height);
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!out) throw new Error(t("画像を読み込めませんでした"));
    return { uri: URL.createObjectURL(out), width, height };
  } finally {
    bmp.close?.();
  }
}

export function releasePickedImage(img: LoadedImage | null | undefined) {
  if (img?.uri.startsWith("blob:")) URL.revokeObjectURL(img.uri);
}

/** 画像の要素として読む（data:・blob: は、このページの中のものなので、canvas に描いても中身を読める） */
export function imageElement(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(t("画像を読み込めませんでした")));
    img.src = uri;
  });
}

/** スタンプの大きさの上限 */
const MAX_STICKER_BYTES = 5 * 1024 * 1024;

/**
 * ステッカーにする画像（スタンプ）を取り込む。同梱のスタンプ（data:）はそのまま。
 * ほかのサーバーの画像は、そのサーバーが中身を読むことを許している（CORS）ときだけ使える（書き出しの canvas に描くため）。
 * 読めた画像は、このページの写し（blob:）にして持つ。ratio：幅 / 高さ（わかっていれば読まない）
 */
export async function loadStickerImage(url: string, ratio?: number): Promise<{ uri: string; ratio: number }> {
  if (url.startsWith("data:image/")) {
    if (ratio && ratio > 0) return { uri: url, ratio };
    const img = await imageElement(url);
    return { uri: url, ratio: img.naturalWidth / Math.max(1, img.naturalHeight) };
  }
  if (!isMediaUrl(url)) throw new Error(t("この画像は読み込めません"));
  // 他人が置いた画像のこともある：クッキーなどは付けない
  const res = await fetch(url, { mode: "cors", credentials: "omit", signal: timeoutSignal(15_000) });
  if (!res.ok) throw new Error(t("画像を読み込めませんでした"));
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_STICKER_BYTES) throw new Error(t("画像が大きすぎます"));
  const blob = await res.blob();
  if (blob.size > MAX_STICKER_BYTES) throw new Error(t("画像が大きすぎます"));
  const uri = URL.createObjectURL(blob);
  try {
    const img = await imageElement(uri);
    if (!(img.naturalWidth > 0) || !(img.naturalHeight > 0)) throw new Error(t("画像を読み込めませんでした"));
    return { uri, ratio: img.naturalWidth / img.naturalHeight };
  } catch (e) {
    URL.revokeObjectURL(uri);
    throw e;
  }
}

/** 取り込んだステッカーの画像を手放す（blob: の URL を消す） */
export function releaseStickerImage(uri: string) {
  if (uri.startsWith("blob:")) URL.revokeObjectURL(uri);
}
