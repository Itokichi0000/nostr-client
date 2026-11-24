// 広場の下の「いまの声」：広場にいる人の投稿を、新しい順に 1 本の帯に並べる（タイムラインを追う代わり）。
// まだ読んでいないものは印を付け、左の「新着」を押すと、次の新しい声の人のところへ広場がすべる。
// 押した投稿は、その人の頭の上の吹き出しにしばらく出す（Plaza.tsx の focus）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { memo, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Enter } from "@/components/Enter";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { bubbleText } from "./plazaModel";
import { t } from "@/i18n";

export type StripItem = {
  pubkey: string;
  post: NDKEvent;
  unread: boolean;
  /** 広場を開いたあとに届いた（出てくるときに動かす） */
  arrived: boolean;
};

export const STRIP_HEIGHT = 60;

const nameOf = (pk: string) => displayName(useUserProfilesStore.getState().profiles.get(pk), pk);

const Card = memo(function Card({ item, onPick }: { item: StripItem; onPick: (item: StripItem) => void }) {
  const { colors } = useTheme();
  const profile = useProfileValue(item.pubkey);
  const name = displayName(profile, item.pubkey);
  const text = useMemo(() => bubbleText(item.post, nameOf, 40).text, [item.post]);
  return (
    <Enter playKey={item.arrived ? item.post.id : null} kind="pop">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("いまの声：{name}「{text}」", { name, text }) + (item.unread ? t("（新着）") : "")}
        accessibilityHint={t("押すと、広場のその人のところへ")}
        onPress={() => onPick(item)}
        className="h-[46px] w-[180px] flex-row items-center gap-[7px] rounded-[15px] px-[7px]"
        style={{ backgroundColor: item.unread ? colors.soft : withAlpha(colors.chip, 0.9), borderWidth: item.unread ? 1.5 : 0, borderColor: withAlpha(colors.accent, 0.55) }}
      >
        <View>
          <Avatar pubkey={item.pubkey} size={30} />
          {item.unread ? (
            <View
              pointerEvents="none"
              style={{ position: "absolute", right: -2, top: -2, width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent, borderWidth: 2, borderColor: colors.panel }}
            />
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt className={`text-[11px] ${item.unread ? "font-extrabold" : "font-bold"}`} tone={item.unread ? "fg" : "sub"} numberOfLines={1}>
            {name}
          </Txt>
          <Txt className="text-[12px]" numberOfLines={1} style={{ lineHeight: 16 }}>
            {text}
          </Txt>
        </View>
      </Pressable>
    </Enter>
  );
});

export function VoiceStrip({
  items,
  unread,
  onPick,
  onNext,
  onReadAll,
}: {
  items: StripItem[];
  unread: number;
  onPick: (item: StripItem) => void;
  onNext: () => void;
  onReadAll: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityLabel={t("いまの声")}
      style={{
        height: STRIP_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 22,
        backgroundColor: withAlpha(colors.panel, 0.95),
        borderWidth: 1,
        borderColor: colors.line,
        overflow: "hidden",
      }}
    >
      {unread > 0 ? (
        <View className="ml-[7px] flex-row items-center gap-[4px]">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("次の新しい声へ（新着 {n}）", { n: unread })}
            onPress={onNext}
            className="h-[46px] min-w-[46px] items-center justify-center rounded-[15px] bg-accent px-[8px]"
          >
            <Enter playKey={String(unread)} kind="pop">
              <Txt className="text-center text-[16px] font-extrabold" maxFontSizeMultiplier={1.1} style={{ color: colors.panel, lineHeight: 19 }}>
                {unread > 99 ? "99+" : unread}
              </Txt>
            </Enter>
            <Txt className="text-[9.5px] font-bold" maxFontSizeMultiplier={1} style={{ color: colors.panel, lineHeight: 12 }}>
              {t("新着")}
            </Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("いまの声をすべて読んだにする")}
            onPress={onReadAll}
            // 左（よく押す「新着」の側）には、押せる範囲を広げない
            hitSlop={{ top: 6, bottom: 6, right: 6, left: 0 }}
            className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip"
          >
            <Icon name="check" size={15} tone="sub" weight={2.4} />
          </Pressable>
        </View>
      ) : (
        <View className="ml-[10px] w-[40px] items-center gap-[1px]">
          <Icon name="megaphone" size={16} tone="sub" weight={2.2} />
          <Txt tone="sub" className="text-[9px] font-bold" maxFontSizeMultiplier={1} numberOfLines={1}>
            {t("いまの声")}
          </Txt>
        </View>
      )}
      <ScrollView
        horizontal
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 7, gap: 6, alignItems: "center" }}
      >
        {items.map((it) => (
          <Card key={it.post.id} item={it} onPick={onPick} />
        ))}
      </ScrollView>
    </View>
  );
}
