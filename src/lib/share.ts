// 共有。iPhone は共有シート。ブラウザは共有の機能があればそれを使い、なければ（パソコンの Firefox など）文字をコピーして知らせる
import * as Clipboard from "expo-clipboard";
import { Platform, Share } from "react-native";

import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";

export async function shareText(text: string, url?: string) {
  if (Platform.OS !== "web") {
    // iPhone は url と message を別のものとして渡すので、同じ文字を両方に入れると、メッセージ・LINE などにリンクが 2 つ並ぶ
    const content = url && url === text && Platform.OS === "ios" ? { url } : url ? { url, message: text } : { message: text };
    await Share.share(content).catch(() => {});
    return;
  }
  const nav = globalThis.navigator as Navigator | undefined;
  if (nav?.share) {
    try {
      await nav.share(url ? { url, text: url === text ? undefined : text } : { text });
      return;
    } catch (e) {
      // 自分で閉じたときは何もしない
      if (e instanceof Error && e.name === "AbortError") return;
    }
  }
  await Clipboard.setStringAsync(url ?? text);
  toast(t("共有できないブラウザなので、コピーしました"));
}

/** iPhone で、この端末の中のファイル（DM で復号した写真・動画など）を共有シートに渡す（写真に保存・「ファイル」に保存・ほかのアプリで開く）。
 * Android の共有は文しか渡せないので使えない */
export const canShareFile = Platform.OS === "ios";

export function shareFile(uri: string) {
  if (canShareFile) void Share.share({ url: uri }).catch(() => {});
}
