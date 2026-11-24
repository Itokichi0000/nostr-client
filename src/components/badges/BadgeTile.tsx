// バッジ 1 つのマス（絵と名前）。押すとバッジの画面。プロフィールのカード・その人のバッジの一覧・さがすで使う
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";

import { MOTION, Squish } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { displayName, relativeTime } from "@/lib/format";
import { badgeRoute, type Badge } from "@/nostr/badges";
import { BadgeArt } from "./BadgeArt";
import { isEnglish, t } from "@/i18n";

/** 「3日前」「10/16」「たったいま」（もらった・贈った時刻） */
export function agoText(at: number | undefined): string {
  const r = relativeTime(at);
  if (!r) return "";
  // 英語：「just now」「3m ago」「Mar 4」（relativeTime の形に合わせる）
  if (isEnglish()) {
    if (r === "いま" || /^now$/i.test(r)) return "just now";
    return /^\d+\s?[a-z]{1,4}$/i.test(r) ? `${r} ago` : r;
  }
  if (r === "いま") return "たったいま"; // i18n-ignore（日本語のときだけ）
  return /[分間日]$/.test(r) ? `${r}前` : r; // i18n-ignore（日本語のときだけ）
}

/** 「3日前にもらいました」「たったいまもらいました」（英語は「Received 3d ago」。verb は t() で訳したもの） */
export function whenText(at: number | undefined, verb: string): string {
  const a = agoText(at);
  if (isEnglish()) return a ? `${verb} ${a}` : verb;
  if (a === "たったいま") return `たったいま${verb}`; // i18n-ignore（日本語のときだけ）
  return a.endsWith("前") ? `${a}に${verb}` : `${a} に${verb}`; // i18n-ignore（日本語のときだけ）
}

/** 作った人の名前（小さく） */
export function IssuerName({ pubkey, prefix = "", className = "text-[11px]" }: { pubkey: string; prefix?: string; className?: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <Txt tone="sub" className={className} numberOfLines={1}>
      {prefix}
      {displayName(profile, pubkey)}
    </Txt>
  );
}

export function BadgeTile({
  badge,
  size = 58,
  width = 66,
  showIssuer,
  nameLines,
  extra,
  label,
}: {
  badge: Badge;
  size?: number;
  width?: number;
  /** 名前の下に作った人の名前 */
  showIssuer?: boolean;
  /** 名前の行数の上限（渡さなければ、作った人を出すとき 2 行・ほかは 1 行） */
  nameLines?: number;
  /** 名前の下に足すもの（もらった人の数など） */
  extra?: ReactNode;
  label?: string;
}) {
  return (
    <Squish
      to={MOTION.pressIcon}
      accessibilityRole="button"
      accessibilityLabel={label ?? t("バッジ：{name}", { name: badge.name })}
      onPress={() => router.push(badgeRoute(badge.coord))}
      style={{ width }}
      faceStyle={{ alignItems: "center", gap: 5 }}
    >
      <BadgeArt badge={badge} size={size} />
      <View className="items-center gap-[1px]" style={{ width }}>
        <Txt className={`text-center text-[11px] font-bold ${nameLines && nameLines > 1 ? "leading-[14px]" : ""}`} numberOfLines={nameLines ?? (showIssuer ? 2 : 1)} style={{ width }}>
          {badge.name}
        </Txt>
        {showIssuer ? <IssuerName pubkey={badge.issuer} className="text-center text-[10.5px]" /> : null}
        {extra}
      </View>
    </Squish>
  );
}
