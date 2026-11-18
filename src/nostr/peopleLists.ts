// 人のリスト（NIP-51 kind 30000 フォローセット）：作る・名前を変える・消す・人を足す・外す。
// ホームのフィードは自分のリストを読むので（app/(tabs)/index.tsx の usePeopleLists）、作ったリストはそのままフィードに足せる。
// 親しい友達（stories.ts、d="noroshi-close-friends"）も同じ kind 30000 なので、d タグで分けて、ここでは扱わない。
// 人は公開の p タグで入れる（ほかのクライアントが content に入れた非公開の項目は、そのまま残す）。
// 消すときは、中身を空にした版を出してから削除の依頼（kind 5、a と e と k）を出す（削除を受け付けないリレーでも、ホームに出ないように）
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { cleanName } from "@/lib/format";

import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable, signEvent } from "./signers";
import { CLOSE_FRIENDS_D } from "./stories";
import { t } from "@/i18n";
import { CUSTOM_D } from "./customEvents";

/** 1 つのリストに入れられる人の数 */
export const MAX_LIST_MEMBERS = 1000;
/** リストの名前の長さ */
export const MAX_LIST_TITLE = 60;
const HEX64 = /^[0-9a-f]{64}$/;

export type PeopleList = { d: string; title: string; pubkeys: string[]; event: NDKEvent };

type State = {
  owner: string | null;
  /** 最初のひと通りが届いたか */
  ready: boolean;
  /** d タグ → いちばん新しい本物の版 */
  events: Record<string, NDKEvent>;
  /** 消したリスト（d タグ → 削除の依頼の時刻）。それより前の版は出さない */
  deleted: Record<string, number>;
};

export const usePeopleListsStore = create<State>()(() => ({ owner: null, ready: false, events: {}, deleted: {} }));

/** リストの名前（title・name・d の順） */
export function listTitle(e: NDKEvent): string {
  return cleanName(e.tagValue("title") || e.tagValue("name") || e.tagValue("d") || "").slice(0, MAX_LIST_TITLE) || t("リスト");
}

/** リストの人（公開の p タグ。重ねない） */
export function listMembers(e: NDKEvent): string[] {
  return [...new Set(e.tags.filter((t) => t[0] === "p" && HEX64.test(t[1] ?? "")).map((t) => t[1]))].slice(0, MAX_LIST_MEMBERS);
}

const isOwnList = (d: string) => !!d && d !== CLOSE_FRIENDS_D;

let subs: NDKSubscription[] = [];

function take(owner: string, e: NDKEvent) {
  void verified(e).then((ok) => {
    const s = usePeopleListsStore.getState();
    if (!ok || e.pubkey !== owner || s.owner !== owner) return;
    if (e.kind === NDKKind.EventDeletion) {
      // 削除の依頼：a タグ "30000:<自分>:<d>" のリストを、その時刻より前の版まで消したことにする
      const at = e.created_at ?? 0;
      const next = { ...s.deleted };
      let changed = false;
      for (const t of e.tags) {
        if (t[0] !== "a" || !t[1]?.startsWith(`${NDKKind.FollowSet}:${owner}:`)) continue;
        const d = t[1].slice(`${NDKKind.FollowSet}:${owner}:`.length);
        if (isOwnList(d) && (next[d] ?? 0) < at) {
          next[d] = at;
          changed = true;
        }
      }
      if (changed) usePeopleListsStore.setState({ deleted: next });
      return;
    }
    const d = e.tagValue("d") ?? "";
    if (!isOwnList(d)) return;
    const prev = s.events[d];
    if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
    usePeopleListsStore.setState({ events: { ...s.events, [d]: e } });
  });
}

export function startPeopleLists(owner: string) {
  if (usePeopleListsStore.getState().owner === owner && subs.length > 0) return;
  stopPeopleLists();
  usePeopleListsStore.setState({ owner, ready: false, events: {}, deleted: {} });
  subs = [
    ndk.subscribe(
      [
        { kinds: [NDKKind.FollowSet], authors: [owner] },
        { kinds: [NDKKind.EventDeletion], authors: [owner], "#k": [String(NDKKind.FollowSet)] },
      ],
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => take(owner, e),
        onEose: () => usePeopleListsStore.setState({ ready: true }),
      },
    ),
  ];
}

export function stopPeopleLists() {
  subs.forEach((s) => s.stop());
  subs = [];
  usePeopleListsStore.setState({ owner: null, ready: false, events: {}, deleted: {} });
}

/** 自分のリスト（消したものは出さない。名前の順） */
export function myPeopleLists(state = usePeopleListsStore.getState()): PeopleList[] {
  return Object.entries(state.events)
    .filter(([d, e]) => !((state.deleted[d] ?? -1) >= (e.created_at ?? 0)))
    .map(([d, e]) => ({ d, title: listTitle(e), pubkeys: listMembers(e), event: e }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export function useMyPeopleLists(): { lists: PeopleList[]; ready: boolean } {
  const events = usePeopleListsStore((s) => s.events);
  const deleted = usePeopleListsStore((s) => s.deleted);
  const ready = usePeopleListsStore((s) => s.ready);
  return useMemo(() => ({ lists: myPeopleLists({ owner: null, ready, events, deleted }), ready }), [events, deleted, ready]);
}

export function usePeopleList(d: string): PeopleList | null {
  const { lists } = useMyPeopleLists();
  return lists.find((l) => l.d === d) ?? null;
}

// ─── 書く ───────────────────────────────────────

/** 同じリストの書き換えは 1 つずつ（続けて押した変更を、前の変更の上に重ねる） */
const queues = new Map<string, Promise<unknown>>();
function inQueue<T>(d: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(d) ?? Promise.resolve()).catch(() => {}).then(fn);
  queues.set(d, run);
  return run;
}

function requireOwner(): string {
  const { owner } = usePeopleListsStore.getState();
  if (!ndk.signer || !owner) throw new Error(t("署名方式でログインすると使えます"));
  return owner;
}

/** タグを書き換えて出す（土台は手元のいちばん新しい本物。知らないタグ・content はそのまま残す） */
async function rewrite(d: string, mutate: (tags: string[][]) => string[][]): Promise<NDKEvent> {
  const owner = requireOwner();
  const current = usePeopleListsStore.getState().events[d];
  if (!current) throw new Error(t("リストが見つかりません。少し待ってからもう一度お試しください"));
  const tags = mutate(current.tags.map((t) => [...t]));
  if (!tags.some((t) => t[0] === "d")) tags.unshift(["d", d]);
  // 書き手を決めておく（署名を待つあいだにアカウントを切り替えたら、署名しない）
  const next = new NDKEvent(ndk, { kind: NDKKind.FollowSet, content: current.content, tags, pubkey: owner });
  await signAndPublishReplaceable(next, (current.created_at ?? 0) + 1);
  if (usePeopleListsStore.getState().owner === owner) usePeopleListsStore.setState((s) => ({ events: { ...s.events, [d]: next } }));
  return next;
}

const cleanTitle = (title: string) => {
  const clean = title.replace(/\s+/g, " ").trim().slice(0, MAX_LIST_TITLE);
  if (!clean) throw new Error(t("リストの名前を入れてください"));
  return clean;
};

/** 新しいリストを作る（first を渡すと、その人を入れて作る）。返すのは d タグ */
export async function createPeopleList(title: string, first?: string): Promise<string> {
  const owner = requireOwner();
  const name = cleanTitle(title);
  const d = `${CUSTOM_D.peopleListPrefix}${bytesToHex(randomBytes(6))}`;
  const tags: string[][] = [["d", d], ["title", name]];
  if (first && HEX64.test(first)) tags.push(["p", first]);
  const ev = new NDKEvent(ndk, { kind: NDKKind.FollowSet, content: "", tags, pubkey: owner });
  await signAndPublishReplaceable(ev);
  if (usePeopleListsStore.getState().owner === owner) usePeopleListsStore.setState((s) => ({ events: { ...s.events, [d]: ev } }));
  return d;
}

/** 名前を変える */
export function renamePeopleList(d: string, title: string): Promise<NDKEvent> {
  const name = cleanTitle(title);
  return inQueue(d, () => rewrite(d, (tags) => [...tags.filter((t) => t[0] !== "title" && t[0] !== "name"), ["title", name]]));
}

/** 人を足す・外す */
export function setListMember(d: string, pubkey: string, on: boolean): Promise<NDKEvent> {
  if (!HEX64.test(pubkey)) return Promise.reject(new Error(t("人を読み取れませんでした")));
  return inQueue(d, () =>
    rewrite(d, (tags) => {
      const rest = tags.filter((t) => !(t[0] === "p" && t[1] === pubkey));
      if (!on) return rest;
      if (rest.filter((t) => t[0] === "p").length >= MAX_LIST_MEMBERS) throw new Error(t("1 つのリストに入れられるのは {n} 人までです", { n: MAX_LIST_MEMBERS }));
      return [...rest, ["p", pubkey]];
    }),
  );
}

/** リストを消す（中身を空にした版を出し、削除の依頼 kind 5 を出す） */
export function deletePeopleList(d: string): Promise<void> {
  return inQueue(d, async () => {
    const owner = requireOwner();
    const emptied = await rewrite(d, (tags) => tags.filter((t) => t[0] === "d" || t[0] === "title"));
    const coord = `${NDKKind.FollowSet}:${owner}:${d}`;
    const deletion = new NDKEvent(ndk, {
      kind: NDKKind.EventDeletion,
      content: "",
      tags: [["e", emptied.id], ["a", coord], ["k", String(NDKKind.FollowSet)]],
      pubkey: owner,
    });
    deletion.created_at = Math.max(Math.floor(Date.now() / 1000), emptied.created_at ?? 0);
    await signEvent(deletion);
    await publishFast(deletion);
    if (usePeopleListsStore.getState().owner === owner)
      usePeopleListsStore.setState((s) => ({ deleted: { ...s.deleted, [d]: deletion.created_at ?? 0 } }));
  });
}
