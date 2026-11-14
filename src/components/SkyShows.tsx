// ホームの空の演出。Zap を受け取ったら花火（朝・昼は紙吹雪）、新しいブロックが掘られたら流れ星。
// 空が見えているときに順番待ち（lib/skyShows）から 1 つずつ上げる。「視差効果を減らす」がオンなら動かさず、札だけ出す
import { useProfileValue } from "@nostr-dev-kit/react";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { displayName, formatNumber } from "@/lib/format";
import { takeSkyShow, useSkyShows, type SkyShow } from "@/lib/skyShows";
import { SEASONAL_MS, SeasonalShow, seasonalLabel } from "./sky/SeasonalShows";
import { Icon } from "./icons/Icon";
import { Txt } from "./Txt";
import { t } from "@/i18n";

const NIGHT_COLORS = ["#ffd166", "#ff8a3d", "#ff6b7a", "#f6efff", "#b9a4ff"];
const DAY_COLORS = ["#ff7a2f", "#ffd166", "#5ad1a0", "#5a9bff", "#ff5268", "#ffffff"];

/** 上げてから開くまで（ms）と、開いてから消えるまで（ms） */
const RISE = 450;
const BURST = 1400;

/** 金額で花火の大きさを決める：21 sats は線香花火、1 万 sats 以上は大玉を 3 発 */
function tier(sats: number): { bursts: number; particles: number; radius: number } {
  if (sats >= 10_000) return { bursts: 3, particles: 28, radius: 52 };
  if (sats >= 1_000) return { bursts: 2, particles: 24, radius: 42 };
  if (sats >= 100) return { bursts: 1, particles: 18, radius: 32 };
  return { bursts: 1, particles: 10, radius: 18 };
}

/** id から決まる乱数（同じ演出は描き直しても同じ形になる） */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

type Spark = { angle: number; dist: number; color: string; size: number; spin: number };
type Burst = { cx: number; cy: number; delay: number; sparks: Spark[] };

function Particle({ p, burst, spark, confetti }: { p: SharedValue<number>; burst: Burst; spark: Spark; confetti: boolean }) {
  const { cx, cy } = burst;
  const { angle, dist, size, spin } = spark;
  const gravity = confetti ? 46 : 18;
  const style = useAnimatedStyle(() => {
    const t = p.value;
    const e = 1 - (1 - t) * (1 - t) * (1 - t);
    const x = cx + Math.cos(angle) * dist * e;
    const y = cy + Math.sin(angle) * dist * e + gravity * t * t;
    return {
      opacity: t <= 0 ? 0 : t < 0.65 ? 1 : (1 - t) / 0.35,
      transform: [{ translateX: x - size / 2 }, { translateY: y - size / 2 }, { rotate: `${spin * t}deg` }],
    };
  });
  return (
    <Animated.View
      style={[
        {
          position: "absolute",
          left: 0,
          top: 0,
          width: size,
          height: confetti ? size * 0.55 : size,
          borderRadius: confetti ? 1 : size / 2,
          backgroundColor: spark.color,
        },
        style,
      ]}
    />
  );
}

/** 1 発分：夜は下から上がって開き、朝・昼はその場で紙吹雪が散る */
function OneBurst({ burst, confetti, bottom }: { burst: Burst; confetti: boolean; bottom: number }) {
  const rise = useSharedValue(0);
  const p = useSharedValue(0);
  useEffect(() => {
    if (!confetti) rise.value = withDelay(burst.delay, withTiming(1, { duration: RISE, easing: Easing.out(Easing.quad) }));
    p.value = withDelay(
      burst.delay + (confetti ? 0 : RISE),
      withTiming(1, { duration: BURST, easing: Easing.linear }),
    );
  }, [burst.delay, confetti, p, rise]);
  const rocket = useAnimatedStyle(() => ({
    opacity: rise.value > 0 && rise.value < 1 ? 1 : 0,
    transform: [{ translateX: burst.cx - 1.5 }, { translateY: bottom + (burst.cy - bottom) * rise.value }],
  }));
  return (
    <>
      {confetti ? null : (
        <Animated.View
          style={[{ position: "absolute", left: 0, top: 0, width: 3, height: 9, borderRadius: 2, backgroundColor: "#ffe7b0" }, rocket]}
        />
      )}
      {burst.sparks.map((s, i) => (
        <Particle key={i} p={p} burst={burst} spark={s} confetti={confetti} />
      ))}
    </>
  );
}

/** top〜low のあいだで開き、bottom（丘の上）から打ち上げる */
function Firework({
  show,
  width,
  top,
  low,
  bottom,
  confetti,
}: {
  show: Extract<SkyShow, { kind: "firework" }>;
  width: number;
  top: number;
  low: number;
  bottom: number;
  confetti: boolean;
}) {
  const bursts = useMemo(() => {
    const rand = seeded(show.id);
    const t = tier(show.sats);
    const colors = confetti ? DAY_COLORS : NIGHT_COLORS;
    return Array.from({ length: t.bursts }, (_, b): Burst => {
      const main = colors[Math.floor(rand() * colors.length)];
      return {
        cx: width * (0.2 + rand() * 0.6),
        cy: top + rand() * Math.max(0, low - top),
        delay: b * 520,
        sparks: Array.from({ length: t.particles }, (_, i) => ({
          angle: (i / t.particles) * Math.PI * 2 + rand() * 0.3,
          dist: t.radius * (0.65 + rand() * 0.45),
          // 夜の花火は 1 発ごとに主の色＋ところどころ別の色、紙吹雪は色とりどり
          color: confetti || rand() < 0.3 ? colors[Math.floor(rand() * colors.length)] : main,
          size: confetti ? 6 + rand() * 3 : 3 + rand() * 2.5,
          spin: confetti ? (rand() - 0.5) * 900 : 0,
        })),
      };
    });
  }, [show.id, show.sats, width, top, low, confetti]);
  return (
    <>
      {bursts.map((b, i) => (
        <OneBurst key={i} burst={b} confetti={confetti} bottom={bottom} />
      ))}
    </>
  );
}

/** 右上から左下へ横切る流れ星 */
function Meteor({ width, top }: { width: number; top: number }) {
  const m = useSharedValue(0);
  useEffect(() => {
    m.value = withTiming(1, { duration: 1100, easing: Easing.in(Easing.quad) });
  }, [m]);
  const from = { x: width * 0.9, y: top - 6 };
  const to = { x: width * 0.3, y: top + 58 };
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const style = useAnimatedStyle(() => {
    const t = m.value;
    return {
      opacity: t < 0.1 ? t / 0.1 : t > 0.8 ? (1 - t) / 0.2 : 1,
      transform: [
        { translateX: from.x + (to.x - from.x) * t },
        { translateY: from.y + (to.y - from.y) * t },
        { rotate: `${angle}rad` },
      ],
    };
  });
  // 頭（白く光る点）と、うしろに伸びる尾（だんだん薄く）
  return (
    <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: 0, height: 0 }, style]}>
      <View style={{ position: "absolute", left: -84, top: -1, width: 84, height: 2, flexDirection: "row" }}>
        {[0.08, 0.16, 0.3, 0.5, 0.75].map((o) => (
          <View key={o} style={{ flex: 1, backgroundColor: "#fffbe6", opacity: o }} />
        ))}
      </View>
      <View style={{ position: "absolute", left: -3, top: -3, width: 6, height: 6, borderRadius: 3, backgroundColor: "#fffbe6" }} />
    </Animated.View>
  );
}

/** 何が起きたかの札（Zap した人と金額、ブロック高） */
function Caption({ show, top, duration }: { show: SkyShow; top: number; duration: number }) {
  const profile = useProfileValue(show.kind === "firework" ? show.from : undefined);
  const o = useSharedValue(0);
  useEffect(() => {
    o.value = withSequence(
      withTiming(1, { duration: 250 }),
      withDelay(Math.max(600, duration - 750), withTiming(0, { duration: 500 })),
    );
  }, [o, duration]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  const label =
    show.kind === "seasonal"
      ? seasonalLabel(show.event, show.count)
      : show.kind === "firework"
      ? `${formatNumber(show.sats)} sats` + (show.from ? t("・{name} から", { name: displayName(profile, show.from) }) : "")
      : show.height > 0
        ? t("新しいブロック #{n}", { n: formatNumber(show.height) })
        : t("流れ星（まだブロック高を読めていません）");
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      accessibilityLabel={show.kind === "seasonal" ? label : show.kind === "firework" ? t("Zap を受け取りました。{text}", { text: label }) : t("ビットコインの{text}", { text: label })}
      style={[{ position: "absolute", top, left: 0, right: 0, alignItems: "center" }, style]}
    >
      <View
        className="max-w-[80%] flex-row items-center gap-[5px] rounded-full px-[12px] py-[5px]"
        style={{ backgroundColor: "rgba(0,0,0,0.35)" }}
      >
        {show.kind === "seasonal" ? null : <Icon name={show.kind === "firework" ? "zap-filled" : "server"} size={13} color="#ffd166" />}
        <Txt className="shrink text-[12px] font-bold" numberOfLines={1} style={{ color: "#fff" }}>
          {label}
        </Txt>
      </View>
    </Animated.View>
  );
}

function showDuration(show: SkyShow, reduced: boolean): number {
  if (reduced) return 3000;
  if (show.kind === "seasonal") return SEASONAL_MS[show.event];
  if (show.kind === "meteor") return 3600;
  return (tier(show.sats).bursts - 1) * 520 + RISE + BURST + 1200;
}

type Props = {
  width: number;
  /** 空の高さ */
  height: number;
  /** 空の上の端（ステータスバーの下） */
  ceiling: number;
  /** 札を出す高さ（見出しの行の下） */
  top: number;
  /** 朝・昼（紙吹雪にする） */
  day: boolean;
  /** 空が縮んでいる（一覧を読み進めている）あいだは上げずに取っておく */
  paused?: boolean;
};

/** 空に重ねる演出の層。触っても下の空に届くように、自分では受け取らない */
export function SkyShowLayer({ width, height, ceiling, top, day, paused = false }: Props) {
  const reduced = useReducedMotion();
  const pending = useSkyShows((s) => s.queue.length);
  const [focused, setFocused] = useState(false);
  const [current, setCurrent] = useState<SkyShow | null>(null);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // 空が見えていて、いま何も上げていなければ、次のものを少し間をおいて上げる
  useEffect(() => {
    if (!focused || paused || current || pending === 0 || width === 0) return;
    const timer = setTimeout(() => setCurrent(takeSkyShow() ?? null), 600);
    return () => clearTimeout(timer);
  }, [focused, paused, current, pending, width]);

  const duration = current ? showDuration(current, reduced) : 0;
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => setCurrent(null), duration);
    return () => clearTimeout(timer);
  }, [current, duration]);

  if (!current || width === 0) return null;
  // 丘（下の 46px ほど）より上で開く。見出しの文字は花火の上に描かれる
  const bottom = height - 40;
  const low = Math.max(ceiling + 16, height - 62);
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width, height, overflow: "hidden" }}>
      {reduced ? null : current.kind === "seasonal" ? (
        <SeasonalShow key={current.id} event={current.event} area={{ width, height, ceiling }} seed={current.id} />
      ) : current.kind === "firework" ? (
        <Firework key={current.id} show={current} width={width} top={ceiling + 16} low={low} bottom={bottom} confetti={day} />
      ) : (
        <Meteor key={current.id} width={width} top={top + 10} />
      )}
      <Caption key={`c:${current.id}`} show={current} top={top} duration={duration} />
    </View>
  );
}
