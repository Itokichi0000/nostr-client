// 音声ルームの Nostr の側：部屋（kind 30312）・いる（kind 10312）・チャット（kind 1311）を読み書きする。
// 形は model.ts（Nests と同じ）。読むのも書くのも、ふだんのリレーと Nests のリレー（NESTS_RELAYS）。
// Nests のリレーは、音声ルームの画面を開いているあいだだけ使う（開いている購読のあいだ NDK が持ち、閉じれば NDK が外す）。
// 部屋に書かれた relays（他人が選んだもの）には、自動でつながない（10-69 章）。他人のイベントは署名を確かめてから出す（verified）
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKFilter } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { t } from "@/i18n";
import { isSafeRelayUrl } from "@/lib/relayUrl";
import { usePrefs } from "@/lib/prefs";
import { assertNoSecret } from "@/lib/secretGuard";
import { safeNaddr } from "@/lib/nip19Safe";

import { NotSignedInError, signNote } from "../actions";
import { signsWithoutAsking } from "../footprints";
import { ndk } from "../ndk";
import { publishFast } from "../publishFast";
import { onReconnect } from "../reconnect";
import { relaySetNow } from "../relayHealth";
import { relaysFor } from "../relayUse";
import { signEvent, withSignerTimeout } from "../signers";
import { verified } from "../sigQueue";
import {
  AUDIO_ROOM_KIND,
  endedTags,
  liveRooms,
  MAX_ROOM_CHAT,
  MAX_SUMMARY,
  MAX_TITLE,
  NESTS_RELAYS,
  newRoomId,
  parseAudioRoom,
  parsePresence,
  presenceByRoom,
  presenceTags,
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_WINDOW_SEC,
  ROOM_CHAT_KIND,
  ROOM_LOOKBACK_SEC,
  ROOM_PRESENCE_KIND,
  roomChatTags,
  roomTags,
  withSpeaker,
  type AudioRoom,
  type Presence,
  type PresenceState,
  type RoomDraft,
} from "./model";

const nowSec = () => Math.floor(Date.now() / 1000);

/** 音声ルームを読み書きするリレー（開発のテスト用リレーのときは、ふだんのリレーだけ） */
export function audioRoomRelays(): string[] {
  const general = relaysFor("general");
  if (usePrefs.getState().relayMode === "dev") return general;
  return [...new Set([...general, ...NESTS_RELAYS.filter((u) => isSafeRelayUrl(u))])];
}

type Loaded = { rooms: Map<string, NDKEvent>; presence: Map<string, Presence> };

/**
 * 部屋といるを聞き続ける。filters の部屋の条件と、いるの条件（coord を渡すとその部屋のいるだけ）。
 * リレーのつなぎ直し・裏から戻ったときに聞き直す（NDK は REQ を送り直さない）
 */
function useRoomFeed(roomFilter: NDKFilter | null, coord: string | null, key: string) {
  const [state, setState] = useState<{ key: string; rooms: NDKEvent[]; presence: Presence[]; loading: boolean }>({ key: "", rooms: [], presence: [], loading: true });
  const ref = useRef<Loaded>({ rooms: new Map(), presence: new Map() });
  useEffect(() => {
    if (!roomFilter) return;
    const found: Loaded = { rooms: new Map(), presence: new Map() };
    ref.current = found;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (!alive) return;
      const now = nowSec();
      for (const [pk, p] of found.presence) if (p.at < now - PRESENCE_WINDOW_SEC) found.presence.delete(pk);
      setState({ key, rooms: [...found.rooms.values()], presence: [...found.presence.values()], loading: false });
    };
    const soon = () => {
      timer ??= setTimeout(flush, 150);
    };
    let sub: ReturnType<typeof ndk.subscribe> | null = null;
    const start = () => {
      sub?.stop();
      const since = nowSec() - PRESENCE_WINDOW_SEC;
      const filters: NDKFilter[] = [roomFilter, coord ? { kinds: [ROOM_PRESENCE_KIND as NDKKind], "#a": [coord], since, limit: 200 } : { kinds: [ROOM_PRESENCE_KIND as NDKKind], since, limit: 500 }];
      sub = ndk.subscribe(filters, {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        relaySet: relaySetNow(audioRoomRelays()),
        onEvent: (e) => {
          void verified(e).then((ok) => {
            if (!ok || !alive || ref.current !== found) return;
            if (e.kind === AUDIO_ROOM_KIND) {
              const r = parseAudioRoom(e.rawEvent());
              if (!r) return;
              const prev = found.rooms.get(r.coord);
              if (prev && (prev.created_at ?? 0) >= (e.created_at ?? 0)) return;
              found.rooms.set(r.coord, e);
            } else if (e.kind === ROOM_PRESENCE_KIND) {
              const p = parsePresence(e.rawEvent(), nowSec());
              const prev = found.presence.get(e.pubkey);
              if (prev && prev.at >= (e.created_at ?? 0)) return;
              // 別の部屋へ移った・出た（a のないいる）なら、前の部屋から消す
              if (!p || (coord && p.coord !== coord)) found.presence.delete(e.pubkey);
              else found.presence.set(e.pubkey, p);
            } else return;
            soon();
          });
        },
        onEose: soon,
      });
    };
    start();
    const done = setTimeout(flush, 6000);
    // いるの期限切れを数え直す
    const tick = setInterval(flush, 60_000);
    const offReconnect = onReconnect(start);
    let wasBackground = false;
    const appSub = AppState.addEventListener("change", (s) => {
      if (s === "background") wasBackground = true;
      else if (s === "active" && wasBackground) {
        wasBackground = false;
        start();
      }
    });
    return () => {
      alive = false;
      clearTimeout(done);
      clearInterval(tick);
      if (timer) clearTimeout(timer);
      offReconnect();
      appSub.remove();
      sub?.stop();
    };
    // 条件は key で決まる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state.key === key ? state : { rooms: [], presence: [], loading: !!roomFilter };
  return current;
}

export type RoomListItem = { room: AudioRoom; event: NDKEvent; listeners: number; speakers: string[] };

/** いまライブの部屋の一覧（Nests と同じ決まり） */
export function useAudioRoomList(): { items: RoomListItem[]; loading: boolean } {
  // 開いたときから 7 日前までの部屋（開き直すまで同じ条件）
  const [since] = useState(() => nowSec() - ROOM_LOOKBACK_SEC);
  const filter = useMemo<NDKFilter>(() => ({ kinds: [AUDIO_ROOM_KIND as NDKKind], since, limit: 200 }), [since]);
  const { rooms, presence, loading } = useRoomFeed(filter, null, `list:${since}`);
  const items = useMemo(() => {
    const byCoord = new Map<string, NDKEvent>();
    const parsed: AudioRoom[] = [];
    for (const e of rooms) {
      const r = parseAudioRoom(e.rawEvent());
      if (!r) continue;
      byCoord.set(r.coord, e);
      parsed.push(r);
    }
    const by = presenceByRoom(presence);
    return liveRooms(parsed, by, nowSec()).map((room) => {
      const here = by.get(room.coord);
      const speakers = [...(here?.values() ?? [])].filter((p) => p.onstage || p.publishing).map((p) => p.pubkey);
      return { room, event: byCoord.get(room.coord)!, listeners: here?.size ?? 0, speakers };
    });
  }, [rooms, presence]);
  return { items, loading };
}

/** 1 つの部屋（naddr の座標）と、そこにいる人 */
export function useAudioRoom(target: { pubkey: string; d: string } | null): { room: AudioRoom | null; event: NDKEvent | null; presence: Map<string, Presence>; loading: boolean } {
  const coord = target ? `${AUDIO_ROOM_KIND}:${target.pubkey}:${target.d}` : null;
  const filter = useMemo<NDKFilter | null>(() => (target ? { kinds: [AUDIO_ROOM_KIND as NDKKind], authors: [target.pubkey], "#d": [target.d] } : null), [target]);
  const { rooms, presence, loading } = useRoomFeed(filter, coord, `room:${coord ?? ""}`);
  return useMemo(() => {
    const event = rooms[0] ?? null;
    const room = event ? parseAudioRoom(event.rawEvent()) : null;
    const map = new Map<string, Presence>();
    for (const p of presence) if (p.coord === coord) map.set(p.pubkey, p);
    return { room, event, presence: map, loading };
  }, [rooms, presence, loading, coord]);
}

// ─── 書く ─────────────────────────────

/** created_at：置き換え型は、前の版より新しい時刻にする（同じ秒に出し直すと、リレーは前のものを残すことがある） */
async function signAndSend(kind: number, tags: string[][], content = "", createdAt = nowSec()): Promise<NDKEvent> {
  if (!ndk.signer) throw new NotSignedInError();
  const ev = new NDKEvent(ndk, { kind, content, tags, created_at: createdAt } as never);
  await signEvent(ev);
  await publishFast(ev, { relaySet: relaySetNow(audioRoomRelays()) });
  return ev;
}

/** 部屋を作る（作った人がホスト）。naddr を返す */
export async function createAudioRoom(draft: RoomDraft, me: string): Promise<{ naddr: string; event: NDKEvent }> {
  const title = draft.title.trim();
  if (!title) throw new Error(t("部屋の名前を入れてください"));
  if ([...title].length > MAX_TITLE) throw new Error(t("部屋の名前は {n} 文字までです", { n: MAX_TITLE }));
  if ([...(draft.summary ?? "")].length > MAX_SUMMARY) throw new Error(t("説明は {n} 文字までです", { n: MAX_SUMMARY }));
  assertNoSecret(title, draft.summary);
  const random = new Uint8Array(16);
  crypto.getRandomValues(random);
  const d = newRoomId(random);
  const now = nowSec();
  const event = await signAndSend(AUDIO_ROOM_KIND, roomTags(d, { title, summary: draft.summary?.trim() }, me, now));
  if (event.pubkey !== me) throw new Error(t("署名したアカウントが違います"));
  return { naddr: safeNaddr(AUDIO_ROOM_KIND, me, d) ?? "", event };
}

/** 部屋を出し直す（話す人を変える・終える）。部屋を作った人だけ（Nests は部屋の p タグを作った人が書き直す） */
async function republish(event: NDKEvent, tags: string[][]): Promise<NDKEvent> {
  return signAndSend(AUDIO_ROOM_KIND, tags, event.content ?? "", Math.max(nowSec(), (event.created_at ?? 0) + 1));
}

/** 手を挙げた人を話す人にする・外す */
export function setRoomSpeaker(event: NDKEvent, pubkey: string, on: boolean) {
  return republish(event, withSpeaker(event.tags, pubkey, on));
}

/** 部屋を終える */
export function endAudioRoom(event: NDKEvent) {
  return republish(event, endedTags(event.tags, nowSec()));
}

/** チャットに書く（kind 1311） */
export async function sendRoomChat(coord: string, text: string): Promise<NDKEvent> {
  const body = text.trim();
  if (!body) throw new Error(t("ひとことを入れてください"));
  if ([...body].length > MAX_ROOM_CHAT) throw new Error(t("チャットは {n} 文字までです", { n: MAX_ROOM_CHAT }));
  const ev = await signNote(body, undefined, roomChatTags(coord), undefined, undefined, ROOM_CHAT_KIND);
  await publishFast(ev, { relaySet: relaySetNow(audioRoomRelays()) });
  return ev;
}

/** 最後に出したいるの時刻（続けて出すときは 1 秒ずつ進める） */
let lastPresenceAt = 0;

/** いるを出す（coord が null なら「どの部屋にもいない」） */
async function sendPresence(coord: string | null, s: PresenceState) {
  if (!ndk.signer) return;
  lastPresenceAt = Math.max(nowSec(), lastPresenceAt + 1);
  await withSignerTimeout(signAndSend(ROOM_PRESENCE_KIND, presenceTags(coord, s), "", lastPresenceAt));
}

/**
 * 部屋にいるあいだ、いるを出す：入ったとき・手を挙げた・マイクを変えたときと、2 分ごと。
 * 2 分ごとの出し直しは、確認なしで署名できるとき（アプリ内保存・Mac に保存）だけ（署名アプリ・ブラウザ拡張で 2 分ごとに確認を出さない）。
 * 出たとき（joined が false になった・画面を閉じた）は、確認なしで署名できるなら「どの部屋にもいない」を出す
 */
export function useRoomPresence(coord: string | null, joined: boolean, state: PresenceState) {
  const key = `${state.hand ? 1 : 0}${state.publishing ? 1 : 0}${state.muted ? 1 : 0}${state.onstage ? 1 : 0}`;
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });
  const fail = useCallback(() => {}, []);
  useEffect(() => {
    if (!coord || !joined) return;
    void sendPresence(coord, latest.current).catch(fail);
  }, [coord, joined, key, fail]);
  useEffect(() => {
    if (!coord || !joined) return;
    const timer = setInterval(() => {
      if (signsWithoutAsking()) void sendPresence(coord, latest.current).catch(fail);
    }, PRESENCE_HEARTBEAT_MS);
    return () => {
      clearInterval(timer);
      if (signsWithoutAsking()) void sendPresence(null, { hand: false, publishing: false, muted: true, onstage: false }).catch(fail);
    };
  }, [coord, joined, fail]);
}
