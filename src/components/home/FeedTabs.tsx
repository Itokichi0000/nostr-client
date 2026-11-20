// ホームのフィードの切り替え（Misskey のタブと同じ形）：アイコンと名前を横に並べ、選んでいるものの下に線。
// 線は選んだタブへすべって動く。右端の ＋ でフィードを足す・並べ替える
import { router } from "expo-router";
import { memo, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";

import { FadeEdge } from "@/components/FadeEdge";
import { SPRING } from "@/components/motionTokens";
import { SquishView, useSquish } from "@/components/pressFx";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { useSkin, useTheme } from "@/theme/ThemeProvider";

export type FeedTab = { id: string; label: string; icon?: IconName };

/** フィードごとのアイコン */
function iconOf(id: string): IconName {
  if (id === "follow") return "home";
  if (id === "foryou") return "target";
  if (id === "japanese" || id === "english" || id.startsWith("lang:")) return "translate";
  if (id === "global") return "globe";
  if (id === "popular") return "trending";
  if (id === "newcomers") return "hand";
  if (id.startsWith("tag:")) return "hash";
  if (id === "plaza") return "footprints";
  if (id === "photos") return "image";
  if (id === "trend") return "trending";
  if (id === "highlights") return "flame";
  if (id === "relay") return "server";
  if (id === "topic") return "bitcoin";
  if (id === "tags") return "hash";
  if (id === "communities") return "users";
  if (id.startsWith("dvm:")) return "compass";
  if (id === "videos") return "play";
  if (id === "articles") return "article";
  return "list";
}

/** タブの文字も指に合わせて少し沈む。押していない間は既存の軽量 Animated を使う */
function FeedTabButton({
  tab,
  active,
  onMeasure,
  onSelect,
  onLongPress,
}: {
  tab: FeedTab;
  active: boolean;
  onMeasure: (layout: { x: number; width: number }) => void;
  onSelect: () => void;
  onLongPress?: () => void;
}) {
  const squish = useSquish();
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  if (pop) {
    // ポップ：太い線の丸い札。選んでいる札は着せ替えのタブの色で塗って、ずらした影
    return (
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        accessibilityLabel={tab.label}
        onLayout={(e) => onMeasure({ x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width })}
        onPress={onSelect}
        onLongPress={onLongPress}
        onPressIn={squish.onPressIn}
        onPressOut={squish.onPressOut}
        className="h-[48px] justify-center px-[4px]"
      >
        <SquishView
          style={[
            {
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              height: 34,
              paddingHorizontal: 12,
              borderRadius: 17,
              borderWidth: chipLine,
              borderColor: skin.ink,
              backgroundColor: active ? skin.hi.tab : colors.panel,
              boxShadow: active ? `2px 2px 0 ${skin.ink}` : undefined,
            },
            squish.style,
          ]}
        >
          <Icon name={tab.icon ?? iconOf(tab.id)} size={15} color={active ? skin.hi.hiText : colors.fg} weight={2.5} />
          <Txt className="text-[13.5px] font-bold" style={{ color: active ? skin.hi.hiText : colors.fg }} numberOfLines={1}>
            {tab.label}
          </Txt>
        </SquishView>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={tab.label}
      onLayout={(e) => onMeasure({ x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width })}
      onPress={onSelect}
      onLongPress={onLongPress}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      className="h-[44px] justify-center px-[12px]"
    >
      <SquishView style={[{ flexDirection: "row", alignItems: "center", gap: 6 }, squish.style]}>
        <Icon name={tab.icon ?? iconOf(tab.id)} size={16} tone={active ? "accent" : "sub"} weight={active ? 2.4 : 2} />
        <Txt tone={active ? "accent" : "sub"} className="text-[13.5px] font-bold" numberOfLines={1}>
          {tab.label}
        </Txt>
      </SquishView>
    </Pressable>
  );
}

/** タブの並び。homeFeeds が false のときは、ホームのフィードを足す ＋・長押しを出さない（ほかの画面で使うとき） */
function FeedTabsView<T extends string>({
  tabs,
  current,
  onSelect,
  homeFeeds = true,
}: {
  tabs: FeedTab[];
  current: T;
  onSelect: (id: T) => void;
  homeFeeds?: boolean;
}) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const reduced = useReducedMotion();
  const layouts = useRef(new Map<string, { x: number; width: number }>());
  const [measured, setMeasured] = useState(0);
  const left = useSharedValue(0);
  const width = useSharedValue(0);

  useEffect(() => {
    const at = layouts.current.get(current);
    if (!at) return;
    const go = (v: number) => (reduced || width.value === 0 ? v : withSpring(v, SPRING.slide));
    left.value = go(at.x + 10);
    width.value = go(Math.max(12, at.width - 20));
  }, [current, measured, reduced, left, width]);
  const line = useAnimatedStyle(() => ({ left: left.value, width: width.value }));

  return (
    <View className={pop ? "" : "border-b border-line"} style={pop ? { backgroundColor: colors.page } : undefined}>
      <FadeEdge color={pop ? colors.page : undefined}>
        <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 6, alignItems: "center" }} style={{ flexGrow: 0 }}>
          {tabs.map((tab) => (
            <FeedTabButton
              key={tab.id}
              tab={tab}
              active={tab.id === current}
              onMeasure={(layout) => {
                layouts.current.set(tab.id, layout);
                setMeasured((n) => n + 1);
              }}
              onSelect={() => {
                if (tab.id !== current) feedback.tap();
                onSelect(tab.id as T);
              }}
              onLongPress={homeFeeds ? () => router.push("/home-feeds") : undefined}
            />
          ))}
          {homeFeeds ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("フィードを足す・並べ替える")}
              onPress={() => router.push("/home-feeds")}
              className={`ml-[4px] h-[30px] w-[30px] items-center justify-center rounded-full ${pop ? "" : "border border-dashed border-line"}`}
              style={pop ? { borderWidth: chipLine, borderColor: skin.ink, backgroundColor: colors.panel } : undefined}
            >
              <Icon name="plus" size={15} tone={pop ? "fg" : "sub"} weight={2.4} />
            </Pressable>
          ) : null}
          {pop ? null : <Animated.View pointerEvents="none" style={[{ position: "absolute", bottom: 0, height: 3, borderRadius: 999, backgroundColor: colors.accent }, line]} />}
        </ScrollView>
      </FadeEdge>
    </View>
  );
}

/** 渡すものが同じなら描き直さない（ホームの一覧の新着が届くたびに、上のタブまで描き直していた） */
export const FeedTabs = memo(FeedTabsView) as typeof FeedTabsView;
