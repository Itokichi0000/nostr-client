// 自分で選んだ写真と、ステッカーにする画像を、写真フレームで使えるように取り込む（iPhone・Android）。Web 版は loadPicked.web.ts。
// 写真は、落書きの下に敷く画像と同じ道（loadBase.ts：長い辺を 1080 までに縮めた、端末の中の写し）を使う
import { Image } from "expo-image";

import { t } from "@/i18n";
import { isMediaUrl } from "@/lib/mediaUrl";
import type { PickedMedia } from "@/lib/upload";
import { loadBaseImage, releaseBaseImage, type LoadedImage } from "../loadBase";

export type { LoadedImage } from "../loadBase";

export function loadPickedImage(media: PickedMedia): Promise<LoadedImage> {
  // 選んだ写真は端末の中のファイル（file:）。他人が書いた URL ではないので、https の確かめは通さない
  return loadBaseImage(media.uri, true);
}

export const releasePickedImage = (img: LoadedImage | null | undefined) => releaseBaseImage(img);

type ManipulatorModule = typeof import("expo-image-manipulator");

function loadManipulator(): ManipulatorModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-image-manipulator") as ManipulatorModule;
  } catch {
    return null;
  }
}

/** スタンプの画像の長い辺（これより大きいものは縮めて持つ） */
const STICKER_PX = 512;

/**
 * ステッカーにする画像（スタンプ）を取り込む。透明なところを残すので PNG のまま持つ。
 * 同梱のスタンプ（data:）はそのまま使う。ratio：幅 / 高さ（わかっていれば読まない）
 */
export async function loadStickerImage(url: string, ratio?: number): Promise<{ uri: string; ratio: number }> {
  if (url.startsWith("data:image/")) return { uri: url, ratio: ratio && ratio > 0 ? ratio : 1 };
  // 他人の置いた画像のこともある：https だけ
  if (!isMediaUrl(url)) throw new Error(t("この画像は読み込めません"));
  const ref = await Promise.race([
    Image.loadAsync(url, { maxWidth: STICKER_PX, maxHeight: STICKER_PX }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(t("画像を読み込めませんでした（時間切れ）"))), 15_000)),
  ]);
  const { width, height } = ref;
  if (!(width > 0) || !(height > 0)) {
    ref.release?.();
    throw new Error(t("画像を読み込めませんでした"));
  }
  const m = loadManipulator();
  // 描き直す部品のない古いビルドでは、元の URL のまま置く（書き出しに入らないことがある）
  if (!m) {
    ref.release?.();
    return { uri: url, ratio: width / height };
  }
  const ctx = m.ImageManipulator.manipulate(ref);
  try {
    if (Math.max(width, height) > STICKER_PX) ctx.resize(width >= height ? { width: STICKER_PX } : { height: STICKER_PX });
    const img = await ctx.renderAsync();
    try {
      const out = await img.saveAsync({ format: m.SaveFormat.PNG, base64: true });
      if (!out.base64) throw new Error(t("画像を読み込めませんでした"));
      return { uri: `data:image/png;base64,${out.base64}`, ratio: out.width / out.height };
    } finally {
      img.release();
    }
  } finally {
    ctx.release();
    ref.release?.();
  }
}

/** 取り込んだステッカーの画像を手放す（Web 版が blob: の URL を消す。iPhone・Android は何もしない） */
export function releaseStickerImage(_uri: string) {}
