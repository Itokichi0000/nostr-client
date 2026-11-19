// 読み込み中の影（投稿の形をしたうすい行）と、何もないときの絵（丘と、まだ灯っていない狼煙）
import { useEffect, type ReactNode } from "react";
import { Platform, View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";

import { pulseStyle } from "@/lib/cssLoop";
import { useSay } from "@/lib/tone";

import { MascotEmpty, MascotLoading, sceneOfTitle, useMascotOn, type MascotScene } from "./mascot/Mascot";

import type { IconName } from "./icons/Icon";
import { Button } from "./Button";
import { Enter } from "./Enter";
import { Txt } from "./Txt";
import { useSkin, useTheme } from "@/theme/ThemeProvider";
import { usePostLook } from "@/theme/usePostLook";
import { mixColor } from "@/theme/themes";
import { t } from "@/i18n";

/** 投稿の行の形をした影。ゆっくり明るさが変わる（視差効果を減らすなら止める） */
export function SkeletonRows({ count = 5 }: { count?: number }) {
  const reduced = useReducedMotion();
  return (
    <>
      {/* 影のそばに、のろしくんを小さく（設定でオフにできる） */}
      <MascotLoading />
      {Platform.OS === "web" ? (
        // Web 版はブラウザの CSS アニメーションで（毎フレーム JavaScript を動かさない）
        <View style={reduced ? undefined : pulseStyle} accessibilityLabel={t("読み込み中")} accessibilityRole="progressbar">
          <SkeletonBody count={count} />
        </View>
      ) : (
        <SkeletonNative count={count} reduced={reduced} />
      )}
    </>
  );
}

function SkeletonNative({ count, reduced }: { count: number; reduced: boolean }) {
  const o = useSharedValue(1);
  useEffect(() => {
    if (!reduced) o.value = withRepeat(withTiming(0.45, { duration: 900 }), -1, true);
  }, [o, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return (
    <Animated.View style={style} accessibilityLabel={t("読み込み中")} accessibilityRole="progressbar">
      <SkeletonBody count={count} />
    </Animated.View>
  );
}

function SkeletonBody({ count }: { count: number }) {
  const widths = ["86%", "64%", "92%", "48%", "74%", "58%"] as const;
  const { pop, skin, line } = useSkin();
  const { colors, light } = useTheme();
  const frame = usePostLook().frame;
  if (frame === "flat") {
    // 区切り線のリストのときは、読み込み中の影も同じ形に
    return (
      <View className="bg-panel">
        {Array.from({ length: count }, (_, i) => (
          <View key={i} className="flex-row gap-[10px] border-b border-line px-[14px] py-[14px]">
            <View className="h-[44px] w-[44px] rounded-full bg-chip" />
            <View className="flex-1 gap-[9px] pt-[4px]">
              <View className="h-[13px] w-[40%] rounded-full bg-chip" />
              <View className="h-[13px] rounded-full bg-chip" style={{ width: widths[i % widths.length] }} />
              {i % 2 === 0 ? <View className="h-[13px] w-[42%] rounded-full bg-chip" /> : null}
              <View className="flex-row justify-between pr-[24px] pt-[6px]">
                {[0, 1, 2, 3].map((k) => (
                  <View key={k} className="h-[16px] w-[34px] rounded-full bg-chip" />
                ))}
              </View>
            </View>
          </View>
        ))}
      </View>
    );
  }
  if (pop) {
    // ポップのときは、読み込み中の影も太い線のカードの形に（線は淡く）
    return (
      <View style={{ paddingLeft: 10, paddingRight: 10 + skin.shadow, paddingTop: 6, gap: 12 + skin.shadow }}>
        {Array.from({ length: count }, (_, i) => (
          <View key={i}>
            <View style={{ position: "absolute", left: skin.shadow, top: skin.shadow, right: -skin.shadow, bottom: -skin.shadow, borderRadius: skin.radius, backgroundColor: colors.line }} />
            <View className="flex-row gap-[11px] bg-panel px-[16px] py-[14px]" style={{ borderRadius: skin.radius, borderWidth: line, borderColor: colors.line }}>
              <View className="h-[48px] w-[48px] rounded-full bg-chip" />
              <View className="flex-1 gap-[9px] pt-[6px]">
                <View className="h-[13px] w-[40%] rounded-full bg-chip" />
                <View className="h-[13px] rounded-full bg-chip" style={{ width: widths[i % widths.length] }} />
                {i % 2 === 0 ? <View className="h-[13px] w-[42%] rounded-full bg-chip" /> : null}
                <View className="flex-row gap-[8px] pt-[4px]">
                  {[0, 1, 2, 3].map((k) => (
                    <View key={k} className="h-[30px] w-[40px] rounded-[10px] bg-chip" />
                  ))}
                </View>
              </View>
            </View>
          </View>
        ))}
      </View>
    );
  }
  // もちもちのときは、読み込み中の影も同じぷっくりしたカードの形に
  const ledge = mixColor(colors.panel, colors.line, light ? 0.9 : 0.8);
  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 6, gap: 12 }}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          className="flex-row gap-[11px] bg-panel px-[16px] py-[14px]"
          style={{ borderRadius: 24, borderWidth: 2, borderColor: colors.line, borderBottomWidth: 5, borderBottomColor: ledge }}
        >
          <View className="h-[50px] w-[50px] rounded-full bg-chip" />
          <View className="flex-1 gap-[9px] pt-[6px]">
            <View className="h-[13px] w-[40%] rounded-full bg-chip" />
            <View className="h-[13px] rounded-full bg-chip" style={{ width: widths[i % widths.length] }} />
            {i % 2 === 0 ? <View className="h-[13px] w-[42%] rounded-full bg-chip" /> : null}
            <View className="flex-row gap-[8px] pt-[4px]">
              {[0, 1, 2, 3].map((k) => (
                <View key={k} className="h-[30px] w-[42px] rounded-full bg-chip" />
              ))}
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}


/** 何もないときの絵：丘の上に、まだ灯っていない狼煙の台と、うすいけむり */
function QuietHills() {
  const { colors } = useTheme();
  return (
    <Svg width={150} height={74} viewBox="0 0 150 74">
      <Path d="M0 58 Q38 40 75 50 T150 46 V74 H0Z" fill={colors.chip} />
      <Path d="M0 66 Q45 56 90 62 T150 60 V74 H0Z" fill={colors.line} />
      <Path d="M68 48h14l-3 -6h-8z" fill={colors.sub} opacity={0.5} />
      <Circle cx={78} cy={34} r={3.5} fill={colors.sub} opacity={0.25} />
      <Circle cx={73} cy={24} r={5} fill={colors.sub} opacity={0.18} />
      <Circle cx={80} cy={12} r={6.5} fill={colors.sub} opacity={0.12} />
    </Svg>
  );
}

/** 何もないときの表示（絵・ひとこと・必要ならボタン）。出てきたとき（読み込み中の影から替わったとき）に 1 回だけ、下からふわっと浮かぶ */
export function EmptyState({
  title,
  body,
  action,
  children,
  scene,
}: {
  title: string;
  body?: string;
  action?: { label: string; icon?: IconName; onPress: () => void };
  children?: ReactNode;
  /** のろしくんのひとことの場面（なければ見出しから決める） */
  scene?: MascotScene;
}) {
  const mascot = useMascotOn();
  const say = useSay();
  return (
    <Enter playKey="empty">
    <View className="items-center gap-[8px] px-[24px] py-[32px]">
      {mascot ? <MascotEmpty scene={scene ?? sceneOfTitle(title)} /> : <QuietHills />}
      <Txt round className="text-center text-[16px]">
        {say(title)}
      </Txt>
      {body ? (
        <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
          {say(body)}
        </Txt>
      ) : null}
      {action ? (
        <View className="pt-[6px]">
          <Button label={action.label} icon={action.icon} variant="accent" onPress={action.onPress} />
        </View>
      ) : null}
      {children}
    </View>
    </Enter>
  );
}
