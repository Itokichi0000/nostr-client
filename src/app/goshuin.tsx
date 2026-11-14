// 御朱印帳。名刺を交換した人（lib/meetings.ts、この端末の中だけ）ごとに、その人の御朱印（公開鍵から決まるハンコ・
// 名前の頭の字・会った日）を 1 ページずつ。新しく会った人ほど前に。押すとその人のプロフィール
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo } from "react";
import { FlatList, Pressable, useWindowDimensions, View } from "react-native";

import { Button } from "@/components/Button";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { GoshuinStamp, SHU, VText } from "@/components/wafu/GoshuinStamp";
import { Window } from "@/components/Window";
import { displayName } from "@/lib/format";
import { japanDay, kanjiDate } from "@/lib/japanDate";
import { useMeetings } from "@/lib/meetings";
import { goBack } from "@/lib/nav";
import { useAccount } from "@/nostr/account";
import { t } from "@/i18n";

const SUMI = "#2b2118";
const WASHI = "#fbf7ee";

function GoshuinPage({ pubkey, at, width }: { pubkey: string; at: number; width: number }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  // プロフィールが読めないうちは、名前の代わりに「印」
  const stampName = profile ? name : "印"; // i18n-ignore（御朱印の絵の文字）
  const date = kanjiDate(japanDay(at * 1000));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name} の御朱印。{date}。押すとプロフィール", { name, date })}
      onPress={() => router.push(`/user/${pubkey}`)}
      style={({ pressed }) => ({ width, opacity: pressed ? 0.85 : 1 })}
    >
      <View
        className="items-center justify-between overflow-hidden rounded-[6px] px-[8px] py-[12px]"
        style={{ height: width * 1.36, backgroundColor: WASHI, borderWidth: 1, borderColor: "#e3d8c2" }}
      >
        {/* 右上に「奉拝」、左下に日付（縦書き） */}
        <View style={{ position: "absolute", right: 8, top: 10 }}>
          <VText text="奉拝" size={12} /* i18n-ignore（御朱印の絵の文字） */ />
        </View>
        <View style={{ position: "absolute", left: 8, bottom: 10 }}>
          <VText text={date.replace(/\s/g, "")} size={9} color="#5a4a3a" />
        </View>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <GoshuinStamp pubkey={pubkey} name={stampName} size={Math.min(96, width * 0.56)} />
        </View>
        <Txt round numberOfLines={1} className="max-w-[80%] text-[14px]" style={{ color: SUMI }}>
          {name}
        </Txt>
      </View>
    </Pressable>
  );
}

export default function GoshuinScreen() {
  const me = useAccount((s) => s.pubkey);
  const met = useMeetings(me);
  const { width } = useWindowDimensions();
  const list = useMemo(
    () =>
      Object.entries(met)
        .sort((a, b) => b[1] - a[1])
        .map(([pubkey, at]) => ({ pubkey, at })),
    [met],
  );
  // 広い画面では真ん中の列の幅（600 ほど）に収める
  const column = Math.min(width, 600);
  const page = Math.floor((column - 16 * 2 - 12) / 2);

  return (
    <ScreenFrame>
      <Window title={t("御朱印帳")} onClose={goBack}>
        <FlatList
          data={list}
          keyExtractor={(x) => x.pubkey}
          numColumns={2}
          columnWrapperStyle={{ gap: 12 }}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          ListHeaderComponent={
            <View className="gap-[4px] pb-[4px]">
              <View className="flex-row items-center gap-[8px]">
                <View className="h-[10px] w-[10px] rounded-[2px]" style={{ backgroundColor: SHU }} />
                <Txt round className="text-[16px]">
                  {list.length > 0 ? t("{n} 人の御朱印", { n: list.length }) : t("御朱印帳")}
                </Txt>
              </View>
              <Txt tone="sub" className="text-[12px] leading-[18px]">
                {t("名刺を交換した人の御朱印が、ここにたまります（この端末の中だけ。リレーには出しません）")}
              </Txt>
            </View>
          }
          ListEmptyComponent={
            <View className="items-center gap-[14px] py-[30px]">
              <View className="items-center justify-center rounded-[6px]" style={{ width: 120, height: 160, backgroundColor: WASHI, borderWidth: 1, borderColor: "#e3d8c2" }}>
                <VText text={t("御朱印帳")} size={16} />
              </View>
              <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
                {t("まだ御朱印がありません。")}{"\n"}{t("会った人と名刺を交換すると、その人の御朱印が入ります")}
              </Txt>
              <Button icon="qr" label={t("自分の名刺を見せる")} onPress={() => me && router.push({ pathname: "/qr/[pubkey]", params: { pubkey: me, mode: "meet" } })} />
            </View>
          }
          renderItem={({ item }) => <GoshuinPage pubkey={item.pubkey} at={item.at} width={page} />}
        />
      </Window>
    </ScreenFrame>
  );
}
