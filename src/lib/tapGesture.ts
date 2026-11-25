// ダブルタップを見分ける（部品を持たない。tests/unit/tapGesture.test.ts）。
// 2 回目かどうかは、1 回目を離してから「2 回目に指が触れた」までの間で決める（iPhone の UITapGestureRecognizer と同じ考え方）。
// 前は、離してから次に離すまで（onPress から onPress）で数えていたので、2 回目を押している長さの分だけ窓が短くなり、
// ふつうの速さのダブルタップ（押す 110ms・間 160ms なら、離すから離すまで 270ms）が 260ms をこえて「1 回の押し」2 つになっていた
// （写真なら 1 回目で全画面が開き、2 回目がその上に届く。Kemuri なら 2 つ進む）。
// 1 回だけの押しは、離してから window だけ待って onSingle（その間に 2 回目が触れたら待つのをやめる）

/** 1 回目を離してから、2 回目に触れるまでの上限 */
export const DOUBLE_TAP_MS = 260;

export type TapGate = {
  /** 指が触れた。2 回目なら true（呼ぶ側は、1 回目の待ち（onSingle の予約）を取り消す） */
  pressIn(now: number): boolean;
  /** 離して押したことになった。2 回目なら "double"、1 回目なら "single"（呼ぶ側は window 待ってから onSingle） */
  press(now: number): "double" | "single";
  /** 1 回目の待ちが終わった（onSingle を呼んだ・取り消した） */
  settle(): void;
};

export function createTapGate(windowMs: number = DOUBLE_TAP_MS): TapGate {
  let releasedAt = -Infinity;
  let waiting = false;
  let second = false;
  return {
    pressIn(now) {
      second = waiting && now - releasedAt <= windowMs;
      if (second) waiting = false;
      return second;
    },
    press(now) {
      if (second) {
        second = false;
        releasedAt = -Infinity;
        return "double";
      }
      releasedAt = now;
      waiting = true;
      return "single";
    },
    settle() {
      waiting = false;
    },
  };
}
