// ホームの見出し（home/HomeHeader.tsx）に足す景色（遊び機能。どちらも初期オフ）：
// - 時間帯で景色が変わる（timeSky）：見出しの地に、時刻の空の色（lib/sky.ts：朝・昼・夕方・夜）をうすく重ねる。
//   うすく重ねるだけなので、着せ替えの文字の色はそのまま読める。ずっと動くものは置かない（色が替わるのは時間帯の境目だけ）
// - 価格で天気が変わる（priceWeather）：ビットコインの価格の 24 時間の変わり方から決めた天気の小さな絵。押すと変わり方を出す。
//   価格は lib/chain.ts（mempool.space）。オン・ホームが見えている・アプリが前、のあいだだけ読む。読めなければ何も出さない。
//   変わり方を絵にするだけで、売り買いをすすめる文は書かない
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { useChain, useChainWatch } from "@/lib/chain";
import { priceWeather, type PriceWeather as Weather } from "@/lib/chainMath";
import { useMinuteNow } from "@/lib/clock";
import { usePlay } from "@/lib/play/flags";
import { dayChangePct, pctText } from "@/lib/sceneMath";
import { skyAt } from "@/lib/sky";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";

/** 見分けるための名前（確認の testID。画面には出さない）。lib/sky.ts の name から引く */
// i18n-ignore
const SKY_KEY: Record<string, string> = { 朝: "morning", 昼: "day", 夕方: "evening", 夜: "night" };

/** 見出しの地に重ねる、時刻の空の色（HomeHeader のいちばんはじめに置く。押せない） */
export function SceneSky() {
  return usePlay("timeSky") ? <SkyFace /> : null;
}

function SkyFace() {
  // 1 分ごとに見るが、色が替わるのは時間帯の境目だけ（同じ色なら、画面は何も変わらない）
  const minute = useMinuteNow();
  const { light } = useTheme();
  const sky = skyAt(new Date(minute * 1000));
  // 上を濃く、下へいくほどうすく（見出しの下の地になじませる）。暗いテーマでは、少しだけ濃く
  const top = light ? 0.3 : 0.4;
  const n = sky.stops.length;
  const stops = sky.stops.map((c, i) => withAlpha(c, top * (1 - (0.7 * i) / Math.max(1, n - 1))));
  const gradient = `linear-gradient(180deg, ${stops.join(", ")})`;
  return (
    <View
      testID={`scene-sky-${SKY_KEY[sky.name] ?? "day"}`}
      pointerEvents="none"
      // Web は CSS の background-image、iPhone・Android は React Native のグラデーション（experimental_backgroundImage）
      style={[StyleSheet.absoluteFill, Platform.OS === "web" ? ({ backgroundImage: gradient } as object) : { experimental_backgroundImage: gradient }]}
    />
  );
}

// 天気の名前は、出すところで t() を通す（英語の訳は src/i18n/en/playScene1.ts）
const WEATHER: Record<Weather, { emoji: string; label: string }> = {
  clear: { emoji: "☀️", label: "快晴" }, // i18n-ignore
  sunny: { emoji: "🌤️", label: "晴れ" }, // i18n-ignore
  cloudy: { emoji: "☁️", label: "くもり" }, // i18n-ignore
  rain: { emoji: "🌧️", label: "雨" }, // i18n-ignore
  storm: { emoji: "⛈️", label: "雷雨" }, // i18n-ignore
};

/** 見出しの右の並びに置く、価格の天気（オフ・まだ読めていないときは何も出さない） */
export function PriceWeather() {
  const on = usePlay("priceWeather");
  useChainWatch("price", on);
  return on ? <WeatherFace /> : null;
}

function WeatherFace() {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  // 0.1% きざみで受け取る（価格を読み直しても、出す文字が同じなら描き直さない）
  const pct = useChain((s) => {
    const p = dayChangePct(s.price, s.dayAgo);
    return p === null ? null : Math.round(p * 10) / 10;
  });
  const weather = priceWeather(pct);
  if (!weather || pct === null) return null;
  const { emoji, label } = WEATHER[weather];
  const name = t(label);
  return (
    <Pressable
      testID={`price-weather-${weather}`}
      accessibilityRole="button"
      accessibilityLabel={t("価格の天気：{weather}。押すと 24 時間の変わり方", { weather: name })}
      hitSlop={8}
      onPress={() => toast(t("{weather}：ビットコインの価格は、この 24 時間で {pct}", { weather: `${emoji} ${name}`, pct: pctText(pct) }))}
      className="h-[30px] w-[30px] items-center justify-center rounded-full"
      style={pop ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink } : { backgroundColor: colors.chip }}
    >
      <Txt className="text-[15px]" maxFontSizeMultiplier={1}>
        {emoji}
      </Txt>
    </Pressable>
  );
}
