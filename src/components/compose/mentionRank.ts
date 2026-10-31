// 投稿画面の @ の候補の並び（Amethyst の rankPriorityFirst。Amethyst・細かい動き（書く））：
// 1. いま返信しているスレッドの人（返信先の作者が先頭）、2. 最近やりとりした人（@ で選んだ人・返信した相手・DM の相手）、
// 3. いままでどおり（フォローしている人を先に、名簿の全員から）。名前の当たり方は directory.ts の searchDirectory と同じ
import { useDmStore } from "@/nostr/dm/store";
import { searchDirectory, type DirectoryEntry } from "@/nostr/directory";
import { recentMentioned } from "@/lib/mentionHistory";

const HEX64 = /^[0-9a-f]{64}$/;

/** 最近 DM でやりとりした相手（新しい順に 10 人。グループの会話は除く） */
function recentDmPeers(me: string | null | undefined): string[] {
  const { owner, byPeer } = useDmStore.getState();
  if (!me || owner !== me) return [];
  return Object.entries(byPeer)
    .filter(([peer, list]) => HEX64.test(peer) && list.length > 0)
    .map(([peer, list]) => [peer, list[list.length - 1].createdAt] as const)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([peer]) => peer);
}

/** 最近やりとりした人（@ で選んだ人・返信した相手を先に、続いて DM の相手） */
export function recentPeople(me: string | null | undefined): string[] {
  return [...new Set([...recentMentioned(me), ...recentDmPeers(me)])].filter((p) => p !== me);
}

/**
 * @ の候補を、並びの段（tiers）の順に出す。段の中は、段に並べた順（スレッドなら返信先の作者が先）。
 * 最後の段は、いままでどおりフォローしている人を先にした名簿の全員から
 */
export function rankedMentions(query: string, tiers: string[][], follows: Set<string>, limit = 6): DirectoryEntry[] {
  const out: DirectoryEntry[] = [];
  const seen = new Set<string>();
  const push = (e: DirectoryEntry) => {
    if (seen.has(e.pubkey) || out.length >= limit) return;
    seen.add(e.pubkey);
    out.push(e);
  };
  for (const tier of tiers) {
    if (out.length >= limit) break;
    if (tier.length === 0) continue;
    const members = new Set(tier);
    const order = new Map(tier.map((p, i) => [p, i]));
    // 段の人は点が 10 足されて上に来るので、段の人数だけ取れば、当たった段の人は全部入る
    searchDirectory(query, members, tier.length)
      .filter((e) => members.has(e.pubkey))
      .sort((a, b) => (order.get(a.pubkey) ?? 0) - (order.get(b.pubkey) ?? 0))
      .forEach(push);
  }
  if (out.length < limit) searchDirectory(query, follows, limit).forEach(push);
  return out;
}
