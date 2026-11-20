// 遊び機能「去年の今日」（onThisDay・初期オン）：ホームの「フォロー」の一覧のいちばん上に出す小さなカード。
// 1 年前・2 年前…の今日に自分が書いた投稿があるときだけ出す。押すと /on-this-day、× でその日はもう出さない。
// 読み込みは onThisDay.ts（1 日 1 回）。日付が変わったら（開いたまま 0 時をまたいだら）次の日の分を読む
import { router } from "expo-router";
import { useEffect } from "react";
import { Pressable } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Icon } from "@/components/icons/Icon";
import { Notice } from "@/components/RoundIconButton";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { snippet } from "@/lib/format";
import { usePlay } from "@/lib/play/flags";
import { dayKey } from "@/lib/play/scene2Math";
import { useAccount } from "@/nostr/account";
import { dismissOnThisDay, loadOnThisDay, useOnThisDay } from "./onThisDay";

/** 「去年の今日」「3 年前の今日」 */
export const memoryTitle = (yearsAgo: number) => (yearsAgo === 1 ? t("去年の今日") : t("{n} 年前の今日", { n: yearsAgo }));

export function OnThisDayCard() {
  const on = usePlay("onThisDay");
  return on ? <Card /> : null;
}

function Card() {
  const me = useAccount((s) => s.pubkey);
  const day = dayKey(useMinuteNow() * 1000);
  useEffect(() => {
    if (me) void loadOnThisDay(me);
  }, [me, day]);
  const { owner, items, dismissed } = useOnThisDay(useShallow((s) => ({ owner: s.owner, items: s.items, dismissed: s.dismissed })));
  if (!me || owner !== me || dismissed || items.length === 0) return null;
  const first = items[0];
  const years = new Set(items.map((m) => m.yearsAgo)).size;
  const title = memoryTitle(first.yearsAgo);
  const more = items.length > 1 ? t("ほか {n} 件", { n: items.length - 1 }) : "";
  return (
    <Notice
      icon="calendar"
      label={t("{title}の投稿を見る（{n} 件）", { title, n: items.length })}
      onPress={() => {
        feedback.tap();
        router.push("/on-this-day");
      }}
      style={{ marginTop: 8 }}
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("去年の今日を閉じる")}
          hitSlop={10}
          onPress={() => {
            feedback.tap();
            dismissOnThisDay();
          }}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
        >
          <Icon name="close" size={16} tone="sub" />
        </Pressable>
      }
    >
      <Txt className="text-[13px] font-bold" numberOfLines={1}>
        {years > 1 ? t("{title}（{n} 年ぶん）", { title, n: years }) : title}
      </Txt>
      <Txt tone="sub" className="text-[12.5px]" numberOfLines={1}>
        {more ? `${snippet(first.event.content, 40)}　${more}` : snippet(first.event.content, 48)}
      </Txt>
    </Notice>
  );
}
