// 知らせ（Toast）を横にはらって閉じる。指についてきて、境目（AWAY_AT）を越えて離す（速くはじく）と、その向きへすべって消える。
// 越えなければばねで戻る。押して閉じる知らせ（エラー・ボタンのある知らせ）だけ。ふつうの知らせは触っても下の画面に届くので、はらえない。
// 動きは React Native の Animated（useNativeDriver）。Reanimated にしない（知らせは何度も出入りする）
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, PanResponder, Platform } from "react-native";

import { feedback } from "@/lib/feedback";
import { armedAt, claims, commits, exitDuration, springVelocity } from "@/lib/gesturePhysics";
import { SPRING } from "../motionTokens";

const AWAY_AT = 70;
const native = Platform.OS !== "web";

/**
 * はらい終えたばかりの時刻（Web 版では、離したときのブラウザの click がボタンにも届くので、そのあいだの押すを捨てる）。
 * iPhone・Android は、引き取った時点でボタンの押すが取り消されるので捨てない（はらって戻したすぐあとの「取り消す」を捨てていた）
 */
let swipedAt = 0;
export const justSwipedToast = () => !native && Date.now() - swipedAt < 400;
const markSwiped = () => {
  swipedAt = Date.now();
};

/** 離したときに閉じるか（境目を越えた、または同じ向きに速くはじいた） */
export function swipesAway(dx: number, vx: number): boolean {
  return commits(dx, vx, AWAY_AT, 24);
}

export function useToastSwipe(enabled: boolean, reduced: boolean, onAway: () => void) {
  const [x] = useState(() => new Animated.Value(0));
  const away = useRef(onAway);
  const armed = useRef(false);
  useEffect(() => {
    away.current = onAway;
  });
  const responder = useMemo(
    () =>
      // 手の動きのときだけ away を読む（描くときには読まない）
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        // 押すのは中のボタンに任せる。横にはっきり動いたときだけ引き取る
        onMoveShouldSetPanResponderCapture: (_e, g) => claims(g.dx, g.dy, 10, 1.5),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          armed.current = false;
        },
        onPanResponderMove: (_e, g) => {
          x.setValue(g.dx);
          // 境目を越えた瞬間に 1 回だけ「コトッ」（離して決まったときに鳴らし直さない）
          const over = armedAt(armed.current, g.dx, AWAY_AT);
          if (over !== armed.current) {
            armed.current = over;
            if (over) feedback.snap();
          }
        },
        onPanResponderRelease: (_e, g) => {
          markSwiped();
          const felt = armed.current;
          armed.current = false;
          if (swipesAway(g.dx, g.vx)) {
            if (!felt) feedback.snap();
            if (reduced) {
              away.current();
              return;
            }
            // 指の速さのまま、その向きへ抜けていく
            const to = Math.sign(g.dx || 1) * 420;
            Animated.timing(x, { toValue: to, duration: exitDuration(to - g.dx, g.vx), easing: Easing.out(Easing.quad), useNativeDriver: native }).start(() => away.current());
            return;
          }
          Animated.spring(x, { toValue: 0, ...SPRING.settle, velocity: springVelocity(g.vx), useNativeDriver: native }).start();
        },
        onPanResponderTerminate: () => {
          armed.current = false;
          Animated.spring(x, { toValue: 0, ...SPRING.settle, useNativeDriver: native }).start();
        },
      }),
    [x, reduced],
  );
  const style = useMemo(
    () => ({
      transform: [{ translateX: x }],
      opacity: x.interpolate({ inputRange: [-220, 0, 220], outputRange: [0, 1, 0], extrapolate: "clamp" }),
    }),
    [x],
  );
  return { handlers: enabled ? responder.panHandlers : {}, style };
}
