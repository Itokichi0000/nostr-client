// 投稿にスタンプ（リアクション）を送った人。スタンプに指を乗せたときの吹き出し（Mac 版のレトロ表示）に出す。
// 乗せたときに初めて取りに行き、投稿ごとに覚える
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { preloadProfiles } from "./directory";
import { ndk } from "./ndk";
import { reactionLabel } from "./stats";

type Reactors = Map<string, string[]>;

const cache = new Map<string, Promise<Reactors>>();
const MAX_CACHED = 200;
const FETCH_MS = 6000;

function load(eventId: string): Promise<Reactors> {
  const hit = cache.get(eventId);
  if (hit) return hit;
  const p = new Promise<Reactors>((resolve) => {
    const out: Reactors = new Map();
    const seen = new Set<string>();
    const done = () => {
      sub.stop();
      clearTimeout(timer);
      preloadProfiles([...new Set([...out.values()].flat())].slice(0, 60));
      resolve(out);
    };
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Reaction], "#e": [eventId], limit: 300 },
      {
        closeOnEose: true,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e: NDKEvent) => {
          if (e.content === "-") return;
          // 最後の e タグがこの投稿のもの（ほかの投稿への反応がまぎれないように）
          if (e.tags.filter((t) => t[0] === "e").at(-1)?.[1] !== eventId) return;
          // 同じ人がちがうスタンプをいくつも押すことがある（Misskey のように）。同じスタンプは 1 回だけ数える
          const label = reactionLabel(e.content);
          if (seen.has(`${e.pubkey}:${label}`)) return;
          seen.add(`${e.pubkey}:${label}`);
          out.set(label, [...(out.get(label) ?? []), e.pubkey]);
        },
        onEose: done,
      },
    );
    const timer = setTimeout(done, FETCH_MS);
  });
  cache.set(eventId, p);
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  return p;
}

/** このスタンプを送った人（enabled のあいだだけ取りに行く。まだなら undefined） */
export function useReactors(eventId: string, label: string, enabled: boolean): string[] | undefined {
  const [state, setState] = useState<{ key: string; list: string[] } | null>(null);
  const key = `${eventId}:${label}`;
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void load(eventId).then((m) => {
      if (alive) setState({ key, list: m.get(label) ?? [] });
    });
    return () => {
      alive = false;
    };
  }, [enabled, eventId, label, key]);
  return state?.key === key ? state.list : undefined;
}
