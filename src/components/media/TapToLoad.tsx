// 「画像を押すまで読まない」「動画を押すまで読まない」（設定 → 表示）。通信を減らしたい人向けに、
// 投稿の中の画像・動画の表紙を、灰色の枠と「押して読む」にしておく。押したものは、一覧の行が使い回されても隠し直さない
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { t } from "@/i18n";

/** 押して読んだ URL（アプリを開いているあいだ覚えておく） */
const revealed = new Set<string>();
const MAX_REVEALED = 2000;

function remember(urls: string[]) {
  for (const u of urls) revealed.add(u);
  while (revealed.size > MAX_REVEALED) revealed.delete(revealed.values().next().value as string);
}

/**
 * 読み込みを止めておくか。kind は「image」（投稿の中の画像）か「video」（動画の表紙）。
 * reveal で、そのものだけ読む
 */
export function useTapToLoad(urls: string[], kind: "image" | "video"): { blocked: boolean; reveal: () => void } {
  const onTap = usePrefs((p) => (kind === "image" ? p.imagesOnTap : p.videosOnTap));
  const [open, setOpen] = useState(false);
  const blocked = onTap && !open && urls.length > 0 && !urls.every((u) => revealed.has(u));
  return {
    blocked,
    reveal: () => {
      feedback.tap();
      remember(urls);
      setOpen(true);
    },
  };
}

/** 読み込みを止めている画像・動画の枠。ratio は幅 / 高さ */
export function TapToLoad({ kind, count = 1, ratio = 16 / 9, onPress }: { kind: "image" | "video"; count?: number; ratio?: number; onPress: () => void }) {
  const what = kind === "image" ? (count > 1 ? t("画像 {n} 枚", { n: count }) : t("画像")) : t("動画");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{what}を押して読む", { what })}
      accessibilityHint={t("通信を減らす設定で、読み込みを止めています")}
      onPress={onPress}
      className="items-center justify-center gap-[6px] rounded-[12px] border border-line bg-chip"
      style={{ width: "100%", aspectRatio: Math.min(2.4, Math.max(1.4, ratio)) }}
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-full bg-panel">
        <Icon name={kind === "image" ? "image" : "play"} size={20} tone="sub" />
      </View>
      <Txt tone="sub" className="text-[12.5px] font-bold">
        {t("押して読む")}
      </Txt>
      <Txt tone="sub" className="text-[11px]">
        {what}
      </Txt>
    </Pressable>
  );
}
