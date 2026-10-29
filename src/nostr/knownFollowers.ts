// 「あなたがフォローしている 〇〇 さんほか N 人がフォローしています」（X・Instagram のプロフィールにあるもの）。
// 自分のフォローの人の kind 3 のうち、その人を p タグに入れているものを探す。名前を出すので、署名を確かめたものだけを数える
import { NDKKind, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";
import { verified } from "./sigQueue";

/** 1 つの問い合わせに入れる人の数（多すぎると断るリレーがある） */
const CHUNK = 200;
/** 調べるフォローの人の数（多い人でも重くならないように） */
const MAX_AUTHORS = 1000;
/** 同じ人を見直したときに、問い合わせ直さない時間 */
const KEEP_MS = 10 * 60_000;
/** 待つ時間の上限 */
const TIMEOUT_MS = 8000;

const EMPTY: string[] = [];
const cache = new Map<string, { at: number; people: string[] }>();

export function useKnownFollowers(target: string, me: string | null | undefined, follows: Set<string>): string[] {
  const key = me && target && target !== me ? `${me}:${target}` : "";
  const [result, setResult] = useState<{ key: string; people: string[] }>({ key: "", people: [] });
  // フォローの数が変わったら調べ直す（読み込み途中で 0 人のときに空のまま決めない）
  const size = follows.size;
  useEffect(() => {
    if (!key || size === 0) return;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS) return;
    const authors = [...follows].filter((p) => p !== target && p !== me).slice(0, MAX_AUTHORS);
    if (authors.length === 0) return;
    let stopped = false;
    const found = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (stopped) return;
      const list = authors.filter((a) => found.has(a));
      cache.set(key, { at: Date.now(), people: list });
      setResult({ key, people: list });
    };
    const subs: NDKSubscription[] = [];
    for (let i = 0; i < authors.length; i += CHUNK) {
      subs.push(
        ndk.subscribe(
          { kinds: [NDKKind.Contacts], authors: authors.slice(i, i + CHUNK), "#p": [target] },
          {
            closeOnEose: true,
            cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
            onEvent: (e) => {
              if (found.has(e.pubkey) || !e.tags.some((t) => t[0] === "p" && t[1] === target)) return;
              void verified(e).then((ok) => {
                if (!ok || stopped) return;
                found.add(e.pubkey);
                if (!timer) timer = setTimeout(flush, 200);
              });
            },
          },
        ),
      );
    }
    const giveUp = setTimeout(() => {
      for (const s of subs) s.stop();
      flush();
    }, TIMEOUT_MS);
    return () => {
      stopped = true;
      clearTimeout(giveUp);
      if (timer) clearTimeout(timer);
      for (const s of subs) s.stop();
    };
    // follows の中身は size で見る（同じ Set でも中身が増える）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, target, me, size]);
  if (!key) return EMPTY;
  return result.key === key ? result.people : (cache.get(key)?.people ?? EMPTY);
}
