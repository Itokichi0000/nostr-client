// のろしの広がり：ある投稿がリポスト・引用で誰から誰へ伝わったか。
// Nostr のリポストには「どこで見たか」が書かれていないので、フォローのつながりから推しはかる：
// 継いだ人がフォローしている人のうち、その人より前に継いでいた（いちばん最近の）人から伝わったとみなす。
// 前に継いだ人を誰もフォローしていなければ、作者から直接（作者をフォローしていなければ「つながり不明」）
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { ndk } from "./ndk";

export type SpreadNode = {
  pubkey: string;
  /** 継いだ時刻（作者は投稿した時刻） */
  at: number;
  kind: "author" | "repost" | "quote";
  /** 伝えてくれた人（nodes の添字）。作者は null */
  parent: number | null;
  /** 作者から何段目か（作者は 0） */
  depth: number;
  /** フォローのつながりで説明がつくか（false は「つながり不明」で、作者につないでおく） */
  known: boolean;
  /** 引用の投稿（引用のときだけ） */
  eventId?: string;
};

/** フォロー一覧を取りに行く人数の上限（多すぎるとリレーの返す上限で切れる） */
const MAX_CONTACTS = 80;
const CONTACTS_TIMEOUT_MS = 10_000;
const CARRIERS_TIMEOUT_MS = 10_000;

/** 投稿を継いだ人（リポスト・引用）。1 人 1 回、いちばん早いものだけ */
function useCarriers(id: string | undefined, author: string | undefined) {
  // 届いたものは、どの投稿の分かと一緒に持つ（投稿が変わったら前の分は使わない）
  const [got, setGot] = useState<{ id?: string; events: NDKEvent[]; eose: boolean }>({ events: [], eose: false });
  const events = useMemo(() => (got.id === id ? got.events : []), [got, id]);
  const eose = got.id === id && got.eose;
  useEffect(() => {
    if (!id) return;
    const map = new Map<string, NDKEvent>();
    let ended = false;
    const flush = () => setGot({ id, events: [...map.values()], eose: ended });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = ndk.subscribe(
      [
        { kinds: [NDKKind.Repost, NDKKind.GenericRepost], "#e": [id] },
        { kinds: [NDKKind.Text], "#q": [id] },
      ],
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          if (map.has(e.id)) return;
          map.set(e.id, e);
          if (!timer) timer = setTimeout(() => ((timer = null), flush()), 150);
        },
        onEose: () => {
          ended = true;
          flush();
        },
      },
    );
    // 返事をしないリレーがあっても、読み込み中のままにしない（その先のフォローのつながり調べも始める）
    const giveUp = setTimeout(() => {
      if (ended) return;
      ended = true;
      flush();
    }, CARRIERS_TIMEOUT_MS);
    return () => {
      sub.stop();
      clearTimeout(giveUp);
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  const carriers = useMemo(() => {
    const first = new Map<string, NDKEvent>();
    for (const e of events) {
      if (e.pubkey === author) continue;
      const prev = first.get(e.pubkey);
      if (!prev || (e.created_at ?? 0) < (prev.created_at ?? 0)) first.set(e.pubkey, e);
    }
    return [...first.values()].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
  }, [events, author]);

  return { carriers, eose };
}

/** 継いだ人たちのフォロー一覧（最新の kind 3）。取れなかった人は入らない */
function useContacts(pubkeys: string[], enabled: boolean) {
  const key = pubkeys.slice(0, MAX_CONTACTS).join(",");
  // 取れた結果は、誰の分かと一緒に持つ（人が増えたら取り直す。そのあいだも前の結果で描いておく）
  const [got, setGot] = useState<{ key: string; contacts: Map<string, Set<string>> }>({ key: "", contacts: new Map() });
  const done = !key || got.key === key;
  useEffect(() => {
    if (!enabled || !key) return;
    const authors = key.split(",");
    const latest = new Map<string, NDKEvent>();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      const out = new Map<string, Set<string>>();
      for (const [pk, e] of latest) out.set(pk, new Set(e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1])));
      setGot({ key, contacts: out });
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Contacts], authors },
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          const prev = latest.get(e.pubkey);
          if (!prev || (e.created_at ?? 0) > (prev.created_at ?? 0)) latest.set(e.pubkey, e);
        },
        onEose: finish,
      },
    );
    // 返事をしないリレーがあっても、取れた分で描く
    const timer = setTimeout(() => (sub.stop(), finish()), CONTACTS_TIMEOUT_MS);
    return () => {
      clearTimeout(timer);
      sub.stop();
    };
  }, [key, enabled]);
  return { contacts: got.contacts, done: enabled && done };
}

/** 投稿 note の広がり。nodes[0] は作者 */
export function useSpread(note: NDKEvent | null | undefined): { nodes: SpreadNode[]; loading: boolean } {
  const { carriers, eose } = useCarriers(note?.id, note?.pubkey);
  const pubkeys = useMemo(() => carriers.map((e) => e.pubkey), [carriers]);
  const { contacts, done } = useContacts(pubkeys, eose);

  const nodes = useMemo(() => {
    if (!note) return [];
    const out: SpreadNode[] = [
      { pubkey: note.pubkey, at: note.created_at ?? 0, kind: "author", parent: null, depth: 0, known: true },
    ];
    for (const e of carriers) {
      const follows = contacts.get(e.pubkey);
      let parent = -1;
      // 前に継いだ人のうち、フォローしているいちばん最近の人
      for (let j = out.length - 1; j >= 1 && follows; j--) {
        if (follows.has(out[j].pubkey)) {
          parent = j;
          break;
        }
      }
      const known = parent >= 0 || !!follows?.has(note.pubkey);
      if (parent < 0) parent = 0;
      out.push({
        pubkey: e.pubkey,
        at: e.created_at ?? 0,
        kind: e.kind === NDKKind.Text ? "quote" : "repost",
        parent,
        depth: out[parent].depth + 1,
        known,
        eventId: e.kind === NDKKind.Text ? e.id : undefined,
      });
    }
    return out;
  }, [note, carriers, contacts]);

  return { nodes, loading: !eose || !done };
}
