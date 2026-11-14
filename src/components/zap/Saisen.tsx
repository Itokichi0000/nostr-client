// お賽銭 Zap の見た目（設定「Zap を賽銭箱にする」）。払い方（wallet.ts）は変えず、絵と金額の札と、送ったあとの「チャリン」だけ
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";

import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { Txt } from "../Txt";
import { t } from "@/i18n";

/** ご縁の金額（語呂合わせ） */
// 名前は出すときに t() で訳す
export const SAISEN_PRESETS: { sats: number; label: string }[] = [
  { sats: 5, label: "ご縁" }, // i18n-ignore
  { sats: 15, label: "十分ご縁" }, // i18n-ignore
  { sats: 45, label: "始終ご縁" }, // i18n-ignore
  { sats: 115, label: "いいご縁" }, // i18n-ignore
];

/** 賽銭箱（しめ縄と紙垂の下に、格子の木の箱） */
export function SaisenBox({ width = 180 }: { width?: number }) {
  const h = width * 0.72;
  return (
    <View accessibilityRole="image" accessibilityLabel={t("賽銭箱")} style={{ width, height: h }}>
      <Svg width={width} height={h} viewBox="0 0 180 130">
        {/* しめ縄と紙垂 */}
        <Path d="M10 10 Q90 26 170 10" stroke="#c9a464" strokeWidth={6} fill="none" strokeLinecap="round" />
        <Path d="M10 10 Q90 26 170 10" stroke="#a88442" strokeWidth={1.2} strokeDasharray="5 4" fill="none" />
        {[48, 90, 132].map((x) => (
          <Path key={x} d={`M${x} 18 l6 0 l-6 8 l6 0 l-6 8 l6 0 l-6 8`} stroke="#d8d2c4" strokeWidth={2.4} fill="none" strokeLinejoin="miter" />
        ))}
        {/* ふた（格子） */}
        <Path d="M22 56 L158 56 L148 44 L32 44 Z" fill="#8a5a2b" />
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <Line key={i} x1={38 + i * 13} y1={45} x2={34 + i * 14} y2={56} stroke="#5a3a18" strokeWidth={2} />
        ))}
        {/* 箱 */}
        <Rect x={22} y={56} width={136} height={62} rx={3} fill="#a46d34" />
        <Rect x={22} y={56} width={136} height={8} fill="#7e5226" />
        <Rect x={22} y={110} width={136} height={8} fill="#7e5226" />
        {/* 金の金具 */}
        <Rect x={22} y={56} width={12} height={12} fill="#e2b84a" />
        <Rect x={146} y={56} width={12} height={12} fill="#e2b84a" />
        <Rect x={22} y={106} width={12} height={12} fill="#e2b84a" />
        <Rect x={146} y={106} width={12} height={12} fill="#e2b84a" />
        <Rect x={68} y={70} width={44} height={36} rx={2} fill="#f6ecd6" stroke="#e2b84a" strokeWidth={1.5} />
        <Rect x={10} y={118} width={160} height={8} rx={2} fill="#5a3a18" />
      </Svg>
      <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: h * (72 / 130), height: h * (34 / 130), alignItems: "center", justifyContent: "center" }}>
        <Txt round style={{ color: "#5a3a18", fontSize: width * 0.09, lineHeight: width * 0.11 }} maxFontSizeMultiplier={1}>
          {t("賽銭")}
        </Txt>
      </View>
    </View>
  );
}

/** 送れたあと：五円玉が箱に落ちて「チャリン」、二礼二拍手一礼の 1 行 */
export function SaisenThanks({ width = 180, sats }: { width?: number; sats: number }) {
  const reduced = useReducedMotion();
  const drop = useSharedValue(reduced ? 1 : 0);
  const pop = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) return;
    drop.set(withTiming(1, { duration: 520, easing: Easing.in(Easing.quad) }));
    pop.set(withDelay(480, withSequence(withTiming(1.15, { duration: 160 }), withTiming(1, { duration: 140 }))));
  }, [drop, pop, reduced]);
  const coin = useAnimatedStyle(() => ({
    opacity: drop.value < 0.92 ? 1 : (1 - drop.value) / 0.08,
    transform: [{ translateY: -60 + drop.value * (width * 0.5) }, { rotate: `${drop.value * 300}deg` }],
  }));
  const word = useAnimatedStyle(() => ({ opacity: Math.min(1, pop.value), transform: [{ scale: pop.value }] }));
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center" }}>
      <Animated.View style={[{ position: "absolute", top: 0, width: 26, height: 26 }, coin]}>
        <Svg width={26} height={26} viewBox="0 0 26 26">
          <Circle cx={13} cy={13} r={12} fill="#e8c25a" stroke="#b38a24" strokeWidth={1.4} />
          <Circle cx={13} cy={13} r={3.6} fill="#fffaf0" stroke="#b38a24" strokeWidth={1} />
        </Svg>
      </Animated.View>
      <Animated.View
        accessibilityLiveRegion="polite"
        accessibilityLabel={t("チャリン。{n} sats を納めました。二礼二拍手一礼", { n: sats })}
        style={[{ position: "absolute", top: width * 0.06, alignItems: "center", gap: 2 }, word]}
      >
        <View className="rounded-full px-[12px] py-[4px]" style={{ backgroundColor: "rgba(255,250,240,0.95)", borderWidth: 1, borderColor: "#e2b84a" }}>
          <Txt round className="text-[18px]" style={{ color: "#b38a24" }}>
            {t("チャリン")}
          </Txt>
        </View>
        <Txt className="text-[12px]" style={{ color: "#8a6d3b" }}>
          {t("二礼二拍手一礼 🙏")}
        </Txt>
      </Animated.View>
    </View>
  );
}

/** Zap の画面の中の切り替え（設定と同じもの） */
export function SaisenToggle() {
  const on = usePrefs((p) => p.saisenZap);
  const set = usePrefs((p) => p.setSaisenZap);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={t("賽銭箱にする")}
      hitSlop={6}
      onPress={() => {
        feedback.tap();
        set(!on);
      }}
      className={`flex-row items-center gap-[6px] rounded-full border px-[10px] py-[5px] ${on ? "border-accent bg-soft" : "border-line bg-chip"}`}
    >
      <Txt className="text-[13px]" maxFontSizeMultiplier={1.2}>
        ⛩️
      </Txt>
      <Txt tone={on ? "accent" : "sub"} className="text-[12px] font-bold">
        {t("お賽銭")}
      </Txt>
      <View className={`h-[16px] w-[28px] justify-center rounded-full px-[2px] ${on ? "bg-accent" : "bg-line"}`}>
        <View className={`h-[12px] w-[12px] rounded-full bg-panel ${on ? "self-end" : "self-start"}`} />
      </View>
    </Pressable>
  );
}
