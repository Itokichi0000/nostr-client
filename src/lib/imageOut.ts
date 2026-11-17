// 書き出した絵（PNG）を、端末の外へ出す（投稿カードの「画像にして共有」）。
// - Web 版・Mac アプリ：ファイルとして保存（ダウンロード）。共有の機能が画像を受け取れるブラウザでは、共有もできる
// - iPhone：端末の中のファイルにして、共有シートに渡す（写真に保存・ほかのアプリで開く。lib/share.ts の shareFile と同じ道）
// - Android：共有は文しか渡せないので、画像のコピーだけ（lib/clipboardImage.ts）
import { Platform } from "react-native";

import { t } from "@/i18n";
import { canShareFile, shareFile } from "./share";
import { readBytes, type PickedMedia } from "./upload";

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

/** ファイルの名前に使える形か（英数字・-・_ と、最後の .png だけ。道（/）や .. を通さない） */
const SAFE_NAME = /^[A-Za-z0-9_-]{1,60}\.png$/;

const FOLDER = "share-cards";

/** 画像をファイルとして保存できるか（Web 版だけ。ブラウザのダウンロード） */
export const canSaveImage = Platform.OS === "web";

/** 画像を共有シートに渡せるか（iPhone と、ファイルの共有ができるブラウザ） */
export function canShareImage(): boolean {
  if (Platform.OS !== "web") return canShareFile;
  const nav = globalThis.navigator as Navigator | undefined;
  return !!nav?.share && typeof nav.canShare === "function" && typeof File !== "undefined";
}

const blobOf = async (media: PickedMedia): Promise<Blob> => {
  if (media.file) return media.file;
  const raw = await readBytes(media);
  return new Blob([raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer], { type: media.mime });
};

/** Web 版：ファイルとして保存する（ダウンロード） */
export async function saveImage(media: PickedMedia, name: string): Promise<void> {
  if (Platform.OS !== "web" || typeof document === "undefined") throw new Error(t("この端末では、画像をファイルに保存できません"));
  const url = URL.createObjectURL(await blobOf(media));
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = SAFE_NAME.test(name) ? name : "noroshi.png";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // 保存が始まってから消す
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

/** 共有シートに渡す。自分で閉じたときは何もしない。渡せなければ投げる */
export async function shareImage(media: PickedMedia, name: string): Promise<void> {
  const file = SAFE_NAME.test(name) ? name : "noroshi.png";
  if (Platform.OS === "web") {
    const nav = globalThis.navigator as Navigator | undefined;
    const data = { files: [new File([await blobOf(media)], file, { type: "image/png" })] };
    if (!nav?.share || !nav.canShare?.(data)) throw new Error(t("このブラウザでは、画像を共有できません"));
    try {
      await nav.share(data);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      throw e;
    }
    return;
  }
  const fs = loadFileSystem();
  if (!canShareFile || !fs) throw new Error(t("この端末では、画像を共有できません"));
  // キャッシュの中に書く（端末が要らなくなれば消す。同じ投稿は同じ名前で上書きする）
  const dir = new fs.Directory(fs.Paths.cache, FOLDER);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const out = new fs.File(dir, file);
  out.create({ overwrite: true });
  out.write(await readBytes(media));
  shareFile(out.uri);
}
