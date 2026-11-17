// Zap コメントの吹き出し（遊び機能 zapBubbles。初期オン）：スレッドの主役の投稿の下に、届いた Zap のひとことを額と一緒に並べる。
// - 読むのはこの投稿への Zap の受領（kind 9735 の #e）だけ。受領の署名（genuineGate）と、中の Zap リクエストの署名・宛先・額
//   （zapReceipt.ts の readZapReceipt）を確かめたものだけ。受領を書いたのが投稿した人の Lightning アドレスのサーバーかも確かめる
//   （zapProvider.ts。開発のリレーでは確かめない。alerts.ts と同じ）
// - 同じ Zap リクエストは 1 回だけ。ひとことのないもの・ミュートした人のものは出さない。新しい順に MAX_BUBBLES まで
// - 名前を出さない Zap（anon）は、送った人の名前・アイコンを出さない
// - スレッドの主役の 1 つだけに置く（一覧の行には置かない）。ずっと動くものは置かない（開いたあとに届いた吹き出しだけ、ぽんっと出す）
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { t } from "@/i18n";
import { displayName, formatNumber } from "@/lib/format";
import { usePlay } from "@/lib/play/flags";
import { usePrefs } from "@/lib/prefs";
import { genuineGate } from "@/nostr/genuineCopies";
import { useMutedPubkeys } from "@/nostr/mute";
import { subscribeRole } from "@/nostr/relayUse";
import { readZapReceipt } from "@/nostr/zapReceipt";
import { isOwnZapProvider } from "@/nostr/zapProvider";
import { Avatar } from "../Avatar";
import { Enter } from "../Enter";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";

/** 並べる吹き出しの数 */
export const MAX_BUBBLES = 5;
/** ひとことの長さ（これより長いものは切る） */
const MAX_COMMENT = 140;

type Bubble = { requestId: string; sender: string; anon: boolean; sats: number; comment: string; at: number; fresh: boolean };

export function ZapBubbles({ event }: { event: NDKEvent }) {
  const on = usePlay("zapBubbles");
  if (!on || event.kind !== NDKKind.Text) return null;
  return <ZapBubbleList key={event.id} event={event} />;
}

function ZapBubbleList({ event }: { event: NDKEvent }) {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const muted = useMutedPubkeys();

  useEffect(() => {
    const id = event.id;
    const author = event.pubkey;
    const seen = new Set<string>();
    const found: Bubble[] = [];
    let stopped = false;
    let eose = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (!stopped) setBubbles([...found].sort((a, b) => b.at - a.at).slice(0, MAX_BUBBLES));
    };
    const accept = async (receipt: NDKEvent) => {
      const zap = readZapReceipt(receipt);
      if (!zap || zap.eventId !== id || seen.has(zap.requestId)) return;
      const comment = (zap.comment ?? "").trim();
      if (!comment) return;
      seen.add(zap.requestId);
      // 受領を書いたのが、投稿した人の Zap のサーバーか（偽の受領で、大きな額・ほかの人の名前を出させない）
      if (usePrefs.getState().relayMode !== "dev" && !(await isOwnZapProvider(author, receipt.pubkey))) return;
      if (stopped) return;
      found.push({
        requestId: zap.requestId,
        sender: zap.sender,
        anon: zap.anon,
        sats: zap.sats,
        comment: Array.from(comment).slice(0, MAX_COMMENT).join(""),
        at: receipt.created_at ?? 0,
        fresh: eose,
      });
      if (!timer) timer = setTimeout(flush, 120);
    };
    const gate = genuineGate((e) => void accept(e));
    // 書き手のない問い合わせなので、ふだん読むリレーにだけ聞く（反応した人の一覧と同じ）
    const sub = subscribeRole(
      { kinds: [NDKKind.Zap], "#e": [id], limit: 200 },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: gate.event,
        onEventDup: (e, relay) => gate.dup(e, relay),
        onEose: () => {
          eose = true;
        },
      },
      "general",
    );
    return () => {
      stopped = true;
      sub.stop();
      if (timer) clearTimeout(timer);
    };
  }, [event.id, event.pubkey]);

  const shown = bubbles.filter((b) => b.anon || !muted.has(b.sender));
  if (shown.length === 0) return null;
  return (
    <View className="gap-[8px]" accessibilityLabel={t("Zap のひとこと")}>
      {shown.map((b) =>
        b.fresh ? (
          <Enter key={b.requestId} playKey={b.requestId} kind="pop">
            <ZapBubbleRow bubble={b} />
          </Enter>
        ) : (
          <ZapBubbleRow key={b.requestId} bubble={b} />
        ),
      )}
    </View>
  );
}

function ZapBubbleRow({ bubble: b }: { bubble: Bubble }) {
  const profile = useProfileValue(b.anon ? undefined : b.sender);
  const name = b.anon ? t("名前を出さない人") : displayName(profile, b.sender);
  return (
    <View
      testID="zap-bubble"
      className="flex-row items-start gap-[8px]"
      accessible
      accessibilityLabel={t("{name} から ⚡ {sats} sats：{comment}", { name, sats: formatNumber(b.sats), comment: b.comment })}
    >
      {b.anon ? (
        <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-chip">
          <Icon name="zap" size={14} tone="sub" />
        </View>
      ) : (
        <Avatar pubkey={b.sender} size={28} />
      )}
      {/* 吹き出し：左上だけ尖らせる（だれかが話しかけている形） */}
      <View className="shrink rounded-[16px] rounded-tl-[4px] border border-line bg-chip px-[12px] py-[7px]" style={{ maxWidth: "88%" }}>
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[12px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          <View className="flex-row items-center gap-[2px] rounded-full bg-soft px-[6px] py-[1px]">
            <Icon name="zap-filled" size={11} tone="accent" />
            <Txt tone="accent" className="text-[11px] font-bold">
              {formatNumber(b.sats)}
            </Txt>
          </View>
        </View>
        <Txt className="text-[13.5px] leading-[19px]" numberOfLines={4}>
          {b.comment}
        </Txt>
      </View>
    </View>
  );
}
