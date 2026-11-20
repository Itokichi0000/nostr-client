// 共同投稿（Instagram のコラボ投稿のようなもの）のタグの読み書きと、承認の判定。部品を持たない（ユニットテストから直接読む）。
//
// 形（docs/custom-events.md）：
// - 投稿（kind 1）：いっしょに書いた人ごとに ["p", 公開鍵] と ["noroshi-collab", 公開鍵]（3 人まで）
// - 承認：いっしょに書いた人のリポスト（kind 6）に、ふつうの e・p タグと ["noroshi-collab", "accept"]
//   （ほかのクライアントでは、ふつうのリポストに見え、相手のフォロワーにも届く）
// 承認を信じるのは、その投稿の noroshi-collab に書かれた人が書いた、e が投稿の id のリポストだけ（署名の確かめは nostr/collab.ts）
//
// このファイルは customEvents.ts のほかは何も import しない（@/ の値・react-native・NDK の値を足さない）

import { CUSTOM_TAGS } from "./customEvents";

export const COLLAB_TAG = CUSTOM_TAGS.collab;
/** 承認のリポストに付ける値 */
export const COLLAB_ACCEPT = "accept";
/** いっしょに書ける人の数の上限（自分のほか） */
export const MAX_COLLABORATORS = 3;

const HEX64 = /^[0-9a-f]{64}$/;
const TEXT = 1;
const REPOST = 6;

/** 読むのに要るところだけ（NDKEvent も、生のイベントも渡せる） */
export type CollabEventLike = { id?: string; pubkey: string; kind?: number; tags: string[][] };

/** 選んだ人から、投稿に付けるタグを作る（16 進数の公開鍵だけ・重ねない・書く本人を除く・3 人まで） */
export function collabTags(people: readonly string[], author?: string | null): string[][] {
  const out: string[][] = [];
  for (const pk of cleanPeople(people, author)) out.push(["p", pk], [COLLAB_TAG, pk]);
  return out;
}

/** 選んだ人をそろえる（collabTags と同じきまり） */
export function cleanPeople(people: readonly string[], author?: string | null): string[] {
  const seen = new Set<string>();
  for (const pk of people) {
    if (typeof pk !== "string" || !HEX64.test(pk) || pk === author || seen.has(pk)) continue;
    seen.add(pk);
    if (seen.size >= MAX_COLLABORATORS) break;
  }
  return [...seen];
}

/**
 * 投稿に書かれた、いっしょに書いた人（承認したかは見ない）。kind 1 だけ。
 * p タグもある人だけ（p がないと相手に通知が届かず、承認のしようがない）。書いた本人・重なり・形のおかしなものは捨て、3 人まで
 */
export function collabInvitees(note: CollabEventLike | null | undefined): string[] {
  if (!note || note.kind !== TEXT || !Array.isArray(note.tags)) return [];
  let named: string[] | null = null;
  for (const t of note.tags) {
    if (!Array.isArray(t) || t[0] !== COLLAB_TAG) continue;
    const pk = t[1];
    if (typeof pk !== "string" || !HEX64.test(pk) || pk === note.pubkey) continue;
    named ??= [];
    if (!named.includes(pk)) named.push(pk);
    if (named.length >= MAX_COLLABORATORS) break;
  }
  if (!named) return [];
  const tagged = new Set(note.tags.filter((t) => Array.isArray(t) && t[0] === "p" && typeof t[1] === "string").map((t) => t[1]));
  return named.filter((pk) => tagged.has(pk));
}

/** 共同投稿の承認の印が付いたリポストか（だれのための承認かはまだ見ない） */
export function isCollabAccept(repost: CollabEventLike | null | undefined): boolean {
  return !!repost && repost.kind === REPOST && Array.isArray(repost.tags) && repost.tags.some((t) => Array.isArray(t) && t[0] === COLLAB_TAG && t[1] === COLLAB_ACCEPT);
}

/** 承認のリポストが指す投稿の id（最初の e タグ。16 進数でなければ undefined） */
export function acceptTarget(repost: CollabEventLike | null | undefined): string | undefined {
  if (!repost || !Array.isArray(repost.tags)) return undefined;
  const id = repost.tags.find((t) => Array.isArray(t) && t[0] === "e")?.[1];
  return typeof id === "string" && HEX64.test(id) ? id : undefined;
}

/**
 * このリポストが、この投稿の共同投稿の承認として効くか（署名は別に確かめる）：
 * 承認の印がある kind 6・e が投稿の id・書いた人が投稿の noroshi-collab に書かれた人（投稿の作者本人ではない）
 */
export function acceptsCollab(repost: CollabEventLike | null | undefined, note: CollabEventLike | null | undefined): boolean {
  if (!repost || !note || !note.id || !isCollabAccept(repost)) return false;
  if (acceptTarget(repost) !== note.id || repost.pubkey === note.pubkey) return false;
  return collabInvitees(note).includes(repost.pubkey);
}

/** 承認のリポストのタグ：ふつうのリポストのタグに、承認の印を 1 つだけ足す（もとの配列は書き換えない） */
export function withAcceptTag(tags: readonly string[][]): string[][] {
  const out = tags.filter((t) => !(t[0] === COLLAB_TAG));
  out.push([COLLAB_TAG, COLLAB_ACCEPT]);
  return out;
}

/** 書いた人に出す「承認待ち」：書かれているのに、まだ承認していない人（書かれた順） */
export function pendingCollaborators(note: CollabEventLike | null | undefined, accepted: readonly string[]): string[] {
  return collabInvitees(note).filter((pk) => !accepted.includes(pk));
}

/** 承認した人を、投稿に書かれた順に並べる（承認が届いた順ではなく。どの端末でも同じ並び） */
export function orderAccepted(note: CollabEventLike | null | undefined, accepted: readonly string[]): string[] {
  return collabInvitees(note).filter((pk) => accepted.includes(pk));
}
