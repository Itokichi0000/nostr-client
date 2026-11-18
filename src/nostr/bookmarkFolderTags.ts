// ブックマークのフォルダ（NIP-51 kind 30003）のタグの読み書き。画面・通信の部品を持たない（tests/unit/bookmarkFolders.test.ts）
const HEX64 = /^[0-9a-f]{64}$/;

/** 1 つのフォルダに入れられる投稿の数 */
export const MAX_FOLDER_ITEMS = 500;

/** フォルダの中の投稿（公開の e タグ。重ねない。新しく入れたものがうしろ） */
export function folderIds(tags: string[][]): string[] {
  return [...new Set(tags.filter((t) => t[0] === "e" && HEX64.test(t[1] ?? "")).map((t) => t[1]))].slice(-MAX_FOLDER_ITEMS);
}

/**
 * フォルダに入れる・外すあとのタグ。知らないタグ（ほかのクライアントが足したもの）と並びはそのまま残す。
 * いっぱいで入れられないときは null
 */
export function withFolderItem(tags: string[][], id: string, on: boolean): string[][] | null {
  if (!HEX64.test(id)) return tags;
  const rest = tags.filter((t) => !(t[0] === "e" && t[1] === id));
  if (!on) return rest;
  if (rest.filter((t) => t[0] === "e").length >= MAX_FOLDER_ITEMS) return null;
  return [...rest, ["e", id]];
}

/** 新しいフォルダのタグ（d・title と、はじめに入れる投稿） */
export function newFolderTags(d: string, title: string, first?: string): string[][] {
  const tags: string[][] = [["d", d], ["title", title]];
  if (first && HEX64.test(first)) tags.push(["e", first]);
  return tags;
}

/** 空にしたフォルダのタグ（消すときに出す版。d と title だけ） */
export const emptiedFolderTags = (tags: string[][]): string[][] => tags.filter((t) => t[0] === "d" || t[0] === "title");
