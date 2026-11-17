// 遊び機能「ハイライト」（storyHighlights）のタグの読み書き。画面・保存の部品を import しない（tests/unit/storyHighlights.test.ts から読む）。
// 形は docs/custom-events.md：
// - 残す 1 枚は、期限のない写真の投稿（NIP-68 kind 20）として上げ直す。元の Kemuri の id を ["noroshi-highlight", <id>] で持つ。
//   Kemuri の印（t "noroshi-story"）と期限（expiration）は付けない。写真は元の imeta をそのまま写す
// - 並びは NIP-51 の写真のまとまり（kind 30006、d "noroshi-highlights"）。e タグに上の kind 20 の id を、新しいものを先に並べる

import { CUSTOM_D, CUSTOM_TAGS } from "./customEvents";

export const HIGHLIGHT_SET_KIND = 30006;
export const HIGHLIGHT_D = CUSTOM_D.storyHighlights;
export const HIGHLIGHT_TAG = CUSTOM_TAGS.storyHighlight;
/** 並べておける数 */
export const MAX_HIGHLIGHTS = 30;

const HEX = /^[0-9a-f]{64}$/;

export type HighlightSource = {
  id: string;
  text: string;
  image?: { url: string; mime: string; dim?: string; key?: string; hash?: string };
  close?: boolean;
  audience?: string;
  note?: string;
};

/** ハイライトにできる Kemuri か：みんなに上げた・写真のある・投稿から作ったものでないもの（選んだ人だけ・親しい友達だけ・暗号化した写真は出さない） */
export function canHighlightStory(s: HighlightSource): boolean {
  return !!s.image && HEX.test(s.id) && !s.close && !s.audience && !s.image.key && !s.note && s.image.url.startsWith("https://");
}

/** 上げ直す写真の投稿（kind 20）のタグ */
export function highlightPictureTags(s: HighlightSource): string[][] {
  if (!s.image) return [];
  const im = ["imeta", `url ${s.image.url}`, `m ${s.image.mime}`];
  if (s.image.hash) im.push(`x ${s.image.hash}`);
  if (s.image.dim) im.push(`dim ${s.image.dim}`);
  const tags: string[][] = [im, [HIGHLIGHT_TAG, s.id], ["m", s.image.mime]];
  if (s.image.hash) tags.push(["x", s.image.hash]);
  tags.push(["alt", "Kemuri のハイライト（Noroshi）"]); // i18n-ignore（ほかのアプリ向けの説明）
  return tags;
}

/** 写真の投稿がハイライトとして上げ直したものか（元の Kemuri の id。違えば null） */
export function highlightOrigin(tags: readonly string[][]): string | null {
  const v = tags.find((t) => t[0] === HIGHLIGHT_TAG)?.[1];
  return v && HEX.test(v) ? v : null;
}

/** まとまり（kind 30006）の中の写真の投稿の id（並びのまま・重なりなし・上限まで） */
export function highlightIds(tags: readonly string[][]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    if (t[0] !== "e" || !t[1] || !HEX.test(t[1]) || out.includes(t[1])) continue;
    out.push(t[1]);
    if (out.length >= MAX_HIGHLIGHTS) break;
  }
  return out;
}

/** まとまりに 1 つ足す（先頭に）。d・題・ほかのタグはそのまま残す。上限を超えた古いものから外す */
export function withHighlight(tags: readonly string[][] | undefined, id: string, title: string): string[][] {
  const base = (tags ?? []).filter((t) => !(t[0] === "e" && t[1] === id));
  const others = base.filter((t) => t[0] !== "e" && t[0] !== "d");
  const ids = [id, ...highlightIds(base)].slice(0, MAX_HIGHLIGHTS);
  const head: string[][] = [["d", HIGHLIGHT_D]];
  if (!others.some((t) => t[0] === "title")) head.push(["title", title]);
  return [...head, ...others, ...ids.map((x) => ["e", x])];
}

/** まとまりから 1 つ外す */
export function withoutHighlight(tags: readonly string[][], id: string): string[][] {
  return tags.filter((t) => !(t[0] === "e" && t[1] === id));
}
