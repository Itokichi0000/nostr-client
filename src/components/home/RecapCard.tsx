// 夜のホームに出す「今日ののろし」：今日上げた数と届いた反応をひと目で。押すとふりかえりの画面へ
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { useNow } from "@/lib/clock";
import { kv } from "@/lib/kv";
import { formatNumber } from "@/lib/format";
import { dayStart, isRecapTime, useDayRecap } from "@/nostr/recap";
import { Icon, type IconName } from "../icons/Icon";
import { Txt } from "../Txt";

const dismissKey = (me: string, day: number) => `sats-os-nostr.recap.dismissed.${me}.${day}`;

function Mini({ icon, n }: { icon: IconName; n: string }) {
  return (
    <View className="flex-row items-center gap-[3px]">
      <Icon name={icon} size={12} color="#ffd9b8" weight={2.2} />
      <Txt className="text-[12px] font-bold" style={{ color: "#fff" }}>
        {n}
      </Txt>
    </View>
  );
}

export function RecapCard({ me }: { me: string | null }) {
  const now = useNow();
  const day = dayStart(new Date(now * 1000));
  const [dismissed, setDismissed] = useState(() => (me ? kv.getItem(dismissKey(me, day)) === "1" : true));
  const show = !!me && isRecapTime(new Date(now * 1000)) && !dismissed;
  const { recap: r } = useDayRecap(me, show);
  if (!show || (r.posts === 0 && r.likes === 0 && r.repliesIn === 0)) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`今日ののろし：${r.posts} 本、リアクション ${r.likes}、返信 ${r.repliesIn}。押すとふりかえり`}
      onPress={() => router.push("/recap")}
      className="mx-[12px] mb-[12px] flex-row items-center gap-[12px] rounded-[20px] rounded-tl-[6px] px-[14px] py-[12px]"
      // 地の色は関数の style にしない（NativeWind が落とすことがある）
      style={{ experimental_backgroundImage: "linear-gradient(120deg, #1d1240, #3b2270 60%, #a2477f)", backgroundColor: "#2f1a5c" }}
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.12)" }}>
        <Icon name="moon" size={20} color="#fff6d6" />
      </View>
      <View className="flex-1 gap-[4px]">
        <Txt round className="text-[14.5px]" style={{ color: "#fff" }}>
          今日ののろし · {r.posts} 本
        </Txt>
        <View className="flex-row flex-wrap gap-[10px]">
          <Mini icon="heart" n={String(r.likes)} />
          <Mini icon="reply" n={String(r.repliesIn)} />
          <Mini icon="repost" n={String(r.reposts)} />
          {r.sats > 0 ? <Mini icon="zap" n={formatNumber(r.sats)} /> : null}
        </View>
      </View>
      <View style={{ marginRight: 16 }}>
        <Icon name="chevron-right" size={18} color="#fff" />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="今日はもう出さない"
        hitSlop={8}
        onPress={() => {
          if (me) kv.setItem(dismissKey(me, day), "1");
          setDismissed(true);
        }}
        className="absolute right-[6px] top-[6px] h-[22px] w-[22px] items-center justify-center rounded-full"
        style={{ backgroundColor: "rgba(255,255,255,0.14)" }}
      >
        <Icon name="close" size={11} color="#fff" />
      </Pressable>
    </Pressable>
  );
}
