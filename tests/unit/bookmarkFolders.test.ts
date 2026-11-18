// ブックマークのフォルダ（NIP-51 kind 30003）のタグ（src/nostr/bookmarkFolderTags.ts）
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptiedFolderTags, folderIds, MAX_FOLDER_ITEMS, newFolderTags, withFolderItem } from "../../src/nostr/bookmarkFolderTags";

const id = (n: number) => n.toString(16).padStart(64, "0");

test("新しいフォルダのタグ：d・title と、はじめの投稿（NIP-51 のブックマークのセットの形）", () => {
  assert.deepEqual(newFolderTags("noroshi-folder-ab12", "あとで読む"), [["d", "noroshi-folder-ab12"], ["title", "あとで読む"]]);
  assert.deepEqual(newFolderTags("d1", "レシピ", id(1)), [["d", "d1"], ["title", "レシピ"], ["e", id(1)]]);
  // 投稿の id でないものは入れない
  assert.deepEqual(newFolderTags("d1", "レシピ", "note1xyz"), [["d", "d1"], ["title", "レシピ"]]);
});

test("フォルダの中の投稿：e タグの id だけ・重ねない・おかしな値は捨てる", () => {
  const tags = [["d", "x"], ["title", "t"], ["e", id(1)], ["e", id(2), "wss://relay"], ["e", id(1)], ["e", "bad"], ["a", "30023:pk:d"], ["p", id(9)], ["e"]];
  assert.deepEqual(folderIds(tags), [id(1), id(2)]);
  assert.deepEqual(folderIds([]), []);
});

test("入れる：うしろに足す。もう入っていれば 1 つだけにする。知らないタグと並びは残す", () => {
  const tags = [["d", "x"], ["title", "t"], ["e", id(1), "wss://relay"], ["a", "30023:pk:d"], ["description", "ほかのクライアントが書いた説明"]];
  const added = withFolderItem(tags, id(2), true);
  assert.deepEqual(added, [...tags, ["e", id(2)]]);
  // もとのタグは書き換えない
  assert.equal(tags.length, 5);
  // もう入っているものを入れ直しても、1 つだけ（うしろに移る）
  const again = withFolderItem(added!, id(1), true)!;
  assert.deepEqual(folderIds(again), [id(2), id(1)]);
  assert.ok(again.some((t) => t[0] === "a") && again.some((t) => t[0] === "description"));
});

test("外す：その投稿だけを外す。入っていなければ同じ中身", () => {
  const tags = [["d", "x"], ["e", id(1)], ["e", id(2)], ["a", "30023:pk:d"]];
  assert.deepEqual(withFolderItem(tags, id(1), false), [["d", "x"], ["e", id(2)], ["a", "30023:pk:d"]]);
  assert.deepEqual(withFolderItem(tags, id(7), false), tags);
  // 投稿の id でないものは何もしない
  assert.equal(withFolderItem(tags, "nope", true), tags);
});

test("いっぱいのフォルダには入れられない（null）。外すことはできる", () => {
  const full = [["d", "x"], ...Array.from({ length: MAX_FOLDER_ITEMS }, (_, i) => ["e", id(i + 1)])];
  assert.equal(withFolderItem(full, id(9999), true), null);
  assert.equal(withFolderItem(full, id(1), false)!.length, full.length - 1);
  // もう入っているものの入れ直しはできる
  assert.ok(withFolderItem(full, id(1), true));
});

test("消すときの版：d と title だけを残す", () => {
  assert.deepEqual(emptiedFolderTags([["d", "x"], ["title", "t"], ["e", id(1)], ["a", "30023:pk:d"]]), [["d", "x"], ["title", "t"]]);
});
