// 予約送信の時刻を選ぶ。よく使う時刻のボタンと、日付・時・分を 1 つずつ動かすボタンだけで選ぶ
// （ネイティブの日付の部品は足していない。iPhone・ブラウザ・Mac で同じ形）
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { useNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { Button } from "./Button";
import { Icon, type IconName } from "./icons/Icon";
import { closeSheet, openSheet } from "./overlay/ActionSheet";
import { Txt } from "./Txt";
import { isEnglish, t } from "@/i18n";

const WEEK = "日月火水木金土"; // i18n-ignore（日本語の曜日。英語は Intl で書く）

/** 英語の日付（「Sat, Oct 25」。年が違えば年も） */
function enDay(d: Date, n: Date): string {
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
}

/** 「10月25日（土）21:00」（英語は「Sat, Oct 25, 9:00 PM」） */
export function formatSendTime(at: number, now = Date.now()): string {
  const d = new Date(at * 1000);
  const n = new Date(now);
  if (isEnglish()) return `${enDay(d, n)}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
  const year = d.getFullYear() === n.getFullYear() ? "" : `${d.getFullYear()}年`; // i18n-ignore（日本語のときだけ）
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）${hm}`; // i18n-ignore（日本語のときだけ）
}

/** あと何分・何時間・何日か */
export function untilText(at: number, now = Date.now()): string {
  const s = at - Math.floor(now / 1000);
  if (s <= 0) return t("時刻を過ぎています");
  if (s < 3600) return t("あと {n} 分", { n: Math.max(1, Math.round(s / 60)) });
  if (s < 86400) return t("あと {n} 時間", { n: Math.round(s / 3600) });
  if (s < 86400 * 60) return t("あと {n} 日", { n: Math.round(s / 86400) });
  return t("あと {n} か月", { n: Math.round(s / (86400 * 30)) });
}

/** 5 分刻みに切り上げる */
function roundUp5(d: Date): Date {
  const out = new Date(d);
  out.setSeconds(0, 0);
  out.setMinutes(Math.ceil(out.getMinutes() / 5) * 5);
  return out;
}

function at(dayOffset: number, hour: number, minute = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d;
}

type Preset = { label: string; date: () => Date };

function presets(capsule: boolean): Preset[] {
  if (capsule)
    return [
      { label: t("1 週間後"), date: () => roundUp5(new Date(Date.now() + 7 * 86400_000)) },
      { label: t("1 か月後"), date: () => roundUp5(new Date(new Date().setMonth(new Date().getMonth() + 1))) },
      { label: t("半年後"), date: () => roundUp5(new Date(new Date().setMonth(new Date().getMonth() + 6))) },
      { label: t("1 年後"), date: () => roundUp5(new Date(new Date().setFullYear(new Date().getFullYear() + 1))) },
    ];
  const now = new Date();
  const tonight = now.getHours() < 20 ? at(0, 21) : at(1, 21);
  return [
    { label: t("1 時間後"), date: () => roundUp5(new Date(Date.now() + 3600_000)) },
    { label: now.getHours() < 20 ? t("今夜 21 時") : t("明日の 21 時"), date: () => tonight },
    { label: t("明日の朝 8 時"), date: () => at(1, 8) },
    { label: t("明日の 12 時"), date: () => at(1, 12) },
  ];
}

function Step({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className="h-[34px] w-[34px] items-center justify-center rounded-full bg-chip"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={icon} size={16} tone="fg" />
    </Pressable>
  );
}

/** 日付・時・分の行（左右のボタンで動かす） */
function Row({ label, value, onMinus, onPlus, minusLabel, plusLabel }: {
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
  minusLabel: string;
  plusLabel: string;
}) {
  return (
    <View className="flex-row items-center gap-[10px] rounded-[16px] bg-panel px-[10px] py-[6px]">
      <Txt tone="sub" className="text-[12px] font-bold" style={{ width: isEnglish() ? 44 : 34 }} numberOfLines={1}>
        {label}
      </Txt>
      <Step label={minusLabel} icon="chevron-left" onPress={onMinus} />
      <Txt round className="flex-1 text-center text-[15px]" numberOfLines={1}>
        {value}
      </Txt>
      <Step label={plusLabel} icon="chevron-right" onPress={onPlus} />
    </View>
  );
}

function SendTimeChooser({ capsule, initial, onPick }: { capsule: boolean; initial?: number; onPick: (at: number) => void }) {
  const [date, setDate] = useState(() => (initial ? new Date(initial * 1000) : capsule ? roundUp5(new Date(Date.now() + 30 * 86400_000)) : roundUp5(new Date(Date.now() + 3600_000))));
  const list = useMemo(() => presets(capsule), [capsule]);
  const move = (fn: (d: Date) => void) =>
    setDate((cur) => {
      const next = new Date(cur);
      fn(next);
      return next;
    });
  const now = useNow();
  const unix = Math.floor(date.getTime() / 1000);
  const past = unix <= now + 30;
  const en = isEnglish();
  const day = en
    ? enDay(date, new Date(now * 1000))
    : `${date.getFullYear() === new Date(now * 1000).getFullYear() ? "" : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日（${WEEK[date.getDay()]}）`; // i18n-ignore（日本語のときだけ）
  // 行の名前と値（「月」「時」「分」は 1 文字で、ほかの画面の言葉とぶつかるので、英語は並べて書く）
  const monthValue = en ? date.toLocaleDateString("en-US", { month: "long" }) : t("{n} 月", { n: date.getMonth() + 1 });
  const hourValue = en ? date.toLocaleTimeString("en-US", { hour: "numeric" }) : t("{n} 時", { n: date.getHours() });
  const minuteValue = en ? `:${String(date.getMinutes()).padStart(2, "0")}` : t("{n} 分", { n: String(date.getMinutes()).padStart(2, "0") });

  return (
    <View className="gap-[10px] px-[8px] pb-[6px]">
      <View className="flex-row flex-wrap gap-[8px]">
        {list.map((p) => (
          <Button key={p.label} label={p.label} size="sm" variant="accent" onPress={() => setDate(p.date())} />
        ))}
      </View>
      <View className="gap-[6px] rounded-[20px] bg-chip p-[8px]">
        <Row label={en ? "Date" : "日付" /* i18n-ignore */} value={day} minusLabel={t("1 日前にする")} plusLabel={t("1 日先にする")} onMinus={() => move((d) => d.setDate(d.getDate() - 1))} onPlus={() => move((d) => d.setDate(d.getDate() + 1))} />
        {capsule ? (
          <Row label={en ? "Month" : "月" /* i18n-ignore */} value={monthValue} minusLabel={t("1 か月前にする")} plusLabel={t("1 か月先にする")} onMinus={() => move((d) => d.setMonth(d.getMonth() - 1))} onPlus={() => move((d) => d.setMonth(d.getMonth() + 1))} />
        ) : null}
        <Row label={en ? "Hour" : "時" /* i18n-ignore */} value={hourValue} minusLabel={t("1 時間前にする")} plusLabel={t("1 時間先にする")} onMinus={() => move((d) => d.setHours(d.getHours() - 1))} onPlus={() => move((d) => d.setHours(d.getHours() + 1))} />
        <Row label={en ? "Min" : "分" /* i18n-ignore */} value={minuteValue} minusLabel={t("5 分前にする")} plusLabel={t("5 分先にする")} onMinus={() => move((d) => d.setMinutes(d.getMinutes() - 5))} onPlus={() => move((d) => d.setMinutes(d.getMinutes() + 5))} />
      </View>
      <View className="flex-row items-center gap-[10px] px-[4px]">
        <Icon name="clock" size={15} tone={past ? "hot" : "accent"} />
        <Txt tone={past ? "hot" : "fg"} className="flex-1 text-[13px] font-bold" numberOfLines={2}>
          {past ? t("いまより後の時刻にしてください") : t("{time}（{until}）", { time: formatSendTime(unix, now * 1000), until: untilText(unix, now * 1000) })}
        </Txt>
      </View>
      <Button
        label={capsule ? t("この日に届ける") : t("この時刻に予約")}
        icon={capsule ? "envelope" : "clock"}
        variant="primary"
        size="lg"
        disabled={past}
        onPress={() => onPick(unix)}
      />
      <Txt tone="sub" className="px-[4px] text-[11.5px] leading-[17px]">
        {t("送るのは、その時刻に開いている Noroshi です。Mac アプリは閉じても裏で送ります。iPhone・ブラウザは、閉じていたら次に開いたときに送ります")}
      </Txt>
    </View>
  );
}

/**
 * 予約の時刻を選ぶシートを開く。選んだら onPick（unix 秒）。capsule は「この日に届ける」（タイムカプセル）で、遠い日付を選びやすくする
 */
export function chooseSendTime(opts: { title?: string; capsule?: boolean; initial?: number }, onPick: (at: number) => void) {
  openSheet({
    title: opts.title ?? (opts.capsule ? t("届ける日を選ぶ") : t("送る時刻を選ぶ")),
    header: <SendTimeChooser capsule={!!opts.capsule} initial={opts.initial} onPick={(at) => closeSheet(() => onPick(at))} />,
    items: [],
  });
}
