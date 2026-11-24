// 遊び機能「去年の今日」（onThisDay・初期オン）：1 年前・2 年前…の今日に自分が書いた投稿を、年ごとに並べる。
// 入り口はホームのカード（components/scene2/OnThisDayCard.tsx）。初期オンなので、メニューの「遊び場」には出さない（遊び場がだれのメニューにも出てしまうため）。オフのときは読み込まずに、オフだと知らせる
import { playSettingsParams } from "@/lib/play/features";
import { router } from "expo-router";
import { useEffect } from "react";
import { ScrollView, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { NoteRow } from "@/components/note/NoteRow";
import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { memoryTitle } from "@/components/scene2/OnThisDayCard";
import { loadOnThisDay, useOnThisDay, type Memory } from "@/components/scene2/onThisDay";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { monthDayText } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { useAccount } from "@/nostr/account";

export default function OnThisDayScreen() {
  const on = usePlay("onThisDay");
  return (
    <ScreenFrame>
      <Window title={t("去年の今日")} onClose={goBack}>
        {on ? (
          <Body />
        ) : (
          <EmptyState
            title={t("去年の今日はオフになっています")}
            body={t("設定 →「遊び機能」でオンにすると、ここで見られます")}
            action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: playSettingsParams("onThisDay") }) }}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}

function Body() {
  const me = useAccount((s) => s.pubkey);
  useEffect(() => {
    if (me) void loadOnThisDay(me);
  }, [me]);
  const { owner, items, loading } = useOnThisDay(useShallow((s) => ({ owner: s.owner, items: s.items, loading: s.loading })));
  if (!me) return <EmptyState title={t("ログインすると、昔の今日の投稿が見られます")} />;
  if (owner !== me || loading) return <Loading />;
  if (items.length === 0) return <EmptyState title={t("この日の昔の投稿はありません")} body={t("1 年前・2 年前…の今日に書いた投稿があると、ここに並びます")} />;
  const groups: { yearsAgo: number; items: Memory[] }[] = [];
  for (const m of items) {
    const g = groups.find((x) => x.yearsAgo === m.yearsAgo);
    if (g) g.items.push(m);
    else groups.push({ yearsAgo: m.yearsAgo, items: [m] });
  }
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 32, maxWidth: 640, width: "100%", alignSelf: "center" }}>
      {groups.map((g) => (
        <View key={g.yearsAgo} testID={`on-this-day-${g.yearsAgo}`}>
          <View className="flex-row items-baseline gap-[8px] px-[16px] pb-[4px] pt-[14px]">
            <Txt round className="text-[16px]">
              {memoryTitle(g.yearsAgo)}
            </Txt>
            <Txt tone="sub" className="text-[12px]">
              {monthDayText(new Date((g.items[0].event.created_at ?? 0) * 1000), true)}
            </Txt>
          </View>
          {g.items.map((m) => (
            <NoteRow key={m.event.id} event={m.event} />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}
