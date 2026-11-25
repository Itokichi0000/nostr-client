// Kemuri へのコメント（NIP-22 kind 1111）・リアクション（kind 7）・ステッカーの答え（kind 1111 ＋ noroshi-answer）の、タグの組み立てと読み分け。
// 公開のもの（noroshi-comments が everyone）も、上げた人にだけ封をして送る rumor も、同じ形。docs/custom-events.md の「Kemuri（ストーリー）」。
// 部品を持たない（画面・NDK・@/ を import しない）。tests/unit/storyComments.test.ts がそのまま読む

import { ANSWER_TAG, readAnswerTag, type StickerAnswer } from "./storyStickers";

const HEX64 = /^[0-9a-f]{64}$/;
export const STORY_COMMENT_KIND = 1111;
export const STORY_REACTION_KIND = 7;
/** コメントの本文の上限（これより長いものは切って出す） */
export const MAX_COMMENT_CHARS = 1000;

/** コメント・リアクションの宛先になる Kemuri（id・上げた人・kind） */
export type StoryRef = { id: string; pubkey: string; kind?: number };
/** 返信するときの親のコメント */
export type CommentParent = { id: string; pubkey: string; tags: string[][] };

const storyKind = (s: StoryRef) => String(s.kind === 22 ? 22 : 20);

/**
 * コメントのタグ。大文字（E・K・P）はいつも Kemuri、小文字（e・k・p）はすぐ上の親（親がなければ Kemuri）。
 * relay：Kemuri を受け取ったリレー（わからなければ空）
 */
export function storyCommentTags(story: StoryRef, parent?: CommentParent | null, relay = ""): string[][] {
  const k = storyKind(story);
  const tags: string[][] = [
    ["E", story.id, relay, story.pubkey],
    ["K", k],
    ["P", story.pubkey],
  ];
  if (parent && HEX64.test(parent.id) && HEX64.test(parent.pubkey)) {
    tags.push(["e", parent.id, "", parent.pubkey], ["k", String(STORY_COMMENT_KIND)], ["p", parent.pubkey]);
  } else {
    tags.push(["e", story.id, relay, story.pubkey], ["k", k], ["p", story.pubkey]);
  }
  return tags;
}

/** リアクションのタグ（NIP-25：e・p・k） */
export function storyReactionTags(story: StoryRef, relay = ""): string[][] {
  return [
    ["e", story.id, relay, story.pubkey],
    ["p", story.pubkey],
    ["k", storyKind(story)],
  ];
}

/** 答えのコメントのタグ（コメントのタグ＋noroshi-answer） */
export function storyAnswerTags(story: StoryRef, answer: string[]): string[][] {
  return [...storyCommentTags(story), answer];
}

/** 読み分けたもの */
export type StoryResponseKind =
  | { type: "comment"; text: string; parent: string | null }
  | { type: "answer"; sticker: string; value: string; text: string }
  | { type: "reaction"; content: string; emojiUrl: string | null };

/** 読み分けるイベント・rumor の形 */
export type ResponseEvent = { id?: string; pubkey: string; kind?: number; content: string; tags: string[][]; created_at?: number; sig?: string };

/**
 * その Kemuri へのコメント・答え・リアクションか見分ける。違うもの・形の合わないものは null。
 * - コメント・答え：大文字の E がその Kemuri（返信への返信も、E は Kemuri のまま）
 * - リアクション：e タグにその Kemuri（NIP-25 では最後の e が宛先。ここでは Kemuri を指す e があればよい）
 */
export function classifyResponse(storyId: string, ev: ResponseEvent): StoryResponseKind | null {
  if (!HEX64.test(storyId) || !HEX64.test(ev.pubkey)) return null;
  if (ev.kind === STORY_COMMENT_KIND) {
    if (!ev.tags.some((t) => t[0] === "E" && t[1] === storyId)) return null;
    const text = typeof ev.content === "string" ? ev.content.slice(0, MAX_COMMENT_CHARS) : "";
    const answer = readAnswerTag(ev.tags);
    if (answer) return { type: "answer", sticker: answer.sticker, value: answer.value, text };
    if (!text.trim()) return null;
    const lower = ev.tags.filter((t) => t[0] === "e" && t[1] && HEX64.test(t[1])).pop()?.[1];
    return { type: "comment", text, parent: lower && lower !== storyId ? lower : null };
  }
  if (ev.kind === STORY_REACTION_KIND) {
    if (!ev.tags.some((t) => t[0] === "e" && t[1] === storyId)) return null;
    const content = (ev.content ?? "").trim().slice(0, 64) || "+";
    const code = /^:([A-Za-z0-9_-]{1,64}):$/.exec(content)?.[1];
    const url = code ? ev.tags.find((t) => t[0] === "emoji" && t[1] === code)?.[2] : undefined;
    return { type: "reaction", content, emojiUrl: url && /^https:\/\//.test(url) ? url : null };
  }
  return null;
}

/** 封をして届いた rumor が、Kemuri へのもの（コメント・答え・リアクション）か。kind 7 は k が 20・22 のものだけ（DM のリアクションと見分ける） */
export function isStoryResponseRumor(r: { kind?: number; tags: string[][] }): boolean {
  if (r.kind === STORY_COMMENT_KIND) return r.tags.some((t) => t[0] === "E" && !!t[1] && HEX64.test(t[1])) && r.tags.some((t) => t[0] === "K" && (t[1] === "20" || t[1] === "22"));
  if (r.kind === STORY_REACTION_KIND) return r.tags.some((t) => t[0] === "k" && (t[1] === "20" || t[1] === "22"));
  return false;
}

/** 封をして届いた rumor の宛先の Kemuri（コメントは E、リアクションは e） */
export function responseTarget(r: { kind?: number; tags: string[][] }): string | null {
  const name = r.kind === STORY_COMMENT_KIND ? "E" : "e";
  const v = r.tags.find((t) => t[0] === name && !!t[1] && HEX64.test(t[1]))?.[1];
  return v ?? null;
}

/** 答えの一覧に使う形にする（tallySticker に渡す） */
export function toAnswer(ev: { id: string; pubkey: string; createdAt: number }, k: Extract<StoryResponseKind, { type: "answer" }>): StickerAnswer {
  return { id: ev.id, pubkey: ev.pubkey, createdAt: ev.createdAt, sticker: k.sticker, value: k.value, text: k.text };
}

/** リアクションの数え方：1 人につき同じ中身は 1 つ。中身ごとの数と、合わせた数 */
export function tallyReactions(list: readonly { pubkey: string; content: string; emojiUrl?: string | null }[], me?: string | null) {
  const seen = new Set<string>();
  // 中身（他人が書いた文字）をキーにするので、prototype のないオブジェクトにする（"__proto__" などで壊れないように）
  const counts: Record<string, number> = Object.create(null);
  const urls: Record<string, string> = Object.create(null);
  const mine: string[] = [];
  const people = new Set<string>();
  for (const r of list) {
    const key = `${r.pubkey}\u0000${r.content}`;
    if (seen.has(key)) continue;
    seen.add(key);
    people.add(r.pubkey);
    counts[r.content] = (Object.hasOwn(counts, r.content) ? counts[r.content] : 0) + 1;
    if (r.emojiUrl && !Object.hasOwn(urls, r.content)) urls[r.content] = r.emojiUrl;
    if (me && r.pubkey === me) mine.push(r.content);
  }
  return { counts, urls, total: seen.size, people: people.size, mine };
}

export { ANSWER_TAG };
