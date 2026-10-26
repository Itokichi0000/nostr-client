// Zap ゴール（NIP-75）：「〇〇のために 10 万 sats 集めたい」。kind 9041 に目標の額（amount、ミリサトシ）と、
// Zap の受領を数えるリレー（relays）、締め切り（closed_at）を書く。集まった額は、ゴールあての Zap の受領（kind 9735）を数える
import { NDKEvent, NDKKind, NDKRelaySet, NDKSubscriptionCacheUsage } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { readZapReceipt } from "./zapReceipt";

export const GOAL_KIND = 9041 as NDKKind;

export type Goal = { id: string; title: string; summary?: string; image?: string; sats: number; closedAt?: number; relays: string[] };

export function parseGoal(e: NDKEvent): Goal | null {
  if (e.kind !== GOAL_KIND) return null;
  const msat = Number(e.tagValue("amount"));
  if (!Number.isFinite(msat) || msat <= 0) return null;
  const closed = Number(e.tagValue("closed_at"));
  const image = e.tagValue("image");
  const relays = (e.tags.find((t) => t[0] === "relays") ?? []).slice(1).filter((u) => /^wss?:\/\//.test(u)).slice(0, 8);
  return {
    id: e.id,
    title: e.content.slice(0, 200) || "Zap ゴール",
    summary: e.tagValue("summary")?.slice(0, 400),
    image: image && /^https:\/\//.test(image) ? image : undefined,
    sats: Math.floor(msat / 1000),
    closedAt: Number.isFinite(closed) && closed > 0 ? closed : undefined,
    relays,
  };
}

/** ゴールに集まった額と、Zap した人の数（締め切りのあとの Zap は数えない） */
export function useGoalProgress(goal: Goal | null): { sats: number; people: number } {
  const [st, setSt] = useState<{ id: string; sats: number; people: number }>({ id: "", sats: 0, people: 0 });
  const id = goal?.id ?? "";
  const relays = goal?.relays.join(",") ?? "";
  const closedAt = goal?.closedAt;
  useEffect(() => {
    if (!id) return;
    const seen = new Set<string>();
    const senders = new Set<string>();
    let sats = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      setSt({ id, sats, people: senders.size });
    };
    const opts = {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e: NDKEvent) =>
        void verified(e).then((ok) => {
          if (!ok) return;
          if (closedAt && (e.created_at ?? 0) > closedAt) return;
          const z = readZapReceipt(e);
          // 同じ Zap リクエストを包み直した受領は 1 回だけ数える（受領の id ごとに数えると、包み直すだけで額を水増しできる）
          if (!z || z.eventId !== id || seen.has(z.requestId)) return;
          seen.add(z.requestId);
          sats += z.sats;
          senders.add(z.sender);
          timer ??= setTimeout(flush, 200);
        }),
    };
    const filter = { kinds: [NDKKind.Zap], "#e": [id] };
    const subs = [ndk.subscribe(filter, opts)];
    if (relays) subs.push(ndk.subscribe(filter, { ...opts, relaySet: NDKRelaySet.fromRelayUrls(relays.split(","), ndk) }));
    return () => {
      if (timer) clearTimeout(timer);
      subs.forEach((s) => s.stop());
    };
  }, [id, relays, closedAt]);
  return st.id === id ? st : { sats: 0, people: 0 };
}

/** ゴールを作る */
export async function createGoal(input: { title: string; sats: number; summary?: string; closedAt?: number; image?: string }): Promise<NDKEvent> {
  if (!ndk.signer) throw new Error("署名方式でログインすると使えます");
  const title = input.title.trim();
  if (!title) throw new Error("何のためのゴールかを書いてください");
  if (!Number.isFinite(input.sats) || input.sats < 1) throw new Error("目標の額を入れてください");
  const relays = (ndk.explicitRelayUrls ?? []).slice(0, 5);
  const tags: string[][] = [["amount", String(Math.floor(input.sats) * 1000)], ["relays", ...relays], ["alt", `Zap ゴール：${title}`]];
  if (input.summary?.trim()) tags.push(["summary", input.summary.trim()]);
  if (input.closedAt) tags.push(["closed_at", String(input.closedAt)]);
  if (input.image) tags.push(["image", input.image]);
  const ev = new NDKEvent(ndk, { kind: GOAL_KIND, content: title, tags });
  await signEvent(ev);
  await publishFast(ev);
  return ev;
}
