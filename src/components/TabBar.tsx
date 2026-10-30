import type { BottomTabBarProps } from "expo-router/js-tabs";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PanResponder, Platform, Pressable, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWide } from "@/hooks/useWide";
import { useAccountSwitcher } from "./account/switcher";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNewAlertCount } from "@/nostr/alerts";
import { useUnreadTotal } from "@/nostr/dm/store";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Avatar } from "./Avatar";
import { explainReadonly } from "./note/noteMenu";
import { Icon, type IconName } from "./icons/Icon";
import { Bump, MOTION, RELEASE, SINK, SPRING, Squish } from "./motion";
import { Txt } from "./Txt";

/** 下のメニューのタブ（ルート名 → 表示）。並びは prefs.tabOrder */
const TABS: Record<string, { label: string; icon: IconName | "avatar" }> = {
  me: { label: "メニュー", icon: "avatar" },
  index: { label: "ホーム", icon: "home" },
  alerts: { label: "通知", icon: "bell" },
  dm: { label: "DM", icon: "mail" },
};

/** 炎の形の投稿ボタン（左下の角だけ尖らせる） */
export function FlameButton({ onPress, size = 56 }: { onPress: () => void; size?: number }) {
  const { colors } = useTheme();
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel="投稿する（のろしを上げる）"
      to={MOTION.pressIcon}
      onPress={() => {
        feedback.press();
        onPress();
      }}
      style={{ width: size, height: size }}
      faceStyle={({ pressed }) => ({
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? colors.deep : colors.accent,
        // Misskey の投稿ボタンと同じ、アクセントの色のグラデーションの丸
        experimental_backgroundImage: `linear-gradient(135deg, ${colors.accent}, ${colors.deep})`,
        boxShadow: `0 ${pressed ? 3 : 6}px ${pressed ? 10 : 18}px ${withAlpha(colors.accent, 0.45)}`,
      })}
    >
      <Icon name="flame" size={size * 0.5} tone="panel" />
    </Squish>
  );
}


/** 選んでいるタブの淡い地。選ぶと、ばねで横に広がりながら濃くなる（ぱっと切り替わらない） */
function SelectPillNative({ on }: { on: boolean }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const v = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    v.set(reduced ? (on ? 1 : 0) : on ? withSpring(1, SPRING.release) : withTiming(0, { duration: 160 }));
  }, [on, reduced, v]);
  const style = useAnimatedStyle(() => ({ opacity: Math.min(1, v.get()), transform: [{ scaleX: 0.6 + 0.4 * v.get() }] }));
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, borderRadius: 16, backgroundColor: colors.soft }, style]} />;
}

/**
 * タブの中身。持ち上げたタブは指について動き、ほかのタブはばねで横にずれて場所をあける。押すと沈み、選ぶと小さく弾む。
 * 並べ替えが決まった（dragging が false になった）ときは、新しい位置からすぐに描く（ばねで動かすと、前の位置から余計にすべる）
 */
type TabFaceProps = { shift: number; lifted: boolean; dragging: boolean; focused: boolean; pressed: boolean; children: ReactNode };

function TabFaceNative({ shift, lifted, dragging, focused, pressed, children }: TabFaceProps) {
  const reduced = useReducedMotion();
  const x = useSharedValue(shift);
  const up = useSharedValue(lifted ? 1 : 0);
  const sink = useSharedValue(1);
  useEffect(() => {
    x.set(lifted || !dragging || reduced ? shift : withSpring(shift, SPRING.slide));
  }, [shift, lifted, dragging, reduced, x]);
  useEffect(() => {
    up.set(reduced ? (lifted ? 1 : 0) : withSpring(lifted ? 1 : 0, SPRING.lift));
  }, [lifted, reduced, up]);
  // 押しているあいだ沈む（持ち上げたら戻す）
  useEffect(() => {
    if (!reduced) sink.set(pressed && !lifted ? withTiming(MOTION.pressIcon, SINK) : withSpring(1, RELEASE));
  }, [pressed, lifted, reduced, sink]);
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: -6 * up.get() }, { scale: 1 + 0.1 * up.get() }] }));
  const squish = useAnimatedStyle(() => ({ transform: [{ scale: sink.get() }] }));
  return (
    <Animated.View style={[{ alignItems: "center" }, move]}>
      <Animated.View style={[{ alignItems: "center" }, squish]}>
        {/* アイコンと名前を並べるのはこの入れもの（ここに寄せないと、iPhone・Android でアイコンが左に寄り、名前とずれていた） */}
        <Bump on={focused} scale={1.16} style={{ alignItems: "center", gap: 3 }}>
          {children}
        </Bump>
      </Animated.View>
    </Animated.View>
  );
}

/** 離したときの戻り方（少しだけ行きすぎて戻る。SPRING とだいたい同じ） */
const WEB_SPRING = "cubic-bezier(0.34, 1.45, 0.64, 1)";

/**
 * Web 版（Mac アプリも）のタブの動き。ブラウザの CSS の transition で動かす。下のメニューはいつも見えていて、
 * 通知の数が届くたびに描き直されるので、Reanimated にすると忙しさが 6% → 13% に増えた（npm run soak）
 */
function TabFaceWeb({ shift, lifted, dragging, pressed, children }: TabFaceProps) {
  const reduced = useReducedMotion();
  // 持ち上げたタブは指についてくる（遅らせない）。並べ替えが決まったら、新しい位置からすぐに描く
  const slide = !reduced && dragging && !lifted;
  const outer = {
    alignItems: "center",
    gap: 3,
    transform: [{ translateX: shift }, { translateY: lifted ? -6 : 0 }, { scale: lifted ? 1.1 : 1 }],
    transitionProperty: slide ? "transform" : undefined,
    transitionDuration: "260ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  } as unknown as ViewStyle;
  const down = pressed && !lifted;
  const inner = {
    alignItems: "center",
    gap: 3,
    transform: [{ scale: down && !reduced ? MOTION.pressIcon : 1 }],
    transitionProperty: reduced ? undefined : "transform",
    transitionDuration: down ? `${MOTION.sinkMs}ms` : "420ms",
    transitionTimingFunction: down ? "ease-out" : WEB_SPRING,
  } as unknown as ViewStyle;
  return (
    <View style={outer}>
      <View style={inner}>{children}</View>
    </View>
  );
}

function SelectPillWeb({ on }: { on: boolean }) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  return (
    <View
      pointerEvents="none"
      style={
        {
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          borderRadius: 16,
          backgroundColor: colors.soft,
          opacity: on ? 1 : 0,
          transform: [{ scaleX: on ? 1 : 0.6 }],
          transitionProperty: reduced ? undefined : "opacity, transform",
          transitionDuration: on ? "380ms" : "160ms",
          transitionTimingFunction: on ? WEB_SPRING : "ease-out",
        } as unknown as ViewStyle
      }
    />
  );
}

/** iPhone・Android は Reanimated（画面の側で動く）、Web 版は CSS の transition */
const TabFace = Platform.OS === "web" ? TabFaceWeb : TabFaceNative;
const SelectPill = Platform.OS === "web" ? SelectPillWeb : SelectPillNative;

/** 持ち上げたタブを、いまの指の位置（持ち上げたところからの横のずれ）で落とすと何番目になるか */
export function dropIndex(from: number, dx: number, width: number, count: number): number {
  if (width <= 0) return from;
  return Math.max(0, Math.min(count - 1, from + Math.round(dx / width)));
}

/** from 番目を to 番目へ動かした並び */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

type Lift = { from: number; name: string; startX: number | null; dx: number; moved: boolean; takenOver: boolean; target: number };

/**
 * 下のメニュー（メニュー・ホーム・通知・DM）と、右の炎の投稿ボタン。
 * タブを長押しすると持ち上がり、そのまま左右に動かして離すと並びが変わる（prefs.tabOrder）。
 * 「メニュー」は動かさずに離すと、いままでどおりアカウントの切り替え
 */
export function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  // 広い画面では左のメニュー（WideFrame）を使う
  const { wide } = useWide();
  const me = useAccount((s) => s.pubkey);
  const openAccounts = useAccountSwitcher();
  const canSign = useCanSign();
  const badges: Record<string, number> = { dm: useUnreadTotal(), alerts: useNewAlertCount() };
  const order = usePrefs((s) => s.tabOrder);
  const setTabOrder = usePrefs((s) => s.setTabOrder);
  const [drag, setDrag] = useState<{ from: number; dx: number } | null>(null);
  const lift = useRef<Lift | null>(null);
  const [tabWidth, setTabWidth] = useState(0);
  const bottom = Math.max(insets.bottom, 10);

  // 離したとき。dx が null なら取り消し（ほかの操作に割り込まれた）
  const finish = (dx: number | null) => {
    const l = lift.current;
    lift.current = null;
    setDrag(null);
    if (!l || dx === null) return;
    const to = dropIndex(l.from, dx, tabWidth, order.length);
    if (to !== l.from) {
      // 置いた：コトッ
      feedback.snap();
      setTabOrder(moveItem(order, l.from, to));
    } else if (!l.moved && l.name === "me") {
      openAccounts();
    }
  };
  const finishRef = useRef(finish);
  const tabWidthRef = useRef(tabWidth);
  const orderLengthRef = useRef(order.length);
  useEffect(() => {
    finishRef.current = finish;
    tabWidthRef.current = tabWidth;
    orderLengthRef.current = order.length;
  });

  // 持ち上げたあと指が動いたら、タブ（Pressable）から操作を引き取って、指について動かす
  const responder = useMemo(
    () =>
      // 手の動きのときだけ lift・finishRef を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: () => {
          if (!lift.current) return false;
          lift.current.takenOver = true;
          return true;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (e, g) => {
          const l = lift.current;
          if (!l) return;
          const x = Number.isFinite(e.nativeEvent.pageX) ? e.nativeEvent.pageX : g.moveX;
          if (l.startX === null) l.startX = x;
          l.dx = x - l.startX;
          if (Math.abs(l.dx) > 6) l.moved = true;
          // となりのタブの上に来るたびに、カチッ
          const to = dropIndex(l.from, l.dx, tabWidthRef.current, orderLengthRef.current);
          if (to !== l.target) {
            l.target = to;
            feedback.tap();
          }
          setDrag({ from: l.from, dx: l.dx });
        },
        onPanResponderRelease: () => finishRef.current(lift.current?.dx ?? null),
        onPanResponderTerminate: () => finishRef.current(null),
      }),
    [],
  );

  if (wide) return null;

  const tabs = order.map((name) => ({ name, ...TABS[name] })).filter((t) => t.label);
  const target = drag ? dropIndex(drag.from, drag.dx, tabWidth, tabs.length) : -1;
  const lifted = drag ? tabs[drag.from] : null;

  return (
    <View
      accessibilityRole="tablist"
      className="flex-row items-start bg-panel px-[10px]"
      style={{ paddingTop: 6, paddingBottom: bottom, height: 60 + bottom, boxShadow: "0 -4px 18px rgba(60,30,90,0.07)" }}
      {...responder.panHandlers}
    >
      {lifted ? (
        // 持ち上げているあいだ、何ができるかを上に小さく出す
        <View pointerEvents="none" className="absolute left-0 right-0 items-center" style={{ top: -34 }}>
          <View className="rounded-full bg-fg px-[12px] py-[6px]">
            <Txt tone="panel" className="text-[12px] font-bold">
              {lifted.name === "me" ? "左右に動かして並べ替え・そのまま離すとアカウントの切り替え" : "左右に動かして並べ替え"}
            </Txt>
          </View>
        </View>
      ) : null}
      {tabs.map((tab, i) => {
        const index = state.routes.findIndex((r) => r.name === tab.name);
        const route = state.routes[index];
        if (!route) return null;
        const focused = state.index === index;
        const badge = badges[tab.name];

        const onPress = () => {
          const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            feedback.tap();
            navigation.navigate(route.name);
          }
        };
        const move = (d: -1 | 1) => {
          const to = i + d;
          if (to < 0 || to >= tabs.length) return;
          feedback.tap();
          setTabOrder(moveItem(order, i, to));
        };
        // 持ち上げたタブは指について動き、ほかのタブは落とす場所をあけるように 1 つずれる
        const w = tabWidth;
        const shift = !drag
          ? 0
          : i === drag.from
            ? drag.dx
            : drag.from < target && i > drag.from && i <= target
              ? -w
              : drag.from > target && i < drag.from && i >= target
                ? w
                : 0;
        const isLifted = drag?.from === i;

        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={`${tab.label}${badge ? `、未読 ${badge}` : ""}`}
            accessibilityHint={
              tab.name === "me" ? "長押しして左右に動かすと並べ替え。動かさずに離すとアカウントの切り替え" : "長押しして左右に動かすと並べ替え"
            }
            accessibilityActions={[
              { name: "moveLeft", label: "左へ動かす" },
              { name: "moveRight", label: "右へ動かす" },
            ]}
            onAccessibilityAction={(e) => move(e.nativeEvent.actionName === "moveLeft" ? -1 : 1)}
            onLayout={i === 0 ? (e) => setTabWidth(e.nativeEvent.layout.width) : undefined}
            onPress={onPress}
            delayLongPress={350}
            onLongPress={(e) => {
              const x = e.nativeEvent.pageX;
              // 持ち上げた「ゴツッ」は、長押しが決まったときに Pressable が返す（lib/pressableStyleFix.native.ts）
              lift.current = { from: i, name: tab.name, startX: Number.isFinite(x) ? x : null, dx: 0, moved: false, takenOver: false, target: i };
              setDrag({ from: i, dx: 0 });
            }}
            onPressOut={() => {
              // 動かさずに離した（指が動けば、操作は上の View が引き取るので、ここには来ない）
              const l = lift.current;
              if (l && l.from === i && !l.takenOver) finish(0);
            }}
            className="flex-1 items-center"
            style={{ zIndex: isLifted ? 2 : 0 }}
          >
            {({ pressed }) => (
              <TabFace shift={shift} lifted={isLifted} dragging={!!drag} focused={focused} pressed={pressed}>
                {/* 選んでいるタブは、アイコンの後ろに淡いオレンジの丸い地を敷く */}
                <View
                  className="h-[32px] w-[52px] items-center justify-center rounded-full"
                  style={isLifted ? { boxShadow: "0 6px 16px rgba(60,30,90,0.22)" } : undefined}
                >
                  <SelectPill on={focused || isLifted} />
                  {/* Web 版では、absolute の地が、包んでいない絵（svg）の上に描かれるので、View で包んで地の上に出す */}
                  <View>
                    {tab.icon === "avatar" ? (
                      me ? (
                        <Avatar pubkey={me} size={26} border={focused ? "accent" : "line"} />
                      ) : (
                        <Icon name="user" size={25} tone={focused ? "accent" : "sub"} />
                      )
                    ) : (
                      <Icon name={tab.icon} size={25} tone={focused ? "accent" : "sub"} weight={focused ? 2.3 : 1.9} />
                    )}
                  </View>
                  {badge ? (
                    <View className="absolute left-[30px] top-[-3px] h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-panel bg-hot px-[4px]">
                      {/* 小さな赤い丸に収める（文字を大きくする設定で、数が丸からはみ出していた） */}
                      <Txt tone="panel" className="text-[10.5px] font-bold" maxFontSizeMultiplier={1}>
                        {badge > 99 ? "99+" : badge}
                      </Txt>
                    </View>
                  ) : null}
                </View>
                <Txt tone={focused ? "accent" : "sub"} className={`text-center text-[10px] ${focused ? "font-bold" : ""}`} numberOfLines={1}>
                  {tab.label}
                </Txt>
              </TabFace>
            )}
          </Pressable>
        );
      })}
      {/* 読み取り専用のときも出しておき、押したら署名方式でのログインを案内する（消すと投稿のしかたがわからなくなる） */}
      <View style={{ marginTop: -14, marginLeft: 4 }}>
        <FlameButton onPress={canSign ? () => router.push("/compose") : explainReadonly} />
      </View>
    </View>
  );
}
