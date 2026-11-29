// プロフィールの「Zap」タブ：その人がもらった Zap（その人宛ての受領 kind 9735）を新しい順に。
// 受領はだれでも作れるので、受領の署名（verified）と、中の Zap リクエストの署名・宛先・金額（readZapReceipt）を確かめる。
// 受領を書いたのがその人の Lightning アドレスのサーバー（LNURL の nostrPubkey）かも確かめる。ただしサーバーに問い合わせると、
// 見ている人の IP がそのサーバーにわかるので、設定の「リンクのプレビュー」がオンのときだけ（10-69 章の Mastodon と同じ）。
// 確かめられないあいだ（checked が false）は、画面は額を出さない（だれでも書ける受領の額なので。2026-11-27）。
// サーバーは、署名を確かめたいちばん新しい kind 0 の Lightning アドレス（lud16・lud06）から聞く（zapProvider.ts。前は
// 確かめていないプロフィールの lud16 から聞き、偽のプロフィールの指すサーバーの受領を「確かめた」として出していた）
import { NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { usePrefs } from "@/lib/prefs";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { zapProviderOf } from "./zapProvider";
import { readZapReceipt, type ZapInfo } from "./zapReceipt";

export type ReceivedZap = ZapInfo & { id: string; at: number; signer: string };

/** 一度に読む受領の数 */
const LIMIT = 300;
/** 中の Zap リクエストを読むのを、1 回にこれだけの時間まで（10-13 章の決まり） */
const SLICE_MS = 8;

export function useReceivedZaps(pubkey: string): { zaps: ReceivedZap[]; eose: boolean; checked: boolean } {
  const previews = usePrefs((p) => p.linkPreviews);
  const [raw, setRaw] = useState<{ owner: string; list: ReceivedZap[]; eose: boolean }>({ owner: "", list: [], eose: false });
  const [provider, setProvider] = useState<{ owner: string; key: string | null | undefined } | null>(null);

  useEffect(() => {
    if (!previews) return;
    let alive = true;
    void zapProviderOf(pubkey).then((key) => {
      if (alive) setProvider({ owner: pubkey, key });
    });
    return () => {
      alive = false;
    };
  }, [previews, pubkey]);

  useEffect(() => {
    const found = new Map<string, ReceivedZap>();
    /** 届いた受領（同じものを 2 回扱わない） */
    const seen = new Set<string>();
    /** 受領の署名を確かめ終え、中の Zap リクエストを読むのを待っているもの */
    const toRead: NDKEvent[] = [];
    let reading: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let eose = false;
    /** 確かめを待っている受領の数（読み終わるまで「読み終えた」にしない） */
    let waiting = 0;
    const flush = () => {
      timer = null;
      if (!stopped) setRaw({ owner: pubkey, list: [...found.values()], eose: eose && waiting === 0 && toRead.length === 0 });
    };
    const later = () => {
      if (!timer) timer = setTimeout(flush, 150);
    };
    // 中の Zap リクエストの署名の確かめ（readZapReceipt）は重いので、8 ミリ秒ずつに分けて、あいだで画面に順番を返す
    // （前は届いた受領ごとにその場で確かめ、300 件届くと Zap のタブを開いたときに数秒止まっていた）
    const readSome = () => {
      reading = null;
      if (stopped) return;
      const start = Date.now();
      while (toRead.length > 0 && Date.now() - start < SLICE_MS) {
        const event = toRead.shift()!;
        const info = readZapReceipt(event);
        if (info) found.set(event.id, { ...info, id: event.id, at: event.created_at ?? 0, signer: event.pubkey });
      }
      if (toRead.length > 0) reading = setTimeout(readSome, 0);
      later();
    };
    const sub = ndk.subscribe(
      { kinds: [9735], "#p": [pubkey], limit: LIMIT },
      {
        closeOnEose: true,
        groupable: false,
        // 端末のキャッシュは読まない（読むと、たまっていた受領が一度にまとめて届く）
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        onEvent: (event: NDKEvent) => {
          // 届いたときは集めるだけ。受領の署名（sigQueue が少しずつ確かめる）を確かめてから、中を読む
          if (seen.has(event.id) || event.tagValue("p") !== pubkey) return;
          seen.add(event.id);
          waiting += 1;
          void verified(event).then((ok) => {
            waiting -= 1;
            if (stopped) return;
            if (ok) toRead.push(event);
            if (toRead.length > 0) reading ??= setTimeout(readSome, 0);
            else later();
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
      if (reading) clearTimeout(reading);
    };
  }, [pubkey]);

  const key = previews && provider && provider.owner === pubkey ? provider.key : undefined;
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
