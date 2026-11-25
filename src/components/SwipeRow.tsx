// 一覧の行を横にはらって操作する（iPhone のメッセージ・メールと同じ形）。DM の一覧で使う。
// 左へはらうと右から、右へはらうと左から、操作の色の地とアイコンが出てくる。境目（ACT_AT）を越えると地が濃くなり
// アイコンが少し大きくなって「コトッ」と震え、越えたまま離す（または速くはじく）とその操作をする。
// 縦の動き（一覧のスクロール）はそのまま一覧に渡し、横にはっきり動いたときだけ引き取る。画面の左右の端から始めたものは
// 引き取らない（Android の端からの「戻る」と重ねない）。動きは React Native の Animated（一覧に何十と並ぶので Reanimated にしない。10-63 章）
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, PanResponder, Platform, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { feedback } from "@/lib/feedback";
import { armedAt, claims, commits, resist, springVelocity } from "@/lib/gesturePhysics";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "./icons/Icon";
import { SPRING } from "./motionTokens";
import { Txt } from "./Txt";

/** 操作になる距離 */
export const ACT_AT = 72;
/** それより先は重くなって、ここまでしか動かない */
const MAX_PULL = 120;
/** 画面の端からこの幅で始めたものは引き取らない */
const EDGE = 24;
const native = Platform.OS !== "web";

export type SwipeAction = { icon: IconName; label: string; color: string; onAction: () => void };

/** はらった距離を、行を動かす量にする。境目より先はゴムのように重くする（MAX_PULL に近づくだけで、ぴたっとは止まらない） */
export function swipeOffset(dx: number): number {
  return resist(dx, ACT_AT, MAX_PULL - ACT_AT);
}

/** 離したときに操作にするか（止まるはずの位置が境目をこえた。逆へはじき戻したら操作しない） */
export function releasesAction(dx: number, vx: number): boolean {
  return commits(dx, vx, ACT_AT, 32);
}

export function SwipeRow({
  left,
  right,
  children,
}: {
  /** 右へはらったとき（左から出てくる） */
  left?: SwipeAction;
  /** 左へはらったとき（右から出てくる） */
  right?: SwipeAction;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  // Animated の値は描き直しのたびに作り直さない
  const [x] = useState(() => new Animated.Value(0));
  const [side, setSide] = useState<0 | 1 | -1>(0);
  const armed = useRef(false);
  /** はらい終えた時刻（Web 版で、はらったあとのクリックを押したことにしない） */
  const swipedAt = useRef(-Infinity);
  const root = useRef<View>(null);
  const latest = useRef({ left, right, reduced, width });
  useEffect(() => {
    latest.current = { left, right, reduced, width };
  });

  // 離したときの指の速さを、戻るばねに引き継ぐ（指から離れた瞬間に止まって見えない）
  const settle = (vx = 0) => {
    if (latest.current.reduced) x.setValue(0);
    else Animated.spring(x, { toValue: 0, ...SPRING.settle, velocity: springVelocity(vx), useNativeDriver: native }).start(() => setSide(0));
    if (latest.current.reduced) setSide(0);
  };

  const responder = useMemo(
    () =>
      // 手の動きのときだけ latest・armed を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_e, g) => {
          const { left: l, right: r, width: w } = latest.current;
          // 指を置いた位置（x0 は引き取ったあとにしか入らないので、いまの位置から戻して求める）
          const start = g.moveX - g.dx;
          if (start < EDGE || start > w - EDGE) return false;
          if (!claims(g.dx, g.dy)) return false;
          return g.dx > 0 ? !!l : !!r;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (_e, g) => {
          armed.current = false;
          setSide(g.dx > 0 ? 1 : -1);
        },
        onPanResponderMove: (_e, g) => {
          const { left: l, right: r } = latest.current;
          // 操作のない向きへは動かさない
          const dx = (g.dx > 0 && !l) || (g.dx < 0 && !r) ? 0 : g.dx;
          setSide(dx > 0 ? 1 : dx < 0 ? -1 : 0);
          x.setValue(swipeOffset(dx));
          const over = armedAt(armed.current, dx, ACT_AT);
          if (over !== armed.current) {
            armed.current = over;
            if (over) feedback.snap();
          }
        },
        onPanResponderRelease: (e, g) => {
          const felt = armed.current;
          armed.current = false;
          // 時刻はイベントのもの（Web 版ではクリックの timeStamp と同じ時計）
          swipedAt.current = e.nativeEvent.timestamp;
          const action = g.dx > 0 ? latest.current.left : latest.current.right;
          settle(g.vx);
          if (action && releasesAction(g.dx, g.vx)) {
            if (!felt) feedback.snap();
            action.onAction();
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

  // Web 版は、マウスではらって離したときにも行のクリック（会話を開く）が届くので、はらった直後のクリックを捨てる。
  // iPhone・Android は、はらう動きが行の押す知らせを取り消すので要らない
  useEffect(() => {
    if (native) return;
    const el = root.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    const swallow = (e: Event) => {
      if (e.timeStamp - swipedAt.current < 400) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    el.addEventListener("click", swallow, true);
    return () => el.removeEventListener("click", swallow, true);
  }, []);

  const action = side > 0 ? left : side < 0 ? right : undefined;
  // 境目を越えたら濃い地・アイコンが少し大きく
  const fill = x.interpolate({ inputRange: [-ACT_AT - 1, -ACT_AT + 1, ACT_AT - 1, ACT_AT + 1], outputRange: [1, 0.55, 0.55, 1], extrapolate: "clamp" });
  const scale = x.interpolate({ inputRange: [-ACT_AT - 1, -ACT_AT, -16, 0, 16, ACT_AT, ACT_AT + 1], outputRange: [1.15, 1, 0.6, 0.6, 0.6, 1, 1.15], extrapolate: "clamp" });

  return (
    <View ref={root} {...(left || right ? responder.panHandlers : {})}>
      {action ? (
        <Animated.View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: side > 0 ? "flex-start" : "flex-end",
            paddingHorizontal: 22,
            backgroundColor: action.color,
            opacity: fill,
          }}
        >
          <Animated.View style={{ alignItems: "center", gap: 3, transform: [{ scale }] }}>
            <Icon name={action.icon} size={22} color="#fff" weight={2.3} />
            <Txt className="text-[11px] font-bold" style={{ color: "#fff" }} maxFontSizeMultiplier={1.2}>
              {action.label}
            </Txt>
          </Animated.View>
        </Animated.View>
      ) : null}
      {/* 行の地を塗る（動かした行の後ろから操作の色が見えるように） */}
      <Animated.View style={{ backgroundColor: colors.panel, transform: [{ translateX: x }] }}>{children}</Animated.View>
    </View>
  );
}
