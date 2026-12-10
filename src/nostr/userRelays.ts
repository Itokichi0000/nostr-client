// 使うリレーを決める。このアプリのリレー（設定で編集できる。初期値は yabu.me・r.kojira.io などの日本語圏）はいつもつなぎ、
// ログインした人が自分のリレー一覧（NIP-65 kind 10002）を公開していれば、それも足す。
// （以前は nostter と同じく NIP-65 の一覧だけを使っていたが、一覧に日本語圏のリレーがない人は yabu.me などにつながらなかった）
import { NDKRelayList, normalizeRelayUrl, type NDKEvent } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { holdRelayOnce, releaseRelay } from "./relayUse";
import { onionAllowed } from "./tor/gate";
import { isOnionHost } from "./tor/torMath";
import { parseUrl } from "@/lib/urlParts";

export type ActiveRelays = { source: "nip65" | "app"; urls: string[] };

export const useActiveRelays = create<ActiveRelays>()(() => ({ source: "app", urls: [] }));

const norm = (u: string) => {
  try {
    return normalizeRelayUrl(u);
  } catch {
    return u;
  }
};

/**
 * ログインしたアカウントの書き込みリレー（NIP-65。署名を確かめた一覧から）。NDK が覚えた一覧は 30 分で消え、
 * 消えたあとに投稿すると、取り直すまで送り先が決まらなかった。投稿の送り先は、取り直しを待たずにこれを使う（publishTargets.ts）
 */
const ownWrite = new Map<string, string[]>();
export function knownWriteRelays(pubkey: string): string[] {
  return ownWrite.get(pubkey) ?? [];
}

/** いま使うリレーを差し替える。前に使っていて今回使わないものは接続を外す */
export function applyRelays(appRelays: string[], relayList: NDKEvent | null | undefined, useNip65: boolean) {
  if (relayList?.pubkey) ownWrite.set(relayList.pubkey, [...new Set(NDKRelayList.from(relayList).writeRelayUrls.map(norm))]);
  const list = useNip65 && relayList ? NDKRelayList.from(relayList) : null;
  const fromList = list ? [...new Set([...list.readRelayUrls, ...list.writeRelayUrls, ...list.bothRelayUrls])] : [];
  const app = appRelays.map(norm);
  const next: ActiveRelays =
    fromList.length > 0 ? { source: "nip65", urls: [...new Set([...app, ...fromList.map(norm)])] } : { source: "app", urls: app };

  // .onion のリレーは Tor をオンにしているときだけ数える・つなぐ（オフのときは一覧に残すが、使わない）
  if (!onionAllowed()) next.urls = next.urls.filter((u) => !isOnionHost(parseUrl(u)?.hostname ?? ""));
  const prev = useActiveRelays.getState().urls;
  // DM 用リレーやフィードでも使っているリレーは、ここで外しても切れない（relayUse が数えている）。
  // 一覧が届くたびに呼ばれるので、つなぐのは 1 回だけ（数を増やすと、外したときに切れなくなる）
  for (const url of next.urls) holdRelayOnce(url, "app");
  for (const url of prev) if (!next.urls.includes(url)) releaseRelay(url, "app");
  useActiveRelays.setState(next);
}
