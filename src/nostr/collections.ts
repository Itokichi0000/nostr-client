// 公開コレクション（NIP-51 のキュレーションセット kind 30004）：好きな投稿を集めて、題を付けて見せる。
//   - 集めた投稿は e タグ（置き換え型の記事などは a タグ）
//   - ほかの人のコレクションをフォローするときは、自分のブックマーク（kind 10003）に a タグで入れる（NIP-51 のとおり）
import { NDKEvent, NDKKind, nip19, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";
import { create } from "zustand";

import { useAddressables } from "./addressable";
import { editList, useMyLists } from "./lists";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable } from "./signers";

export const COLLECTION_KIND = 30004;

export type Collection = {
  coord: string;
  naddr: string;
  author: string;
  d: string;
  title: string;
  description: string;
  image?: string;
  ids: string[];
  event: NDKEvent;
};

export function parseCollection(e: NDKEvent): Collection | null {
  if (e.kind !== COLLECTION_KIND) return null;
  const d = e.tagValue("d");
  if (d === undefined) return null;
  const image = e.tagValue("image");
  return {
    coord: `${COLLECTION_KIND}:${e.pubkey}:${d}`,
    naddr: nip19.naddrEncode({ kind: COLLECTION_KIND, pubkey: e.pubkey, identifier: d }),
    author: e.pubkey,
    d,
    title: (e.tagValue("title") || e.tagValue("name") || d || "コレクション").slice(0, 80),
    description: (e.tagValue("description") ?? e.tagValue("summary") ?? "").slice(0, 400),
    image: image && /^https:\/\//.test(image) ? image : undefined,
    ids: e.tags.filter((t) => t[0] === "e" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]),
    event: e,
  };
}

/** この端末で作った・変えたばかりのコレクション（リレーから届くより先に出す） */
const useLocal = create<{ byCoord: Record<string, Collection> }>()(() => ({ byCoord: {} }));
const keepLocal = (c: Collection) => useLocal.setState((s) => ({ byCoord: { ...s.byCoord, [c.coord]: c } }));

function newest(a: Collection | undefined, b: Collection): Collection {
  return a && (a.event.created_at ?? 0) >= (b.event.created_at ?? 0) ? a : b;
}

/** だれかのコレクションの一覧（新しい順）。includeEmpty：空のものも出す（自分のもの） */
export function useCollections(
  filters: NDKFilter[] | null,
  key: string,
  includeEmpty = false,
): { list: Collection[]; loading: boolean } {
  const { events, loading } = useAddressables(filters, `collections:${key}`, true);
  const local = useLocal((s) => s.byCoord);
  const list = useMemo(() => {
    const by = new Map<string, Collection>();
    for (const e of events) {
      const c = parseCollection(e);
      if (c) by.set(c.coord, newest(by.get(c.coord), c));
    }
    for (const c of Object.values(local)) if (by.has(c.coord) || matches(filters, c)) by.set(c.coord, newest(by.get(c.coord), c));
    return [...by.values()].filter((c) => includeEmpty || c.ids.length > 0).sort((a, b) => (b.event.created_at ?? 0) - (a.event.created_at ?? 0));
  }, [events, local, includeEmpty, filters]);
  return { list, loading };
}

function matches(filters: NDKFilter[] | null, c: Collection): boolean {
  return !!filters?.some((f) => (!f.authors || f.authors.includes(c.author)) && (!f["#d"] || f["#d"].includes(c.d)));
}

/** フォローしているコレクションの座標（ブックマークの a タグのうち 30004 のもの） */
export function useFollowedCollections(): string[] {
  const list = useMyLists((s) => s.lists[NDKKind.BookmarkList]);
  return useMemo(() => (list?.tags ?? []).filter((t) => t[0] === "a" && t[1]?.startsWith(`${COLLECTION_KIND}:`)).map((t) => t[1]), [list]);
}

export function setCollectionFollowed(coord: string, on: boolean) {
  return editList(NDKKind.BookmarkList, (tags) => (on ? (tags.some((t) => t[0] === "a" && t[1] === coord) ? tags : [...tags, ["a", coord]]) : tags.filter((t) => !(t[0] === "a" && t[1] === coord))));
}

/** 新しいコレクションを作る。最初の投稿を入れて作れる。座標を返す */
export async function createCollection(title: string, description: string, first?: string): Promise<Collection> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const name = title.trim();
  if (!name) throw new Error("題を入れてください");
  const d = `noroshi-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const tags: string[][] = [["d", d], ["title", name]];
  if (description.trim()) tags.push(["description", description.trim()]);
  if (first) tags.push(["e", first]);
  const ev = new NDKEvent(ndk, { kind: COLLECTION_KIND, content: "", tags });
  await signAndPublishReplaceable(ev);
  const c = parseCollection(ev)!;
  keepLocal(c);
  return c;
}

/** コレクションに投稿を入れる・外す。いちばん新しい版を土台にする（ほかのクライアントで足したものを消さない） */
export async function setInCollection(c: Collection, eventId: string, on: boolean): Promise<Collection> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  if (c.author !== ndk.signer.pubkey) throw new Error("自分のコレクションだけを変えられます");
  // 土台にする版は、自分が書いたものだと確かめてから（偽の「新しい版」を自分の署名で出し直さない）
  const found = await ndk.fetchEvent({ kinds: [COLLECTION_KIND], authors: [c.author], "#d": [c.d] }).catch(() => null);
  const latest = found && found.pubkey === c.author && found.tagValue("d") === c.d && (await verified(found)) ? found : c.event;
  const base = (latest.created_at ?? 0) >= (c.event.created_at ?? 0) ? latest : c.event;
  const has = base.tags.some((t) => t[0] === "e" && t[1] === eventId);
  if (has === on) return parseCollection(base) ?? c;
  const tags = on ? [...base.tags.map((t) => [...t]), ["e", eventId]] : base.tags.filter((t) => !(t[0] === "e" && t[1] === eventId)).map((t) => [...t]);
  const ev = new NDKEvent(ndk, { kind: COLLECTION_KIND, content: base.content, tags });
  await signAndPublishReplaceable(ev, (base.created_at ?? 0) + 1);
  const next = parseCollection(ev)!;
  keepLocal(next);
  return next;
}
