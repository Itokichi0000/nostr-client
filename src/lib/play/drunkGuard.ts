// 酔っ払いガード（遊び機能 drunkGuard）：決めた時間帯に投稿しようとすると、送る前にかんたんな計算問題を出す。
// ここは、時間帯の判定と問題の作り方だけ（画面の部品を import しない。tests/unit/drunkGuard.test.ts）

/** はじめの時間帯：23 時から 5 時まで */
export const GUARD_FROM: number = 23;
export const GUARD_TO: number = 5;

const isHour = (h: unknown): h is number => typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= 23;

/**
 * いまの時（0〜23）が、ガードの時間帯か。from の時から、to の時になる前まで。日をまたいでよい（23 → 5）。
 * from と to が同じなら、出さない（おやすみ時間と同じ決まり）。おかしな値のときは、はじめの時間帯で見る
 */
export function inGuardHours(from: number, to: number, hour: number): boolean {
  const a = isHour(from) ? from : GUARD_FROM;
  const b = isHour(to) ? to : GUARD_TO;
  if (!isHour(hour) || a === b) return false;
  return a < b ? hour >= a && hour < b : hour >= a || hour < b;
}

export type Quiz = { a: number; b: number; answer: number; choices: number[] };

/** 2 けたの足し算の問題と、4 つの選択肢（正しい答えが 1 つ）。rand：0 以上 1 未満の乱数 */
export function makeQuiz(rand: () => number = Math.random): Quiz {
  // 乱数が範囲の外・数でない値を返しても、選択肢が壊れないようにする
  const unit = () => {
    const r = rand();
    return Number.isFinite(r) ? Math.min(0.999999, Math.max(0, r)) : 0;
  };
  const pick = (lo: number, hi: number) => lo + Math.floor(unit() * (hi - lo + 1));
  const a = pick(12, 88);
  const b = pick(12, 88);
  const answer = a + b;
  const shuffle = <T>(list: T[]): T[] => {
    // 並びをまぜる（Fisher–Yates）
    for (let i = list.length - 1; i > 0; i--) {
      const j = pick(0, i);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  // まちがいの選択肢は、ありがちな取りちがえ（くり上がりを忘れる・1 ずれる）から 3 つ
  const wrong = shuffle([10, -10, 1, -1, 2, -2, 11, -9])
    .slice(0, 3)
    .map((d) => answer + d);
  const choices = shuffle([answer, ...wrong]);
  return { a, b, answer, choices };
}
