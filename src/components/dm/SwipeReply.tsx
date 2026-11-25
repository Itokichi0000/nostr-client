// DM の吹き出しを左へはらうと返信（Telegram と同じ向き。右へはらうのは iPhone の「前の画面に戻る」と重なるので使わない）。
// 指についてきて、境目（REPLY_AT）を越えると返信の矢印が濃くなり「コトッ」と震える。越えて離す（または速くはじく）と返信の欄が開く。
// 一覧に何十と並ぶので、Reanimated ではなく React Native の Animated で動かす（iPhone・Android は画面の側で動き、Web 版は動いているあいだだけ）
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { feedback } from "@/lib/feedback";
import { armedAt, claims, commits, resist, springVelocity } from "@/lib/gesturePhysics";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "../icons/Icon";
import { SPRING } from "../motionTokens";

/** 返信になる距離 */
export const REPLY_AT = 64;
/** それより先は重くなって、ここまでしか動かない */
const MAX_PULL = 96;
const native = Platform.OS !== "web";

/** はらった距離（左が負）を、吹き出しを動かす量にする。境目より先はゴムのように重くする */
export function pullOffset(dx: number): number {
  return resist(Math.min(0, dx), REPLY_AT, MAX_PULL - REPLY_AT);
}

/** 離したときに返信にするか（止まるはずの位置が境目をこえた。右へはじき戻したら返信しない） */
export function releasesReply(dx: number, vx: number): boolean {
  return dx < 0 && commits(dx, vx, REPLY_AT, 28);
}

export function SwipeReply({
  enabled,
  onReply,
  style,
  rowStyle,
  children,
}: {
  /** 返信できるとき（署名できて、送っている途中・送れなかったものでない） */
  enabled: boolean;
  onReply: () => void;
  /** 外側（並び・幅・上の間） */
  style?: StyleProp<ViewStyle>;
  /** 動く中身（吹き出しとアイコンの並び） */
  rowStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  // 動かす量（Animated の値は描き直しのたびに作り直さない）
  const [x] = useState(() => new Animated.Value(0));
  // 返信の矢印：はらうほど右から現れ、境目を越えると濃い地になる（fill は越えたら 1）。描くたびに作り直さない
  const [fx] = useState(() => ({
    opacity: x.interpolate({ inputRange: [-REPLY_AT, -16, 0], outputRange: [1, 0.2, 0], extrapolate: "clamp" }),
    scale: x.interpolate({ inputRange: [-REPLY_AT - 1, -REPLY_AT, 0], outputRange: [1.12, 1, 0.5], extrapolate: "clamp" }),
    fill: x.interpolate({ inputRange: [-REPLY_AT - 1, -REPLY_AT + 1], outputRange: [1, 0], extrapolate: "clamp" }),
  }));
  // 矢印は、はらっているあいだだけ置く（吹き出しは何十と並ぶので、ふだんは見えない部品を持たない）
  const [dragging, setDragging] = useState(false);
  const armed = useRef(false);
  const latest = useRef({ enabled, onReply, reduced });
  useEffect(() => {
    latest.current = { enabled, onReply, reduced };
  });

  // 離したときの指の速さを、戻るばねに引き継ぐ
  const settle = (vx = 0) => {
    if (latest.current.reduced) {
      x.setValue(0);
      setDragging(false);
    } else Animated.spring(x, { toValue: 0, ...SPRING.settle, velocity: springVelocity(vx), useNativeDriver: native }).start(() => setDragging(false));
  };

  const responder = useMemo(
    () =>
      // 手の動きのときだけ latest・armed を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 吹き出しの中の Pressable（押す・長押し）が先に受け取っていても、左へはっきり動いたら引き取る。
        // 縦の動き（一覧のスクロール）はそのまま一覧に渡す
        onMoveShouldSetPanResponderCapture: (_e, g) => latest.current.enabled && g.dx < 0 && claims(g.dx, g.dy), // DM の一覧の行（SwipeRow）と同じ条件。ゆるいと斜めの指で縦のスクロールの始まりを奪う
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          armed.current = false;
          setDragging(true);
        },
        onPanResponderMove: (_e, g) => {
          x.setValue(pullOffset(g.dx));
          const over = armedAt(armed.current, Math.min(0, g.dx), REPLY_AT);
          if (over !== armed.current) {
            armed.current = over;
            if (over) feedback.snap();
          }
        },
        onPanResponderRelease: (_e, g) => {
          const felt = armed.current;
          armed.current = false;
          settle(g.vx);
          if (releasesReply(g.dx, g.vx)) {
            // はじいて境目の手前で決まったときも「コトッ」
            if (!felt) feedback.snap();
            latest.current.onReply();
          }
        },
        onPanResponderTerminate: () => {
          armed.current = false;
          settle();
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [x],
  );

  return (
    <View style={style} {...(enabled ? responder.panHandlers : {})}>
      {dragging ? (
        <Animated.View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={{ position: "absolute", right: 2, top: 0, bottom: 0, justifyContent: "center", opacity: fx.opacity, transform: [{ scale: fx.scale }] }}
        >
          <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.chip }}>
            <Icon name="corner-left" size={17} tone="fg" weight={2.2} />
            {/* 境目を越えたら、アクセントの色の地に白い矢印 */}
            <Animated.View
              style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent, opacity: fx.fill }}
            >
              <Icon name="corner-left" size={17} color={colors.panel} weight={2.4} />
            </Animated.View>
          </View>
        </Animated.View>
      ) : null}
      <Animated.View style={[rowStyle, { transform: [{ translateX: x }] }]}>{children}</Animated.View>
    </View>
  );
}
