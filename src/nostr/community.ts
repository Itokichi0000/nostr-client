// コミュニティ（NIP-72）。話題ごとの集まりで、モデレーターが承認した投稿だけを並べることもできる。
//   - コミュニティの定義：kind 34550（d・name・description・image、p の moderator、relay）
//   - 投稿：kind 1111（NIP-22。A / a に座標、K / k に 34550、P / p に作った人）。古いクライアントの kind 1＋a タグも読む
//   - 承認：kind 4550（a に座標、e に投稿、p に投稿した人、k に kind、content に投稿そのもの）
//   - 参加：自分の kind 10004（NIP-51）に a タグで入れる（lists.ts）
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { rememberCommunityRelays } from "./publishTargets";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { t } from "@/i18n";

export const COMMUNITY_KIND = 34550 as NDKKind;
export const APPROVAL_KIND = 4550 as NDKKind;

export type Community = {
  /** 座標 "34550:<作った人>:<d>" */
  coord: string;
  author: string;
  d: string;
  name: string;
  description: string;
  image?: string;
  moderators: string[];
  relays: string[];
  event: NDKEvent;
};

const tagVal = (e: NDKEvent, name: string) => e.tags.find((t) => t[0] === name)?.[1];

export function parseCommunity(e: NDKEvent): Community | null {
  if (e.kind !== COMMUNITY_KIND) return null;
  const d = tagVal(e, "d");
  if (d === undefined) return null;
  const moderators = [...new Set([e.pubkey, ...e.tags.filter((t) => t[0] === "p" && t[1] && (t[3] ?? "moderator") === "moderator").map((t) => t[1])])];
  const image = tagVal(e, "image");
  return {
    coord: `${COMMUNITY_KIND}:${e.pubkey}:${d}`,
    author: e.pubkey,
    d,
    name: (tagVal(e, "name") || d || t("コミュニティ")).slice(0, 80),
    description: (tagVal(e, "description") ?? "").slice(0, 600),
    image: image && /^https:\/\//.test(image) ? image : undefined,
    moderators,
    relays: e.tags.filter((t) => t[0] === "relay" && /^wss?:\/\//.test(t[1] ?? "")).map((t) => t[1]),
    event: e,
  };
}

export function splitCoord(coord: string): { author: string; d: string } | null {
  const m = coord.match(/^34550:([0-9a-f]{64}):(.*)$/);
  return m ? { author: m[1], d: m[2] } : null;
}

const coordFilter = (coords: string[]): NDKFilter[] =>
  coords
    .map(splitCoord)
    .filter((c): c is { author: string; d: string } => !!c)
    .map((c) => ({ kinds: [COMMUNITY_KIND], authors: [c.author], "#d": [c.d] }));

/** 定義をおぼえておく（同じ座標を何度も取りに行かない） */
const known = new Map<string, Community>();

function keep(e: NDKEvent): Community | null {
  const c = parseCommunity(e);
  if (!c) return null;
  const prev = known.get(c.coord);
  if (prev && (prev.event.created_at ?? 0) >= (e.created_at ?? 0)) return prev;
  known.set(c.coord, c);
  rememberCommunityRelays(c.coord, c.relays);
  return c;
}

/** 座標からコミュニティの定義を読む（null は見つからなかった、undefined は読み込み中） */
export function useCommunity(coord: string | undefined): Community | null | undefined {
  // 読んだ結果は座標と組で持つ（座標が変わったら前の結果を出さない）
  const [st, setSt] = useState<{ coord?: string; c: Community | null | undefined }>({ c: undefined });
  const valid = !!coord && !!splitCoord(coord);
  useEffect(() => {
    // 一覧の行ごとに同じコミュニティを読みに行かない（読んだものはおぼえている）
    if (!coord || !valid || known.has(coord)) return;
    const filters = coordFilter([coord]);
    let found = false;
    const sub = ndk.subscribe(filters, {
      closeOnEose: true,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) => {
        void verified(e).then((ok) => {
          if (!ok) return;
          const got = keep(e);
          if (got) {
            found = true;
            setSt({ coord, c: got });
          }
        });
      },
      onEose: () => {
        // 署名の確かめを待ってから「見つからない」にする
        setTimeout(() => {
          if (!found) setSt((cur) => (cur.coord === coord && cur.c ? cur : { coord, c: null }));
        }, 600);
      },
    });
    return () => sub.stop();
  }, [coord, valid]);
  if (!valid || !coord) return null;
  const cached = known.get(coord);
  if (cached) return cached;
  return st.coord === coord ? st.c : undefined;
}

export function useCommunityDirectory(joined: string[], follows: string[]): { list: Community[]; loading: boolean; failed: boolean; reload: () => void } {
  const [tick, setTick] = useState(0);
  const [st, setSt] = useState<{ key: string; tick: number; list: Community[]; loading: boolean; ended: boolean } | null>(null);
  const followKey = follows.slice(0, 300).join(",");
  const joinedKey = joined.join(",");
  const key = `${followKey}:${joinedKey}`;
  useEffect(() => {
    const found = new Map<string, Community>();
    let active = true;
    let ended = false;
    let timedOut = false;
    let pending = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (active) setSt({ key, tick, list: [...found.values()], loading: !timedOut && (!ended || pending > 0), ended });
    };
    const add = (e: NDKEvent) => {
      pending++;
      void verified(e).then((ok) => {
        if (!active) return;
        pending--;
        const c = ok ? keep(e) : null;
        if (c) found.set(c.coord, c);
        timer ??= setTimeout(flush, 150);
      });
    };
    const authors = followKey ? followKey.split(",") : [];
    const filters: NDKFilter[] = [{ kinds: [COMMUNITY_KIND], limit: 60 }, ...coordFilter(joinedKey ? joinedKey.split(",") : [])];
    if (authors.length > 0) filters.push({ kinds: [COMMUNITY_KIND], authors, limit: 100 });
    // フォロー先の参加一覧と、そこから見つけた定義も、返事を待ってから空と判断する。
    let waiting = authors.length > 0 ? 2 : 1;
    const onEose = () => {
      waiting--;
      ended = waiting === 0;
      flush();
    };
    const subs = [
      ndk.subscribe(filters, { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: add, onEose }),
    ];
    // フォローの人が参加しているコミュニティ（kind 10004 の a タグ）
    if (authors.length > 0) {
      subs.push(
        ndk.subscribe(
          { kinds: [NDKKind.CommunityList], authors },
          {
            closeOnEose: true,
            cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
            onEose,
            onEvent: (e) => {
              if (!active) return;
              const coords = e.tags.filter((t) => t[0] === "a" && t[1]?.startsWith("34550:")).map((t) => t[1]);
              const fresh = coords.filter((c) => !found.has(c)).slice(0, 30);
              if (fresh.length === 0) return;
              waiting++;
              ended = false;
              subs.push(ndk.subscribe(coordFilter(fresh), { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: add, onEose }));
            },
          },
        ),
      );
    }
    const stop = setTimeout(() => { timedOut = true; flush(); }, 8000);
    return () => {
      active = false;
      clearTimeout(stop);
      if (timer) clearTimeout(timer);
      subs.forEach((s) => s.stop());
    };
  }, [followKey, joinedKey, key, tick]);
  const cur = st?.key === key && st.tick === tick ? st : null;
  const joinedSet = useMemo(() => new Set(joined), [joined]);
  const sorted = useMemo(
    () =>
      [...(cur?.list ?? [])].sort((a, b) => {
        const ja = joinedSet.has(a.coord) ? 1 : 0;
        const jb = joinedSet.has(b.coord) ? 1 : 0;
        if (ja !== jb) return jb - ja;
        return (b.event.created_at ?? 0) - (a.event.created_at ?? 0);
      }),
    [cur, joinedSet],
  );
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { list: sorted, loading: cur?.loading ?? true, failed: !!cur && !cur.loading && !cur.ended, reload };
}

/** モデレーターが承認した投稿の id（kind 4550）。承認したのがモデレーターでないものは数えない */
export function useApprovals(c: Community | null | undefined): Set<string> {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const coord = c?.coord;
  const mods = c?.moderators.join(",") ?? "";
  useEffect(() => {
    if (!coord || !mods) return;
    const set = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = ndk.subscribe(
      { kinds: [APPROVAL_KIND], "#a": [coord], authors: mods.split(","), limit: 500 },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          void verified(e).then((ok) => {
            if (!ok) return;
            for (const t of e.tags) if (t[0] === "e" && t[1]) set.add(t[1]);
            timer ??= setTimeout(() => {
              timer = null;
              setIds(new Set(set));
            }, 150);
          });
        },
      },
    );
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [coord, mods]);
  return ids;
}

/** コミュニティの投稿の条件（kind 1111 は a タグにも座標が入る。古い kind 1＋a タグも同じ条件で読める） */
export const communityFilter = (coord: string): NDKFilter => ({ kinds: [NDKKind.Text, NDKKind.GenericReply], "#a": [coord] });

/** コミュニティに投稿するときに付けるタグ（NIP-22 の root と parent が、どちらもコミュニティ） */
export function communityTags(c: Community): string[][] {
  const relay = c.relays[0] ?? "";
  return [
    ["A", c.coord, relay],
    ["a", c.coord, relay],
    ["K", String(COMMUNITY_KIND)],
    ["k", String(COMMUNITY_KIND)],
    ["P", c.author],
    ["p", c.author],
  ];
}

/** 投稿を承認する（モデレーターだけ） */
export async function approvePost(c: Community, post: NDKEvent): Promise<void> {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const me = ndk.signer.pubkey;
  if (!c.moderators.includes(me)) throw new Error(t("このコミュニティのモデレーターだけが承認できます"));
  const ev = new NDKEvent(ndk, {
    kind: APPROVAL_KIND,
    content: JSON.stringify(post.rawEvent()),
    tags: [
      ["a", c.coord, c.relays[0] ?? ""],
      ["e", post.id, post.relay?.url ?? ""],
      ["p", post.pubkey],
      ["k", String(post.kind)],
    ],
  });
  await signEvent(ev);
  await publishFast(ev);
}

/** コミュニティを作る。作った人はモデレーターになる。座標を返す */
export async function createCommunity(input: { name: string; description: string; image?: string; moderators: string[] }): Promise<string> {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const me = ndk.signer.pubkey;
  const name = input.name.trim();
  if (!name) throw new Error(t("名前を入れてください"));
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  const d = `${slug || "noroshi"}-${Math.random().toString(36).slice(2, 8)}`;
  const tags: string[][] = [["d", d], ["name", name], ["description", input.description.trim()]];
  if (input.image && /^https:\/\//.test(input.image.trim())) tags.push(["image", input.image.trim()]);
  for (const p of [...new Set([me, ...input.moderators])]) tags.push(["p", p, "", "moderator"]);
  const ev = new NDKEvent(ndk, { kind: COMMUNITY_KIND, content: "", tags });
  await signEvent(ev);
  await publishFast(ev);
  keep(ev);
  return `${COMMUNITY_KIND}:${me}:${d}`;
}
