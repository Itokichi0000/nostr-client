// タイプライター音（遊び機能 typeSound）：打つたびに小さな打鍵の音。鳴らすかどうかの判定だけ
// （画面の部品を import しない。tests/unit/typeSound.test.ts）。音そのものは lib/feedback.ts の playSound("key"・"ding")

/** 続けて打っても重ならないよう、鳴らすのはこの間に 1 回まで */
export const TYPE_GAP_MS = 60;

/**
 * 打鍵の音を鳴らすか。文が変わっていて（打った・消した）、前に鳴らしてから TYPE_GAP_MS たっているとき。
 * まとめて入った文（貼り付け・変換のボタン・下書きの読み込み）でも 1 回だけ
 */
export function shouldTick(prev: string, next: string, now: number, lastAt: number): boolean {
  if (prev === next) return false;
  return now - lastAt >= TYPE_GAP_MS || now < lastAt;
}
