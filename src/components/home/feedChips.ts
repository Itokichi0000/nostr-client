// ホームの上のフィードの並び。設定（並び・出さないもの）をあてる。「フォロー」はいつも出す
import { create } from "zustand";

export type FeedChip = { id: string; label: string };

/** いつも出せるフィード（タグ・コミュニティ・人物リストは、あるときだけ足す） */
export const BASE_FEEDS: FeedChip[] = [
  { id: "follow", label: "フォロー" },
  { id: "photos", label: "📷 写真" },
  { id: "japanese", label: "日本語" },
  { id: "relay", label: "リレー" },
  { id: "trend", label: "トレンド" },
  { id: "topic", label: "₿ ビットコイン" },
  { id: "voice", label: "🎙 声" },
];

/** ホームで出せるフィード（ホームが開くたびに入れる。並びを変える画面で使う） */
export const useAvailableFeeds = create<{ chips: FeedChip[] }>()(() => ({ chips: [] }));

export function arrangeChips<T extends FeedChip>(chips: T[], order: string[], hidden: string[]): T[] {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length + chips.findIndex((c) => c.id === id) : i;
  };
  return chips.filter((c) => c.id === "follow" || !hidden.includes(c.id)).sort((a, b) => rank(a.id) - rank(b.id));
}
