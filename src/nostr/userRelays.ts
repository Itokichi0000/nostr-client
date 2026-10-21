// 使うリレーを決める。このアプリのリレー（設定で編集できる。初期値は yabu.me・r.kojira.io などの日本語圏）はいつもつなぎ、
// ログインした人が自分のリレー一覧（NIP-65 kind 10002）を公開していれば、それも足す。
// （以前は nostter と同じく NIP-65 の一覧だけを使っていたが、一覧に日本語圏のリレーがない人は yabu.me などにつながらなかった）
import { NDKRelayList, normalizeRelayUrl, type NDKEvent } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { holdRelay, releaseRelay } from "./relayUse";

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
  const app = appRelays.map(norm);
  const next: ActiveRelays =
    fromList.length > 0 ? { source: "nip65", urls: [...new Set([...app, ...fromList.map(norm)])] } : { source: "app", urls: app };

  const prev = useActiveRelays.getState().urls;
  // DM 用リレーやフィードでも使っているリレーは、ここで外しても切れない（relayUse が数えている）
  for (const url of next.urls) holdRelay(url, "app");
  for (const url of prev) if (!next.urls.includes(url)) releaseRelay(url, "app");
  useActiveRelays.setState(next);
}
