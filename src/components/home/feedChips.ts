// ホームの上のフィードの並び。「フォロー」はいつも先頭に出し、ほかは自分で足したもの（prefs.homeFeeds）だけを、その順に出す
import { create } from "zustand";

export type FeedChip = { id: string; label: string; about?: string };

/** いつでも足せるフィード（タグ・コミュニティ・人物リストは、あるときだけ選べる） */
export const BASE_FEEDS: FeedChip[] = [
  { id: "follow", label: "フォロー", about: "フォローしている人の投稿" },
  { id: "highlights", label: "ハイライト", about: "フォローの人のこの 24 時間の投稿を、反応の多い順に 10 件" },
  { id: "japanese", label: "日本語", about: "日本語のリレーに流れる、日本語の投稿" },
  { id: "plaza", label: "広場", about: "フォロー（または日本語のリレー）の人が集まって、投稿を吹き出しにして話す広場" },
  { id: "photos", label: "写真", about: "フォローの人の写真を、タイルで並べる" },
  { id: "trend", label: "トレンド", about: "この 24 時間によく反応された投稿（nostr.band）" },
  { id: "relay", label: "リレー", about: "選んだ 1 つのリレーに流れる投稿" },
  { id: "topic", label: "ビットコイン", about: "#bitcoin・#ビットコイン などの付いた投稿" },
  // Amethyst・動画と写真：NIP-71 の動画の投稿（縦の短い動画も）
  { id: "videos", label: "動画", about: "フォローの人の動画の投稿（縦の短い動画も）を新しい順に" },
  // Amethyst・記事と予定：長い記事（NIP-23）
  { id: "articles", label: "記事", about: "フォローの人の長い記事（新しい順）" },
];

/** 自分のタグ・コミュニティ・人物リストのフィードの説明 */
export function aboutFeed(id: string): string | undefined {
  if (id === "tags") return "フォローしているハッシュタグの付いた投稿";
  if (id === "communities") return "参加しているコミュニティの投稿";
  if (id.startsWith("list:")) return "自分の人物リスト（NIP-51）の人の投稿";
  if (id.startsWith("dvm:")) return "おすすめのフィード（DVM、NIP-90）が選んだ投稿";
  return BASE_FEEDS.find((b) => b.id === id)?.about;
}

/** ホームで出せるフィード（ホームが開くたびに入れる。足す画面で使う） */
export const useAvailableFeeds = create<{ chips: FeedChip[] }>()(() => ({ chips: [] }));

/** 出すフィードを、足した順に並べる（いまは選べないもの＝消えた人物リストなどは出さない） */
export function arrangeChips<T extends FeedChip>(chips: T[], shown: string[]): T[] {
  const follow = chips.filter((c) => c.id === "follow");
  const rest = shown.map((id) => chips.find((c) => c.id === id)).filter((c): c is T => !!c && c.id !== "follow");
  return [...follow, ...rest];
}
