// パソコンのブラウザでの、どの画面でも使えるキーボード操作：N で新しい投稿、Esc で前の画面へ
import { router } from "expo-router";

import { plainKey, useWebKeys } from "@/hooks/useWebKeys";
import { useCanSign } from "@/nostr/account";
import { isOverlayOpen } from "@/lib/overlay";
import { isSheetOpen } from "./overlay/ActionSheet";

/** メニューや全画面表示が開いているときは、Esc はそちらが受け取る */
const covered = () => isSheetOpen() || isOverlayOpen();

export function GlobalKeys() {
  const canSign = useCanSign();
  useWebKeys((e) => {
    if (plainKey(e, "n") && canSign) {
      router.push("/compose");
      return true;
    }
    if (e.key === "Escape" && !covered() && router.canGoBack()) {
      router.back();
      return true;
    }
  });
  // 投稿画面などの入力欄で打っているときも、Esc だけは閉じる
  useWebKeys(
    (e) => {
      if (e.key !== "Escape" || covered() || !router.canGoBack()) return;
      const el = e.target as HTMLElement | null;
      if (!el || !(el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      el.blur();
      router.back();
      return true;
    },
    { whileTyping: true },
  );
  return null;
}
