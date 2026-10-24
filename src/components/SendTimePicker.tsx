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

const WEEK = "日月火水木金土";

/** 「10月25日（土）21:00」 */
export function formatSendTime(at: number, now = Date.now()): string {
  const d = new Date(at * 1000);
  const n = new Date(now);
  const year = d.getFullYear() === n.getFullYear() ? "" : `${d.getFullYear()}年`;
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）${hm}`;
}

/** あと何分・何時間・何日か */
export function untilText(at: number, now = Date.now()): string {
  const s = at - Math.floor(now / 1000);
  if (s <= 0) return "時刻を過ぎています";
  if (s < 3600) return `あと ${Math.max(1, Math.round(s / 60))} 分`;
  if (s < 86400) return `あと ${Math.round(s / 3600)} 時間`;
  if (s < 86400 * 60) return `あと ${Math.round(s / 86400)} 日`;
  return `あと ${Math.round(s / (86400 * 30))} か月`;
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
      { label: "1 週間後", date: () => roundUp5(new Date(Date.now() + 7 * 86400_000)) },
      { label: "1 か月後", date: () => roundUp5(new Date(new Date().setMonth(new Date().getMonth() + 1))) },
      { label: "半年後", date: () => roundUp5(new Date(new Date().setMonth(new Date().getMonth() + 6))) },
      { label: "1 年後", date: () => roundUp5(new Date(new Date().setFullYear(new Date().getFullYear() + 1))) },
    ];
  const now = new Date();
  const tonight = now.getHours() < 20 ? at(0, 21) : at(1, 21);
  return [
    { label: "1 時間後", date: () => roundUp5(new Date(Date.now() + 3600_000)) },
    { label: now.getHours() < 20 ? "今夜 21 時" : "明日の 21 時", date: () => tonight },
    { label: "明日の朝 8 時", date: () => at(1, 8) },
    { label: "明日の 12 時", date: () => at(1, 12) },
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
      <Txt tone="sub" className="w-[34px] text-[12px] font-bold">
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
  const day = `${date.getFullYear() === new Date(now * 1000).getFullYear() ? "" : `${date.getFullYear()}年`}${date.getMonth() + 1}月${date.getDate()}日（${WEEK[date.getDay()]}）`;

  return (
    <View className="gap-[10px] px-[8px] pb-[6px]">
      <View className="flex-row flex-wrap gap-[8px]">
        {list.map((p) => (
          <Button key={p.label} label={p.label} size="sm" variant="accent" onPress={() => setDate(p.date())} />
        ))}
      </View>
      <View className="gap-[6px] rounded-[20px] bg-chip p-[8px]">
        <Row label="日付" value={day} minusLabel="1 日前にする" plusLabel="1 日先にする" onMinus={() => move((d) => d.setDate(d.getDate() - 1))} onPlus={() => move((d) => d.setDate(d.getDate() + 1))} />
        {capsule ? (
          <Row label="月" value={`${date.getMonth() + 1} 月`} minusLabel="1 か月前にする" plusLabel="1 か月先にする" onMinus={() => move((d) => d.setMonth(d.getMonth() - 1))} onPlus={() => move((d) => d.setMonth(d.getMonth() + 1))} />
        ) : null}
        <Row label="時" value={`${date.getHours()} 時`} minusLabel="1 時間前にする" plusLabel="1 時間先にする" onMinus={() => move((d) => d.setHours(d.getHours() - 1))} onPlus={() => move((d) => d.setHours(d.getHours() + 1))} />
        <Row label="分" value={`${String(date.getMinutes()).padStart(2, "0")} 分`} minusLabel="5 分前にする" plusLabel="5 分先にする" onMinus={() => move((d) => d.setMinutes(d.getMinutes() - 5))} onPlus={() => move((d) => d.setMinutes(d.getMinutes() + 5))} />
      </View>
      <View className="flex-row items-center gap-[10px] px-[4px]">
        <Icon name="clock" size={15} tone={past ? "hot" : "accent"} />
        <Txt tone={past ? "hot" : "fg"} className="flex-1 text-[13px] font-bold" numberOfLines={2}>
          {past ? "いまより後の時刻にしてください" : `${formatSendTime(unix, now * 1000)}（${untilText(unix, now * 1000)}）`}
        </Txt>
      </View>
      <Button
        label={capsule ? "この日に届ける" : "この時刻に予約"}
        icon={capsule ? "envelope" : "clock"}
        variant="primary"
        size="lg"
        disabled={past}
        onPress={() => onPick(unix)}
      />
      <Txt tone="sub" className="px-[4px] text-[11.5px] leading-[17px]">
        送るのは、その時刻に開いている Noroshi です。Mac アプリは閉じても裏で送ります。iPhone・ブラウザは、閉じていたら次に開いたときに送ります
      </Txt>
    </View>
  );
}

/**
 * 予約の時刻を選ぶシートを開く。選んだら onPick（unix 秒）。capsule は「この日に届ける」（タイムカプセル）で、遠い日付を選びやすくする
 */
export function chooseSendTime(opts: { title?: string; capsule?: boolean; initial?: number }, onPick: (at: number) => void) {
  openSheet({
    title: opts.title ?? (opts.capsule ? "届ける日を選ぶ" : "送る時刻を選ぶ"),
    header: <SendTimeChooser capsule={!!opts.capsule} initial={opts.initial} onPick={(at) => closeSheet(() => onPick(at))} />,
    items: [],
  });
}
