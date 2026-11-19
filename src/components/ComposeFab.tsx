// ホームとマイページの右下に浮かせる、炎の投稿ボタン。下のメニュー（TabBar）の少し上に置く。
// 下へ読み進めているあいだは小さく沈めて本文を隠さず、上へ戻すとまた出す
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Animated, Platform, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { useWide } from "@/hooks/useWide";
import { feedback } from "@/lib/feedback";
import { useCanSign } from "@/nostr/account";
import { useSkin, useTheme, SkinArea } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Icon } from "./icons/Icon";
import { MOTION, Squish } from "./motion";
import { explainReadonly } from "./note/noteMenu";
import { t } from "@/i18n";

/** 炎の形の投稿ボタン（アクセントの色のグラデーションの丸） */
export function FlameButton({ onPress, size = 56 }: { onPress: () => void; size?: number }) {
  const { colors } = useTheme();
  const { pop, skin, line } = useSkin();
  if (pop) {
    // ポップ：太い線とずらした影の角丸の札（左下だけ尖らせる）。押すと影の分だけ沈む
    const d = skin.shadow;
    return (
      <Squish
        accessibilityRole="button"
        accessibilityLabel={t("投稿する（のろしを上げる）")}
        to={MOTION.pressIcon}
        onPress={() => {
          feedback.press();
          onPress();
        }}
        style={{ width: size + d, height: size + d }}
        faceStyle={({ pressed }) => ({
          width: size,
          height: size,
          borderRadius: size * 0.36,
          borderBottomLeftRadius: size * 0.12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: skin.hi.fab,
          borderWidth: line,
          borderColor: skin.ink,
          boxShadow: `${pressed ? 1 : d}px ${pressed ? 1 : d}px 0 ${skin.shadowColors[0]}`,
          transform: pressed ? [{ translateX: d - 1 }, { translateY: d - 1 }] : undefined,
        })}
      >
        <Icon name="flame" size={size * 0.48} color={skin.hi.hiText} />
      </Squish>
    );
  }
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={t("投稿する（のろしを上げる）")}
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

/** 沈めたときの大きさ・下へずらす量 */
const SUNK = { scale: 0.4, y: 40 };

/**
 * 右下に浮かせる投稿ボタン。画面のいちばん外の View の中に置く（position: absolute）。
 * 広い画面（左のメニューに投稿ボタンがある）では出さない。
 * 読み取り専用のときも出しておき、押したら署名方式でのログインを案内する（消すと投稿のしかたがわからなくなる）
 */
function ComposeFabInner({ hidden: signal }: { hidden?: HideSignal }) {
  const hidden = useHidden(signal);
  const { wide } = useWide();
  const canSign = useCanSign();
  const reduced = useReducedMotion();
  const [v] = useState(() => new Animated.Value(hidden ? 0 : 1));
  useEffect(() => {
    if (Platform.OS === "web") return;
    Animated.timing(v, { toValue: hidden ? 0 : 1, duration: reduced ? 0 : hidden ? 160 : 260, useNativeDriver: true }).start();
  }, [hidden, reduced, v]);
  if (wide) return null;

  const button = <FlameButton onPress={canSign ? () => router.push("/compose") : explainReadonly} />;
  const place: ViewStyle = { position: "absolute", right: 16, bottom: 16 };
  // Web 版（Mac アプリも）はブラウザの CSS の transition で動かす（いつも見えている部品なので、JavaScript で毎フレーム動かさない）
  if (Platform.OS === "web")
    return (
      <View
        pointerEvents={hidden ? "none" : "box-none"}
        style={
          {
            ...place,
            opacity: hidden ? 0 : 1,
            transform: [{ translateY: hidden ? SUNK.y : 0 }, { scale: hidden ? SUNK.scale : 1 }],
            transitionProperty: reduced ? undefined : "opacity, transform",
            transitionDuration: hidden ? "160ms" : "260ms",
            transitionTimingFunction: hidden ? "ease-in" : "cubic-bezier(0.34, 1.45, 0.64, 1)",
          } as unknown as ViewStyle
        }
      >
        {button}
      </View>
    );
  return (
    <Animated.View
      pointerEvents={hidden ? "none" : "box-none"}
      style={[
        place,
        {
          opacity: v,
          transform: [
            { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [SUNK.y, 0] }) },
            { scale: v.interpolate({ inputRange: [0, 1], outputRange: [SUNK.scale, 1] }) },
          ],
        },
      ]}
    >
      {button}
    </Animated.View>
  );
}

/** 沈めるかどうか。読むのは ComposeFab だけ（state にすると、向きが変わるたびにホームの画面ごと描き直していた） */
export type HideSignal = { get: () => boolean; subscribe: (fn: () => void) => () => void };

const NEVER: HideSignal = { get: () => false, subscribe: () => () => {} };

function useHidden(signal: HideSignal = NEVER): boolean {
  return useSyncExternalStore(signal.subscribe, signal.get, signal.get);
}

/** 一覧の位置（上からの y）を渡すと、下へ読み進めているあいだ沈める合図を出す。先頭近く・上へ戻したときは出す */
export function useHideOnScroll(): [HideSignal, (y: number) => void] {
  const [state] = useState(() => {
    let hidden = false;
    const listeners = new Set<() => void>();
    const set = (next: boolean) => {
      if (next === hidden) return;
      hidden = next;
      for (const fn of [...listeners]) fn();
    };
    const signal: HideSignal = {
      get: () => hidden,
      subscribe: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
    return { signal, set };
  });
  const last = useRef(0);
  const onScroll = useCallback(
    (y: number) => {
      if (y < 80) {
        last.current = y;
        state.set(false);
        return;
      }
      const dy = y - last.current;
      // 少しの揺れでは変えない
      if (Math.abs(dy) < 8) return;
      last.current = y;
      state.set(dy > 0);
    },
    [state],
  );
  return [state.signal, onScroll];
}

/** 画面ごとの見た目（設定 → 色と投稿の見た目 → 画面ごと）。「シンプル」なら着せ替えの飾りを付けない */
export function ComposeFab(props: { hidden?: HideSignal }) {
  return (
    <SkinArea area="tabBar">
      <ComposeFabInner {...props} />
    </SkinArea>
  );
}
