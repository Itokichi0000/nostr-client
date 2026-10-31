// プロフィールの「Zap」タブ：その人がもらった Zap（その人宛ての受領 kind 9735）を新しい順に。
// 受領はだれでも作れるので、受領の署名（verified）と、中の Zap リクエストの署名・宛先・金額（readZapReceipt）を確かめる。
// 受領を書いたのがその人の Lightning アドレスのサーバー（LNURL の nostrPubkey）かも確かめる。ただしサーバーに問い合わせると、
// 見ている人の IP がそのサーバーにわかるので、設定の「リンクのプレビュー」がオンのときだけ（10-69 章の Mastodon と同じ）
import { NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useState } from "react";

import { usePrefs } from "@/lib/prefs";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { zapProviderPubkey } from "./wallet";
import { readZapReceipt, type ZapInfo } from "./zapReceipt";

export type ReceivedZap = ZapInfo & { id: string; at: number; signer: string };

/** 一度に読む受領の数 */
const LIMIT = 300;

export function useReceivedZaps(pubkey: string): { zaps: ReceivedZap[]; eose: boolean; checked: boolean } {
  const profile = useProfileValue(pubkey);
  const previews = usePrefs((p) => p.linkPreviews);
  const lud16 = typeof profile?.lud16 === "string" && profile.lud16.includes("@") ? profile.lud16.trim() : "";
  const [raw, setRaw] = useState<{ owner: string; list: ReceivedZap[]; eose: boolean }>({ owner: "", list: [], eose: false });
  const [provider, setProvider] = useState<{ lud16: string; key: string | null | undefined } | null>(null);

  useEffect(() => {
    if (!previews || !lud16) return;
    let alive = true;
    void zapProviderPubkey(lud16).then((key) => {
      if (alive) setProvider({ lud16, key });
    });
    return () => {
      alive = false;
    };
  }, [previews, lud16]);

  useEffect(() => {
    const found = new Map<string, ReceivedZap>();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let eose = false;
    const flush = () => {
      timer = null;
      if (!stopped) setRaw({ owner: pubkey, list: [...found.values()], eose });
    };
    const later = () => {
      if (!timer) timer = setTimeout(flush, 150);
    };
    const sub = ndk.subscribe(
      { kinds: [9735], "#p": [pubkey], limit: LIMIT },
      {
        closeOnEose: true,
        groupable: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (event: NDKEvent) => {
          if (found.has(event.id) || event.tagValue("p") !== pubkey) return;
          const info = readZapReceipt(event);
          if (!info) return;
          void verified(event).then((ok) => {
            if (!ok || stopped || found.has(event.id)) return;
            found.set(event.id, { ...info, id: event.id, at: event.created_at ?? 0, signer: event.pubkey });
            later();
          });
        },
        onEose: () => {
          eose = true;
          later();
        },
      },
    );
    return () => {
      stopped = true;
      sub.stop();
      if (timer) clearTimeout(timer);
    };
  }, [pubkey]);

  const key = provider && provider.lud16 === lud16 ? provider.key : undefined;
  const zaps = useMemo(() => {
    if (raw.owner !== pubkey) return [];
    // 同じ Zap リクエストを包み直した受領は 1 回だけ（いちばん早いもの）
    const byRequest = new Map<string, ReceivedZap>();
    for (const z of [...raw.list].sort((a, b) => a.at - b.at)) {
      // その人のサーバーの鍵がわかったら、ほかの人が書いた受領（偽物）は出さない
      if (typeof key === "string" && z.signer !== key) continue;
      if (!byRequest.has(z.requestId)) byRequest.set(z.requestId, z);
    }
    return [...byRequest.values()].sort((a, b) => b.at - a.at);
  }, [raw, pubkey, key]);
  return { zaps, eose: raw.owner === pubkey && raw.eose, checked: typeof key === "string" };
}
