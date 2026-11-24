// ラジオ体操のハンコカード：日本時間の朝（5〜10 時）に投稿した日に、ハンコが押される。
// 夏休み（7/20〜8/31）は「なつやすみ」のカード、それ以外は「今月」のカード。その期間に朝の投稿が 1 日もなければ出さない。
// 数えるのは、名刺の「のろしの記録」と同じ問い合わせ（useDiary の同じ期間）なので、リレーへの問い合わせは増えない
import { useFollows } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useMemo } from "react";
import { View } from "react-native";

import badgeArt from "../../../assets/badges/radio-taiso.png";
import { Button } from "@/components/Button";
import { Txt } from "@/components/Txt";
import { useAccount } from "@/nostr/account";
import { streakOf, TAISO_DAYS, TAISO_OFFICIAL, useTaisoAward } from "@/nostr/taiso";
import { useNow } from "@/lib/clock";
import { jstDayKey, useDiary } from "@/nostr/diary";
import { withAlpha } from "@/theme/themes";
import { useTheme } from "@/theme/ThemeProvider";
import { CardBox } from "./CardParts";
import { isEnglish, t } from "@/i18n";

const JST = 9 * 3600_000;

/** 日本時間の年・月（1〜12）・日・時 */
function jstParts(date: Date): { year: number; month: number; day: number; hour: number } {
  const d = new Date(date.getTime() + JST);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours() };
}

/** 名刺の「のろしの記録」と同じ（20 週・3 回まで）。同じにしておくと、問い合わせを 1 つにまとめられる（diary.ts の load） */
const DAYS = 20 * 7;
const PAGES = 3;
/** ハンコの朱色（絵の色） */
const SHU = "#d9412b";
const WEEK = ["日", "月", "火", "水", "木", "金", "土"]; // i18n-ignore（英語は WEEK_EN）
const WEEK_EN = ["S", "M", "T", "W", "T", "F", "S"];
/** マスの高さ（カードが縦に長くなりすぎないように） */
const CELL = 34;

type Cell = { key: string; day: number; future: boolean; today: boolean } | null;

/** カードの日付（日本時間）。夏休みは 7/20〜8/31、それ以外は今月の 1 日から月末まで */
function cardDays(nowSec: number): { title: string; summer: boolean; cells: Cell[] } {
  const { year, month, day } = jstParts(new Date(nowSec * 1000));
  const summer = (month === 7 && day >= 20) || month === 8;
  const start = summer ? Date.UTC(year, 6, 20) : Date.UTC(year, month - 1, 1);
  const end = summer ? Date.UTC(year, 7, 31) : Date.UTC(year, month, 0);
  const todayKey = jstDayKey(nowSec);
  const cells: Cell[] = [];
  // 曜日の列にそろえる（1 日目の曜日のぶん、前をあける）
  for (let i = 0; i < new Date(start).getUTCDay(); i++) cells.push(null);
  for (let ms = start; ms <= end; ms += 86400_000) {
    const d = new Date(ms);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    cells.push({ key, day: d.getUTCDate(), future: key > todayKey, today: key === todayKey });
  }
  while (cells.length % 7) cells.push(null);
  return { title: summer ? t("なつやすみ ラジオたいそう") : t("{month}月の ラジオたいそう", { month }), summer, cells };
}

/** 朱色のハンコ（少しかたむけて） */
function Hanko() {
  return (
    <View
      style={{
        width: 24,
        height: 24,
        borderRadius: 12,
        borderWidth: 2,
        borderColor: SHU,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: withAlpha(SHU, 0.08),
        transform: [{ rotate: "-14deg" }],
      }}
    >
      <Txt maxFontSizeMultiplier={1} style={{ color: SHU, fontSize: 12, lineHeight: 15, fontWeight: "900" }}>
        出{/* i18n-ignore（ハンコの絵の文字） */}
      </Txt>
    </View>
  );
}

const ymd = (sec: number) => {
  const d = new Date(sec * 1000 + 9 * 3600_000);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

/**
 * 皆勤賞（公式アカウントの見張り番が贈る NIP-58 のバッジ）。もらった人には印、まだの人には「あと何日」。
 * sats のことはアプリの中では書かない（App Store のガイドライン 3.1.5）
 */
function TaisoStatus({ pubkey, mornings, today }: { pubkey: string; mornings: Set<string>; today: string }) {
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const award = useTaisoAward(pubkey);
  if (!TAISO_OFFICIAL) return null;
  const isMe = pubkey === me;
  if (award) {
    return (
      <View className="mt-[6px] flex-row items-center gap-[10px] rounded-[14px] px-[10px] py-[8px]" style={{ backgroundColor: withAlpha(SHU, 0.08) }} accessibilityLabel={t("ラジオたいそう皆勤賞。{date} にもらいました", { date: ymd(award) })}>
        <Image source={badgeArt} style={{ width: 44, height: 44 }} contentFit="contain" />
        <View className="flex-1 gap-[1px]">
          <Txt round style={{ color: SHU }} className="text-[14px]">
            {t("ラジオたいそう皆勤賞")}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]">
            {t("{date} にもらいました", { date: ymd(award) })}
          </Txt>
        </View>
      </View>
    );
  }
  const streak = streakOf(mornings, today);
  const left = Math.max(0, TAISO_DAYS - streak);
  const joined = isMe ? follows.has(TAISO_OFFICIAL) || me === TAISO_OFFICIAL : true;
  return (
    <View className="mt-[6px] gap-[6px]" accessibilityLabel={t("皆勤賞まで あと {left} 日（いま {streak} 日つづいています）", { left, streak })}>
      <View className="flex-row items-center gap-[8px]">
        <Image source={badgeArt} style={{ width: 26, height: 26, opacity: 0.85 }} contentFit="contain" />
        <Txt className="flex-1 text-[12.5px] font-bold">
          {streak > 0 ? t("いま {streak} 日つづいています。あと {left} 日で皆勤賞のバッジ", { streak, left }) : t("朝に {days} 日つづけて投稿すると、皆勤賞のバッジ", { days: TAISO_DAYS })}
        </Txt>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.chip, overflow: "hidden" }}>
        <View style={{ width: `${Math.min(100, (streak / TAISO_DAYS) * 100)}%`, height: "100%", borderRadius: 4, backgroundColor: SHU }} />
      </View>
      {isMe && !joined ? (
        <View className="flex-row items-center gap-[8px]">
          <Txt tone="sub" className="flex-1 text-[11.5px] leading-[16px]">
            {t("参加するには、Noroshi の公式アカウントをフォローします")}
          </Txt>
          <Button size="sm" icon="user-plus" label={t("公式アカウント")} onPress={() => router.push(`/user/${TAISO_OFFICIAL}`)} />
        </View>
      ) : null}
      {isMe ? (
        <Txt tone="sub" className="text-[10.5px] leading-[15px]">
          {t("皆勤賞は、公式アカウントが朝の投稿の届いた時刻で数えて贈ります（投稿の時刻を変えたものは数えません）")}
        </Txt>
      ) : null}
      {isMe && me === TAISO_OFFICIAL ? (
        <Button size="sm" icon="award" label={t("皆勤賞の人（おめでとう Zap）")} onPress={() => router.push("/taiso-awards")} />
      ) : null}
    </View>
  );
}

export function RadioTaiso({ pubkey }: { pubkey: string }) {
  const { colors } = useTheme();
  const now = useNow();
  const me = useAccount((s) => s.pubkey);
  const { mornings, loading } = useDiary(pubkey, DAYS, PAGES);
  const minute = Math.floor(now / 60);
  const card = useMemo(() => cardDays(minute * 60), [minute]);
  const today = jstDayKey(minute * 60);
  const stamped = card.cells.filter((c) => c && mornings.has(c.key)).length;
  // 皆勤賞をもらった人は、月が替わってハンコがまだなくてもカード（メダル）を出す
  const award = useTaisoAward(pubkey);
  // 自分のカードは、まだハンコがなくても、皆勤賞のしくみがあるときは出す（はじめの一歩の案内）
  if (loading || (stamped === 0 && !(pubkey === me && TAISO_OFFICIAL) && !award)) return null;
  const rows: Cell[][] = [];
  for (let i = 0; i < card.cells.length; i += 7) rows.push(card.cells.slice(i, i + 7));
  return (
    <CardBox key={pubkey} collapsible testID="radio-taiso" title={card.title} icon="calendar" iconColor={SHU} right={t("ハンコ {n} こ", { n: stamped })} label={t("{title}のカード：ハンコ {n} こ", { title: card.title, n: stamped })}>
      <View className="gap-[4px]">
        <View className="flex-row gap-[4px]">
          {(isEnglish() ? WEEK_EN : WEEK).map((w, i) => (
            <Txt key={i} tone="sub" maxFontSizeMultiplier={1.2} className="flex-1 text-center text-[10.5px] font-bold" style={i === 0 ? { color: SHU } : undefined}>
              {w}
            </Txt>
          ))}
        </View>
        {rows.map((row, r) => (
          <View key={r} className="flex-row gap-[4px]">
            {row.map((c, i) => {
              if (!c) return <View key={i} style={{ flex: 1, height: CELL }} />;
              const on = mornings.has(c.key);
              return (
                <View
                  key={c.key}
                  accessibilityLabel={on ? t("{day}日：ハンコ", { day: c.day }) : undefined}
                  style={{
                    flex: 1,
                    height: CELL,
                    borderRadius: 8,
                    borderWidth: c.today ? 2 : 1,
                    borderColor: c.today ? colors.accent : colors.line,
                    backgroundColor: c.future ? "transparent" : colors.chip,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: c.future ? 0.45 : 1,
                  }}
                >
                  <Txt tone="sub" maxFontSizeMultiplier={1} style={{ position: "absolute", left: 4, top: 1, fontSize: 9, lineHeight: 12 }}>
                    {c.day}
                  </Txt>
                  {on ? <Hanko /> : null}
                </View>
              );
            })}
          </View>
        ))}
        <Txt tone="sub" className="pt-[2px] text-[11px] leading-[16px]">
          {t("朝 5〜10 時（日本時間）に投稿した日に、ハンコが押されます")}{card.summer ? t("。夏休みのあいだ（7/20〜8/31）のカードです") : ""}
        </Txt>
        <TaisoStatus pubkey={pubkey} mornings={mornings} today={today} />
      </View>
    </CardBox>
  );
}
