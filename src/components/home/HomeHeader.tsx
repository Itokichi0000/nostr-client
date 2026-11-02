// ホームのいちばん上。Instagram と同じ形で、見出し（Noroshi）の行と、その下のけむり（ストーリー）の列。
// 一覧を読み進めたらけむりの列をたたみ、先頭近くに戻ったら広げる。
// Zap の花火・ブロックの流れ星（SkyShows）は、この見出しとけむりの上に重ねて上げる
import { memo, type ReactNode, useEffect, useState } from "react";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "@/components/icons/Icon";
import { openRelayStatus } from "@/components/relayStatus";
import { SkyShowLayer } from "@/components/SkyShows";
import { Txt } from "@/components/Txt";
import { useWide } from "@/hooks/useWide";
import { useBlockWatcher } from "@/lib/blocks";
import { openHelp } from "@/lib/help";
import { useSeasonalShow } from "@/lib/seasonal";
import { countRender } from "@/nostr/diagnostics";
import { useTheme } from "@/theme/ThemeProvider";
import { StoriesBar, STORIES_ROW_HEIGHT, useStoryRow } from "./StoriesBar";
import { useFortressLeft } from "../settings/SafetySettings";

const TITLE_HEIGHT = 48;

type Props = {
  /** 一覧を読み進めているあいだは、けむりの列をたたむ */
  compact: boolean;
  /** つながっているリレーの数 */
  lit: number;
  /** 使っているリレーの数 */
  total: number;
  right?: ReactNode;
};

/** 籠城中は、ホームの上に札を出す（押すと安全の設定） */
function FortressBanner() {
  const rest = useFortressLeft();
  if (rest <= 0) return null;
  const hours = Math.floor(rest / 3600);
  const text = hours > 0 ? `あと ${hours} 時間 ${Math.floor((rest % 3600) / 60)} 分` : `あと ${Math.max(1, Math.ceil(rest / 60))} 分`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`籠城中（${text}）。知らない人を止めています。押すと安全の設定`}
      onPress={() => router.push({ pathname: "/settings", params: { section: "safety" } })}
      className="mx-[12px] mb-[8px] flex-row items-center gap-[8px] rounded-full bg-soft px-[14px] py-[7px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name="castle" size={15} tone="accent" />
      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
        籠城中・知らない人を止めています（{text}）
      </Txt>
    </Pressable>
  );
}

/** ホームの上。ホームの一覧の新着が届くたびに描き直さない（渡すものが同じなら） */
export const HomeHeader = memo(function HomeHeader({ compact, lit, total, right }: Props) {
  countRender("HomeHeader");
  const insets = useSafeAreaInsets();
  const { light } = useTheme();
  const reduced = useReducedMotion();
  const row = useStoryRow();
  // 広い画面では左のメニューに Noroshi の名前があるので、見出しには出さない
  const { wide } = useWide();
  useBlockWatcher();
  // 季節の行事の日は、開いて最初の 1 回だけ空に上げる（lib/seasonal.ts）
  useSeasonalShow();
  const [width, setWidth] = useState(0);

  const open = !compact && !row.empty;
  const rowHeight = useSharedValue(open ? STORIES_ROW_HEIGHT : 0);
  useEffect(() => {
    const target = open ? STORIES_ROW_HEIGHT : 0;
    rowHeight.value = reduced ? target : withTiming(target, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [open, reduced, rowHeight]);
  const rowStyle = useAnimatedStyle(() => ({ height: rowHeight.value }));
  const height = insets.top + TITLE_HEIGHT + (open ? STORIES_ROW_HEIGHT : 0);

  return (
    <View className="bg-panel" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View className="flex-row items-center justify-between px-[16px]" style={{ marginTop: insets.top, height: TITLE_HEIGHT }}>
        {wide ? (
          <Txt round className="text-[18px]">
            ホーム
          </Txt>
        ) : (
          // ロゴと右の並びは見出しの高さに収める（文字を大きくする設定で、さがすボタンが画面の右にはみ出していた）
          // 押すと Noroshi の使い方（解説サイト）を開く
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Noroshi の使い方を開く"
            onPress={openHelp}
            hitSlop={6}
            className="flex-row items-center gap-[6px]"
            style={({ pressed }) => ({ flexShrink: 1, opacity: pressed ? 0.6 : 1 })}
          >
            <Icon name="flame" size={24} tone="accent" />
            <Txt round className="text-[25px]" numberOfLines={1} maxFontSizeMultiplier={1}>
              Noroshi
            </Txt>
          </Pressable>
        )}
        <View className="flex-row items-center gap-[8px]">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`リレー ${total} 個中 ${lit} 個につながっています。押すとリレーごとの状態`}
            hitSlop={8}
            onPress={openRelayStatus}
            className="h-[30px] flex-row items-center gap-[5px] rounded-full bg-chip px-[10px]"
          >
            <View className={`h-[7px] w-[7px] rounded-full ${lit > 0 ? "bg-accent" : "bg-hot"}`} />
            <Txt tone="sub" className="text-[12px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {lit}/{total} リレー
            </Txt>
          </Pressable>
          {right}
        </View>
      </View>
      <Animated.View style={[{ overflow: "hidden" }, rowStyle]}>{row.empty ? null : <StoriesBar row={row} />}</Animated.View>
      <FortressBanner />
      <SkyShowLayer width={width} height={height} ceiling={insets.top} top={insets.top + TITLE_HEIGHT - 4} day={light} paused={compact} />
    </View>
  );
});
