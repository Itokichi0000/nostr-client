// ライブ配信（NIP-53 kind 30311）をアプリの中で見るための道具：配信をした人・録画・チャット（kind 1311）。
// チャットは a タグで配信を指す（["a", "30311:<pubkey>:<d>", "", "root"]）。
// 他人のチャットは、名前の下に出す前に署名を確かめる（verified）。配信に書かれたリレー（他人が選んだもの）には、
// 開いただけで自動でつながない（10-69 章）。読むのも書くのも、ふだんつないでいるリレーで
import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { isMediaUrl } from "@/lib/mediaUrl";
import { signNote } from "./actions";
import { LIVE_KIND } from "./calendar";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { onReconnect } from "./reconnect";
import { subscribeRole } from "./relayUse";
import { verified } from "./sigQueue";
import { t } from "@/i18n";

/** ライブ配信のチャット（NIP-53） */
export const LIVE_CHAT_KIND = 1311;
/** 画面に持っておくチャットの数（古いものから捨てる） */
const KEEP = 300;
/** チャットの長さの上限 */
export const MAX_CHAT_LENGTH = 1000;

/** 配信の座標（a タグの値） */
export const liveCoord = (e: Pick<NDKEvent, "pubkey" | "tagValue">) => `${LIVE_KIND}:${e.pubkey}:${e.tagValue("d") ?? ""}`;

/** 配信をしている人（p タグの役目が host の人。なければ、配信のお知らせを出した人） */
export function liveHost(e: NDKEvent): string {
  const host = e.tags.find((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "") && (t[3] ?? "").toLowerCase() === "host");
  return host?.[1] ?? e.pubkey;
}

/** 終わった配信の録画（https だけ） */
export function liveRecording(e: NDKEvent): string | undefined {
  const url = e.tagValue("recording");
  return isMediaUrl(url) ? url : undefined;
}

/** HLS（.m3u8）の URL か */
export const isHlsUrl = (url: string | undefined) => !!url && /\.m3u8(\?|$)/i.test(url);

const byTime = (a: NDKEvent, b: NDKEvent) => (a.created_at ?? 0) - (b.created_at ?? 0) || (a.id < b.id ? -1 : 1);

/**
 * 配信のチャット（古い順。新しいものが下）。開いているあいだ聞き続け、リレーのつなぎ直し・裏から戻ったときに聞き直す。
 * add：自分が送ったものを、リレーから戻ってくる前に足す
 */
export function useLiveChat(coord: string | null): { messages: NDKEvent[]; loading: boolean; add: (e: NDKEvent) => void } {
  const [state, setState] = useState<{ coord: string | null; messages: NDKEvent[]; loading: boolean }>({ coord: null, messages: [], loading: true });
  const ref = useRef({ coord: null as string | null, map: new Map<string, NDKEvent>() });

  const flushNow = useCallback(() => {
    const found = ref.current;
    const list = [...found.map.values()].sort(byTime);
    if (list.length > KEEP) for (const e of list.splice(0, list.length - KEEP)) found.map.delete(e.id);
    setState({ coord: found.coord, messages: list, loading: false });
  }, []);

  useEffect(() => {
    if (!coord) return;
    const found = ref.current;
    found.coord = coord;
    found.map = new Map();
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (alive) flushNow();
    };
    let sub: ReturnType<typeof ndk.subscribe> | null = null;
    const start = () => {
      sub?.stop();
      // 書き手のない問い合わせなので、ふだん読むリレーにだけ聞く（配信の relays タグのリレーには自動でつながない。10-75 章）
      sub = subscribeRole(
        [{ kinds: [LIVE_CHAT_KIND as NDKKind], "#a": [coord], limit: 200 }],
        {
          closeOnEose: false,
          cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
          onEvent: (e) => {
            if (found.map.has(e.id) || e.kind !== LIVE_CHAT_KIND) return;
            // 書いた人の名前の下に出すので、署名を確かめてから
            void verified(e).then((ok) => {
              if (!ok || !alive || found.coord !== coord) return;
              // a タグが本当にこの配信を指しているか（リレーの絞り込みを信じきらない）
              if (!e.tags.some((t) => t[0] === "a" && t[1] === coord)) return;
              if (e.content.length > MAX_CHAT_LENGTH * 4) return;
              found.map.set(e.id, e);
              timer ??= setTimeout(flush, 120);
            });
          },
          onEose: () => {
            timer ??= setTimeout(flush, 60);
          },
        },
        "general",
      );
    };
    start();
    // 何も届かなくても、しばらくしたら「読み込み中」をやめる
    const done = setTimeout(flush, 6000);
    // リレーがつなぎ直されたら・裏から戻ったら、聞き直す（NDK は REQ を送り直さない）
    const offReconnect = onReconnect(start);
    // 聞き直すのは裏（background）から戻ったときだけ。Face ID の確認などの inactive → active では作り直さない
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
      if (timer) clearTimeout(timer);
      offReconnect();
      appSub.remove();
      sub?.stop();
    };
  }, [coord, flushNow]);

  const add = useCallback(
    (e: NDKEvent) => {
      const found = ref.current;
      if (found.coord !== coord || found.map.has(e.id)) return;
      found.map.set(e.id, e);
      flushNow();
    },
    [coord, flushNow],
  );

  const current = state.coord === coord ? state : { messages: [], loading: true };
  return { messages: current.messages, loading: current.loading, add };
}

/** チャットに書く（kind 1311。a タグで配信を指す） */
export async function sendLiveChat(live: NDKEvent, text: string): Promise<NDKEvent> {
  const body = text.trim();
  if (!body) throw new Error(t("ひとことを入れてください"));
  if ([...body].length > MAX_CHAT_LENGTH) throw new Error(t("チャットは {n} 文字までです", { n: MAX_CHAT_LENGTH }));
  const ev = await signNote(body, undefined, [["a", liveCoord(live), "", "root"]], undefined, undefined, LIVE_CHAT_KIND);
  await publishFast(ev);
  return ev;
}
