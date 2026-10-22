// のろし便（予約投稿）の時刻を選ぶ。よく使う時刻のボタンと、日にち＋時刻の入力
import { useState } from "react";
import { View } from "react-native";

import { Button } from "./Button";
import { TextField } from "./TextField";
import { Txt } from "./Txt";

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

/** 「10/23(木) 21:00」 */
export function scheduleLabel(at: number): string {
  const d = new Date(at * 1000);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]}) ${hm}`;
}

/** 今日から n 日後の h:m（秒） */
function dayAt(n: number, h: number, m = 0): number {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(h, m, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

function presets(): { label: string; at: number }[] {
  const now = Math.floor(Date.now() / 1000);
  const tonight = dayAt(0, 21);
  return [
    { label: "30 分後", at: now + 30 * 60 },
    { label: "1 時間後", at: now + 3600 },
    { label: "3 時間後", at: now + 3 * 3600 },
    tonight > now + 60 ? { label: "今夜 21:00", at: tonight } : { label: "明日の夜 21:00", at: dayAt(1, 21) },
    { label: "明日の朝 7:00", at: dayAt(1, 7) },
    { label: "明日の昼 12:00", at: dayAt(1, 12) },
  ];
}

const dayName = (n: number) => {
  if (n === 0) return "今日";
  if (n === 1) return "明日";
  if (n === 2) return "あさって";
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEK[d.getDay()]})`;
};

export function SchedulePicker({ onPick }: { onPick: (at: number) => void }) {
  const [day, setDay] = useState(0);
  const [time, setTime] = useState("");
  const [error, setError] = useState<string | null>(null);

  const pickCustom = () => {
    const m = time.trim().replace("：", ":").match(/^(\d{1,2})(?::?(\d{2}))?$/);
    const h = m ? Number(m[1]) : NaN;
    const min = m?.[2] ? Number(m[2]) : 0;
    if (!m || h > 23 || min > 59) return setError("時刻は 21:30 のように入れてください");
    const at = dayAt(day, h, min);
    if (at <= Math.floor(Date.now() / 1000) + 60) return setError("いまより後の時刻にしてください");
    setError(null);
    onPick(at);
  };

  return (
    <View className="gap-[12px] px-[16px] pb-[8px]">
      <View className="flex-row flex-wrap gap-[6px]">
        {presets().map((p) => (
          <Button key={p.label} size="sm" label={p.label} onPress={() => onPick(p.at)} accessibilityHint={scheduleLabel(p.at)} />
        ))}
      </View>
      <View className="gap-[8px] rounded-[16px] bg-chip p-[12px]">
        <Txt tone="sub" className="text-[12px] font-bold">
          日にちと時刻を決める
        </Txt>
        <View className="flex-row flex-wrap gap-[6px]">
          {Array.from({ length: 7 }, (_, n) => (
            <Button
              key={n}
              size="sm"
              label={dayName(n)}
              variant={day === n ? "selected" : "outline"}
              accessibilityState={{ selected: day === n }}
              onPress={() => setDay(n)}
            />
          ))}
        </View>
        <View className="flex-row items-center gap-[8px]">
          <View className="flex-1">
            <TextField
              value={time}
              onChangeText={(t) => {
                setTime(t);
                if (error) setError(null);
              }}
              placeholder="21:30"
              accessibilityLabel="予約する時刻"
              keyboardType="numbers-and-punctuation"
              returnKeyType="done"
              onSubmitEditing={pickCustom}
            />
          </View>
          <Button label="この時刻にする" variant="primary" onPress={pickCustom} />
        </View>
        {error ? (
          <Txt tone="hot" className="text-[12px]" accessibilityLiveRegion="polite">
            {error}
          </Txt>
        ) : null}
      </View>
      <Txt tone="sub" className="text-[11.5px] leading-[17px]">
        予約した時刻で署名しておき、その時刻にアプリから上げます。閉じているときは時刻に通知が届き、開くと上がります
      </Txt>
    </View>
  );
}
