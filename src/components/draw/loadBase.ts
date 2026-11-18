// 落書きの下に敷く画像を、端末の中に取り込む（iPhone・Android）。Web 版は loadBase.web.ts。
// 元の画像をそのまま SVG に敷くと、大きな写真 1 枚で数十 MB のメモリを使うので、長い辺を 1080 までに縮めた写しを作る。
// 写しは data: の形で持つ（react-native-svg の画像は、端末の中の絵なら書き出し（toDataURL）にも確実に入る）
import { Image } from "expo-image";

import { isMediaUrl } from "@/lib/mediaUrl";
import { t } from "@/i18n";
import { EXPORT_PX } from "./ink";

/** 取り込んだ画像（uri は端末の中のもの） */
export type LoadedImage = { uri: string; width: number; height: number };

type ManipulatorModule = typeof import("expo-image-manipulator");

function loadManipulator(): ManipulatorModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-image-manipulator") as ManipulatorModule;
  } catch {
    return null;
  }
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(t("画像を読み込めませんでした（時間切れ）"))), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });

/** local：自分で選んだ写真（端末の中のファイル）を取り込む（写真フレーム。他人が書いた URL には使わない） */
export async function loadBaseImage(url: string, local = false): Promise<LoadedImage> {
  if (!local && !isMediaUrl(url)) throw new Error(t("この画像は読み込めません"));
  // 縮めて読む（元の大きさでは展開しない）
  const ref = await withTimeout(Image.loadAsync(url, { maxWidth: EXPORT_PX, maxHeight: EXPORT_PX }), 20_000);
  const { width, height } = ref;
  if (!(width > 0) || !(height > 0)) {
    ref.release?.();
    throw new Error(t("画像を読み込めませんでした"));
  }
  const m = loadManipulator();
  // 描き直す部品のない古いビルドでは、元の URL のまま敷く（書き出しに入らないことがある）
  if (!m) {
    ref.release?.();
    return { uri: url, width, height };
  }
  const ctx = m.ImageManipulator.manipulate(ref);
  try {
    const long = Math.max(width, height);
    if (long > EXPORT_PX) ctx.resize(width >= height ? { width: EXPORT_PX } : { height: EXPORT_PX });
    const img = await ctx.renderAsync();
    try {
      const out = await img.saveAsync({ compress: 0.9, format: m.SaveFormat.JPEG, base64: true });
      if (!out.base64) throw new Error(t("画像を読み込めませんでした"));
      return { uri: `data:image/jpeg;base64,${out.base64}`, width: out.width, height: out.height };
    } finally {
      img.release();
    }
  } finally {
    ctx.release();
    ref.release?.();
  }
}

/** 取り込んだ画像を手放す（Web 版が blob: の URL を消す。iPhone・Android は何もしない） */
export function releaseBaseImage(_img: LoadedImage | null | undefined) {}
