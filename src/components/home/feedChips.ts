// ホームの上のフィードの並び。「フォロー」はいつも先頭に出し、ほかは自分で足したもの（prefs.homeFeeds）だけを、その順に出す
import { create } from "zustand";

import { isEnglish, t, tc } from "@/i18n";
import type { PostLang } from "@/lib/langDetect";
import { DEFAULT_HOME_FEEDS } from "@/lib/prefs";

/** native：名前をその言葉のまま出す（言葉の名前・人が付けた名前は訳さない） */
export type FeedChip = { id: string; label: string; about?: string; native?: boolean };

/** いつでも足せるフィード（タグ・コミュニティ・人物リストは、あるときだけ選べる）。名前と説明は出すところで t() を通す（feedLabel・aboutFeed） */
export const BASE_FEEDS: FeedChip[] = [
  { id: "follow", label: "フォロー", about: "フォローしている人の投稿" }, // i18n-ignore
  // あなたへのおすすめ（components/home/ForYouFeed.tsx）。点数は端末の中だけで付ける
  { id: "foryou", label: "おすすめ", about: "フォローのフォローと世界のリレーの投稿を、あなたのいいね・タグ・言葉から、この端末の中だけで選んで並べる" }, // i18n-ignore
  { id: "highlights", label: "ハイライト", about: "フォローの人のこの 24 時間の投稿を、反応の多い順に 10 件" }, // i18n-ignore
  { id: "japanese", label: "日本語", native: true, about: "日本語のリレーに流れる、日本語の投稿" }, // i18n-ignore
  { id: "english", label: "English", native: true, about: "大きなリレーに流れる、英語の投稿" }, // i18n-ignore
  { id: "plaza", label: "広場", about: "フォロー（または日本語のリレー）の人が集まって、投稿を吹き出しにして話す広場" }, // i18n-ignore
  { id: "global", label: "グローバル", about: "大きなリレーに流れる、すべての言葉の投稿" }, // i18n-ignore
  { id: "popular", label: "人気", about: "大きなリレーの最近の投稿を、反応の多い順に" }, // i18n-ignore
  { id: "newcomers", label: "はじめまして", about: "#introductions・#自己紹介 などの付いた、新しく来た人の投稿" }, // i18n-ignore
  { id: "photos", label: "写真", about: "フォローの人の写真を、タイルで並べる" }, // i18n-ignore
  { id: "trend", label: "トレンド", about: "この 24 時間によく反応された投稿（nostr.band）" }, // i18n-ignore
  { id: "relay", label: "リレー", about: "選んだ 1 つのリレーに流れる投稿" }, // i18n-ignore
  { id: "topic", label: "ビットコイン", about: "#bitcoin・#ビットコイン などの付いた投稿" }, // i18n-ignore
  // Amethyst・動画と写真：NIP-71 の動画の投稿（縦の短い動画も）
  { id: "videos", label: "動画", about: "フォローの人の動画の投稿（縦の短い動画も）を新しい順に" }, // i18n-ignore
  // Amethyst・記事と予定：長い記事（NIP-23）
  { id: "articles", label: "記事", about: "フォローの人の長い記事（新しい順）" }, // i18n-ignore
  { id: "lang:zh", label: "中文", native: true, about: "大きなリレーに流れる、中国語の投稿" }, // i18n-ignore
  { id: "lang:ko", label: "한국어", native: true, about: "大きなリレーに流れる、韓国語の投稿" }, // i18n-ignore
  { id: "lang:es", label: "Español", native: true, about: "大きなリレーに流れる、スペイン語の投稿" }, // i18n-ignore
  { id: "lang:pt", label: "Português", native: true, about: "大きなリレーに流れる、ポルトガル語の投稿" }, // i18n-ignore
  { id: "lang:de", label: "Deutsch", native: true, about: "大きなリレーに流れる、ドイツ語の投稿" }, // i18n-ignore
  { id: "lang:fr", label: "Français", native: true, about: "大きなリレーに流れる、フランス語の投稿" }, // i18n-ignore
];

/** 言葉ごとのフィード（大きなリレーから読み、推しはかった言葉が合う投稿だけを出す） */
export const LANG_FEEDS: Record<string, PostLang> = {
  english: "en",
  "lang:zh": "zh",
  "lang:ko": "ko",
  "lang:es": "es",
  "lang:pt": "pt",
  "lang:de": "de",
  "lang:fr": "fr",
};

/** はじめましての投稿に付くタグ */
export const NEWCOMER_TAGS = ["introductions", "introduction", "自己紹介", "newhere"]; // i18n-ignore

// ── ハッシュタグのフィード（tag:<名前>。名前は書いたままの大文字・小文字で持ち、探すときは小文字も使う）

export const TAG_FEED_PREFIX = "tag:";
/** タグのフィードの数の上限 */
export const MAX_TAG_FEEDS = 10;
const MAX_TAG_LENGTH = 40;
/** タグに使えない文字（空白・記号。区切りに使う = と | も入れない） */
const BAD_TAG_CHAR = /[\s#,.!?/\\:;"'()[\]{}<>@&*+=|~`^%$、。・「」（）！？\u0000-\u001f]/; // i18n-ignore

export const isTagFeed = (id: string) => id.startsWith(TAG_FEED_PREFIX);
export const tagOfFeed = (id: string) => id.slice(TAG_FEED_PREFIX.length);

/** 打ったタグを確かめる。前の # は外す。だめなときは、そのわけ（画面に出す文）を返す */
export function parseTagInput(input: string, existing: string[]): { tag: string } | { error: string } {
  const tag = input.trim().replace(/^#+/, "");
  if (!tag) return { error: t("タグを入力してください") };
  if (tag.length > MAX_TAG_LENGTH) return { error: t("タグは {n} 文字までです", { n: MAX_TAG_LENGTH }) };
  if (BAD_TAG_CHAR.test(tag)) return { error: t("空白や記号は使えません") };
  const tags = existing.filter(isTagFeed).map((id) => tagOfFeed(id).toLowerCase());
  if (tags.includes(tag.toLowerCase())) return { error: t("#{tag} はもう足してあります", { tag }) };
  if (tags.length >= MAX_TAG_FEEDS) return { error: t("タグのフィードは {n} 個までです", { n: MAX_TAG_FEEDS }) };
  return { tag };
}

/** 足したタグのフィード（ホームの並びから作る） */
export function tagChips(ids: string[]): FeedChip[] {
  return ids.filter(isTagFeed).map((id) => ({ id, label: `#${tagOfFeed(id)}`, native: true }));
}

/** 画面に出すフィードの名前 */
export function feedLabel(chip: Pick<FeedChip, "id" | "label" | "native">): string {
  if (chip.native || isTagFeed(chip.id) || chip.id.startsWith("list:") || chip.id.startsWith("dvm:")) return chip.label;
  // 「フォロー」のタブは、英語では「Following」（ボタンの「フォロー」＝Follow と分ける）
  if (chip.id === "follow" && isEnglish()) return t("フォロー中");
  // 「おすすめ」は、DVM のフィードの名前（feed|おすすめ）と英語を分ける（For you）
  if (chip.id === "foryou") return tc("foryou", "おすすめ");
  return tc("feed", chip.label);
}

/** フィードの説明（画面に出す文） */
export function aboutFeed(id: string): string | undefined {
  if (id === "tags") return t("フォローしているハッシュタグの付いた投稿");
  if (id === "communities") return t("参加しているコミュニティの投稿");
  if (id.startsWith("list:")) return t("自分の人物リスト（NIP-51）の人の投稿");
  if (id.startsWith("dvm:")) return t("おすすめのフィード（DVM、NIP-90）が選んだ投稿");
  if (isTagFeed(id)) return t("#{tag} の付いた投稿", { tag: tagOfFeed(id) });
  const about = BASE_FEEDS.find((b) => b.id === id)?.about;
  return about ? t(about) : undefined;
}

/**
 * ホームに出すフィードの並び。英語の画面で、はじめの並びのまま（自分で変えていない）なら、「日本語」の代わりに「English」を出す。
 * 並びを変えると、そのときの並び（English 入り）が保存される
 */
export function effectiveHomeFeeds(ids: string[]): string[] {
  if (!isEnglish()) return ids;
  const untouched = ids.length === DEFAULT_HOME_FEEDS.length && ids.every((id, i) => id === DEFAULT_HOME_FEEDS[i]);
  return untouched ? ids.map((id) => (id === "japanese" ? "english" : id)) : ids;
}

/** ホームで出せるフィード（ホームが開くたびに入れる。足す画面で使う） */
export const useAvailableFeeds = create<{ chips: FeedChip[] }>()(() => ({ chips: [] }));

/** 出すフィードを、足した順に並べる（いまは選べないもの＝消えた人物リストなどは出さない） */
export function arrangeChips<T extends FeedChip>(chips: T[], shown: string[]): T[] {
  const follow = chips.filter((c) => c.id === "follow");
  const rest = shown.map((id) => chips.find((c) => c.id === id)).filter((c): c is T => !!c && c.id !== "follow");
  return [...follow, ...rest];
}
