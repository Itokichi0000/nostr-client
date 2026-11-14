// 季節の行事の空（lib/seasonal.ts）。ホームの上の空に、1 日 1 回だけ数秒上げる演出。
// どれも 1 回だけ動いて消えるもの（ずっと動くものではない）なので、Zap の花火と同じく Reanimated で動かす。
// 動きの値は演出ごとに 1 つ（progress）だけにして、部品ごとの見張り役を増やしすぎない
import { useEffect, useMemo } from "react";
import { View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, Line, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import type { SeasonalEvent } from "@/lib/seasonal";
import { useSvgId } from "@/lib/svgId";
import { t } from "@/i18n";

/** 演出の長さ（ms） */
export const SEASONAL_MS: Record<SeasonalEvent, number> = {
  hanami: 5200,
  tanabata: 5000,
  tsukimi: 5400,
  joya: 5400,
  shogatsu: 5400,
};

/** 札に出す文 */
export function seasonalLabel(event: SeasonalEvent, count?: number): string {
  switch (event) {
    case "hanami":
      return t("🌸 お花見の季節です");
    case "tanabata":
      return t("🎋 七夕。願いごとが届きますように");
    case "tsukimi":
      return t("🌕 今夜は十五夜（中秋の名月）");
    case "joya":
      return t("🔔 除夜の鐘 {n} / 108（今日の投稿と反応の数）", { n: count ?? 0 });
    case "shogatsu":
      return t("🎍 あけましておめでとう");
  }
}

/** 同じ日は同じ形になる乱数（id の文字から） */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** 0 → 1 に進む値（演出 1 つにつき 1 つ） */
function useProgress(ms: number): SharedValue<number> {
  const p = useSharedValue(0);
  useEffect(() => {
    p.set(withTiming(1, { duration: ms, easing: Easing.linear }));
  }, [p, ms]);
  return p;
}

/** 全体を、はじめにふわっと出し、終わりにふわっと消す */
function useFade(p: SharedValue<number>) {
  return useAnimatedStyle(() => {
    const t = p.value;
    return { opacity: t < 0.08 ? t / 0.08 : t > 0.86 ? Math.max(0, (1 - t) / 0.14) : 1 };
  });
}

type Area = { width: number; height: number; ceiling: number };

// ─── お花見：桜の花びらが散る ───

type Petal = { x: number; delay: number; sway: number; spin: number; size: number; drift: number };

function PetalView({ p, petal, area }: { p: SharedValue<number>; petal: Petal; area: Area }) {
  const fall = 0.62;
  const style = useAnimatedStyle(() => {
    const local = Math.min(1, Math.max(0, (p.value - petal.delay) / fall));
    const y = area.ceiling - 14 + (area.height - area.ceiling + 28) * local;
    const x = petal.x + Math.sin(local * Math.PI * 2.2) * petal.sway + petal.drift * local;
    return {
      opacity: local <= 0 || local >= 1 ? 0 : local > 0.85 ? (1 - local) / 0.15 : 1,
      transform: [{ translateX: x }, { translateY: y }, { rotate: `${petal.spin * local}deg` }],
    };
  });
  return (
    <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: petal.size, height: petal.size }, style]}>
      <Svg width={petal.size} height={petal.size} viewBox="0 0 12 11">
        <Path d="M6 10.5 C2 7.6 0 4.6 1.6 1.6 C3 -0.4 5 0.4 6 2.2 C7 0.4 9 -0.4 10.4 1.6 C12 4.6 10 7.6 6 10.5 Z" fill="#ffc6d6" stroke="#ff9fbd" strokeWidth={0.7} />
        <Path d="M6 3.4 L6 7.2" stroke="#ff8fb1" strokeWidth={0.6} strokeLinecap="round" />
      </Svg>
    </Animated.View>
  );
}

function Hanami({ area, seed }: { area: Area; seed: string }) {
  const p = useProgress(SEASONAL_MS.hanami);
  const petals = useMemo(() => {
    const rand = seeded(seed);
    return Array.from({ length: 16 }, (_, i): Petal => ({
      x: area.width * (i / 16) + rand() * (area.width / 16),
      delay: rand() * 0.34,
      sway: 8 + rand() * 14,
      spin: (rand() - 0.5) * 540,
      size: 10 + rand() * 6,
      drift: -20 - rand() * 30,
    }));
  }, [area.width, seed]);
  return (
    <>
      {petals.map((x, i) => (
        <PetalView key={i} p={p} petal={x} area={area} />
      ))}
    </>
  );
}

// ─── 七夕：笹に下げた短冊が揺れる ───

/** 五色の短冊 */
const TANZAKU = ["#e5484d", "#2f8cf0", "#f2c94c", "#f6f2ea", "#9b6cf0"];

function Tanzaku({ p, x, color, phase, top }: { p: SharedValue<number>; x: number; color: string; phase: number; top: number }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ rotate: `${Math.sin(p.value * Math.PI * 6 + phase) * 11 * (1 - p.value * 0.5)}deg` }],
  }));
  return (
    <Animated.View style={[{ position: "absolute", left: x - 5, top, width: 10, height: 34, transformOrigin: "top" }, style]}>
      <View style={{ position: "absolute", left: 4.5, top: 0, width: 1, height: 6, backgroundColor: "#b8a17a" }} />
      <View style={{ position: "absolute", left: 0, top: 6, width: 10, height: 28, borderRadius: 1.5, backgroundColor: color, borderWidth: 0.5, borderColor: "rgba(0,0,0,0.12)" }} />
    </Animated.View>
  );
}

function Tanabata({ area }: { area: Area }) {
  const p = useProgress(SEASONAL_MS.tanabata);
  const fade = useFade(p);
  // 見出しの文字にかからないよう、空の下のほう（けむりの列の高さ）に笹を渡す
  const top = Math.max(area.ceiling + 4, area.height - 46);
  const xs = [0.3, 0.44, 0.58, 0.72, 0.86].map((r) => area.width * r);
  return (
    <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: area.width, height: area.height }, fade]}>
      {/* 笹の枝（横に 1 本と、ところどころの葉） */}
      <Svg width={area.width} height={20} style={{ position: "absolute", left: 0, top: top - 6 }}>
        <Line x1={area.width * 0.24} y1={8} x2={area.width * 0.96} y2={6} stroke="#5aa35a" strokeWidth={2.4} strokeLinecap="round" />
        {xs.map((x, i) => (
          <Path key={i} d={`M${x + 8} 7 q 9 -7 18 -2 q -9 4 -18 2 Z`} fill="#6fbf63" />
        ))}
      </Svg>
      {xs.map((x, i) => (
        <Tanzaku key={i} p={p} x={x} color={TANZAKU[i]} phase={i * 1.3} top={top + 2} />
      ))}
    </Animated.View>
  );
}

// ─── 十五夜：満月がのぼり、すすきが揺れる ───

function Tsukimi({ area }: { area: Area }) {
  const p = useProgress(SEASONAL_MS.tsukimi);
  const fade = useFade(p);
  const glow = useSvgId("moon");
  const size = Math.max(30, Math.min(64, (area.height - area.ceiling) * 0.62));
  const cx = area.width * 0.74;
  const rise = useAnimatedStyle(() => {
    const e = 1 - Math.pow(1 - Math.min(1, p.value / 0.45), 3);
    const y = area.height + 4 + (Math.max(area.ceiling + 6, area.height - size - 10) - area.height - 4) * e;
    return { transform: [{ translateX: cx - size / 2 }, { translateY: y }] };
  });
  const sway = useAnimatedStyle(() => ({ transform: [{ rotate: `${Math.sin(p.value * Math.PI * 5) * 6}deg` }] }));
  return (
    <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: area.width, height: area.height }, fade]}>
      <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: size, height: size }, rise]}>
        <Svg width={size} height={size} viewBox="0 0 64 64">
          <Defs>
            <RadialGradient id={glow} cx="45%" cy="40%" r="60%">
              <Stop offset="0" stopColor="#fffbe8" />
              <Stop offset="1" stopColor="#ffe08a" />
            </RadialGradient>
          </Defs>
          <Circle cx={32} cy={32} r={30} fill={`url(#${glow})`} />
          <Circle cx={24} cy={26} r={5} fill="#f3d27a" opacity={0.55} />
          <Circle cx={40} cy={38} r={7} fill="#f3d27a" opacity={0.45} />
          <Circle cx={38} cy={20} r={3} fill="#f3d27a" opacity={0.5} />
        </Svg>
      </Animated.View>
      {/* すすき（右下で、根もとを中心に揺れる） */}
      <Animated.View style={[{ position: "absolute", left: area.width * 0.84, top: area.height - 44, width: 40, height: 44, transformOrigin: "bottom" }, sway]}>
        <Svg width={40} height={44} viewBox="0 0 40 44">
          <Path d="M20 44 Q18 24 8 6" stroke="#c9b27c" strokeWidth={1.6} fill="none" strokeLinecap="round" />
          <Path d="M20 44 Q22 22 30 4" stroke="#c9b27c" strokeWidth={1.6} fill="none" strokeLinecap="round" />
          <Path d="M8 6 q -3 6 2 10 q 2 -6 -2 -10 Z" fill="#efe1b8" />
          <Path d="M30 4 q 4 6 -1 10 q -2 -6 1 -10 Z" fill="#efe1b8" />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

// ─── 大晦日：除夜の鐘がゴーンと揺れ、波が広がる ───

function Ripple({ p, at, cx, cy }: { p: SharedValue<number>; at: number; cx: number; cy: number }) {
  const style = useAnimatedStyle(() => {
    const local = Math.min(1, Math.max(0, (p.value - at) / 0.3));
    // 大きさは変えずに scale で広げる（毎フレーム並べ直さない）
    return {
      opacity: local <= 0 || local >= 1 ? 0 : (1 - local) * 0.7,
      transform: [{ translateX: cx - 80 }, { translateY: cy - 80 }, { scale: 0.12 + local * 0.88 }],
    };
  });
  return <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: 160, height: 160, borderRadius: 80, borderWidth: 2, borderColor: "#ffd98a" }, style]} />;
}

const RINGS = [0.04, 0.32, 0.6];

function Joya({ area }: { area: Area }) {
  const p = useProgress(SEASONAL_MS.joya);
  const fade = useFade(p);
  const size = Math.max(30, Math.min(56, (area.height - area.ceiling) * 0.62));
  const cx = area.width * 0.8;
  const top = Math.max(area.ceiling + 6, area.height - size * 1.1 - 8);
  // 鐘は 3 回つくたびに大きく揺れて、だんだん止まる
  const swing = useAnimatedStyle(() => {
    const t = p.value;
    let s = 0;
    for (const at of [0.04, 0.32, 0.6]) if (t >= at) s = (t - at) / 0.28;
    const amp = t < RINGS[0] ? 0 : 10 * Math.exp(-s * 2.2);
    return { transform: [{ rotate: `${Math.sin(s * Math.PI * 4) * amp}deg` }] };
  });
  return (
    <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: area.width, height: area.height }, fade]}>
      {RINGS.map((at) => (
        <Ripple key={at} p={p} at={at} cx={cx} cy={top + size * 0.62} />
      ))}
      <Animated.View style={[{ position: "absolute", left: cx - size / 2, top, width: size, height: size * 1.1, transformOrigin: "top" }, swing]}>
        <Svg width={size} height={size * 1.1} viewBox="0 0 40 44">
          {/* 梵鐘：上の竜頭・笠形・胴の帯と撞座 */}
          <Rect x={17} y={0} width={6} height={5} rx={2} fill="#7a5a2e" />
          <Path d="M8 10 Q8 5 20 5 Q32 5 32 10 L33 38 Q20 42 7 38 Z" fill="#9a7440" stroke="#5e4320" strokeWidth={1.2} />
          <Line x1={8.4} y1={18} x2={31.6} y2={18} stroke="#5e4320" strokeWidth={1} />
          <Line x1={7.8} y1={32} x2={32.2} y2={32} stroke="#5e4320" strokeWidth={1} />
          <Line x1={20} y1={18} x2={20} y2={32} stroke="#5e4320" strokeWidth={0.8} />
          <Circle cx={13.5} cy={26} r={2.6} fill="#c39a58" stroke="#5e4320" strokeWidth={0.8} />
          <Circle cx={26.5} cy={26} r={2.6} fill="#c39a58" stroke="#5e4320" strokeWidth={0.8} />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

// ─── お正月：初日の出 ───

function Shogatsu({ area }: { area: Area }) {
  const p = useProgress(SEASONAL_MS.shogatsu);
  const fade = useFade(p);
  const size = Math.max(36, Math.min(80, (area.height - area.ceiling) * 0.8));
  const cx = area.width / 2;
  const rise = useAnimatedStyle(() => {
    const e = 1 - Math.pow(1 - Math.min(1, p.value / 0.5), 3);
    const y = area.height - size * 0.15 + (Math.max(area.ceiling + 4, area.height - size - 6) - (area.height - size * 0.15)) * e;
    return { transform: [{ translateX: cx - size / 2 }, { translateY: y }, { rotate: `${p.value * 40}deg` }] };
  });
  // 光の筋（12 本）
  const rays = Array.from({ length: 12 }, (_, i) => (i / 12) * Math.PI * 2);
  return (
    <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: area.width, height: area.height }, fade]}>
      <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: size, height: size }, rise]}>
        <Svg width={size} height={size} viewBox="0 0 80 80">
          {rays.map((a, i) => (
            <Line
              key={i}
              x1={40 + Math.cos(a) * 26}
              y1={40 + Math.sin(a) * 26}
              x2={40 + Math.cos(a) * 38}
              y2={40 + Math.sin(a) * 38}
              stroke="#ffd166"
              strokeWidth={2.4}
              strokeLinecap="round"
            />
          ))}
          <Circle cx={40} cy={40} r={22} fill="#ff5a36" />
          <Circle cx={34} cy={34} r={8} fill="#ff8a5c" opacity={0.6} />
        </Svg>
      </Animated.View>
      {/* 遠くの山（富士の形）。日がこのうしろからのぼる */}
      <Svg width={area.width} height={30} style={{ position: "absolute", left: 0, top: area.height - 30 }}>
        <Path d={`M${cx - 120} 30 L${cx - 22} 4 Q${cx} -1 ${cx + 22} 4 L${cx + 120} 30 Z`} fill="#4f5d8a" opacity={0.85} />
        <Path d={`M${cx - 22} 4 Q${cx} -1 ${cx + 22} 4 L${cx + 12} 10 L${cx + 4} 7 L${cx - 6} 11 L${cx - 14} 7 Z`} fill="#ffffff" />
      </Svg>
    </Animated.View>
  );
}

/** 行事ごとの絵（札は SkyShows.tsx の Caption が出す） */
export function SeasonalShow({ event, area, seed }: { event: SeasonalEvent; area: Area; seed: string }) {
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: area.width, height: area.height }}>
      {event === "hanami" ? (
        <Hanami area={area} seed={seed} />
      ) : event === "tanabata" ? (
        <Tanabata area={area} />
      ) : event === "tsukimi" ? (
        <Tsukimi area={area} />
      ) : event === "joya" ? (
        <Joya area={area} />
      ) : (
        <Shogatsu area={area} />
      )}
    </View>
  );
}
