import type { BottomTabBarProps } from "expo-router/js-tabs";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, View } from "react-native";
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
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="投稿する（のろしを上げる）"
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? colors.deep : colors.accent,
        // Misskey の投稿ボタンと同じ、アクセントの色のグラデーションの丸
        experimental_backgroundImage: `linear-gradient(135deg, ${colors.accent}, ${colors.deep})`,
        boxShadow: `0 6px 18px ${withAlpha(colors.accent, 0.45)}`,
        transform: [{ scale: pressed ? 0.94 : 1 }],
      })}
    >
      <Icon name="flame" size={size * 0.5} tone="panel" />
    </Pressable>
  );
}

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

type Lift = { from: number; name: string; startX: number | null; dx: number; moved: boolean; takenOver: boolean };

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
      feedback.tap();
      setTabOrder(moveItem(order, l.from, to));
    } else if (!l.moved && l.name === "me") {
      openAccounts();
    }
  };
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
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
              lift.current = { from: i, name: tab.name, startX: Number.isFinite(x) ? x : null, dx: 0, moved: false, takenOver: false };
              feedback.tap();
              setDrag({ from: i, dx: 0 });
            }}
            onPressOut={() => {
              // 動かさずに離した（指が動けば、操作は上の View が引き取るので、ここには来ない）
              const l = lift.current;
              if (l && l.from === i && !l.takenOver) finish(0);
            }}
            className="flex-1 items-center gap-[3px]"
            style={{
              zIndex: isLifted ? 2 : 0,
              transform: [{ translateX: shift }, { translateY: isLifted ? -6 : 0 }, { scale: isLifted ? 1.1 : 1 }],
            }}
          >
            {/* 選んでいるタブは、アイコンの後ろに淡いオレンジの丸い地を敷く */}
            <View
              className={`h-[32px] w-[52px] items-center justify-center rounded-full ${focused || isLifted ? "bg-soft" : ""}`}
              style={isLifted ? { boxShadow: "0 6px 16px rgba(60,30,90,0.22)" } : undefined}
            >
              {tab.icon === "avatar" ? (
                me ? (
                  <Avatar pubkey={me} size={26} border={focused ? "accent" : "line"} />
                ) : (
                  <Icon name="user" size={25} tone={focused ? "accent" : "sub"} />
                )
              ) : (
                <Icon name={tab.icon} size={25} tone={focused ? "accent" : "sub"} weight={focused ? 2.3 : 1.9} />
              )}
              {badge ? (
                <View className="absolute left-[30px] top-[-3px] h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-panel bg-hot px-[4px]">
                  {/* 小さな赤い丸に収める（文字を大きくする設定で、数が丸からはみ出していた） */}
                  <Txt tone="panel" className="text-[10.5px] font-bold" maxFontSizeMultiplier={1}>
                    {badge > 99 ? "99+" : badge}
                  </Txt>
                </View>
              ) : null}
            </View>
            <Txt tone={focused ? "accent" : "sub"} className={`text-[10px] ${focused ? "font-bold" : ""}`} numberOfLines={1}>
              {tab.label}
            </Txt>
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
