// DM の会話の写真・動画を並べる一覧（会話のメニューの「写真・動画」。押すとその場所へ）
import { Image } from "expo-image";
import { useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { DmMedia } from "@/components/dm/DmMedia";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { parseContent } from "@/lib/content";
import type { DmMessage } from "@/nostr/dm/types";
import { t } from "@/i18n";

/** 会話の写真・動画を、新しい順に並べる（暗号化したものも、文の中の URL も） */
const GRID_LIMIT = 60;
export function MediaGrid({ messages, onPick }: { messages: DmMessage[]; onPick: (id: string) => void }) {
  const items = useMemo(() => {
    const out: { id: string; m: DmMessage; url?: string; video?: boolean }[] = [];
    for (let i = messages.length - 1; i >= 0 && out.length < GRID_LIMIT; i--) {
      const m = messages[i];
      if (m.file || m.local) {
        out.push({ id: m.id, m });
        continue;
      }
      if (!m.content.includes("http")) continue;
      for (const seg of parseContent(m.content)) {
        if (seg.type === "image") out.push({ id: m.id, m, url: seg.url });
        else if (seg.type === "video") out.push({ id: m.id, m, url: seg.url, video: true });
      }
    }
    return out.slice(0, GRID_LIMIT);
  }, [messages]);
  if (items.length === 0)
    return (
      <Txt tone="sub" className="px-[12px] py-[16px] text-center text-[13px]">
        {t("この会話には、まだ写真・動画がありません")}
      </Txt>
    );
  const size = 96;
  return (
    <ScrollView style={{ maxHeight: 420 }} bounces={false}>
      <View className="flex-row flex-wrap gap-[6px] px-[6px] pb-[6px]">
        {items.map((it, i) =>
          it.url ? (
            <Pressable
              key={`${it.id}-${i}`}
              accessibilityRole="imagebutton"
              accessibilityLabel={it.video ? t("動画。押すとその場所へ") : t("写真。押すとその場所へ")}
              onPress={() => onPick(it.id)}
              className="items-center justify-center overflow-hidden rounded-[10px] bg-chip"
              style={{ width: size, height: size }}
            >
              {it.video ? <Icon name="play" size={22} tone="accent" /> : <Image source={it.url} style={{ width: "100%", height: "100%" }} contentFit="cover" />}
            </Pressable>
          ) : (
            <DmMedia key={`${it.id}-${i}`} file={it.m.file} local={it.m.local} size={size} onPress={() => onPick(it.id)} />
          ),
        )}
      </View>
    </ScrollView>
  );
}
