// 検索のリレー（NIP-50 の全文検索に使うリレー）。自分の検索リレーの一覧（NIP-51 kind 10007）があればそれを使い、
// なければ初期値（config/relays.ts の SEARCH_RELAYS）。一覧は lists.ts が購読している（署名を確かめたいちばん新しいもの）。
// 設定の「検索のリレー」で直して公開すると、ほかのクライアント（Amethyst など）とそろう
import { NDKKind, normalizeRelayUrl, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";

import { SEARCH_RELAYS } from "@/config/relays";
import { isSafeRelayUrl } from "@/lib/relayUrl";

import { editList, useMyLists } from "./lists";

/** 一覧から使うリレーの数の上限（言葉ごとに聞くので、増やしすぎない） */
const MAX_SEARCH_RELAYS = 8;

/** 一覧のリレー（relay タグ。公開の場所の wss:// だけ、重ねない） */
export function searchRelaysOf(list: NDKEvent | undefined): string[] {
  const out: string[] = [];
  for (const t of list?.tags ?? []) {
    if (t[0] !== "relay" || typeof t[1] !== "string" || !isSafeRelayUrl(t[1])) continue;
    let url: string;
    try {
      url = normalizeRelayUrl(t[1]);
    } catch {
      continue;
    }
    if (!out.includes(url)) out.push(url);
    if (out.length >= MAX_SEARCH_RELAYS) break;
  }
  return out;
}

/** いま使う検索のリレー（React の外から：キーワード通知） */
export function searchRelayUrls(): string[] {
  const listed = searchRelaysOf(useMyLists.getState().lists[NDKKind.SearchRelayList]);
  return listed.length > 0 ? listed : SEARCH_RELAYS;
}

/** いま使う検索のリレー（画面から。一覧が変わったら変わる） */
export function useSearchRelayUrls(): string[] {
  const list = useMyLists((s) => s.lists[NDKKind.SearchRelayList]);
  return useMemo(() => {
    const listed = searchRelaysOf(list);
    return listed.length > 0 ? listed : SEARCH_RELAYS;
  }, [list]);
}

/** 自分の検索のリレーの一覧（kind 10007）を公開する（ほかのタグ・非公開の項目は残し、relay タグだけを入れ替える） */
export async function publishSearchRelays(urls: string[]): Promise<void> {
  const clean = [...new Set(urls.map((u) => normalizeRelayUrl(u.trim())))];
  await editList(NDKKind.SearchRelayList, (tags) => [...tags.filter((t) => t[0] !== "relay"), ...clean.map((u) => ["relay", u])]);
}
