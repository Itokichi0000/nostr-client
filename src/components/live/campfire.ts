// 焚き火部屋（遊び機能 campfireRoom）と乾杯（kanpai）の通信。どちらも公開の一時イベント（LIVE_KINDS。リレーは保存しない）。
//
// - 部屋に入っているあいだ（画面が見えているあいだ）だけ、1 分ごとに「いる」を出す。出ていく・画面を離れる・アプリが裏に回ると止める
// - 届いたものは、焚き火部屋の印と部屋の名前を確かめ、時刻がいまから 5 分より離れたものを捨て、署名を確かめてから数える。
//   数える時刻は、届いた時刻（この端末の時計。相手の時計のずれに強いように）
// - 送り先・読み先は、ふだん読むリレー（relayUse.ts の general）。一時イベントを配らないリレーでは、だれも見えない
import { NDKEvent, type NDKKind, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { CUSTOM_TAGS, LIVE_KINDS } from "@/nostr/customEvents";
import { ndk } from "@/nostr/ndk";
import { publishFast } from "@/nostr/publishFast";
import { readRelaySet, subscribeRole } from "@/nostr/relayUse";
import { verified } from "@/nostr/sigQueue";
import { signEvent } from "@/nostr/signers";
import { campfireRoomOf, campfireTags, freshEnough, notePresence, PRESENCE_EVERY, type Cheer, type Presence } from "@/lib/play/liveMath";

const nowSec = () => Math.floor(Date.now() / 1000);

/** 一時イベントを出す（失敗しても投げない。部屋の様子は次の 1 分で出しなおす） */
async function sendLive(kind: number, room: string): Promise<boolean> {
  try {
    const ev = new NDKEvent(ndk, { kind, content: "", tags: campfireTags(room, CUSTOM_TAGS.campfire, CUSTOM_TAGS.campfireRoom) });
    await signEvent(ev);
    await publishFast(ev, { relaySet: readRelaySet("general") });
    return true;
  } catch {
    return false;
  }
}

export const sendKanpai = (room: string) => sendLive(LIVE_KINDS.kanpai, room);

export type CampfireState = { presence: Presence; cheers: Cheer[]; sentAt: number | null };
const EMPTY: CampfireState = { presence: {}, cheers: [], sentAt: null };

/**
 * 部屋に入っているあいだの様子。joined が false・画面が見えていないあいだは、出さない・聞かない。
 * me：自分（自分の「いる」は、送れたら届くのを待たずに数える）
 */
export function useCampfire(room: string | null, joined: boolean, me: string | null): CampfireState {
  const [state, setState] = useState<CampfireState>({ presence: {}, cheers: [], sentAt: null });
  const [awake, setAwake] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setAwake(s !== "background"));
    return () => sub.remove();
  }, []);
  const live = !!room && joined && awake;

  // 聞く
  useEffect(() => {
    if (!live || !room) return;
    let closed = false;
    let sub: NDKSubscription | undefined;
    const onEvent = (e: NDKEvent) => {
      if (closed || (e.kind !== LIVE_KINDS.campfire && e.kind !== LIVE_KINDS.kanpai)) return;
      if (!freshEnough(e.created_at, nowSec()) || campfireRoomOf(e.tags, CUSTOM_TAGS.campfire, CUSTOM_TAGS.campfireRoom) !== room) return;
      void verified(e).then((ok) => {
        if (!ok || closed) return;
        const at = nowSec();
        if (e.kind === LIVE_KINDS.campfire) setState((s) => ({ ...s, presence: notePresence(s.presence, e.pubkey, at) }));
        else setState((s) => ({ ...s, presence: notePresence(s.presence, e.pubkey, at), cheers: [...s.cheers.filter((c) => at - c.at <= 60).slice(-40), { pubkey: e.pubkey, at }] }));
      });
    };
    try {
      sub = subscribeRole(
        { kinds: [LIVE_KINDS.campfire as number, LIVE_KINDS.kanpai as number] as NDKKind[], "#t": [CUSTOM_TAGS.campfire], since: nowSec() - 30 },
        { closeOnEose: false, skipVerification: true, dontSaveToCache: true, groupable: false },
        "general",
      );
      sub.on("event", onEvent);
    } catch {
      // 聞けなくても、自分の「いる」は出す
    }
    return () => {
      closed = true;
      sub?.stop();
    };
  }, [live, room]);

  // 出す（入ったときと、1 分ごと）
  useEffect(() => {
    if (!live || !room) return;
    let stopped = false;
    const beat = () => {
      void sendLive(LIVE_KINDS.campfire, room).then((ok) => {
        if (!ok || stopped) return;
        const at = nowSec();
        setState((s) => ({ ...s, sentAt: at, presence: me ? notePresence(s.presence, me, at) : s.presence }));
      });
    };
    beat();
    const id = setInterval(beat, PRESENCE_EVERY * 1000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [live, room, me]);

  // 出ているあいだだけ見せる（出ていったあとの古い人は、2 分たてば presentNow が外す）
  return joined ? state : EMPTY;
}
