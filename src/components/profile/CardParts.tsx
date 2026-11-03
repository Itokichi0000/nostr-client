// プロフィールの名刺の部品：よく話すこと・本人の確かめ・のろしの記録（バッジは ProfileBadges.tsx）
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useMinuteNow } from "@/lib/clock";
import { formatNumber } from "@/lib/format";
import { openUrl } from "@/lib/openUrl";
import { useDiary } from "@/nostr/diary";
import { identityLabel, useIdentities, useIdentityCheck, type Identity } from "@/nostr/identities";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha } from "@/theme/themes";
import { Loading } from "../Cursor";
import { Enter } from "../Enter";
import { buildGrid } from "../Diary";
import { Icon, type IconName } from "../icons/Icon";
import { Txt } from "../Txt";

/**
 * プロフィールを開いたときの動きをしてよいか（ProfileView が渡す）。タブを替えて名刺を描き直したときは false
 * （下のカードがもう一度ふわっと出てこないように）
 */
export const ProfileIntro = createContext(true);

/**
 * 名刺の下に並べるカード（色の付いたアイコン・見出し・右の補足・中身）。
 * 中身が届いて出てきたときに、ふわっと現れる（あとから届いたカードが、ぱっと割り込まない）
 */
export function CardBox({
  title,
  icon,
  iconColor,
  right,
  label,
  children,
}: {
  title?: string;
  icon?: IconName;
  /** アイコンの色（なければその人の名刺の色） */
  iconColor?: string;
  right?: ReactNode;
  label?: string;
  children: ReactNode;
}) {
  const { colors, light } = useTheme();
  const tint = iconColor ?? colors.accent;
  const intro = useContext(ProfileIntro);
  return (
    <Enter playKey={intro ? "card" : null} kind="fade">
      <View
        accessibilityLabel={label}
        className="gap-[12px] rounded-[22px] bg-panel px-[14px] py-[13px]"
        // ぷっくり：淡いふちと、下の厚み（ぼかした影はやめた。投稿の「もちもち」と同じ形）
        style={{ borderWidth: 1.5, borderColor: colors.line, borderBottomWidth: 4, borderBottomColor: mixColor(colors.line, tint, light ? 0.35 : 0.4) }}
      >
        {title ? (
          <View className="flex-row items-center gap-[9px]">
            {icon ? (
              <View className="h-[28px] w-[28px] items-center justify-center rounded-[10px]" style={{ backgroundColor: withAlpha(tint, 0.16) }}>
                <Icon name={icon} size={16} color={tint} weight={2.4} />
              </View>
            ) : null}
            <Txt round className="flex-1 text-[14.5px]" accessibilityRole="header">
              {title}
            </Txt>
            {typeof right === "string" ? (
              <Txt tone="sub" className="text-[11.5px]">
                {right}
              </Txt>
            ) : (
              right
            )}
          </View>
        ) : null}
        {children}
      </View>
    </Enter>
  );
}

/** 3 よく話すこと：最近の投稿のタグから 4 つ。押すと、その人のそのタグの投稿 */
export function TopicTags({ pubkey, events }: { pubkey: string; events: NDKEvent[] }) {
  const tags = useMemo(() => {
    const count = new Map<string, { n: number; shown: string }>();
    for (const e of events) {
      if (e.kind !== NDKKind.Text || e.pubkey !== pubkey) continue;
      // 1 つの投稿の同じタグは 1 回だけ数える
      const seen = new Set<string>();
      for (const t of e.tags) {
        if (t[0] !== "t" || typeof t[1] !== "string") continue;
        const shown = t[1].replace(/^#/, "").trim();
        const key = shown.toLowerCase();
        if (!shown || shown.length > 30 || seen.has(key)) continue;
        seen.add(key);
        const cur = count.get(key);
        count.set(key, { n: (cur?.n ?? 0) + 1, shown: cur?.shown ?? shown });
      }
    }
    return [...count.values()]
      .filter((x) => x.n >= 2)
      .sort((a, b) => b.n - a.n)
      .slice(0, 4);
  }, [events, pubkey]);
  if (tags.length === 0) return null;
  return (
    <View className="flex-row flex-wrap justify-center gap-[6px]" accessibilityLabel="よく話すこと">
      {tags.map((t) => (
        <Pressable
          key={t.shown}
          accessibilityRole="link"
          accessibilityLabel={`よく話すこと #${t.shown}（${t.n} 件）。この人の #${t.shown} の投稿を見る`}
          hitSlop={4}
          onPress={() => router.push({ pathname: "/tag/[tag]", params: { tag: t.shown, author: pubkey } })}
          className="rounded-full bg-soft px-[11px] py-[5px]"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Txt tone="accent" className="text-[12.5px] font-bold" numberOfLines={1}>
            #{t.shown}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

/** 本人の確認が取れた印の色（アクセントの色を変えても変えない） */
const VERIFIED_GREEN = "#1f9d55";

function IdentityChip({ identity, pubkey }: { identity: Identity; pubkey: string }) {
  const check = useIdentityCheck(identity, pubkey);
  const { name, service, url } = identityLabel(identity);
  // 確かめて合わなかったものは出さない（なりすましの申告を、本人のものに見せない）
  if (check === "failed") return null;
  const ok = check === "ok";
  return (
    <Pressable
      accessibilityRole={url ? "link" : undefined}
      accessibilityLabel={`${service} ${name}${ok ? "、本人の確認済み" : check === "checking" ? "、確かめています" : "、本人の申告（確かめられません）"}`}
      disabled={!url}
      onPress={url ? () => openUrl(url) : undefined}
      hitSlop={4}
      className="max-w-full flex-row items-center gap-[4px] rounded-full bg-chip px-[9px] py-[4px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {ok ? <Icon name="check" size={12} color={VERIFIED_GREEN} weight={3} /> : null}
      <Txt tone="sub" className="text-[11.5px] font-bold">
        {service}
      </Txt>
      <Txt className="shrink text-[11.5px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
    </Pressable>
  );
}

/** 2 本人の確かめ（NIP-39）。確かめられたものに ✓、確かめようのないものは申告として */
export function Identities({ pubkey }: { pubkey: string }) {
  const list = useIdentities(pubkey);
  if (!list || list.length === 0) return null;
  return (
    <View className="flex-row flex-wrap justify-center gap-[6px]" accessibilityLabel="ほかのサービスのアカウント">
      {list.map((i) => (
        <IdentityChip key={`${i.platform}:${i.identity}`} identity={i} pubkey={pubkey} />
      ))}
    </View>
  );
}

/** のろしの記録で見せる週の数（名刺の幅に収まる分） */
const RECORD_WEEKS = 20;
const CELL_GAP = 3;

/** 7 のろしの記録：この 20 週ほどの投稿をマス目で（濃いほどたくさん投稿した日） */
export function NoroshiRecord({ pubkey }: { pubkey: string }) {
  const { colors } = useTheme();
  // 分にそろえた「いま」（描くたびにマス目を作り直さない）
  const now = useMinuteNow();
  // 名刺の分は短く・少なく取る（開くたびに 1 年ぶんを取りに行かない）
  const { counts, loading } = useDiary(pubkey, RECORD_WEEKS * 7, 3);
  const weeks = useMemo(() => buildGrid(counts, now, RECORD_WEEKS), [counts, now]);
  const total = useMemo(() => weeks.flat().reduce((n, c) => n + c.count, 0), [weeks]);
  const days = useMemo(() => weeks.flat().filter((c) => c.count > 0).length, [weeks]);
  const max = Math.max(1, ...weeks.flat().map((c) => c.count));
  const shade = (n: number) => {
    if (n === 0) return colors.chip;
    const r = n / max;
    if (r <= 0.25) return withAlpha(colors.accent, 0.33);
    if (r <= 0.5) return withAlpha(colors.accent, 0.6);
    if (r <= 0.75) return colors.accent;
    return colors.deep;
  };
  return (
    <CardBox
      title="のろしの記録"
      icon="flame"
      right={loading ? <Loading label="数えています" className="text-[11px]" /> : `${RECORD_WEEKS} 週で ${formatNumber(total)} 投稿 · ${days} 日`}
      label={`のろしの記録：この ${RECORD_WEEKS} 週で ${total} 投稿、${days} 日`}
    >
      <View className="flex-row" style={{ gap: CELL_GAP }}>
        {weeks.map((col, w) => (
          <View key={w} className="flex-1" style={{ gap: CELL_GAP }}>
            {col.map((c) => (
              <View key={c.key} style={{ aspectRatio: 1, borderRadius: 3, backgroundColor: c.future ? "transparent" : shade(c.count) }} />
            ))}
          </View>
        ))}
      </View>
    </CardBox>
  );
}
