// ホームのフィードの切り替え（Misskey のタブと同じ形）：アイコンと名前を横に並べ、選んでいるものの下に線。
// 線は選んだタブへすべって動く。右端（列の外に固定）の ＋ でフィードを足す・並べ替える
import { router } from "expo-router";
import { memo, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";

import { FadeEdge } from "@/components/FadeEdge";
import { useChipScroll } from "@/hooks/useChipScroll";
import { SPRING } from "@/components/motionTokens";
import { SquishView, useSquish } from "@/components/pressFx";
import { Icon, type IconName } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";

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
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      // Web 版（react-native-web）は Pressable の accessibilityState を出さないので、aria-selected も付ける
      aria-selected={active}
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
  const reduced = useReducedMotion();
  // 押したタブは、すぐ選んだ見た目にする（#111）。中身の切り替え（新しい一覧を描く）は、この見た目を一度描いてから呼ぶ。
  // 前は押したその場で中身まで描き終えるまで、タブの色も線も変わらず、押せていないように見えた
  const [picked, setPicked] = useState<{ id: string; from: string } | null>(null);
  // 中身が切り替わった（または、はらってほかのタブへ移った）ら、押したタブの見た目はもう要らない
  if (picked && picked.from !== current) setPicked(null);
  const active = picked?.id ?? current;
  const pendingSelect = useRef<{ frame: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const cancelPending = () => {
    const p = pendingSelect.current;
    if (!p) return;
    cancelAnimationFrame(p.frame);
    if (p.timer) clearTimeout(p.timer);
    pendingSelect.current = null;
  };
  useEffect(() => () => cancelPending(), []);
  // 押してから切り替えるまでのあいだに、ほかの方法（はらう）で移っていたら、押したタブには切り替えない
  const currentRef = useRef(current);
  useEffect(() => {
    currentRef.current = current;
  }, [current]);
  const select = (id: T) => {
    cancelPending();
    if (id === current) {
      setPicked(null);
      onSelect(id);
      return;
    }
    const from = current;
    setPicked({ id, from });
    // 次の描画（押したタブの色と線）が画面に出てから切り替える。続けて押したときは、最後に押したタブだけ
    const p: { frame: number; timer: ReturnType<typeof setTimeout> | null } = { frame: 0, timer: null };
    p.frame = requestAnimationFrame(() => {
      p.timer = setTimeout(() => {
        if (pendingSelect.current !== p) return;
        pendingSelect.current = null;
        if (currentRef.current !== from) return;
        onSelect(id);
        // 切り替えを受け付けなかったとき（選べないフィードなど）は、いまのタブの見た目に戻す
        setPicked(null);
      }, 0);
    });
    pendingSelect.current = p;
  };
  const layouts = useRef(new Map<string, { x: number; width: number }>());
  const [measured, setMeasured] = useState(0);
  const left = useSharedValue(0);
  const width = useSharedValue(0);

  useEffect(() => {
    const at = layouts.current.get(active);
    if (!at) return;
    const go = (v: number) => (reduced || width.value === 0 ? v : withSpring(v, SPRING.slide));
    left.value = go(at.x + 10);
    width.value = go(Math.max(12, at.width - 20));
  }, [active, measured, reduced, left, width]);
  const line = useAnimatedStyle(() => ({ left: left.value, width: width.value }));
  // はらってとなりへ移ったとき、選んだタブが画面の外に出たままにならないように
  const { attach: attachChips, onLayout: onChipsLayout, place: placeChip } = useChipScroll(active);

  return (
    <View className="flex-row items-center border-b border-line">
      <View style={{ flex: 1, minWidth: 0 }}>
      <FadeEdge>
        <ScrollView
          ref={attachChips}
          onLayout={onChipsLayout}
          scrollsToTop={false}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 6, alignItems: "center" }}
          style={{ flexGrow: 0 }}
        >
          {tabs.map((tab) => (
            <FeedTabButton
              key={tab.id}
              tab={tab}
              active={tab.id === active}
              onMeasure={(layout) => {
                layouts.current.set(tab.id, layout);
                setMeasured((n) => n + 1);
                placeChip(tab.id, layout.x, layout.width);
              }}
              onSelect={() => {
                if (tab.id !== active) feedback.tap();
                select(tab.id as T);
              }}
              onLongPress={homeFeeds ? () => router.push("/home-feeds") : undefined}
            />
          ))}
          <Animated.View pointerEvents="none" style={[{ position: "absolute", bottom: 0, height: 3, borderRadius: 999, backgroundColor: colors.accent }, line]} />
        </ScrollView>
      </FadeEdge>
      </View>
      {/* ＋ はタブの列の外（右）に固定する。列の末尾に置くと、タブが 5 つあるだけで画面の外になり、入り口に気づけなかった */}
      {homeFeeds ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("フィードを足す・並べ替える")}
          onPress={() => router.push("/home-feeds")}
          // 押せる範囲は 44 四方、見た目は見出しのボタンと同じ淡い地の丸（破線は iPhone で線が粗く出た）
          className="mx-[2px] h-[44px] w-[44px] items-center justify-center"
        >
          <View className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
            <Icon name="plus" size={15} tone="sub" weight={2.4} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 渡すものが同じなら描き直さない（ホームの一覧の新着が届くたびに、上のタブまで描き直していた） */
export const FeedTabs = memo(FeedTabsView) as typeof FeedTabsView;
