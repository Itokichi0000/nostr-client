// 置き換え型（アドレスで指す）イベントの取り消し（NIP-09 の kind 5 の a タグ）。記事・予定の一覧で使う。
// リレーが取り消しを守らないこともあるので、書いた本人の取り消しを読み、その時刻までの版を出さない
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { coordOf } from "./addressable";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { t } from "@/i18n";

/** この端末で取り消した座標（リレーの返事を待たずに、すぐ一覧から外す）。座標 → 取り消した時刻 */
export const useCancelledCoords = create<{ coords: Record<string, number> }>()(() => ({ coords: {} }));

/** 一度に聞く座標の数 */
const MAX_COORDS = 200;

/**
 * 自分の置き換え型のイベントを取り消す（kind 5 に a と e。k に kind）。
 * 取り消しの時刻までの版がすべて消える（NIP-09）。書き直したあとの新しい版は消えない
 */
export async function cancelAddressable(event: NDKEvent, reason = ""): Promise<void> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new Error(t("署名方式でログインすると使えます"));
  if (event.pubkey !== me) throw new Error(t("自分のものだけ取り消せます"));
  const coord = coordOf(event);
  const del = new NDKEvent(ndk, {
    kind: 5 as NDKKind,
    content: reason,
    tags: [
      ["a", coord],
      ["e", event.id],
      ["k", String(event.kind)],
    ],
    pubkey: me,
  });
  await signEvent(del);
  await publishFast(del);
  useCancelledCoords.setState((s) => ({ coords: { ...s.coords, [coord]: del.created_at ?? Math.floor(Date.now() / 1000) } }));
}

/**
 * 一覧のイベントのうち、書いた本人が取り消したものを除く。
 * 取り消し（kind 5）は書いた本人のもので、署名を確かめたものだけを数える
 */
export function useWithoutCancelled(events: NDKEvent[]): NDKEvent[] {
  const coords = useMemo(() => [...new Set(events.map(coordOf))].slice(0, MAX_COORDS), [events]);
  const key = coords.join("|");
  const [deleted, setDeleted] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!key) return;
    const list = key.split("|");
    const authors = [...new Set(list.map((c) => c.split(":")[1]).filter((p) => /^[0-9a-f]{64}$/.test(p ?? "")))];
    if (authors.length === 0) return;
    const found: Record<string, number> = {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = ndk.subscribe(
      { kinds: [5 as NDKKind], authors, "#a": list },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) =>
          void verified(e).then((ok) => {
            if (!ok) return;
            for (const t of e.tags) {
              // 取り消せるのは、座標の持ち主（書いた本人）だけ
              if (t[0] !== "a" || !t[1] || t[1].split(":")[1] !== e.pubkey) continue;
              const at = e.created_at ?? 0;
              if ((found[t[1]] ?? 0) < at) found[t[1]] = at;
            }
            timer ??= setTimeout(() => {
              timer = null;
              setDeleted({ ...found });
            }, 150);
          }),
      },
    );
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [key]);
  const local = useCancelledCoords((s) => s.coords);
  return useMemo(
    () =>
      events.filter((e) => {
        const c = coordOf(e);
        const at = Math.max(deleted[c] ?? 0, local[c] ?? 0);
        return !at || (e.created_at ?? 0) > at;
      }),
    [events, deleted, local],
  );
}
