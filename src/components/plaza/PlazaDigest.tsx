// 広場のようすを一目でわかるようにする部品：
// ・話題のカード（広場の上に横に並ぶ）：話題・人数・顔ぶれ・その輪の人が書いたこと 2 行・いつから。押すとその輪へ、長押しで輪の人の一覧
// ・「ひとりで話している人」のカード：話の輪に入っていない人の、新しいひとこと
// ・広場のようす（一覧）：話題ごとに、だれが何を書いたかを全部並べる。押すとその人に話しかける
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { memo, useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { displayName, relativeTime } from "@/lib/format";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { bubbleText, type Point, type Voice } from "./plazaModel";
import { usePlaza } from "./plazaStore";
import type { PlazaGroup } from "./plazaTopics";
import { TOPIC_KIND } from "./TopicSign";
import { t } from "@/i18n";

export type Circle = { group: PlazaGroup; spot: number; center: Point; color: string };

/** カードの幅（スマホで 1 枚半ほど見え、横にすべらせると次の話題が出る） */
const CARD_W = 236;

const nameOf = (pk: string) => displayName(useUserProfilesStore.getState().profiles.get(pk), pk);
export const lineOf = (post: NDKEvent | undefined, max = 44) => (post ? bubbleText(post, nameOf, max).text : "");

/** 「名前：ひとこと」の 1 行。highlight はいま話している人 */
const Line = memo(function Line({ pubkey, post, highlight, color }: { pubkey: string; post?: NDKEvent; highlight?: boolean; color: string }) {
  const profile = useProfileValue(pubkey);
  const text = useMemo(() => lineOf(post, 40), [post]);
  if (!text) return null;
  return (
    <View className="flex-row items-center gap-[5px]">
      <View style={{ width: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: highlight ? color : "transparent" }} />
      <Avatar pubkey={pubkey} size={16} border="line" />
      <Txt className="flex-1 text-[11.5px]" numberOfLines={1} style={{ lineHeight: 15 }}>
        <Txt className="text-[11.5px] font-bold">{t("{name}：", { name: displayName(profile, pubkey) })}</Txt>
        <Txt tone={highlight ? "fg" : "sub"} className="text-[11.5px]">
          {text}
        </Txt>
      </Txt>
    </View>
  );
});

/** 輪の人を、いま話している人から順に並べる */
function bySpeaker(group: PlazaGroup, speaker?: string): string[] {
  return speaker && group.members.includes(speaker) ? [speaker, ...group.members.filter((pk) => pk !== speaker)] : group.members;
}

/** 輪でいちばん古い投稿の時刻（「15 分前から」） */
const sinceOf = (group: PlazaGroup) => Math.min(...Object.values(group.posts).map((p) => p.created_at ?? Infinity));

function TopicCard({ circle, onPress, onLongPress }: { circle: Circle; onPress: () => void; onLongPress: () => void }) {
  const { colors } = useTheme();
  const now = useNow();
  const { group, color } = circle;
  const speaker = usePlaza((s) => s.speaking[group.key]);
  const kind = TOPIC_KIND[group.kind];
  const order = bySpeaker(group, speaker);
  const since = sinceOf(group);
  // 読み上げ用のまとめ。名前はプロフィールが届いたら読み直す（文字列で比べるので、ほかの人のプロフィールでは描き直さない）
  const names = useUserProfilesStore((st) => order.slice(0, 3).map((pk) => displayName(st.profiles.get(pk), pk)).join("\u0000"));
  const summary = names
    .split("\u0000")
    .map((name, i) => t("{name}：{text}", { name, text: lineOf(group.posts[order[i]], 30) }))
    .join(t("／"));
  return (
    <Pressable
      accessibilityRole="button"
      // 先頭は「話題 N人」（「いまの話題」の札と同じ読み方。自動の確認もこれで探す）
      accessibilityLabel={t("{name} {n}人。{summary}", { name: t(group.label), n: group.members.length, summary })}
      accessibilityHint={t("押すと、その話の輪へ。長押しで、輪の人の一覧")}
      // 読み上げの利用者も、長押しの操作（輪の人の一覧）を選べるように
      accessibilityActions={[{ name: "longpress", label: t("輪の人の一覧") }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "longpress") onLongPress();
      }}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={400}
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <View style={{ width: CARD_W, borderRadius: 16, borderWidth: 2, borderColor: color, backgroundColor: withAlpha(colors.panel, 0.96), overflow: "hidden" }}>
        <View className="flex-row items-center gap-[5px] px-[9px]" style={{ height: 24, backgroundColor: withAlpha(color, 0.16) }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
          <Icon name={kind.icon} size={12} color={color} weight={2.6} />
          <Txt className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
            {t(group.label)}
          </Txt>
          <Txt tone="sub" className="text-[10.5px]">
            {Number.isFinite(since) ? t("{time}から", { time: relativeTime(since, now) }) : ""}
          </Txt>
        </View>
        <View className="gap-[4px] px-[9px] pb-[8px] pt-[6px]">
          <View className="flex-row items-center">
            {group.members.slice(0, 7).map((pk, i) => (
              <View key={pk} style={{ marginLeft: i === 0 ? 0 : -6 }}>
                <Avatar pubkey={pk} size={20} border="panel" />
              </View>
            ))}
            <Txt tone="sub" className="ml-[6px] text-[11px] font-bold">
              {kind.word === "あいさつ" ? t("{n}人があいさつ", { n: group.members.length }) : t("{n}人が話しています", { n: group.members.length })}
            </Txt>
            {/* 長押しで輪の人の一覧が出る手がかり（文は足さない。カードの高さは変えない） */}
            <View style={{ flex: 1 }} />
            <Icon name="list" size={12} tone="sub" />
          </View>
          {order.slice(0, 2).map((pk, i) => (
            <Line key={pk} pubkey={pk} post={group.posts[pk]} highlight={i === 0 && pk === speaker} color={color} />
          ))}
        </View>
      </View>
    </Pressable>
  );
}

/** 話の輪に入っていない人のカード（新しいひとことから 2 人分） */
function LonersCard({ loners, voices, onPress }: { loners: string[]; voices: Map<string, Voice>; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("ひとりで話している人 {n}人。押すと、広場のようすの一覧", { n: loners.length })}
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <View style={{ width: CARD_W, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: withAlpha(colors.panel, 0.96), overflow: "hidden" }}>
        <View className="flex-row items-center gap-[5px] px-[9px]" style={{ height: 24, backgroundColor: colors.chip }}>
          <Icon name="quote" size={12} tone="sub" weight={2.4} />
          <Txt className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
            {t("ひとりで話している人")}
          </Txt>
          <Txt tone="sub" className="text-[10.5px]">
            {t("{n}人", { n: loners.length })}
          </Txt>
        </View>
        <View className="gap-[4px] px-[9px] pb-[8px] pt-[6px]">
          {loners.slice(0, 3).map((pk) => (
            <Line key={pk} pubkey={pk} post={voices.get(pk)?.posts[0]} color={colors.line} />
          ))}
        </View>
      </View>
    </Pressable>
  );
}

/** 広場の上に横に並べる、話題のカード */
export function TopicCards({
  circles,
  loners,
  voices,
  onJump,
  onOpenGroup,
  onOpenAll,
}: {
  circles: Circle[];
  loners: string[];
  voices: Map<string, Voice>;
  onJump: (c: Circle) => void;
  onOpenGroup: (g: PlazaGroup) => void;
  onOpenAll: () => void;
}) {
  return (
    <ScrollView
      scrollsToTop={false}
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={t("いまの話題")}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 10 }}
      style={{ flexGrow: 0, flexShrink: 0 }}
    >
      {circles.map((c) => (
        <TopicCard key={c.group.key} circle={c} onPress={() => onJump(c)} onLongPress={() => onOpenGroup(c.group)} />
      ))}
      {loners.length > 0 ? <LonersCard loners={loners} voices={voices} onPress={onOpenAll} /> : null}
    </ScrollView>
  );
}

/** 一覧の 1 人：アイコン・名前・時刻・ひとこと（2 行まで） */
const OverviewRow = memo(function OverviewRow({ pubkey, post, onPress }: { pubkey: string; post?: NDKEvent; onPress: (pk: string) => void }) {
  const profile = useProfileValue(pubkey);
  const now = useNow();
  const text = useMemo(() => lineOf(post, 90), [post]);
  const name = displayName(profile, pubkey);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name}：{text}。押すと話しかける", { name, text })}
      onPress={() => onPress(pubkey)}
      className="flex-row gap-[10px] px-[14px] py-[8px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Avatar pubkey={pubkey} size={34} />
      <View className="flex-1 gap-[1px]">
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[13.5px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]">
            {post?.created_at ? relativeTime(post.created_at, now) : ""}
          </Txt>
        </View>
        <Txt className="text-[13px] leading-[19px]" numberOfLines={2}>
          {text || t("（ことばのない投稿）")}
        </Txt>
      </View>
    </Pressable>
  );
});

/** 広場のようす：話題ごとに、だれが何を書いたかを全部並べる */
export function PlazaOverview({
  circles,
  loners,
  voices,
  bottomInset,
  onPick,
  onJump,
  onClose,
}: {
  circles: Circle[];
  loners: string[];
  voices: Map<string, Voice>;
  bottomInset: number;
  onPick: (pk: string) => void;
  onJump: (c: Circle) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const talkers = circles.reduce((n, c) => n + c.group.members.length, 0);
  return (
    <View
      accessibilityLabel={t("広場のようす")}
      className="absolute left-[8px] right-[8px] top-[50px] overflow-hidden rounded-[20px]"
      style={{ bottom: 8 + bottomInset, backgroundColor: withAlpha(colors.panel, 0.98), borderWidth: 1, borderColor: colors.line, zIndex: 100000 }}
    >
      <View className="flex-row items-center gap-[8px] border-b border-line px-[14px] py-[10px]">
        <Icon name="list" size={16} tone="accent" />
        <View className="flex-1">
          <Txt className="text-[14.5px] font-bold">{t("広場のようす")}</Txt>
          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
            {circles.length > 0 ? t("話題 {c} つ・{t}人が話の輪に・ひとりで {l}人", { c: circles.length, t: talkers, l: loners.length }) : t("{n}人がそれぞれ話しています", { n: loners.length })}
          </Txt>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t("広場のようすを閉じる")} hitSlop={10} onPress={onClose} className="h-[32px] w-[32px] items-center justify-center rounded-full bg-chip">
          <Icon name="close" size={16} tone="fg" />
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
        {circles.map((c) => {
          const kind = TOPIC_KIND[c.group.kind];
          return (
            <View key={c.group.key} className="pt-[8px]">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("話題：{name}、{n}人。押すと、その輪へ", { name: t(c.group.label), n: c.group.members.length })}
                onPress={() => onJump(c)}
                className="mx-[10px] flex-row items-center gap-[6px] rounded-full px-[10px] py-[6px]"
                style={{ backgroundColor: withAlpha(c.color, 0.14) }}
              >
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.color }} />
                <Icon name={kind.icon} size={13} color={c.color} weight={2.6} />
                <Txt className="flex-1 text-[13px] font-bold" numberOfLines={1}>
                  {t(c.group.label)}
                </Txt>
                <Txt tone="sub" className="text-[11.5px] font-bold">
                  {t("{kind}・{n}人", { kind: t(kind.word), n: c.group.members.length })}
                </Txt>
                <Icon name="target" size={13} tone="sub" />
              </Pressable>
              {c.group.members.map((pk) => (
                <OverviewRow key={pk} pubkey={pk} post={c.group.posts[pk]} onPress={onPick} />
              ))}
            </View>
          );
        })}
        {loners.length > 0 ? (
          <View className="pt-[8px]">
            <View className="mx-[10px] flex-row items-center gap-[6px] rounded-full bg-chip px-[10px] py-[6px]">
              <Icon name="quote" size={13} tone="sub" />
              <Txt className="flex-1 text-[13px] font-bold">{t("ひとりで話している人")}</Txt>
              <Txt tone="sub" className="text-[11.5px] font-bold">
                {t("{n}人", { n: loners.length })}
              </Txt>
            </View>
            {loners.map((pk) => (
              <OverviewRow key={pk} pubkey={pk} post={voices.get(pk)?.posts[0]} onPress={onPick} />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
