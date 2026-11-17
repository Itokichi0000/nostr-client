// イベントの予定（NIP-52）。日付で決まるもの（kind 31922、start は YYYY-MM-DD）と時刻で決まるもの（kind 31923、start は unix 秒）。
// 参加の返事（RSVP）は kind 31925（a に予定の座標、status に accepted / declined / tentative、p に作った人）
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useState } from "react";

import { coordOf } from "./addressable";
import { ndk } from "./ndk";
import { verified } from "./sigQueue";
import { publishFast } from "./publishFast";
import { signEvent } from "./signers";
import { t } from "@/i18n";

export const DATE_EVENT = 31922 as NDKKind;
export const TIME_EVENT = 31923 as NDKKind;
export const RSVP_KIND = 31925 as NDKKind;
export const LIVE_KIND = 30311 as NDKKind;

export type Rsvp = "accepted" | "tentative" | "declined";

export type CalendarInfo = { title: string; start: number; end?: number; allDay: boolean; location?: string; image?: string; summary?: string };

/** "YYYY-MM-DD" を、その日の 0 時（端末の時刻）の unix 秒にする */
function dayStart(s: string | undefined): number | undefined {
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return undefined;
  return Math.floor(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() / 1000);
}

export function parseCalendar(e: NDKEvent): CalendarInfo | null {
  const allDay = e.kind === DATE_EVENT;
  if (!allDay && e.kind !== TIME_EVENT) return null;
  const start = allDay ? dayStart(e.tagValue("start")) : Number(e.tagValue("start"));
  if (!start || !Number.isFinite(start)) return null;
  const endRaw = allDay ? dayStart(e.tagValue("end")) : Number(e.tagValue("end"));
  const image = e.tagValue("image");
  return {
    title: (e.tagValue("title") || e.tagValue("name") || t("イベント")).slice(0, 120),
    start,
    end: endRaw && Number.isFinite(endRaw) ? endRaw : undefined,
    allDay,
    location: e.tagValue("location")?.slice(0, 160),
    image: image && /^https:\/\//.test(image) ? image : undefined,
    summary: (e.tagValue("summary") || e.content || "").slice(0, 400),
  };
}

/** 自分の返事（いちばん新しいもの） */
export function useMyRsvp(event: NDKEvent | null | undefined, me: string | null): Rsvp | null {
  const [status, setStatus] = useState<{ at: number; s: Rsvp } | null>(null);
  const coord = event ? coordOf(event) : null;
  useEffect(() => {
    if (!coord || !me) return;
    const sub = ndk.subscribe(
      { kinds: [RSVP_KIND], authors: [me], "#a": [coord] },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        // 自分の返事として出すので、自分が書いたものだと確かめてから
        onEvent: (r) =>
          void verified(r).then((ok) => {
            if (!ok || r.pubkey !== me) return;
            const s = r.tagValue("status") as Rsvp | undefined;
            if (s !== "accepted" && s !== "declined" && s !== "tentative") return;
            const at = r.created_at ?? 0;
            setStatus((cur) => (cur && cur.at >= at ? cur : { at, s }));
          }),
      },
    );
    return () => sub.stop();
  }, [coord, me]);
  return status?.s ?? null;
}

/** 参加の返事を出す（前の返事は同じ d で置き換わる） */
export async function sendRsvp(event: NDKEvent, status: Rsvp): Promise<void> {
  if (!ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const coord = coordOf(event);
  const r = new NDKEvent(ndk, {
    kind: RSVP_KIND,
    content: "",
    tags: [
      ["a", coord],
      // 同じ予定への返事は 1 つにする（d を予定ごとに決める）
      ["d", `rsvp-${coord.split(":").slice(1).join(":")}`.slice(0, 200)],
      ["status", status],
      ["p", event.pubkey],
    ],
  });
  await signEvent(r);
  await publishFast(r);
}

export type LiveInfo = { title: string; summary?: string; image?: string; status: "live" | "planned" | "ended"; streaming?: string; starts?: number; participants: string[]; viewers?: number };

export function parseLive(e: NDKEvent): LiveInfo | null {
  if (e.kind !== LIVE_KIND) return null;
  const raw = e.tagValue("status");
  const starts = Number(e.tagValue("starts"));
  const image = e.tagValue("image");
  const streaming = e.tagValue("streaming");
  // NIP-53：1 時間以上更新のない「ライブ中」は終わったものとみなす
  const nowSec = Date.now() / 1000;
  const stale = (e.created_at ?? 0) < nowSec - 3600;
  // 「予定」のまま始まる時刻を 1 日以上過ぎ、そのあいだ更新もないものは、終わったもの（ライブの一覧に、昔の予定がずっと残っていた）
  const lapsed = raw === "planned" && Number.isFinite(starts) && starts > 0 && starts < nowSec - 86400 && (e.created_at ?? 0) < nowSec - 86400;
  const status = raw === "live" && !stale ? "live" : raw === "planned" && !lapsed ? "planned" : "ended";
  const viewers = Number(e.tagValue("current_participants"));
  return {
    title: (e.tagValue("title") || t("ライブ配信")).slice(0, 120),
    summary: e.tagValue("summary")?.slice(0, 300),
    image: image && /^https:\/\//.test(image) ? image : undefined,
    status,
    streaming: streaming && /^https:\/\//.test(streaming) ? streaming : undefined,
    starts: Number.isFinite(starts) && starts > 0 ? starts : undefined,
    participants: [...new Set(e.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]))],
    viewers: Number.isFinite(viewers) ? viewers : undefined,
  };
}
