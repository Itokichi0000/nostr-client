// ホームのフィード（フォロー・日本語など）を、一覧を横にはらって切り替える（X の「おすすめ／フォロー中」と同じ）。
// 一覧が指について少し動き、境目（SWITCH_AT）を越えて離す（または速くはじく）と、となりのフィードへ。新しいフィードは
// はらった向きから少しすべって入る。縦の動き（一覧のスクロール）と、中の横スクロール（焚き火の列）はそのまま中に渡す
// （引き取るのは bubble のときだけ。中の横の ScrollView が先にすべる）。画面の左右の端から始めたものは引き取らない
// （Android の端からの「戻る」と重ねない）。パソコン（マウス）では文字を選ぶ動きとぶつかるので、触る画面のときだけ
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, PanResponder, Platform, useWindowDimensions } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { feedback } from "@/lib/feedback";
import { armedAt, claims, commits, rubberBand, springVelocity } from "@/lib/gesturePhysics";
import { ENTRANCE, SPRING } from "../motionTokens";

/** となりのフィードへ移る距離 */
export const SWITCH_AT = 72;
/** 一覧がついてくる上限（ゴムのように近づく） */
const MAX_PULL = 56;
/** となりのない向き（いちばん端のタブ）へ引いたときの伸び。少しだけ伸びて、離すと戻る（ここが端だとわかる） */
const EDGE_PULL = 22;
/** 指の動きに対して、一覧が動く重さ（はじめの傾き） */
const FOLLOW = 0.5;
const EDGE = 24;
const native = Platform.OS !== "web";
/** Web 版は、触る画面（スマホのブラウザ）のときだけ */
const touchScreen = native || (typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0);

/** 離したときに移るか（止まるはずの位置が境目をこえた。逆へはじき戻したら移らない） */
export function switchesFeed(dx: number, vx: number): boolean {
  return commits(dx, vx, SWITCH_AT, 28);
}

/** 指の動き dx を、一覧を動かす量にする。となりがあればゴムのように MAX_PULL へ、なければ EDGE_PULL へ（重く） */
export function feedPull(dx: number, hasNeighbor: boolean): number {
  return hasNeighbor ? rubberBand(dx, MAX_PULL, FOLLOW) : rubberBand(dx, EDGE_PULL, 0.18);
}

/** タブの並び ids で、current のとなり（前・次）へ移る関数。端では undefined（そちらへははらえない） */
export function tabNeighbors<T extends string>(ids: readonly T[], current: T, select: (id: T) => void): { onPrev?: () => void; onNext?: () => void } {
  const i = ids.indexOf(current);
  if (i < 0) return {};
  const prev = ids[i - 1];
  const next = ids[i + 1];
  return { onPrev: prev ? () => select(prev) : undefined, onNext: next ? () => select(next) : undefined };
}

export function FeedSwipe({
  enabled,
  motionKey,
  onPrev,
  onNext,
  follow = true,
  children,
}: {
  enabled: boolean;
  /**
   * 指の動きに中身がついてくるか（初期は true）。上に名刺などの見出しがある一覧（プロフィール）では false：
   * 見出しごと横に動くと落ち着かないので、はらった向きだけを読んで、となりへ移る（境目の「コトッ」はそのまま）
   */
  follow?: boolean;
  /** 選択中のフィード。タップ切替のときだけ、少し浮かびながら現れる */
  motionKey?: string;
  /** 右へはらった（左のフィードへ）。なければ動かない */
  onPrev?: () => void;
  /** 左へはらった（右のフィードへ） */
  onNext?: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  // Animated の値は描き直しのたびに作り直さない
  const [x] = useState(() => new Animated.Value(0));
  // タブをタップして切り替えたときは内容をふわっと出す。スワイプでは既存の横移動だけにして重ねない。
  // 画面全体の Animated.Value 一つだけなので、FlashList の各行に仕事を増やさない。
  const [arrival] = useState(() => new Animated.Value(1));
  const prevMotionKey = useRef(motionKey);
  const skipArrival = useRef(false);
  useEffect(() => {
    if (prevMotionKey.current === motionKey) return;
    prevMotionKey.current = motionKey;
    arrival.stopAnimation();
    if (!motionKey || reduced || skipArrival.current) {
      skipArrival.current = false;
      arrival.setValue(1);
      return;
    }
    arrival.setValue(0);
    const animation = Animated.timing(arrival, {
      toValue: 1,
      duration: ENTRANCE.feedDurationMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    });
    animation.start();
    return () => animation.stop();
  }, [motionKey, reduced, arrival]);
  const armed = useRef(false);
  const latest = useRef({ onPrev, onNext, reduced: reduced || !follow, width });
  useEffect(() => {
    latest.current = { onPrev, onNext, reduced: reduced || !follow, width };
  });

  const responder = useMemo(
    () =>
      // 手の動きのときだけ latest・armed を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => {
          const { onPrev: p, onNext: n, width: w } = latest.current;
          // 指を置いた位置（x0 は引き取ったあとにしか入らないので、いまの位置から戻して求める）
          const start = g.moveX - g.dx;
          if (start < EDGE || start > w - EDGE) return false;
          // どちらにもとなりがない（タブが 1 つ）なら引き取らない。端のタブで外へ引いたときは、ゴムのように少し伸ばす
          return (!!p || !!n) && claims(g.dx, g.dy);
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          armed.current = false;
        },
        onPanResponderMove: (_e, g) => {
          const { onPrev: p, onNext: n } = latest.current;
          const has = g.dx > 0 ? !!p : !!n;
          if (!latest.current.reduced) x.setValue(feedPull(g.dx, has));
          // 境目の「コトッ」は、となりがあるときだけ・1 回だけ（境目の上で指がふるえても鳴らし直さない）
          const over = has && armedAt(armed.current, g.dx, SWITCH_AT);
          if (over !== armed.current) {
            armed.current = over;
            if (over) feedback.snap();
          }
        },
        onPanResponderRelease: (_e, g) => {
          const felt = armed.current;
          armed.current = false;
          const { onPrev: p, onNext: n, reduced: r } = latest.current;
          const go = g.dx > 0 ? p : n;
          // 一覧は指の FOLLOW 倍で動いていたので、ばねにもその速さを引き継ぐ
          const velocity = springVelocity(g.vx, FOLLOW);
          if (go && switchesFeed(g.dx, g.vx)) {
            if (!felt) feedback.snap();
            skipArrival.current = true;
            go();
            // 新しいフィードは、はらった向きの反対側から、はらった勢いのまますべって入る
            if (r) x.setValue(0);
            else {
              x.setValue(-Math.sign(g.dx) * MAX_PULL);
              Animated.spring(x, { toValue: 0, ...SPRING.slide, velocity, useNativeDriver: native }).start();
            }
            return;
          }
          if (r) x.setValue(0);
          else Animated.spring(x, { toValue: 0, ...SPRING.settle, velocity, useNativeDriver: native }).start();
        },
        onPanResponderTerminate: () => {
          armed.current = false;
          Animated.spring(x, { toValue: 0, ...SPRING.settle, useNativeDriver: native }).start();
        },
      }),
    [x],
  );

  const on = enabled && touchScreen && (!!onPrev || !!onNext);
  // フィードの更新で何度も再描画されても Animated の合成ノードを作り直さない。
  const enterStyle = useMemo(() => {
    const swipeOpacity = x.interpolate({ inputRange: [-MAX_PULL, 0, MAX_PULL], outputRange: [0.6, 1, 0.6], extrapolate: "clamp" });
    const arrivalOpacity = arrival.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] });
    const arrivalY = arrival.interpolate({ inputRange: [0, 1], outputRange: [ENTRANCE.feedOffsetY, 0] });
    return { opacity: Animated.multiply(swipeOpacity, arrivalOpacity), transform: [{ translateX: x }, { translateY: arrivalY }] };
  }, [x, arrival]);
  return (
    <Animated.View style={[{ flex: 1 }, enterStyle]} {...(on ? responder.panHandlers : {})}>
      {children}
    </Animated.View>
  );
}
