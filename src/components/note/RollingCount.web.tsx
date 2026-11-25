// 数が変わったとき、数の字がふわっと入れ替わる（Web 版・Mac アプリ）。ブラウザの CSS のアニメーションで動かし、
// 動いているあいだだけアニメーションのスタイルを付ける（一覧の行に何十と並ぶので、JavaScript で毎フレーム動かさない。10-23・10-59 章）
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { justReacted } from "@/lib/reactionFx";

import { rollDirection, ROLL_MS, settledFor } from "./rollingDirection";

/** どの投稿の数か（一覧の行が別の投稿に使い回されたときは、動かさずに入れ替える） */
export const RollScope = createContext<string | undefined>(undefined);

// react-native-web は、animationKeyframes を StyleSheet.create で作ったスタイルからしか CSS にしない（cssLoop.web.ts と同じ）
const css = StyleSheet.create({
  up: {
    animationKeyframes: [{ "0%": { opacity: 0, transform: "translateY(8px)" }, "100%": { opacity: 1, transform: "translateY(0px)" } }],
    animationDuration: `${ROLL_MS}ms`,
    animationTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
  down: {
    animationKeyframes: [{ "0%": { opacity: 0, transform: "translateY(-8px)" }, "100%": { opacity: 1, transform: "translateY(0px)" } }],
    animationDuration: `${ROLL_MS}ms`,
    animationTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
} as unknown as Record<"up" | "down", ViewStyle>);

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
  const playing = play.n > done;
  // 動いていないあいだは入れものを置かない（投稿の下のボタンごとに並ぶので。中身は数の文字 1 つ。10-63 章）
  if (!playing) return <>{children}</>;
  return (
    // 動いているあいだだけ印を付ける（自動の確認が、数が入れ替わったことを見る）
    <View key={play.n} style={play.dir > 0 ? css.up : css.down} testID="rolling-count">
      {children}
    </View>
  );
}
