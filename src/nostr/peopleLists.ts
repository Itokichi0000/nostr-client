// 人物リスト（NIP-51 の follow set、kind 30000）。d タグごとに 1 つのリストで、p タグが人。
// ホームのフィードの切り替えにそのまま使える。書き換えるときは、届いているいちばん新しい本物を土台にする
// （ほかのクライアントが書いた項目や、content の非公開の項目は消さない）
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { deleteNote } from "./actions";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable } from "./signers";

export type PeopleList = { d: string; title: string; pubkeys: string[]; event: NDKEvent };

type State = {
  owner: string | null;
  ready: boolean;
  /** d → いちばん新しいリスト */
  byD: Record<string, NDKEvent>;
  /** 消したリスト（リレーから古いものが届いても出さない） */
  deleted: Record<string, true>;
};

export const usePeopleListStore = create<State>()(() => ({ owner: null, ready: false, byD: {}, deleted: {} }));

let sub: NDKSubscription | null = null;

export function startPeopleLists(owner: string) {
  if (usePeopleListStore.getState().owner === owner && sub) return;
  stopPeopleLists();
  usePeopleListStore.setState({ owner, ready: false, byD: {}, deleted: {} });
  sub = ndk.subscribe(
    { kinds: [NDKKind.FollowSet], authors: [owner] },
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) => {
        if (e.pubkey !== owner) return;
        void verified(e).then((ok) => {
          const st = usePeopleListStore.getState();
          if (!ok || st.owner !== owner) return;
          const d = e.tagValue("d") ?? "";
          const prev = st.byD[d];
          if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
          usePeopleListStore.setState((s) => ({ byD: { ...s.byD, [d]: e } }));
        });
      },
      onEose: () => usePeopleListStore.setState({ ready: true }),
    },
  );
}

export function stopPeopleLists() {
  sub?.stop();
  sub = null;
  usePeopleListStore.setState({ owner: null, ready: false, byD: {}, deleted: {} });
}

export function toPeopleList(event: NDKEvent): PeopleList {
  const d = event.tagValue("d") ?? "";
  return {
    d,
    title: event.tagValue("title") || event.tagValue("name") || d,
    pubkeys: [...new Set(event.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]))],
    event,
  };
}

/** 自分の人物リスト（名前の順）。空のリストも出す（作ったばかりのものに人を足せるように） */
export function usePeopleLists(): PeopleList[] {
  const byD = usePeopleListStore((s) => s.byD);
  const deleted = usePeopleListStore((s) => s.deleted);
  return useMemo(
    () =>
      Object.entries(byD)
        .filter(([d, e]) => !deleted[d] && !e.tags.some((t) => t[0] === "deleted"))
        .map(([, e]) => toPeopleList(e))
        .filter((l) => l.title)
        .sort((a, b) => a.title.localeCompare(b.title, "ja")),
    [byD, deleted],
  );
}

const queues = new Map<string, Promise<unknown>>();
/** 同じリストへの書き換えは 1 つずつ順に（署名を待つあいだに古い一覧から書き始めないように） */
function serial<T>(d: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(d) ?? Promise.resolve()).catch(() => {}).then(fn);
  queues.set(d, run);
  return run;
}

function requireReady() {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  if (!usePeopleListStore.getState().ready) throw new Error("リストを読み込み中です。少し待ってからもう一度お試しください");
}

async function publish(d: string, tags: string[][], content: string, prev?: NDKEvent) {
  const owner = usePeopleListStore.getState().owner;
  const next = new NDKEvent(ndk, { kind: NDKKind.FollowSet, content, tags });
  await signAndPublishReplaceable(next, (prev?.created_at ?? 0) + 1);
  if (usePeopleListStore.getState().owner !== owner) return;
  usePeopleListStore.setState((s) => {
    const deleted = { ...s.deleted };
    delete deleted[d];
    return { byD: { ...s.byD, [d]: next }, deleted };
  });
}

const newD = () => `noroshi-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 新しいリストを作る（はじめの人を入れてもよい）。返すのは d */
export async function createPeopleList(title: string, first: string[] = []): Promise<string> {
  requireReady();
  const t = title.trim();
  if (!t) throw new Error("リストの名前を入れてください");
  const d = newD();
  await serial(d, () => publish(d, [["d", d], ["title", t], ...first.map((p) => ["p", p])], ""));
  return d;
}

/** リストの人・名前を書き換える。mutate は p タグ以外も受け取り、そのまま返してよい */
function edit(d: string, mutate: (tags: string[][]) => string[][]): Promise<void> {
  return serial(d, async () => {
    requireReady();
    const current = usePeopleListStore.getState().byD[d];
    if (!current) throw new Error("リストが見つかりません");
    const tags = mutate(current.tags.map((t) => [...t]));
    await publish(d, tags, current.content, current);
  });
}

export function setInList(d: string, pubkey: string, on: boolean): Promise<void> {
  return edit(d, (tags) => {
    const rest = tags.filter((t) => !(t[0] === "p" && t[1] === pubkey));
    return on ? [...rest, ["p", pubkey]] : rest;
  });
}

export function renamePeopleList(d: string, title: string): Promise<void> {
  const t = title.trim();
  if (!t) return Promise.reject(new Error("リストの名前を入れてください"));
  return edit(d, (tags) => [...tags.filter((x) => x[0] !== "title" && x[0] !== "name"), ["title", t]]);
}

/** リストを消す：中身を空にして上げ直し（置き換え型なので、これでほかのアプリからも消える）、削除の依頼も送る */
export function deletePeopleList(d: string): Promise<void> {
  return serial(d, async () => {
    requireReady();
    const current = usePeopleListStore.getState().byD[d];
    if (!current) return;
    usePeopleListStore.setState((s) => ({ deleted: { ...s.deleted, [d]: true } }));
    try {
      const next = new NDKEvent(ndk, { kind: NDKKind.FollowSet, content: "", tags: [["d", d], ["deleted"]] });
      await signAndPublishReplaceable(next, (current.created_at ?? 0) + 1);
      usePeopleListStore.setState((s) => ({ byD: { ...s.byD, [d]: next } }));
      await deleteNote(current).catch(() => {});
    } catch (e) {
      usePeopleListStore.setState((s) => {
        const deleted = { ...s.deleted };
        delete deleted[d];
        return { deleted };
      });
      throw e;
    }
  });
}
