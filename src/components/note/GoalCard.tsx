// Zap ゴール（NIP-75）のカード：目標・集まった額・人数・締め切り。⚡ でゴールに Zap
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { formatNumber } from "@/lib/format";
import { parseGoal, useGoalProgress } from "@/nostr/goals";

export function GoalCard({ event }: { event: NDKEvent }) {
  const goal = parseGoal(event);
  const p = useGoalProgress(goal);
  const now = useNow();
  if (!goal) return null;
  const pct = Math.min(100, Math.round((p.sats / goal.sats) * 100));
  const closed = !!goal.closedAt && goal.closedAt <= now;
  const left = goal.closedAt && !closed ? Math.ceil((goal.closedAt - now) / 86400) : null;
  return (
    <View className="overflow-hidden rounded-[18px] border border-line bg-panel" accessibilityLabel={`Zap ゴール：${goal.title}。${formatNumber(p.sats)} / ${formatNumber(goal.sats)} sats、${pct}%`}>
      {goal.image ? <Image source={{ uri: goal.image }} style={{ width: "100%", aspectRatio: 2.2 }} contentFit="cover" /> : null}
      <View className="gap-[8px] px-[12px] py-[11px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="target" size={15} tone="accent" />
          <Txt tone="accent" className="text-[12px] font-bold">
            Zap ゴール{closed ? "（締め切りました）" : left !== null ? `・あと ${left} 日` : ""}
          </Txt>
        </View>
        <Txt className="text-[15.5px] font-bold leading-[22px]">{goal.title}</Txt>
        {goal.summary ? (
          <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={3}>
            {goal.summary}
          </Txt>
        ) : null}
        <View className="h-[10px] overflow-hidden rounded-full bg-chip">
          <View className="h-full rounded-full bg-accent" style={{ width: `${Math.max(pct, p.sats > 0 ? 3 : 0)}%` }} />
        </View>
        <View className="flex-row items-center gap-[8px]">
          <Txt round className="text-[17px]" tone="accent">
            {formatNumber(p.sats)}
          </Txt>
          <Txt tone="sub" className="flex-1 text-[12px]">
            / {formatNumber(goal.sats)} sats · {pct}% · {p.people} 人
          </Txt>
          {!closed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="このゴールに Zap する"
              onPress={() => router.push({ pathname: "/zap", params: { event: event.id } })}
              className="flex-row items-center gap-[4px] rounded-full bg-accent px-[12px] py-[6px]"
            >
              <Icon name="zap-filled" size={13} tone="panel" />
              <Txt tone="panel" className="text-[12.5px] font-bold">
                応援する
              </Txt>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
