// Zap を分ける投稿（zap タグ、NIP-57 付録 G）：払う前に、受け取る人と割合を出す。
// 投稿を書いた人が、受け取りをほかの人に分けている（作者がまったく受け取らないこともある）ので、だれに払うかを見てから押せるように
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { useMemo } from "react";
import { View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Txt } from "@/components/Txt";
import { displayName, formatNumber } from "@/lib/format";
import { readZapSplits, type ZapSplit } from "@/nostr/wallet";
import { t } from "@/i18n";

function Row({ split, total, sats, author }: { split: ZapSplit; total: number; sats: number; author: boolean }) {
  const profile = useProfileValue(split.pubkey);
  const share = split.weight / total;
  const name = displayName(profile, split.pubkey);
  return (
    <View className="flex-row items-center gap-[8px]" accessible accessibilityLabel={`${name}${author ? t("（投稿した人）") : ""}${t("：")}${Math.round(share * 100)}%`}>
      <Avatar pubkey={split.pubkey} size={24} />
      <Txt className="flex-1 text-[13px] font-bold" numberOfLines={1}>
        {name}
        {author ? <Txt tone="sub" className="text-[11.5px]">{t("（投稿した人）")}</Txt> : null}
      </Txt>
      <Txt tone="accent" className="text-[13px] font-bold">{`${Math.round(share * 100)}%`}</Txt>
      {sats > 0 ? <Txt tone="sub" className="text-[11.5px]">{`${formatNumber(Math.floor(share * sats))} sats`}</Txt> : null}
    </View>
  );
}

/** 作者のほかの人にも分ける投稿だけ出す（作者だけの zap タグ・zap タグのない投稿では何も出さない） */
export function ZapSplitList({ note, sats }: { note: NDKEvent; sats: number }) {
  const read = useMemo((): { splits: ZapSplit[] } | { error: string } => {
    try {
      return { splits: readZapSplits(note) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [note]);
  if ("error" in read) {
    return (
      <Txt tone="hot" className="px-[16px] pt-[6px] text-[12px] leading-[18px]">
        {read.error}
      </Txt>
    );
  }
  const { splits } = read;
  if (!splits.some((s) => s.pubkey !== note.pubkey)) return null;
  const total = splits.reduce((n, s) => n + s.weight, 0);
  return (
    <View className="mx-[16px] mt-[8px] gap-[8px] rounded-[16px] bg-chip px-[12px] py-[10px]">
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {splits.length === 1
          ? t("この投稿への Zap は、投稿した人ではなく次の人が受け取ります（投稿した人が決めたもの）")
          : t("この投稿への Zap は {n} 人で分けます（投稿した人が決めた割合）", { n: splits.length })}
      </Txt>
      {splits.map((s, i) => (
        <Row key={`${s.pubkey}:${i}`} split={s} total={total} sats={sats} author={s.pubkey === note.pubkey} />
      ))}
    </View>
  );
}
