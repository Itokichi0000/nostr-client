// 話の輪の看板と、足もとの敷物。同じ話題の人が 1 つの輪に集まっていることと、だれが何を話しているかが一目でわかるように。
// 看板：上の帯（輪の色・種類・人数）・話題（#bitcoin・ラーメン・「今日の勉強会…」）・輪の人の言葉を 3 人まで
// （いま話している人がいちばん上で、輪の色の線と濃い字。話す番が替わると並びも替わる）。
// 押すと輪の人の話の一覧
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { withAlpha } from "@/theme/themes";
import { OUTLINE } from "./pixelArt";
import { arcRadius, bubbleText, signSpot, type Point } from "./plazaModel";
import { usePlaza } from "./plazaStore";
import type { PlazaGroup, TopicKind } from "./plazaTopics";
import { t } from "@/i18n";

const PAPER = "#ffffff";
const WOOD = "#a86e2a";

/** 話題の種類（名前は出すところで t() を通す） */
export const TOPIC_KIND: Record<TopicKind, { icon: IconName; word: string }> = {
  thread: { icon: "reply", word: "やりとり" }, // i18n-ignore
  tag: { icon: "hash", word: "タグ" }, // i18n-ignore
  greeting: { icon: "hand", word: "あいさつ" }, // i18n-ignore
  word: { icon: "quote", word: "話題" }, // i18n-ignore
};

/** 輪の足もとの、輪の色の敷物（人より下） */
export function TopicRug({ center, count, color }: { center: Point; count: number; color: string }) {
  const { rx, ry } = arcRadius(count);
  const w = (rx + 46) * 2;
  const h = Math.max(70, (ry + 34) * 2);
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: center.x - w / 2,
        top: center.y - h / 2 + 6,
        width: w,
        height: h,
        borderRadius: h / 2,
        backgroundColor: withAlpha(color, 0.13),
        borderWidth: 2,
        borderStyle: "dashed",
        borderColor: withAlpha(color, 0.5),
        zIndex: 1,
      }}
    />
  );
}

/** 看板に出す、輪の人の言葉（active はいま話している人） */
function SpeakerLine({ pubkey, group, active, color }: { pubkey: string; group: PlazaGroup; active: boolean; color: string }) {
  const profile = useProfileValue(pubkey);
  const post = group.posts[pubkey];
  const text = useMemo(
    () => (post ? bubbleText(post, (pk) => displayName(useUserProfilesStore.getState().profiles.get(pk), pk), 40).text : ""),
    [post],
  );
  if (!text) return null;
  return (
    <View className="flex-row items-start gap-[5px]" style={{ opacity: active ? 1 : 0.72 }}>
      <View style={{ width: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: active ? color : "transparent" }} />
      <Avatar pubkey={pubkey} size={16} border="line" />
      <Txt className="flex-1 text-[11.5px]" numberOfLines={active ? 2 : 1} style={{ color: OUTLINE, lineHeight: 15 }}>
        <Txt className="text-[11.5px] font-bold" style={{ color: OUTLINE }}>
          {t("{name}：", { name: displayName(profile, pubkey) })}
        </Txt>
        {text}
      </Txt>
    </View>
  );
}

/** 話題の看板（輪の手前に立てる） */
export function TopicSign({
  group,
  center,
  color,
  onPress,
}: {
  group: PlazaGroup;
  center: Point;
  color: string;
  onPress: () => void;
}) {
  const at = signSpot(center, group.members.length);
  const kind = TOPIC_KIND[group.kind];
  const speaker = usePlaza((s) => s.speaking[group.key]);
  const W = 236;
  // いま話している人をいちばん上に、ほかの人を 2 人まで
  const order = speaker && group.members.includes(speaker) ? [speaker, ...group.members.filter((pk) => pk !== speaker)] : group.members;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("話の輪：{name}、{n}人。押すと、それぞれの話", { name: t(group.label), n: group.members.length })}
      onPress={onPress}
      style={{ position: "absolute", left: at.x - W / 2, top: at.y - 22, width: W, alignItems: "center", zIndex: Math.round(at.y) + 40 }}
    >
      <View style={{ width: W, borderWidth: 2, borderColor: OUTLINE, borderRadius: 5, backgroundColor: PAPER, overflow: "hidden" }}>
        <View className="flex-row items-center gap-[4px] px-[7px]" style={{ height: 18, backgroundColor: color }}>
          <Icon name={kind.icon} size={11} color="#ffffff" weight={2.6} />
          <Txt className="flex-1 text-[10px] font-bold" style={{ color: "#ffffff", lineHeight: 13 }}>
            {t(kind.word)}
          </Txt>
          <View className="flex-row">
            {group.members.slice(0, 5).map((pk, i) => (
              <View key={pk} style={{ marginLeft: i === 0 ? 0 : -5 }}>
                <Avatar pubkey={pk} size={13} border="line" />
              </View>
            ))}
          </View>
          <Txt className="text-[10px] font-bold" style={{ color: "#ffffff", lineHeight: 13 }}>
            {t("{n}人", { n: group.members.length })}
          </Txt>
        </View>
        <View className="gap-[3px] px-[8px] pb-[6px] pt-[3px]">
          <Txt round className="text-[13.5px]" numberOfLines={1} style={{ color: OUTLINE, lineHeight: 18 }}>
            {group.label}
          </Txt>
          {order.slice(0, 3).map((pk) => (
            <SpeakerLine key={pk} pubkey={pk} group={group} active={pk === speaker} color={color} />
          ))}
        </View>
      </View>
      {/* 看板の脚（ドットの棒 2 本） */}
      <View style={{ flexDirection: "row", gap: 60 }}>
        <View style={{ width: 4, height: 8, backgroundColor: WOOD, borderLeftWidth: 1, borderRightWidth: 1, borderColor: OUTLINE }} />
        <View style={{ width: 4, height: 8, backgroundColor: WOOD, borderLeftWidth: 1, borderRightWidth: 1, borderColor: OUTLINE }} />
      </View>
    </Pressable>
  );
}
