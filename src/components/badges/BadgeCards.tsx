// 投稿・DM の中のバッジ（NIP-58）：naddr（kind 30009）・引用された定義（kind 30009）・証（kind 8）をカードにして、押すとバッジの画面。
// NoteContent を読み込まない（KindCards.tsx から使うため）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { awardCoord, BADGE_DEF_KIND, badgeRoute, coordFromBadgeParam, freshOr, parseBadgeCoord, toBadge, type Badge } from "@/nostr/badges";
import { useFetchEvent } from "@/nostr/eventCache";
import { BadgeArt, BADGE_GOLD } from "./BadgeArt";
import { t } from "@/i18n";

/** 定義のイベントが、その座標の持ち主のものか（naddr の取り寄せは eventLoader が署名を確かめている） */
function defOf(event: NDKEvent | null | undefined, coord: string | null): Badge | null {
  const p = parseBadgeCoord(coord);
  if (!event || !p || event.kind !== BADGE_DEF_KIND || event.pubkey !== p.issuer || (event.tagValue("d") ?? "") !== p.d) return null;
  return freshOr(toBadge(event));
}

function CardShell({ coord, badge, state, line, onLongPress }: { coord: string; badge: Badge | null; state: "loading" | "missing" | "ok"; line?: string; onLongPress?: () => void }) {
  const issuer = parseBadgeCoord(coord)?.issuer ?? "";
  const profile = useProfileValue(issuer || undefined);
  const name = badge?.name ?? (state === "loading" ? t("読み込み中…") : t("バッジが見つかりません"));
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("バッジ「{name}」を開く", { name })}
      onPress={() => router.push(badgeRoute(coord))}
      onLongPress={onLongPress}
      delayLongPress={350}
      className="flex-row items-center gap-[12px] overflow-hidden rounded-[14px] border border-line bg-panel px-[10px] py-[10px]"
    >
      {badge ? <BadgeArt badge={badge} size={52} /> : <BadgeArt badge={{}} size={52} />}
      <View className="flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[5px]">
          <Icon name="award" size={12} color={BADGE_GOLD} />
          <Txt tone="sub" className="text-[11px] font-bold">
            {t("バッジ")}
          </Txt>
        </View>
        <Txt className="text-[14.5px] font-bold" numberOfLines={2}>
          {name}
        </Txt>
        {line ? (
          <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
            {line}
          </Txt>
        ) : badge?.description ? (
          <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
            {badge.description}
          </Txt>
        ) : null}
        {issuer ? (
          <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
            {t("{name} が作ったバッジ · タップで見る", { name: displayName(profile, issuer) })}
          </Txt>
        ) : null}
      </View>
      <Icon name="chevron-right" size={16} tone="sub" />
    </Pressable>
  );
}

/** 投稿の中の naddr（kind 30009）のカード */
export function BadgeAddressCard({ naddr, onLongPress }: { naddr: string; onLongPress?: () => void }) {
  const coord = useMemo(() => coordFromBadgeParam(naddr), [naddr]);
  const event = useFetchEvent(coord ? naddr : false);
  if (!coord) return null;
  const badge = defOf(event, coord);
  return <CardShell coord={coord} badge={badge} state={badge ? "ok" : event === undefined ? "loading" : "missing"} onLongPress={onLongPress} />;
}

/** 引用された定義（kind 30009）のカード（もう取り寄せて署名を確かめたもの） */
export function BadgeDefCard({ event }: { event: NDKEvent }) {
  const coord = `30009:${event.pubkey}:${event.tagValue("d") ?? ""}`;
  return <CardShell coord={coord} badge={defOf(event, coord)} state="ok" />;
}

/** 引用された証（kind 8）のカード。作った人でない人が出した証は、本物として出さない */
export function BadgeAwardCard({ event }: { event: NDKEvent }) {
  const coord = awardCoord(event);
  const def = useFetchEvent(coord ?? false);
  const issuer = useProfileValue(coord ? event.pubkey : undefined);
  if (!coord)
    return (
      <View className="flex-row items-center gap-[8px] rounded-[14px] border border-line bg-chip px-[10px] py-[9px]">
        <Icon name="award" size={14} tone="sub" />
        <Txt tone="sub" className="flex-1 text-[12px]">
          {t("バッジを作った人でない人が出した贈りもの（本物のバッジではありません）")}
        </Txt>
      </View>
    );
  const people = new Set(event.tags.filter((tag) => tag[0] === "p" && /^[0-9a-f]{64}$/.test(tag[1] ?? "")).map((tag) => tag[1])).size;
  const badge = defOf(def, coord);
  return (
    <CardShell
      coord={coord}
      badge={badge}
      state={badge ? "ok" : def === undefined ? "loading" : "missing"}
      line={t("{name} が {n} 人にバッジを贈りました", { name: displayName(issuer, event.pubkey), n: people })}
    />
  );
}
