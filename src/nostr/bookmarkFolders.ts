// ブックマークのフォルダ（遊び機能。初期オフ）：NIP-51 のブックマークのセット（kind 30003）。フォルダごとに 1 つの置き換え型のイベントで、
// 中の投稿は公開の e タグで入れる（ほかのクライアントでも、ブックマークのセットとして読める）。
// ふだんのブックマーク（kind 10003。nostr/lists.ts）とは別のイベントなので、フォルダに入れても、ふだんのブックマークは書き換えない。
// 作りは人のリスト（peopleLists.ts）と同じ：手元のいちばん新しい本物を土台に書き換え、知らないタグ・content はそのまま残す。
// 消すときは、中身を空にした版を出してから削除の依頼（kind 5）を出す
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { cleanName } from "@/lib/format";
import { t } from "@/i18n";
import { emptiedFolderTags, folderIds, MAX_FOLDER_ITEMS, newFolderTags, withFolderItem } from "./bookmarkFolderTags";
import { CUSTOM_D } from "./customEvents";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";

/** フォルダの数 */
export const MAX_FOLDERS = 30;
/** フォルダの名前の長さ */
export const MAX_FOLDER_TITLE = 30;
const HEX64 = /^[0-9a-f]{64}$/;
const KIND = NDKKind.BookmarkSet;

export { MAX_FOLDER_ITEMS };

export type BookmarkFolder = { d: string; title: string; ids: string[] };

type State = {
  owner: string | null;
  ready: boolean;
  /** d タグ → いちばん新しい本物の版 */
  events: Record<string, NDKEvent>;
  /** 消したフォルダ（d タグ → 削除の依頼の時刻）。それより前の版は出さない */
  deleted: Record<string, number>;
};

export const useBookmarkFoldersStore = create<State>()(() => ({ owner: null, ready: false, events: {}, deleted: {} }));

/** フォルダの名前（title・name・d の順。他人のクライアントが書いた名前も読むので、見えない文字を取る） */
export function folderTitle(e: { tags: string[][] }): string {
  const tag = (n: string) => e.tags.find((t) => t[0] === n && t[1])?.[1];
  return cleanName(tag("title") || tag("name") || tag("d") || "").slice(0, MAX_FOLDER_TITLE) || t("フォルダ");
}

let sub: NDKSubscription | null = null;

function take(owner: string, e: NDKEvent) {
  // 土台にする一覧なので、署名を確かめてから（偽の新しい版で、本物を隠させない）
  void verified(e).then((ok) => {
    const s = useBookmarkFoldersStore.getState();
    if (!ok || e.pubkey !== owner || s.owner !== owner) return;
    if (e.kind === NDKKind.EventDeletion) {
      const at = e.created_at ?? 0;
      const next = { ...s.deleted };
      let changed = false;
      const prefix = `${KIND}:${owner}:`;
      for (const tag of e.tags) {
        if (tag[0] !== "a" || !tag[1]?.startsWith(prefix)) continue;
        const d = tag[1].slice(prefix.length);
        if (d && (next[d] ?? 0) < at) {
          next[d] = at;
          changed = true;
        }
      }
      if (changed) useBookmarkFoldersStore.setState({ deleted: next });
      return;
    }
    const d = e.tagValue("d") ?? "";
    if (!d) return;
    const prev = s.events[d];
    if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
    useBookmarkFoldersStore.setState({ events: { ...s.events, [d]: e } });
  });
}

/** 自分のフォルダを聞きはじめる（Services から。遊び機能がオンのときだけ） */
export function startBookmarkFolders(owner: string) {
  if (useBookmarkFoldersStore.getState().owner === owner && sub) return;
  stopBookmarkFolders();
  useBookmarkFoldersStore.setState({ owner, ready: false, events: {}, deleted: {} });
  sub = ndk.subscribe(
    [
      { kinds: [KIND], authors: [owner] },
      { kinds: [NDKKind.EventDeletion], authors: [owner], "#k": [String(KIND)] },
    ],
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) => take(owner, e),
      onEose: () => useBookmarkFoldersStore.setState({ ready: true }),
    },
  );
}

export function stopBookmarkFolders() {
  sub?.stop();
  sub = null;
  useBookmarkFoldersStore.setState({ owner: null, ready: false, events: {}, deleted: {} });
}

/** 自分のフォルダ（消したものは出さない。名前の順） */
export function myBookmarkFolders(state = useBookmarkFoldersStore.getState()): BookmarkFolder[] {
  return Object.entries(state.events)
    .filter(([d, e]) => !((state.deleted[d] ?? -1) >= (e.created_at ?? 0)))
    .map(([d, e]) => ({ d, title: folderTitle(e), ids: folderIds(e.tags) }))
    .sort((a, b) => a.title.localeCompare(b.title))
    .slice(0, MAX_FOLDERS);
}

export function useBookmarkFolders(): { folders: BookmarkFolder[]; ready: boolean } {
  const events = useBookmarkFoldersStore((s) => s.events);
  const deleted = useBookmarkFoldersStore((s) => s.deleted);
  const ready = useBookmarkFoldersStore((s) => s.ready);
  return useMemo(() => ({ folders: myBookmarkFolders({ owner: null, ready, events, deleted }), ready }), [events, deleted, ready]);
}

// ─── 書く ───────────────────────────────────────

/** 同じフォルダの書き換えは 1 つずつ（続けて押した変更を、前の変更の上に重ねる） */
const queues = new Map<string, Promise<unknown>>();
function inQueue<T>(d: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(d) ?? Promise.resolve()).catch(() => {}).then(fn);
  queues.set(d, run);
  return run;
}

function requireOwner(): string {
  const { owner } = useBookmarkFoldersStore.getState();
  if (!ndk.signer || !owner) throw new Error(t("署名方式でログインすると使えます"));
  return owner;
}

async function rewrite(d: string, mutate: (tags: string[][]) => string[][]): Promise<NDKEvent> {
  const owner = requireOwner();
  const current = useBookmarkFoldersStore.getState().events[d];
  if (!current) throw new Error(t("フォルダが見つかりません。少し待ってからもう一度お試しください"));
  const tags = mutate(current.tags.map((tag) => [...tag]));
  if (!tags.some((tag) => tag[0] === "d")) tags.unshift(["d", d]);
  // 書き手を決めておく（署名を待つあいだにアカウントを切り替えたら、署名しない）
  const next = new NDKEvent(ndk, { kind: KIND, content: current.content, tags, pubkey: owner });
  await signAndPublishReplaceable(next, (current.created_at ?? 0) + 1);
  if (useBookmarkFoldersStore.getState().owner === owner) useBookmarkFoldersStore.setState((s) => ({ events: { ...s.events, [d]: next } }));
  return next;
}

const cleanTitle = (title: string) => {
  const clean = title.split(/\s/).filter(Boolean).join(" ").slice(0, MAX_FOLDER_TITLE);
  if (!clean) throw new Error(t("フォルダの名前を入れてください"));
  return clean;
};

/** 新しいフォルダを作る（first を渡すと、その投稿を入れて作る）。返すのは d タグ */
export async function createBookmarkFolder(title: string, first?: string): Promise<string> {
  const owner = requireOwner();
  const name = cleanTitle(title);
  if (myBookmarkFolders().length >= MAX_FOLDERS) throw new Error(t("フォルダは {n} 個までです", { n: MAX_FOLDERS }));
  const d = `${CUSTOM_D.bookmarkFolderPrefix}${bytesToHex(randomBytes(6))}`;
  const ev = new NDKEvent(ndk, { kind: KIND, content: "", tags: newFolderTags(d, name, first), pubkey: owner });
  await signAndPublishReplaceable(ev);
  if (useBookmarkFoldersStore.getState().owner === owner) useBookmarkFoldersStore.setState((s) => ({ events: { ...s.events, [d]: ev } }));
  return d;
}

/** 投稿をフォルダに入れる・外す */
export function setInFolder(d: string, id: string, on: boolean): Promise<NDKEvent> {
  if (!HEX64.test(id)) return Promise.reject(new Error(t("投稿を読み取れませんでした")));
  return inQueue(d, () =>
    rewrite(d, (tags) => {
      const next = withFolderItem(tags, id, on);
      if (!next) throw new Error(t("1 つのフォルダに入れられるのは {n} 件までです", { n: MAX_FOLDER_ITEMS }));
      return next;
    }),
  );
}

/** フォルダを消す（中身を空にした版を出し、削除の依頼 kind 5 を出す。中の投稿そのものは消えない） */
export function deleteBookmarkFolder(d: string): Promise<void> {
  return inQueue(d, async () => {
    const owner = requireOwner();
    const emptied = await rewrite(d, emptiedFolderTags);
    const deletion = new NDKEvent(ndk, {
      kind: NDKKind.EventDeletion,
      content: "",
      tags: [["e", emptied.id], ["a", `${KIND}:${owner}:${d}`], ["k", String(KIND)]],
      pubkey: owner,
    });
    deletion.created_at = Math.max(Math.floor(Date.now() / 1000), emptied.created_at ?? 0);
    await signEvent(deletion);
    await publishFast(deletion);
    if (useBookmarkFoldersStore.getState().owner === owner) useBookmarkFoldersStore.setState((s) => ({ deleted: { ...s.deleted, [d]: deletion.created_at ?? 0 } }));
  });
}
