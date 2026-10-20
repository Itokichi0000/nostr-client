// ログイン中に裏で動かすもの：通知の購読、DM の受信、プッシュ通知の登録、通知タップの受け取り
import { NDKKind, NDKRelayList } from "@nostr-dev-kit/ndk";
import { useNDKSessionEvent } from "@nostr-dev-kit/react";
import { useEffect, useMemo } from "react";

import { DEV_RELAY_URL } from "@/config/relays";
import { usePrefs } from "@/lib/prefs";
import { useAccount, useCanSign } from "./account";
import { startAlerts, stopAlerts } from "./alerts";
import { startDmSync, stopDmSync } from "./dm/store";
import { startLists, stopLists } from "./lists";
import { listenForTaps, registerPush } from "./push";
import { applyRelays } from "./userRelays";

export function Services() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const relayList = useNDKSessionEvent(NDKKind.RelayList);
  const dmRelayList = useNDKSessionEvent(NDKKind.DirectMessageReceiveRelayList);
  const relayMode = usePrefs((s) => s.relayMode);
  const appRelays = usePrefs((s) => s.relays);
  const notify = usePrefs((s) => s.notify);
  const useNip65 = usePrefs((s) => s.useNip65Relays);

  // 自分のリレー一覧（NIP-65）があればそれを、なければアプリの初期リレーを使う（nostter と同じ）。
  // 開発モードはテスト用リレーだけなので触らない
  useEffect(() => {
    if (relayMode === "dev") return;
    applyRelays(appRelays, me ? relayList : null, useNip65);
  }, [relayMode, appRelays, relayList, useNip65, me]);

  useEffect(() => {
    if (!me) return;
    startAlerts(me);
    return () => stopAlerts();
  }, [me]);

  // ピン留め・ブックマーク・絵文字のリスト
  useEffect(() => {
    if (!me) return;
    startLists(me);
    return () => stopLists();
  }, [me]);

  useEffect(() => {
    if (!me || !canSign) return;
    startDmSync(me);
    return () => stopDmSync();
  }, [me, canSign]);

  useEffect(() => listenForTaps(), []);

  // 通知サーバーが見張るリレー：自分の読み込みリレー（NIP-65）＋ DM 用リレー（kind 10050）
  const watchRelays = useMemo(() => {
    if (relayMode === "dev") return [DEV_RELAY_URL];
    const set = new Set<string>(appRelays);
    if (relayList) NDKRelayList.from(relayList).readRelayUrls.forEach((u) => set.add(u));
    dmRelayList?.tags.filter((t) => t[0] === "relay" && t[1]).forEach((t) => set.add(t[1]));
    return [...set];
  }, [relayMode, appRelays, relayList, dmRelayList]);

  useEffect(() => {
    if (!me) return;
    registerPush(me, watchRelays).catch(() => {});
  }, [me, watchRelays, notify]);

  return null;
}
