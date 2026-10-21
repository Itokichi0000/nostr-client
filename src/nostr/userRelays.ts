// 使うリレーを決める。nostter と同じく、ログインした人が自分のリレー一覧（NIP-65 kind 10002）を公開していれば
// それを使い、なければこのアプリの初期リレー（設定で編集できる）を使う
import { NDKRelayList, normalizeRelayUrl, type NDKEvent } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { ndk } from "./ndk";

export type ActiveRelays = { source: "nip65" | "app"; urls: string[] };

export const useActiveRelays = create<ActiveRelays>()(() => ({ source: "app", urls: [] }));

const norm = (u: string) => {
  try {
    return normalizeRelayUrl(u);
  } catch {
    return u;
  }
};

/** いま使うリレーを差し替える。前に使っていて今回使わないものは接続を外す */
export function applyRelays(appRelays: string[], relayList: NDKEvent | null | undefined, useNip65: boolean) {
  const list = useNip65 && relayList ? NDKRelayList.from(relayList) : null;
  const fromList = list ? [...new Set([...list.readRelayUrls, ...list.writeRelayUrls, ...list.bothRelayUrls])] : [];
  const next: ActiveRelays =
    fromList.length > 0 ? { source: "nip65", urls: fromList.map(norm) } : { source: "app", urls: appRelays.map(norm) };

  const prev = useActiveRelays.getState().urls;
  for (const url of next.urls) if (!ndk.pool.relays.has(url)) ndk.addExplicitRelay(url, undefined, true);
  for (const url of prev) if (!next.urls.includes(url)) ndk.pool.removeRelay(url);
  // 起動時の初期リレーのうち、使わなくなったもの
  if (prev.length === 0) for (const url of appRelays.map(norm)) if (!next.urls.includes(url)) ndk.pool.removeRelay(url);
  useActiveRelays.setState(next);
}
