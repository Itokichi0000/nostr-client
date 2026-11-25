// 数が変わったとき、数の字がふわっと入れ替わる（増えたら下から、減ったら上から）。投稿の下のボタンの数。
// 一覧の行に何十と並ぶので、ふだんは入れものを置かずに描き、数が変わった直後だけ動きの部品を置く（10-63 章）。
// iPhone・Android は React Native の Animated（useNativeDriver）、Web 版は RollingCount.web.tsx（CSS）
// （Amethyst も、数が変わったときだけ縦にすべらせる：ReactionsRow.kt の SlidingAnimationCount）
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Animated, Easing } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { justReacted } from "@/lib/reactionFx";

import { rollDirection, ROLL_MS, settledFor } from "./rollingDirection";

/** どの投稿の数か（一覧の行が別の投稿に使い回されたときは、動かさずに入れ替える） */
export const RollScope = createContext<string | undefined>(undefined);

export function RollingCount({ value, children }: { value: string; children: ReactNode }) {
  const scope = useContext(RollScope);
  const reduced = useReducedMotion();
  // はじめて描いた時刻を覚える（出てからの時間で、動かすかを決める）
  // 自分が押した直後は、出てすぐでも動かす
  const settled = settledFor(scope) || (!!scope && justReacted(scope));
  const [prev, setPrev] = useState({ scope, value });
  const [play, setPlay] = useState<{ n: number; dir: 1 | -1 }>({ n: 0, dir: 1 });
  if (prev.scope !== scope || prev.value !== value) {
    setPrev({ scope, value });
    // 動かすのは、行が出てしばらくたってから変わったときだけ（出た直後に数が読み込まれて埋まるのは動かさない。
    // スクロールのたびに、出てきた行の数が 2〜4 回に分けて届き、そのたびに動きの部品を作って壊していた）
    if (prev.scope === scope && !reduced && settled) setPlay((p) => ({ n: p.n + 1, dir: rollDirection(prev.value, value) }));
  }
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (play.n === 0) return;
    const t = setTimeout(() => setDone(play.n), ROLL_MS + 60);
    return () => clearTimeout(t);
  }, [play.n]);
  // 動いていないあいだは入れものを置かない（投稿の下のボタンごとに並ぶので。中身は数の文字 1 つ。10-63 章）
  if (play.n <= done) return <>{children}</>;
  return (
    <RollPlayer key={play.n} dir={play.dir}>
      {children}
    </RollPlayer>
  );
}

function RollPlayer({ dir, children }: { dir: 1 | -1; children: ReactNode }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: ROLL_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v]);
  const translateY = v.interpolate({ inputRange: [0, 1], outputRange: [dir * 8, 0] });
  return <Animated.View style={{ opacity: v, transform: [{ translateY }] }}>{children}</Animated.View>;
}
