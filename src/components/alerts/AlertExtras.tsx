// 通知の一覧で、足した種類（バッジ・出欠・投票の答え）の言葉・印・中身・開く先（Amethyst・通知と投稿のまとまり）
import { useMemo } from "react";

import type { IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { cleanName } from "@/lib/format";
import type { AlertItem, AlertType } from "@/nostr/alerts";
import { badgeRoute, parseBadgeCoord } from "@/nostr/badges";
import { useFetchEvent } from "@/nostr/eventCache";
import { t } from "@/i18n";

/** アバターの右下の印（alerts.tsx の BADGE に足す） */
export const EXTRA_BADGES: Record<"badge" | "rsvp" | "vote", { icon: IconName; bg: string }> = {
  badge: { icon: "award", bg: "#d4a017" },
  rsvp: { icon: "calendar", bg: "#e8573a" },
  vote: { icon: "poll", bg: "#5b7cfa" },
};

// 出すときに t() で訳す
// i18n-ignore
const RSVP_VERB = { accepted: "が参加します", tentative: "がたぶん参加します", declined: "が欠席します" } as const;

/** 足した種類の「〜が…」の言葉（ほかの種類は undefined） */
export function extraVerb(item: AlertItem): string | undefined {
  switch (item.type as AlertType) {
    case "badge":
      return t("がバッジを贈りました");
    case "rsvp":
      return t(RSVP_VERB[item.status ?? "accepted"]);
    case "vote":
      return t("が投票しました");
    default:
      return undefined;
  }
}

/** 押したときに開く先（ほかの種類は undefined で、いつもの開き方） */
export function extraAlertRoute(item: AlertItem): string | undefined {
  // バッジはそのバッジの画面（座標が読めなければ、もらったバッジの一覧）
  if (item.type === "badge") return parseBadgeCoord(item.coord) ? badgeRoute(item.coord!) : "/badges";
  if (item.type === "rsvp") return "/events";
  return undefined;
}

/** 座標（kind:pubkey:d）を読む条件 */
function coordFilter(coord: string | undefined) {
  if (!coord) return null;
  const [kind, pubkey, ...d] = coord.split(":");
  if (!/^[0-9a-f]{64}$/.test(pubkey ?? "") || !/^\d+$/.test(kind ?? "")) return null;
  return { kinds: [Number(kind)], authors: [pubkey], "#d": [d.join(":")] };
}

/** バッジの名前・予定の題名（読めたら） */
function CoordTitle({ coord, kind }: { coord?: string; kind: "badge" | "rsvp" }) {
  const filter = useMemo(() => coordFilter(coord), [coord]);
  const event = useFetchEvent(filter);
  const name = event ? cleanName(event.tagValue(kind === "badge" ? "name" : "title") ?? event.tagValue("name") ?? "").slice(0, 80) : "";
  if (!name) return null;
  return (
    <Txt tone="sub" className="text-[13px]" numberOfLines={1}>
      {kind === "badge" ? "🏅 " : "📅 "}
      {name}
    </Txt>
  );
}

/** 本文の代わりに出すもの（バッジの名前・予定の題名） */
export function ExtraAlertBody({ item }: { item: AlertItem }) {
  if (item.type === "badge") return <CoordTitle coord={item.coord} kind="badge" />;
  if (item.type === "rsvp") return <CoordTitle coord={item.coord} kind="rsvp" />;
  return null;
}

