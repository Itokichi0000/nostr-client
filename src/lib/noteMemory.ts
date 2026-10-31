// 投稿ごとに「開いた」状態を覚える（このアプリを開いているあいだだけ）：長い投稿の「もっと見る」と、閲覧注意の「もっと見る」。
// 一覧（FlashList）は行を使い回すので、行の中の useState だけでは、画面の外へ出て戻ってくると閉じていた
// （Amethyst も投稿の id ごとに覚える：ExpandableRichTextViewer.kt の ShowFullTextCache）
import { onMemoryPressure } from "./memoryTrim";

/** 覚えておく投稿の数（新しく開いたものから） */
const MAX = 500;
const expanded = new Set<string>();
const revealed = new Set<string>();

function put(set: Set<string>, id: string | undefined, on: boolean) {
  if (!id) return;
  set.delete(id);
  if (!on) return;
  set.add(id);
  if (set.size > MAX) set.delete(set.values().next().value as string);
}

/** 長い投稿を「もっと見る」で開いているか */
export const isExpanded = (id: string | undefined) => !!id && expanded.has(id);
export const rememberExpanded = (id: string | undefined, on: boolean) => put(expanded, id, on);

/** 閲覧注意の中身を開いているか */
export const isRevealed = (id: string | undefined) => !!id && revealed.has(id);
export const rememberRevealed = (id: string | undefined, on: boolean) => put(revealed, id, on);

/** ログアウトのとき（次の人に、前の人が開いた投稿を持ち越さない） */
export function forgetNoteMemory() {
  expanded.clear();
  revealed.clear();
}

// メモリが足りないときは忘れる（開き直せばよい）
onMemoryPressure((level) => {
  if (level === "hard") forgetNoteMemory();
});
