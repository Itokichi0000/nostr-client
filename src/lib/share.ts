// 共有。iPhone は共有シート。ブラウザは共有の機能があればそれを使い、なければ（パソコンの Firefox など）文字をコピーして知らせる
import * as Clipboard from "expo-clipboard";
import { Platform, Share } from "react-native";

import { toast } from "@/components/overlay/Toast";

export async function shareText(text: string, url?: string) {
  if (Platform.OS !== "web") {
    await Share.share(url ? { url, message: text } : { message: text }).catch(() => {});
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
  toast("共有できないブラウザなので、コピーしました");
}
