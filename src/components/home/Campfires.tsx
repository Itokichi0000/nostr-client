// 焚き火：フォローしている人のあいだで、この 24 時間に盛り上がっている話題（ハッシュタグ）。
// 集まっている人が多いほど炎が大きい。押すとその話題の投稿へ
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { Avatar } from "../Avatar";
import { Icon } from "../icons/Icon";
import { useTheme } from "@/theme/ThemeProvider";
import { Txt } from "../Txt";

type Fire = { tag: string; people: string[] };

const DAY = 86400;
/** 2 人以上が話している話題だけを焚き火にする */
const MIN_PEOPLE = 2;
const MAX_FIRES = 6;

export function useCampfires(events: NDKEvent[]): Fire[] {
  const now = useNow();
  return useMemo(() => {
    const byTag = new Map<string, { label: string; people: Set<string> }>();
    for (const e of events) {
      if ((e.created_at ?? 0) < now - DAY) continue;
      for (const t of e.tags) {
        if (t[0] !== "t" || !t[1]) continue;
        const key = t[1].toLowerCase();
        const entry = byTag.get(key) ?? { label: t[1], people: new Set<string>() };
        entry.people.add(e.pubkey);
        byTag.set(key, entry);
      }
    }
    return [...byTag.values()]
      .filter((f) => f.people.size >= MIN_PEOPLE)
      .sort((a, b) => b.people.size - a.people.size)
      .slice(0, MAX_FIRES)
      .map((f) => ({ tag: f.label, people: [...f.people] }));
  }, [events, now]);
}

/** 焚き火の列の先頭に置く「今日のハイライト」への入り口 */
function HighlightsChip() {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel="今日のハイライト"
      onPress={() => {
        feedback.tap();
        router.push("/highlights");
      }}
      className="flex-row items-center gap-[7px] rounded-[18px] rounded-bl-[6px] bg-accent py-[6px] pl-[10px] pr-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1, boxShadow: `0 3px 10px ${colors.accent}55` })}
    >
      <View className="h-[28px] items-center justify-center">
        <Icon name="trending" size={18} color={colors.page} />
      </View>
      <View className="gap-[1px]">
        <Txt round className="text-[13px] font-extrabold" style={{ color: colors.page }}>
          今日のハイライト
        </Txt>
        <Txt className="text-[11px]" style={{ color: colors.page, opacity: 0.85 }}>
          盛り上がった 10 件
        </Txt>
      </View>
    </Pressable>
  );
}

export function Campfires({ fires }: { fires: Fire[] }) {
  const most = fires[0]?.people.length ?? 1;
  // 焚き火がまだないときは、ハイライトの入り口と短いひとことを 1 行に
  if (fires.length === 0)
    return (
      <View className="flex-row items-center gap-[10px] px-[12px] pb-[10px] pt-[4px]">
        <HighlightsChip />
        <View className="flex-1 flex-row items-center gap-[5px]">
          <Icon name="flame" size={13} tone="sub" />
          <Txt tone="sub" className="flex-1 text-[11.5px] leading-[16px]">
            フォローの人の話題が集まると、ここに焚き火が付きます
          </Txt>
        </View>
      </View>
    );
  return (
    <View className="gap-[6px] pb-[10px] pt-[4px]">
      <View className="flex-row items-center gap-[6px] px-[14px]">
        <Icon name="flame" size={14} tone="accent" />
        <Txt round className="text-[13px]">
          焚き火
        </Txt>
        <Txt tone="sub" className="text-[11.5px]">
          フォローの人が集まっている話題
        </Txt>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}>
        <HighlightsChip />
        {fires.map((f) => {
          // 集まっている人が多いほど炎を大きく（いちばん大きい焚き火を 26）
          const size = 15 + Math.round((11 * f.people.length) / most);
          return (
            <Pressable
              key={f.tag}
              accessibilityRole="link"
              accessibilityLabel={`#${f.tag}、${f.people.length}人`}
              onPress={() => {
                feedback.tap();
                router.push(`/tag/${encodeURIComponent(f.tag)}`);
              }}
              className="flex-row items-center gap-[7px] rounded-[18px] rounded-bl-[6px] bg-soft py-[6px] pl-[8px] pr-[12px]"
              style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
            >
              <View className="h-[28px] w-[26px] items-center justify-end">
                <Icon name="flame" size={size} tone="accent" />
              </View>
              <View className="gap-[1px]">
                <Txt tone="accent" className="text-[13px] font-bold" numberOfLines={1}>
                  #{f.tag}
                </Txt>
                <View className="flex-row items-center gap-[4px]">
                  <View className="flex-row">
                    {f.people.slice(0, 3).map((p, i) => (
                      <View key={p} style={{ marginLeft: i === 0 ? 0 : -6 }}>
                        <Avatar pubkey={p} size={15} border="line" />
                      </View>
                    ))}
                  </View>
                  <Txt tone="sub" className="text-[11px]">
                    {f.people.length} 人
                  </Txt>
                </View>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
