// はじめの画面（ログイン）の上の絵：パステルの夕焼けの空と丘に、のろしスタンプのけむりの子たちがふわふわ浮かぶ。
// ふわふわは Web 版では CSS（cssLoop.web.ts）、iPhone 版では Reanimated。「視差効果を減らす」がオンなら止める
import { useEffect, type ReactNode } from "react";
import { Image, Platform, Pressable, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { floatStyle, twinkleStyle } from "@/lib/cssLoop";
import { useSvgId } from "@/lib/svgId";
import { STAMPS } from "@/nostr/stamps";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { t } from "@/i18n";

const stampUri = (id: string) => STAMPS.find((s) => s.id === id)?.uri;

const HEIGHT = 210;
/** 小さく出すとき（利用規約への同意のあいだ）の高さと、中の絵の倍率 */
const COMPACT_HEIGHT = 130;
const COMPACT_SCALE = 0.62;

/** ふわふわ上下にゆれる */
function Bob({ delay, children }: { delay: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const y = useSharedValue(0);
  const native = Platform.OS !== "web" && !reduced;
  useEffect(() => {
    if (!native) return;
    y.set(withDelay(delay, withRepeat(withTiming(-7, { duration: 1400, easing: Easing.inOut(Easing.sin) }), -1, true)));
  }, [native, delay, y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  if (Platform.OS === "web") return <View style={reduced ? undefined : floatStyle(delay)}>{children}</View>;
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** きらっと光る星 */
function Sparkle({ left, top, size, delay, color }: { left: number | `${number}%`; top: number; size: number; delay: number; color: string }) {
  return (
    <View pointerEvents="none" style={[{ position: "absolute", left, top }, ...twinkleStyle(delay)]}>
      <Txt style={{ fontSize: size, lineHeight: size + 2, color }}>✦</Txt>
    </View>
  );
}

function Buddy({ id, size, delay }: { id: string; size: number; delay: number }) {
  const uri = stampUri(id);
  if (!uri) return null;
  return (
    <Bob delay={delay}>
      <Image source={{ uri }} style={{ width: size, height: size }} accessibilityIgnoresInvertColors />
    </Bob>
  );
}

export function WelcomeHero({ title, lead, compact = false, leadOnly = false }: { title: string; lead: string; compact?: boolean; leadOnly?: boolean }) {
  const k = compact ? COMPACT_SCALE : 1;
  const { light } = useTheme();
  const sky = useSvgId("welcome-sky");
  const sky2 = useSvgId("welcome-hill");
  // 明るいテーマは桃色と杏色の夕焼け、暗いテーマはすみれ色の夜
  const top = light ? "#ffd3e6" : "#2a2152";
  const mid = light ? "#ffe2cf" : "#4b2f66";
  const low = light ? "#fff4e3" : "#7a3f5f";
  const hillBack = light ? "#d9ccff" : "#3a2b63";
  const hillFront = light ? "#c4ecd2" : "#2c4a4a";
  const star = light ? "#ffffff" : "#ffe9a8";
  // アカウント追加では、画面の見出しだけを使い、方式の入口を先に見せる。
  if (leadOnly) return <View className="px-[24px] pt-[16px]"><Txt tone="sub" className="text-[13.5px] leading-[21px]">{lead}</Txt></View>;
  return (
    <View className="gap-[14px] px-[16px] pt-[16px]">
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: compact ? COMPACT_HEIGHT : HEIGHT, borderRadius: 28, overflow: "hidden" }}>
        <Svg width="100%" height="100%" style={{ position: "absolute" }} preserveAspectRatio="none" viewBox="0 0 360 210">
          <Defs>
            <LinearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={top} />
              <Stop offset="0.6" stopColor={mid} />
              <Stop offset="1" stopColor={low} />
            </LinearGradient>
            <LinearGradient id={sky2} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={hillFront} />
              <Stop offset="1" stopColor={light ? "#a9e0bd" : "#203838"} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="360" height="210" fill={`url(#${sky})`} />
          <Circle cx="292" cy="52" r="22" fill={light ? "#fff7d1" : "#fff1c2"} opacity={0.9} />
          <Path d="M0 160 Q 70 118 150 150 T 360 140 L 360 210 L 0 210 Z" fill={hillBack} />
          <Path d="M0 182 Q 110 146 210 176 T 360 168 L 360 210 L 0 210 Z" fill={`url(#${sky2})`} />
        </Svg>
        <Sparkle left="12%" top={Math.round(26 * k)} size={14} delay={0} color={star} />
        <Sparkle left="30%" top={Math.round(60 * k)} size={10} delay={700} color={star} />
        <Sparkle left="66%" top={Math.round(22 * k)} size={12} delay={1300} color={star} />
        <Sparkle left="86%" top={Math.round(98 * k)} size={10} delay={400} color={star} />
        <View style={{ position: "absolute", left: 0, right: 0, bottom: compact ? 8 : 14, flexDirection: "row", alignItems: "flex-end", justifyContent: "center", gap: 2 }}>
          <Buddy id="ohayo" size={Math.round(70 * k)} delay={500} />
          <View style={{ marginBottom: Math.round(18 * k) }}>
            <Buddy id="iine" size={Math.round(124 * k)} delay={0} />
          </View>
          <Buddy id="kanpai" size={Math.round(70 * k)} delay={1000} />
        </View>
      </View>
      <View className="items-center gap-[6px] px-[8px]">
        <Txt round accessibilityRole="header" className="text-center text-[28px] leading-[36px]">
          {title}
        </Txt>
        <Txt tone="sub" className="text-center text-[13.5px] leading-[21px]">
          {lead}
        </Txt>
      </View>
    </View>
  );
}

/** できることを 1 行で（押せるものではないので、札の形にしない） */
export function FeatureLine() {
  const items: [string, string][] = [
    ["🔥", t("投稿")],
    ["💌", t("ひみつ DM")],
    ["⚡", "Zap"],
    ["☁️", t("スタンプ")],
  ];
  return (
    <Txt round tone="sub" className="px-[16px] text-center text-[12px] leading-[18px]">
      {items.map(([emoji, label]) => `${emoji} ${label}`).join("  ・  ") /* i18n-ignore */}
    </Txt>
  );
}

/** はじめての人の大きなボタン（桃色から橙のグラデーションの丸いボタン） */
export function StartButton({ label, onPress }: { label: string; onPress: () => void }) {
  const gid = useSvgId("welcome-start");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ transform: [{ scale: pressed ? 0.97 : 1 }], alignSelf: "stretch" })}
    >
      {/* 影は外側に（overflow: hidden の枠に付けると iPhone で切れる） */}
      <View style={{ borderRadius: 27, boxShadow: "0 6px 0 rgba(217, 84, 26, 0.18)" }}>
        <View
          style={{
            height: 54,
            borderRadius: 27,
            overflow: "hidden",
          }}
        >
          <Svg width="100%" height="100%" style={{ position: "absolute" }} preserveAspectRatio="none" viewBox="0 0 100 54">
            <Defs>
              <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor="#ff7aa8" />
                <Stop offset="1" stopColor="#ff8a3d" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100" height="54" fill={`url(#${gid})`} />
          </Svg>
          {/* グラデーション（絶対配置）より前に描かれないよう、中身も重ねて置く */}
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <Icon name="user-plus" size={19} color="#ffffff" weight={2.6} />
            <Txt round className="text-[15.5px]" style={{ color: "#ffffff" }}>
              {label}
            </Txt>
          </View>
        </View>
      </View>
    </Pressable>
  );
}
