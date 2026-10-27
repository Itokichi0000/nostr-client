// 人の呼び名（NIP-05）。確かめられたときだけ出し、それまでは短い npub（なりすましの呼び名を見せない）
import { shortNpub } from "@/lib/format";
import { useNip05 } from "@/nostr/nip05";
import { Txt } from "./Txt";

export function Handle({ pubkey, nip05, className = "shrink text-[11px]" }: { pubkey: string; nip05?: string; className?: string }) {
  const ok = useNip05(pubkey, nip05);
  const shown = nip05 && ok === true ? nip05.trim().replace(/^_@/, "") : shortNpub(pubkey);
  return (
    <Txt tone="sub" className={className} numberOfLines={1}>
      {shown}
    </Txt>
  );
}
