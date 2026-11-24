// 焚き火：フォローしている人のあいだで、この 24 時間に盛り上がっている話題（ハッシュタグ）。
// 集まっている人が多いほど炎が大きい。押すとその話題の投稿へ
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useMinuteNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { Avatar } from "../Avatar";
import { Enter } from "../Enter";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { t } from "@/i18n";

type Fire = { tag: string; people: string[] };

const DAY = 86400;
/** 2 人以上が話している話題だけを焚き火にする */
const MIN_PEOPLE = 2;
const MAX_FIRES = 6;

export function useCampfires(events: NDKEvent[]): Fire[] {
  const now = useMinuteNow();
  // 焚き火には集まった人のアイコンを出すので、署名を確かめた投稿だけで数える。ホームの投稿は出すときに確かめる
  // （verifyShown.ts）ので、この 24 時間のタグの付いた投稿だけを確かめに回す（全部の投稿は確かめない）
  const tagged = useMemo(
    () => events.filter((e) => (e.created_at ?? 0) >= now - DAY && e.tags.some((t) => t[0] === "t" && !!t[1])),
    [events, now],
  );
  const checked = useVerifiedOnly(tagged);
  return useMemo(() => {
    const byTag = new Map<string, { label: string; people: Set<string> }>();
    for (const e of checked) {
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
  }, [checked]);
}

export function Campfires({ fires }: { fires: Fire[] }) {
  const most = fires[0]?.people.length ?? 1;
  // 焚き火がまだないときは何も出さない（今日のハイライトは、ホームのタブ「ハイライト」）
  if (fires.length === 0) return null;
  // 焚き火の列が出てくるときは、ふわっと（読み込んだ投稿から数えるので、少しあとから一覧の上に入ってくる。ぱっと出さない）
  return (
    <Enter playKey="fires" kind="fade" style={FIRES_ROW}>
      <View className="flex-row items-center gap-[6px] px-[14px]">
        <Icon name="flame" size={14} tone="accent" />
        <Txt round className="text-[13px]">
          {t("焚き火")}
        </Txt>
        <Txt tone="sub" className="text-[11.5px]" numberOfLines={1} style={{ flexShrink: 1 }}>
          {t("フォローの人が集まっている話題")}
        </Txt>
      </View>
      <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}>
        {fires.map((f) => {
          // 集まっている人が多いほど炎を大きく（いちばん大きい焚き火を 26）
          const size = 15 + Math.round((11 * f.people.length) / most);
          return (
            <Pressable
              key={f.tag}
              accessibilityRole="link"
              accessibilityLabel={t("#{tag}、{n}人", { tag: f.tag, n: f.people.length })}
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
                      <View key={p} style={{ marginLeft: i === 0 ? 0 : -7 }}>
                        <Avatar pubkey={p} size={20} border="line" />
                      </View>
                    ))}
                  </View>
                  <Txt tone="sub" className="text-[12px]">
                    {t("{n} 人", { n: f.people.length })}
                  </Txt>
                </View>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </Enter>
  );
}

/** 焚き火の列の並び（見出しと焚き火のあいだ・上下の余白） */
const FIRES_ROW = { gap: 6, paddingBottom: 10, paddingTop: 4 } as const;
