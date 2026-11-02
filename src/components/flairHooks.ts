// 1 回きりの演出（Flair の Kick）に渡す「何回目か」を数える。iPhone・Android と Web で同じもの
import { useState } from "react";

/** on が false → true になった回数（最初から true のときは数えない） */
export function useRiseCount(on: boolean): number {
  const [state, setState] = useState({ on, n: 0 });
  if (state.on !== on) setState({ on, n: on ? state.n + 1 : state.n });
  return state.n;
}

/** いまの時刻（ミリ秒） */
const nowMs = () => Date.now();

/**
 * 数が増えた回数。ただし前に数えてから gapMs たつまでの増え方は数えない（新しい投稿・通知が次々に届く人で、
 * 札やベルが弾み続けてうるさくならないように。X・Instagram も、続けて届いたものは 1 回だけ知らせる）。
 * quietAtStart：出てきた直後（出てくる動きをしているあいだ）も、gapMs のあいだは数えない
 */
export function useIncreases(n: number, gapMs = 0, quietAtStart = false): number {
  const [state, setState] = useState(() => ({ n, ups: 0, at: quietAtStart ? nowMs() : 0 }));
  if (state.n !== n) {
    const at = nowMs();
    const count = n > state.n && at - state.at >= gapMs;
    setState({ n, ups: count ? state.ups + 1 : state.ups, at: count ? at : state.at });
  }
  return state.ups;
}
