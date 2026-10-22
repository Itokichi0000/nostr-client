import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Landscape, skyAt } from "@/components/SkyHeader";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { setComposeSeed } from "@/lib/composeSeed";
import { displayName, formatNumber, snippet } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { dayStart, useDayRecap, type Recap } from "@/nostr/recap";
import { useTheme } from "@/theme/ThemeProvider";

/** 「8:05」 */
const hm = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** 夜の空（ふりかえりはいつ開いても夜の絵） */
const NIGHT = skyAt(new Date(2000, 0, 1, 22));

function Stat({ icon, value, label }: { icon: IconName; value: string; label: string }) {
  return (
    <View className="min-w-[44%] flex-1 gap-[2px] rounded-[16px] bg-chip px-[14px] py-[12px]">
      <View className="flex-row items-center gap-[5px]">
        <Icon name={icon} size={14} tone="accent" weight={2.2} />
        <Txt tone="sub" className="text-[12px] font-bold">
          {label}
        </Txt>
      </View>
      <Txt round className="text-[26px]">
        {value}
      </Txt>
    </View>
  );
}

function Person({ pubkey, n }: { pubkey: string; n: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${displayName(profile, pubkey)}、${n} 回`}
      onPress={() => router.push(`/user/${pubkey}`)}
      className="w-[64px] items-center gap-[4px]"
    >
      <Avatar pubkey={pubkey} size={46} />
      <Txt className="text-center text-[11px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="sub" className="text-[10.5px]">
        {n} 回
      </Txt>
    </Pressable>
  );
}

/** ふりかえりを投稿するときの文 */
function recapText(r: Recap): string {
  const d = new Date(dayStart() * 1000);
  const lines = [
    `${d.getMonth() + 1}/${d.getDate()} ののろし`,
    `上げたのろし ${r.posts}${r.replies ? `（うち返信 ${r.replies}）` : ""}`,
    `♥ ${r.likes} · 🔁 ${r.reposts} · 💬 ${r.repliesIn}${r.sats ? ` · ⚡ ${formatNumber(r.sats)} sats` : ""}`,
    "",
    "#のろし日報",
  ];
  return lines.join("\n");
}

/** 今日のふりかえり：今日上げたのろし・届いた反応・よく交わした人・いちばん燃えた投稿 */
export default function RecapScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const { colors } = useTheme();
  const { recap: r, loading } = useDayRecap(me, true);
  const [width, setWidth] = useState(0);
  const start = new Date(dayStart() * 1000);
  const total = Math.min(6, Math.max(1, r.posts));

  return (
    <ScreenFrame>
      <Window title="今日ののろし" status={`${start.getMonth() + 1}/${start.getDate()} の朝 5 時から`} onClose={goBack}>
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
          <View style={{ height: 150 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
            {width > 0 ? <Landscape sky={NIGHT} height={150} width={width} panel={colors.panel} lit={Math.min(r.posts, total)} total={total} /> : null}
            <View className="absolute left-[16px] top-[18px] gap-[2px]">
              <Txt round className="text-[22px]" style={{ color: "#fff" }}>
                {loading && r.posts === 0 ? "集めています…" : r.posts > 0 ? `${r.posts} 本ののろし` : "今日はまだ静か"}
              </Txt>
              {r.first ? (
                <Txt className="text-[12px] font-bold" style={{ color: "rgba(255,255,255,0.8)" }}>
                  {hm(r.first)} 〜 {hm(r.last ?? r.first)}
                </Txt>
              ) : null}
            </View>
          </View>
          <View className="flex-row flex-wrap gap-[8px] px-[12px] pt-[8px]">
            <Stat icon="flame" value={String(r.posts)} label={r.replies ? `上げた（返信 ${r.replies}）` : "上げたのろし"} />
            <Stat icon="heart" value={String(r.likes)} label="もらったリアクション" />
            <Stat icon="reply" value={String(r.repliesIn)} label="返信・メンション" />
            <Stat icon="repost" value={String(r.reposts)} label="継いでもらった" />
            {r.zaps > 0 ? <Stat icon="zap" value={`${formatNumber(r.sats)}`} label={`sats（${r.zaps} 回の Zap）`} /> : null}
          </View>
          {r.people.length > 0 ? (
            <View className="gap-[10px] px-[16px] pt-[18px]">
              <Txt round className="text-[15px]">
                よく交わした人
              </Txt>
              <View className="flex-row flex-wrap gap-[10px]">
                {r.people.map((p) => (
                  <Person key={p.pubkey} pubkey={p.pubkey} n={p.n} />
                ))}
              </View>
            </View>
          ) : null}
          {r.best ? (
            <View className="gap-[8px] px-[16px] pt-[18px]">
              <Txt round className="text-[15px]">
                いちばん燃えた投稿
              </Txt>
              <Pressable
                accessibilityRole="link"
                onPress={() => router.push(`/thread/${r.best!.id}`)}
                className="gap-[6px] rounded-[16px] rounded-tl-[6px] border border-line p-[12px]"
              >
                <Txt className="text-[14.5px] leading-[22px]" numberOfLines={4}>
                  {snippet(r.best.content, 140)}
                </Txt>
                <View className="flex-row items-center gap-[4px]">
                  <Icon name="flame" size={13} tone="accent" />
                  <Txt tone="accent" className="text-[12px] font-bold">
                    {r.best.n} 件の反応
                  </Txt>
                </View>
              </Pressable>
            </View>
          ) : null}
          {canSign && (r.posts > 0 || r.likes > 0) ? (
            <View className="px-[16px] pt-[22px]">
              <Button
                icon="share"
                label="ふりかえりを投稿する"
                variant="primary"
                onPress={() => {
                  setComposeSeed(recapText(r));
                  router.push("/compose");
                }}
              />
              <Txt tone="sub" className="pt-[6px] text-center text-[11.5px]">
                投稿の前に、文はあとから直せます
              </Txt>
            </View>
          ) : null}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
