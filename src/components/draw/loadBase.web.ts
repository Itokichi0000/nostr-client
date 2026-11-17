// 落書きの下に敷く画像を取り込む（Web 版・Mac アプリ）。
// 書き出し（canvas）に使うには、画像の中身を読めなければならない：ほかのサイトの画像は、そのサーバーが許している（CORS）ときだけ読める。
// 読めないときは失敗を返し、呼ぶ側が投稿のカードを敷く。読めた画像は、長い辺を 1080 までに縮めた写し（このページの blob:）にする
import { isMediaUrl } from "@/lib/mediaUrl";
import { timeoutSignal } from "@/lib/safeFetch";
import { t } from "@/i18n";
import { EXPORT_PX } from "./ink";

export type LoadedImage = { uri: string; width: number; height: number };

/** 取り込む画像の大きさの上限 */
const MAX_BYTES = 25 * 1024 * 1024;

export async function loadBaseImage(url: string): Promise<LoadedImage> {
  if (!isMediaUrl(url) || typeof document === "undefined" || typeof createImageBitmap === "undefined") throw new Error(t("この画像は読み込めません"));
  // 他人が書いた URL：クッキーなどは付けない
  const res = await fetch(url, { mode: "cors", credentials: "omit", signal: timeoutSignal(20_000) });
  if (!res.ok) throw new Error(t("画像を読み込めませんでした"));
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BYTES) throw new Error(t("画像が大きすぎます"));
  const blob = await res.blob();
  if (blob.size > MAX_BYTES) throw new Error(t("画像が大きすぎます"));
  const bmp = await createImageBitmap(blob);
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
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!out) throw new Error(t("画像を読み込めませんでした"));
    return { uri: URL.createObjectURL(out), width, height };
  } finally {
    bmp.close?.();
  }
}

/** 取り込んだ画像を手放す（blob: の URL を消す） */
export function releaseBaseImage(img: LoadedImage | null | undefined) {
  if (img?.uri.startsWith("blob:")) URL.revokeObjectURL(img.uri);
}
