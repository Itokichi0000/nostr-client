// 絵文字図鑑（遊び機能 emojiDex）：見かけたカスタム絵文字（NIP-30 の emoji タグ）を、この端末に集める（noroshi.play.emojiDex.v1）。
// - 拾うのは、署名を確かめた投稿（nostr/verifyShown.ts）と、署名を確かめたリアクション（nostr/stats.ts の顔・絵文字の画像）だけ
// - 画像の URL は isMediaUrl（https だけ）。名前の形・長さは collectMath.ts の emojiTagsOf が確かめる
// - 端末ごと（アカウントごとではない）。上限 500。最後のアカウントがいなくなるときに消す（nostr/forgetAccount.ts の forgetDeviceData）
// - 一覧の行で重い処理をしない：表示のついでに呼ばれるので、emoji タグがなければすぐ帰る。保存と画面への知らせはまとめて行う
import { create } from "zustand";

import { kv } from "../kv";
import { isMediaUrl } from "../mediaUrl";
import { addToDex, cleanDex, emojiTagsOf, type DexEntry } from "./collectMath";
import { isPlayOn } from "./flags";

const KEY = "noroshi.play.emojiDex.v1";
/** まとめて保存するまでの間 */
const SAVE_MS = 1500;

/** 画面に見せる分（集めた順） */
export const useEmojiDex = create<{ entries: DexEntry[] }>()(() => ({ entries: [] }));

let loaded = false;
let list: DexEntry[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function ensure() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = kv.getItem(KEY);
    list = raw ? cleanDex(JSON.parse(raw), isMediaUrl) : [];
  } catch {
    list = [];
  }
  useEmojiDex.setState({ entries: list });
}

function flush() {
  timer = null;
  useEmojiDex.setState({ entries: list });
  try {
    kv.setItem(KEY, JSON.stringify(list));
  } catch {
    // 保存できなくても、開いているあいだは出す
  }
}

/** 署名を確かめたイベントのタグから、カスタム絵文字を図鑑に足す（機能がオフなら何もしない） */
export function noticeEmojis(tags: readonly (readonly string[])[] | undefined) {
  if (!tags || !tags.some((t) => t[0] === "emoji")) return;
  if (!isPlayOn("emojiDex")) return;
  ensure();
  const found = emojiTagsOf(tags, isMediaUrl);
  if (found.length === 0) return;
  const r = addToDex(list, found, Math.floor(Date.now() / 1000));
  if (r.added === 0) return;
  list = r.list;
  timer ??= setTimeout(flush, SAVE_MS);
}

/** 図鑑の画面を開いたとき：端末から読んでおく */
export function loadEmojiDex() {
  ensure();
}

export function forgetEmojiDex() {
  if (timer) clearTimeout(timer);
  timer = null;
  list = [];
  loaded = true;
  useEmojiDex.setState({ entries: [] });
  try {
    kv.removeItem(KEY);
  } catch {}
}
