// 投稿の行のスワイプ：右へ引くと返信、左へ引くといいね（もう一度で取り消し）。
// ネイティブの部品は足さず、React Native の PanResponder と Reanimated で作る。
// 横に動かしたときだけ受け取り（縦のスクロールはそのまま）、受け取っているあいだは一覧のスクロールを止める
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PanResponder, View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";

import { feedback } from "@/lib/feedback";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon, type IconName } from "../icons/Icon";
import { Txt } from "../Txt";

/** これだけ引いたら、離したときに決まる */
export const SWIPE_COMMIT = 72;
/** 画面の左端から始めたときは受け取らない（iPhone の「左端から右へで戻る」とぶつからないように） */
const EDGE = 28;

/** スワイプしているあいだ、一覧のスクロールを止める（一覧の側が渡す） */
export const ScrollLock = createContext<((scrollable: boolean) => void) | null>(null);

type Side = { icon: IconName; label: string; onCommit: () => void };

type Props = {
  children: ReactNode;
  /** 右へ引いたとき（左に出る） */
  right?: Side;
  /** 左へ引いたとき（右に出る） */
  left?: Side;
  enabled?: boolean;
};

/** 最後にスワイプを離した時刻。離した直後に届く「押した」（Web ではドラッグの後に click が来る）は無視する */
let swipedAt = 0;
const SWALLOW_TAP_MS = 400;

/** 引いた量。決まる位置をこえたら、重く（ゴムのように）する */
const resist = (dx: number) => {
  const a = Math.abs(dx);
  const v = a <= SWIPE_COMMIT ? a : SWIPE_COMMIT + (a - SWIPE_COMMIT) * 0.35;
  return Math.sign(dx) * Math.min(v, 140);
};

type Latest = { right?: Side; left?: Side; enabled: boolean; lock: ((scrollable: boolean) => void) | null };

/** 横に引く操作の受け取り方。決まる位置をこえたかは、この中だけで覚える */
function createSwipeResponder(get: () => Latest, setX: (x: number, spring?: boolean) => void, setActive: (on: boolean) => void) {
  let armed: -1 | 0 | 1 = 0;
  // 戻りきったら後ろのアイコンを片づける（すぐまた引いたときは片づけない）
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  const finish = (commit: boolean) => {
    const side = armed;
    armed = 0;
    swipedAt = Date.now();
    const l = get();
    l.lock?.(true);
    setX(0, true);
    hideTimer = setTimeout(() => setActive(false), 320);
    if (!commit) return;
    if (side === 1) l.right?.onCommit();
    if (side === -1) l.left?.onCommit();
  };
  return PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => {
      const l = get();
      // x0 は受け取るまで決まらないので、いまの位置と動いた量から始めた位置を出す
      if (!l.enabled || g.moveX - g.dx < EDGE) return false;
      if ((g.dx > 0 && !l.right) || (g.dx < 0 && !l.left)) return false;
      return Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.8;
    },
    onPanResponderGrant: () => {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = null;
      armed = 0;
      setActive(true);
      get().lock?.(false);
    },
    onPanResponderMove: (_, g) => {
      const l = get();
      // 決まっていない向きには動かさない
      const dx = (g.dx > 0 && !l.right) || (g.dx < 0 && !l.left) ? 0 : resist(g.dx);
      setX(dx);
      const now: -1 | 0 | 1 = dx >= SWIPE_COMMIT ? 1 : dx <= -SWIPE_COMMIT ? -1 : 0;
      if (now !== armed) {
        armed = now;
        // 決まる位置をこえた・戻したときに、こつんと知らせる
        feedback.tick();
      }
    },
    onPanResponderRelease: () => finish(true),
    onPanResponderTerminate: () => finish(false),
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
  });
}

/** 引いた側に出るアイコンと文字（引く量に合わせて濃く・大きく）。引いているあいだだけ作る */
function Hint({ side, p }: { side?: Side; p: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const v = interpolate(p.value, [0, SWIPE_COMMIT], [0, 1], Extrapolation.CLAMP);
    return { opacity: v, transform: [{ scale: v >= 1 ? 1.15 : 0.7 + 0.3 * v }] };
  });
  return (
    <Animated.View style={style} className="items-center gap-[2px]">
      {side ? (
        <>
          <Icon name={side.icon} size={24} tone="accent" weight={2.3} />
          <Txt tone="accent" className="text-[11px] font-bold">
            {side.label}
          </Txt>
        </>
      ) : null}
    </Animated.View>
  );
}

function SwipeHints({ tx, right, left }: { tx: SharedValue<number>; right?: Side; left?: Side }) {
  const toLeft = useDerivedValue(() => -tx.value);
  return (
    <View pointerEvents="none" className="absolute inset-0 flex-row items-center justify-between bg-soft px-[22px]">
      <Hint side={right} p={tx} />
      <Hint side={left} p={toLeft} />
    </View>
  );
}

export function SwipeRow({ children, right, left, enabled = true }: Props) {
  const { colors } = useTheme();
  const lock = useContext(ScrollLock);
  const tx = useSharedValue(0);
  // 動いているあいだだけ、後ろのアイコンを描く（一覧の行を軽くしておく）
  const [active, setActive] = useState(false);
  const latest = useRef<Latest>({ right, left, enabled, lock });
  useLayoutEffect(() => {
    latest.current = { right, left, enabled, lock };
  });

  // 一覧の行は使い回されるので、受け取り方は 1 回だけ作り、そのときどきの値は latest から読む
  // （latest を読むのは指が動いたときだけで、描くあいだには読まない）
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() =>
    createSwipeResponder(
      () => latest.current,
      (x, spring) => tx.set(spring ? withSpring(x, { damping: 18, stiffness: 220, mass: 0.7 }) : x),
      setActive,
    ),
  );

  const content = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }] }));

  return (
    <View {...pan.panHandlers}>
      {active ? <SwipeHints tx={tx} right={right} left={left} /> : null}
      <Animated.View style={[active ? { backgroundColor: colors.panel } : null, content]}>{children}</Animated.View>
    </View>
  );
}

/**
 * 1 回押したら開く・2 回続けて押したらいいね。2 回目を待つぶんだけ（0.25 秒）開くのが遅れるので、
 * ダブルタップを切っているとき・使えないときはすぐ開く
 */
export function useTapOrDouble(
  single: () => void,
  double: ((x: number, y: number) => void) | null,
): (e: { nativeEvent: { pageX: number; pageY: number } }) => void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ single, double });
  useLayoutEffect(() => {
    latest.current = { single, double };
  });
  const [onPress] = useState(
    () => (e: { nativeEvent: { pageX: number; pageY: number } }) => {
      if (Date.now() - swipedAt < SWALLOW_TAP_MS) return;
      const { single: one, double: two } = latest.current;
      if (!two) return one();
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        two(e.nativeEvent.pageX, e.nativeEvent.pageY);
        return;
      }
      timer.current = setTimeout(() => {
        timer.current = null;
        latest.current.single();
      }, DOUBLE_TAP_MS);
    },
  );
  return onPress;
}

const DOUBLE_TAP_MS = 250;
