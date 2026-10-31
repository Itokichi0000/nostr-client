// ホームのフィード（フォロー・日本語・トレンドなど）ごとに、読んでいた位置を覚える（このアプリを開いているあいだだけ）。
// フィードを切り替えると一覧を先頭から読み直していたので、「フォロー → 日本語 → フォロー」と行き来すると、読んでいたところを見失っていた
// （Amethyst もフィードのタブごとに位置を覚える：RememberForeverStates.kt）。
// 覚えるのは、いちばん上に見えていた投稿（とその時刻）。戻ったときは、その投稿が届いたらそこまで一覧を送る
import { onMemoryPressure } from "./memoryTrim";

export type FeedPosition = {
  /** いちばん上に見えていた投稿の id */
  anchor: string;
  /** その投稿の時刻（届いた投稿より古ければ、さかのぼって探す） */
  at: number;
};

/** 覚えておくフィードの数（新しく見たものから） */
const MAX = 16;
const positions = new Map<string, FeedPosition>();

/** 位置を覚える（先頭を見ていたなら null で忘れる。次は先頭から） */
export function saveFeedPosition(key: string, pos: FeedPosition | null) {
  positions.delete(key);
  if (!pos) return;
  positions.set(key, pos);
  if (positions.size > MAX) positions.delete(positions.keys().next().value as string);
}

export function loadFeedPosition(key: string): FeedPosition | null {
  return positions.get(key) ?? null;
}

/** ログアウトのとき */
export function forgetFeedPositions() {
  positions.clear();
}

onMemoryPressure((level) => {
  if (level === "hard") positions.clear();
});
