// プロフィールの名刺の部品：よく話すこと・本人の確かめ・のろしの記録（バッジは ProfileBadges.tsx）
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { formatNumber } from "@/lib/format";
import { openUrl } from "@/lib/openUrl";
import { useDiary } from "@/nostr/diary";
import { identityLabel, useIdentities, useIdentityCheck, type Identity } from "@/nostr/identities";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha } from "@/theme/themes";
import { Loading } from "../Cursor";
import { Enter } from "../Enter";
import { Icon, type IconName } from "../icons/Icon";
import { RowPress } from "../motion";
import { Txt } from "../Txt";
import { isEnglish, t } from "@/i18n";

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
  collapsible = false,
  testID,
}: {
  title?: string;
  icon?: IconName;
  /** アイコンの色（なければその人の名刺の色） */
  iconColor?: string;
  right?: ReactNode;
  label?: string;
  children: ReactNode;
  collapsible?: boolean;
  testID?: string;
}) {
  const { colors, light } = useTheme();
  const tint = iconColor ?? colors.accent;
  const intro = useContext(ProfileIntro);
  const [expanded, setExpanded] = useState(false);
  const Header = collapsible ? RowPress : View;
  return (
    <Enter playKey={intro ? "card" : null} kind="fade">
      <View
        accessibilityLabel={label}
        testID={testID}
        // たたんだカードは、押せる見出し（44）だけが残るので、上下の空きを詰める
        className={`gap-[12px] rounded-[22px] bg-panel px-[14px] ${collapsible && !expanded ? "py-[6px]" : "py-[13px]"}`}
        // ぷっくり：淡いふちと、下の厚み（ぼかした影はやめた。投稿の「もちもち」と同じ形）
        style={{ borderWidth: 1.5, borderColor: colors.line, borderBottomWidth: 4, borderBottomColor: mixColor(colors.line, tint, light ? 0.35 : 0.4) }}
      >
        {title ? (
          <Header
            className={`flex-row items-center gap-[9px] ${collapsible ? "min-h-[44px]" : ""}`}
            {...(collapsible ? {
              accessibilityRole: "button" as const,
              accessibilityLabel: expanded ? t("{title}を閉じる", { title }) : t("{title}を開く", { title }),
              accessibilityState: { expanded },
              onPress: () => setExpanded((value) => !value),
            } : {})}
          >
            {icon ? (
              <View
                className="h-[28px] w-[28px] items-center justify-center rounded-[10px]"
                style={{ backgroundColor: withAlpha(tint, 0.16) }}
              >
                <Icon name={icon} size={16} color={tint} weight={2.4} />
              </View>
            ) : null}
            <Txt round className="flex-1 text-[14.5px]" accessibilityRole="header">
              {title}
            </Txt>
            {typeof right === "string" ? (
              <Txt tone="sub" className="shrink text-[11.5px]">
                {right}
              </Txt>
            ) : (
              right
            )}
            {collapsible ? <View style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}><Icon name="chevron-down" size={16} tone="sub" /></View> : null}
          </Header>
        ) : null}
        {!collapsible || expanded ? children : null}
      </View>
    </Enter>
  );
}

/** 3 よく話すこと：最近の投稿のタグから 4 つ。押すと、その人のそのタグの投稿 */
export function TopicTags({ pubkey, events, align = "center" }: { pubkey: string; events: NDKEvent[]; align?: "center" | "left" }) {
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
    // 上の空きはここで持つ（ないときに空きだけ残さない）。寄せは名刺の形（本文）と同じ
    <View className={`mt-[10px] flex-row flex-wrap gap-[6px] ${align === "center" ? "justify-center" : ""}`} accessibilityLabel={t("よく話すこと")}>
      {tags.map((tag) => (
        <Pressable
          key={tag.shown}
          accessibilityRole="link"
          accessibilityLabel={t("よく話すこと #{tag}（{n} 件）。この人の #{tag} の投稿を見る", { tag: tag.shown, n: tag.n })}
          hitSlop={4}
          onPress={() => router.push({ pathname: "/tag/[tag]", params: { tag: tag.shown, author: pubkey } })}
          className="rounded-full bg-soft px-[11px] py-[5px]"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Txt tone="accent" className="text-[12.5px] font-bold" numberOfLines={1}>
            #{tag.shown}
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
      accessibilityLabel={`${service} ${name}${ok ? t("、本人の確認済み") : check === "checking" ? t("、確かめています") : t("、本人の申告（確かめられません）")}`}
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
export function Identities({ pubkey, align = "center" }: { pubkey: string; align?: "center" | "left" }) {
  const list = useIdentities(pubkey);
  if (!list || list.length === 0) return null;
  return (
    <View className={`mt-[10px] flex-row flex-wrap gap-[6px] ${align === "center" ? "justify-center" : ""}`} accessibilityLabel={t("ほかのサービスのアカウント")}>
      {list.map((i) => (
        <IdentityChip key={`${i.platform}:${i.identity}`} identity={i} pubkey={pubkey} />
      ))}
    </View>
  );
}

/** のろしの記録で数える週の数（ラジオたいそうのカードと同じ期間にして、問い合わせを 1 つにまとめる） */
const RECORD_WEEKS = 20;
// 曜日・時間帯の名前は 1 文字・短い言葉で、ほかの画面の言葉と同じ鍵にすると訳がぶつかるので、英語の名前を並べて持つ
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"]; // i18n-ignore（英語は WEEKDAYS_EN）
const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_EN_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** 3 時間ずつの時間帯（曜日 × 時間帯のマス目の列）。名前は「水曜の夜」のように言うため */
const BLOCKS = [
  { from: 0, name: "深夜", en: "late night" }, // i18n-ignore
  { from: 3, name: "明け方", en: "early morning" }, // i18n-ignore
  { from: 6, name: "朝", en: "morning" }, // i18n-ignore
  { from: 9, name: "午前", en: "late morning" }, // i18n-ignore
  { from: 12, name: "昼", en: "midday" }, // i18n-ignore
  { from: 15, name: "夕方", en: "afternoon" }, // i18n-ignore
  { from: 18, name: "夜", en: "evening" }, // i18n-ignore
  { from: 21, name: "夜おそく", en: "late evening" }, // i18n-ignore
];
/** 曜日の名前（日本語は「月」、英語は「Mon」）・長い名前（「月」＋「曜日」で使う。英語は「Monday」）・時間帯の名前 */
const dayShort = (d: number) => (isEnglish() ? WEEKDAYS_EN[d] : WEEKDAYS[d]);
const dayLong = (d: number) => (isEnglish() ? WEEKDAYS_EN_LONG[d] : WEEKDAYS[d]);
const blockName = (b: number) => (isEnglish() ? BLOCKS[b].en : BLOCKS[b].name);
const BAR_H = 52;
const HOUR_BAR_H = 40;

/** 数の並びのいちばん多いところ（同じならはじめのもの）。全部 0 なら -1 */
const peakOf = (xs: number[]) => xs.reduce((best, n, i) => (n > (xs[best] ?? 0) ? i : best), xs.some((n) => n > 0) ? 0 : -1);

/** 縦の棒の並び（曜日・時間帯）。いちばん多いところだけ濃く */
function Bars({ values, height, labels, peak, gap, unit }: { values: number[]; height: number; labels: (string | null)[]; peak: number; gap: number; unit: (i: number) => string }) {
  const { colors } = useTheme();
  const max = Math.max(1, ...values);
  return (
    <View>
      <View className="flex-row items-end" style={{ height, gap }}>
        {values.map((n, i) => (
          <View
            key={i}
            className="flex-1"
            accessibilityLabel={t("{unit}：{n} 投稿", { unit: unit(i), n })}
            style={{
              height: n > 0 ? Math.max(4, Math.round((n / max) * height)) : 3,
              borderRadius: 4,
              backgroundColor: n === 0 ? colors.chip : i === peak ? colors.deep : withAlpha(colors.accent, 0.5),
            }}
          />
        ))}
      </View>
      <View className="flex-row pt-[4px]" style={{ gap }}>
        {labels.map((l, i) => (
          <Txt key={i} tone={i === peak ? "accent" : "sub"} className={`flex-1 text-center text-[10.5px] ${i === peak ? "font-bold" : ""}`} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {l ?? ""}
          </Txt>
        ))}
      </View>
    </View>
  );
}

/** 見出しの小さな札（よく上げる曜日・時間など） */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View className="min-w-[88px] flex-1 gap-[1px] rounded-[14px] bg-chip px-[10px] py-[7px]">
      <Txt tone="sub" className="text-[10.5px]" numberOfLines={1}>
        {label}
      </Txt>
      <Txt round className="text-[14px]" numberOfLines={1}>
        {value}
      </Txt>
    </View>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-[6px]">
      <Txt tone="sub" className="text-[11.5px] font-bold">
        {title}
      </Txt>
      {children}
    </View>
  );
}

/**
 * 7 のろしの記録：この 20 週の投稿を、曜日ごと・時間帯ごと・曜日 × 時間帯で見せる（何曜日の何時ごろによく投稿する人か）。
 * 時刻は見ている人の端末の時刻
 */
export function NoroshiRecord({ pubkey }: { pubkey: string }) {
  const { colors } = useTheme();
  // 名刺の分は短く・少なく取る（開くたびに 1 年ぶんを取りに行かない）
  const { slots, counts, total, loading } = useDiary(pubkey, RECORD_WEEKS * 7, 3);
  const stats = useMemo(() => {
    const byDay = WEEKDAYS.map((_, d) => slots.slice(d * 24, d * 24 + 24).reduce((a, b) => a + b, 0));
    const byHour = Array.from({ length: 24 }, (_, h) => WEEKDAYS.reduce((a, _d, d) => a + (slots[d * 24 + h] ?? 0), 0));
    // 曜日 × 3 時間
    const grid = WEEKDAYS.map((_, d) => BLOCKS.map((b) => slots[d * 24 + b.from] + slots[d * 24 + b.from + 1] + slots[d * 24 + b.from + 2]));
    let cell: { d: number; b: number; n: number } = { d: -1, b: -1, n: 0 };
    grid.forEach((row, d) => row.forEach((n, b) => n > cell.n && (cell = { d, b, n })));
    const activeDays = [...counts.values()].filter((n) => n > 0).length;
    return { byDay, byHour, grid, cell, gridMax: Math.max(1, cell.n), activeDays };
  }, [slots, counts]);
  const dayPeak = peakOf(stats.byDay);
  const hourPeak = peakOf(stats.byHour);
  const { cell } = stats;
  // マス目の左の曜日の列の幅（英語は「Mon」のぶん広く）
  const dayCol = isEnglish() ? 28 : 18;
  const shade = (n: number) => {
    if (n === 0) return colors.chip;
    const r = n / stats.gridMax;
    if (r <= 0.25) return withAlpha(colors.accent, 0.28);
    if (r <= 0.5) return withAlpha(colors.accent, 0.55);
    if (r <= 0.75) return colors.accent;
    return colors.deep;
  };
  const busiest =
    cell.d >= 0
      ? t("{day}曜の{block}（{from}〜{to} 時）", { day: dayLong(cell.d), block: blockName(cell.b), from: BLOCKS[cell.b].from, to: BLOCKS[cell.b].from + 3 })
      : null;
  const summary =
    total === 0
      ? t("この 20 週の投稿はまだありません")
      : t("この {weeks} 週で {total} 投稿。よく投稿するのは {day}曜日、{hour} 時台", { weeks: RECORD_WEEKS, total, day: dayLong(dayPeak), hour: hourPeak }) +
        (busiest ? t("。いちばん多いのは{busiest}", { busiest }) : "");
  return (
    <CardBox
      key={pubkey}
      collapsible
      title={t("のろしの記録")}
      icon="flame"
      right={loading ? <Loading label={t("数えています")} className="text-[11px]" /> : t("{weeks} 週で {n} 投稿", { weeks: RECORD_WEEKS, n: formatNumber(total) })}
      label={t("のろしの記録：{summary}", { summary })}
    >
      {total === 0 && !loading ? (
        <Txt tone="sub" className="text-[12.5px]">
          {t("この {weeks} 週の投稿はまだありません", { weeks: RECORD_WEEKS })}
        </Txt>
      ) : (
        <View className="gap-[14px]">
          <View className="flex-row flex-wrap gap-[6px]">
            <Fact label={t("よく投稿する曜日")} value={dayPeak >= 0 ? t("{day}曜日", { day: dayLong(dayPeak) }) : "—"} />
            <Fact label={t("よく投稿する時間")} value={hourPeak >= 0 ? t("{hour} 時台", { hour: hourPeak }) : "—"} />
            <Fact label={t("投稿した日")} value={t("{n} / {total} 日", { n: stats.activeDays, total: RECORD_WEEKS * 7 })} />
          </View>
          {busiest ? (
            <Txt className="text-[12.5px] leading-[18px]">
              {t("いちばん多いのは")} <Txt round tone="accent" className="text-[12.5px]">{busiest}</Txt>
            </Txt>
          ) : null}

          <Section title={t("曜日ごと")}>
            <Bars values={stats.byDay} height={BAR_H} labels={WEEKDAYS.map((_, d) => dayShort(d))} peak={dayPeak} gap={8} unit={(i) => t("{day}曜日", { day: dayLong(i) })} />
          </Section>

          <Section title={t("時間帯ごと（端末の時刻）")}>
            <Bars
              values={stats.byHour}
              height={HOUR_BAR_H}
              labels={stats.byHour.map((_, h) => (h % 6 === 0 ? `${h}` : h === hourPeak ? `${h}` : null))}
              peak={hourPeak}
              gap={2}
              unit={(h) => t("{hour} 時台", { hour: h })}
            />
          </Section>

          <Section title={t("曜日 × 時間帯")}>
            <View className="gap-[3px]">
              <View className="flex-row items-center gap-[3px]">
                <View style={{ width: dayCol }} />
                {BLOCKS.map((b) => (
                  <Txt key={b.from} tone="sub" className="flex-1 text-center text-[10px]" numberOfLines={1} maxFontSizeMultiplier={1.2}>
                    {b.from}
                  </Txt>
                ))}
              </View>
              {stats.grid.map((row, d) => (
                <View key={d} className="flex-row items-center gap-[3px]">
                  <Txt tone={d === dayPeak ? "accent" : "sub"} className="text-center text-[11px] font-bold" style={{ width: dayCol }} maxFontSizeMultiplier={1.2} numberOfLines={1}>
                    {dayShort(d)}
                  </Txt>
                  {row.map((n, b) => (
                    <View
                      key={b}
                      className="flex-1"
                      accessibilityLabel={t("{day}曜の{block}：{n} 投稿", { day: dayLong(d), block: blockName(b), n })}
                      style={{
                        height: 16,
                        borderRadius: 4,
                        backgroundColor: shade(n),
                        borderWidth: d === cell.d && b === cell.b ? 1.5 : 0,
                        borderColor: colors.fg,
                      }}
                    />
                  ))}
                </View>
              ))}
              <View className="flex-row items-center justify-end gap-[4px] pt-[2px]">
                <Txt tone="sub" className="text-[10px]">
                  {t("少ない")}
                </Txt>
                {[0, 0.25, 0.5, 0.75, 1].map((r) => (
                  <View key={r} style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: shade(r === 0 ? 0 : r * stats.gridMax) }} />
                ))}
                <Txt tone="sub" className="text-[10px]">
                  {t("多い")}
                </Txt>
              </View>
            </View>
          </Section>
        </View>
      )}
    </CardBox>
  );
}
