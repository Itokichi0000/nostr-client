// イベントの予定（NIP-52）を作る・書き直す・取り消す、出欠を数える、始まる前に知らせる。
//   日付だけの予定：kind 31922（start / end は "YYYY-MM-DD"、end はその日を含まない）
//   時刻つきの予定：kind 31923（start / end は unix 秒、start_tzid / end_tzid に Asia/Tokyo、D に日の番号＝unix 秒 / 86400）
//   共通：d・title・summary・image・location・t（ハッシュタグ）・p（招いた人）、content に説明
// 時刻は日本時間で入れる（端末のタイムゾーンによらない）
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKKind } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo, useState } from "react";

import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { cancelAddressable } from "./addressDeletions";
import { coordOf } from "./addressable";
import { useAccount } from "./account";
import { DATE_EVENT, parseCalendar, RSVP_KIND, TIME_EVENT, type Rsvp } from "./calendar";
import { ndk } from "./ndk";
import { addReminder, removeReminder, reminderFor } from "./reminders";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable } from "./signers";
import { t } from "@/i18n";

const JST = 9 * 3600;
export const TOKYO = "Asia/Tokyo";
export const MAX_EVENT_TITLE = 120;
export const MAX_EVENT_TEXT = 4000;
const MAX_LOCATION = 160;

/** 日本時間の年・月・日・時・分 */
export type JstTime = { y: number; m: number; d: number; h: number; min: number };

/** 日本時間の日時を unix 秒に */
export function fromJst(t: JstTime): number {
  return Math.floor(Date.UTC(t.y, t.m - 1, t.d, t.h, t.min) / 1000) - JST;
}

/** unix 秒を日本時間の日時に */
export function toJst(unix: number): JstTime {
  const d = new Date((unix + JST) * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DD"（日本時間の日付） */
export const dayString = (t: Pick<JstTime, "y" | "m" | "d">) => `${t.y}-${pad(t.m)}-${pad(t.d)}`;

/** "YYYY-MM-DD" を日本時間の日付に */
export function parseDayString(s: string | undefined): JstTime | null {
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), h: 0, min: 0 } : null;
}

/** 日付を n 日ずらす（日本時間） */
export function addDays(t: JstTime, n: number): JstTime {
  return toJst(fromJst({ ...t, h: 12, min: 0 }) + n * 86400);
}

export type CalendarInput = {
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  /** 始まり（日付だけの予定は y・m・d だけを使う） */
  start: JstTime;
  /** 終わり（なくてもよい。日付だけの予定は、最後の日を含めて選ぶ） */
  end?: JstTime | null;
  image?: string;
  hashtags: string[];
};

/** 書き直しでも残す、こちらで作らないタグ（招いた人 p・ジオハッシュなど） */
const OWN_TAGS = new Set(["d", "title", "name", "summary", "image", "location", "start", "end", "start_tzid", "end_tzid", "D", "t", "alt"]);

/** 予定のタグを作る（作る・書き直すで同じもの） */
export function calendarTags(input: CalendarInput, d: string): { kind: NDKKind; tags: string[][] } {
  const title = input.title.trim().slice(0, MAX_EVENT_TITLE);
  if (!title) throw new Error(t("予定の名前を入れてください"));
  const tags: string[][] = [["d", d], ["title", title]];
  if (input.allDay) {
    const start = dayString(input.start);
    tags.push(["start", start]);
    // 終わりは、その日を含まない（NIP-52）。最後の日の次の日にする
    if (input.end) {
      const last = fromJst({ ...input.end, h: 0, min: 0 });
      if (last < fromJst({ ...input.start, h: 0, min: 0 })) throw new Error(t("終わりの日は、始まりの日より後にしてください"));
      if (dayString(input.end) !== start) tags.push(["end", dayString(addDays(input.end, 1))]);
    }
  } else {
    const start = fromJst(input.start);
    const end = input.end ? fromJst(input.end) : undefined;
    if (end !== undefined && end <= start) throw new Error(t("終わりの時刻は、始まりより後にしてください"));
    tags.push(["start", String(start)], ["start_tzid", TOKYO]);
    if (end !== undefined) tags.push(["end", String(end)], ["end_tzid", TOKYO]);
    // 日の番号（NIP-52 の D。日ごとに予定を探すクライアントのため。終わりの時刻は含まない・366 日まで）
    const first = Math.floor(start / 86400);
    const last = end !== undefined ? Math.max(first, Math.floor((end - 1) / 86400)) : first;
    for (let day = first; day <= Math.min(last, first + 365); day++) tags.push(["D", String(day)]);
  }
  if (input.location.trim()) tags.push(["location", input.location.trim().slice(0, MAX_LOCATION)]);
  if (input.image && isMediaUrl(input.image.trim())) tags.push(["image", input.image.trim()]);
  const summary = input.description.trim().split("\n")[0]?.slice(0, 200);
  if (summary) tags.push(["summary", summary]);
  for (const t of input.hashtags.slice(0, 10)) tags.push(["t", t]);
  tags.push(["alt", t("イベントの予定：{title}", { title })]);
  return { kind: input.allDay ? DATE_EVENT : TIME_EVENT, tags };
}

function newD(): string {
  return `noroshi-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 予定を出す。base を渡すと書き直し（同じ d・同じ種類の新しい版。招いた人などのタグは残す）。
 * 日付だけ ⇔ 時刻つきを変えると種類が変わるので、前の予定は取り消して新しく出す
 */
export async function publishCalendar(input: CalendarInput, base?: NDKEvent | null): Promise<NDKEvent> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new Error(t("署名方式でログインすると使えます"));
  if (base && base.pubkey !== me) throw new Error(t("自分の予定だけ書き直せます"));
  const d = base?.tagValue("d") ?? newD();
  const { kind, tags } = calendarTags(input, d);
  for (const t of base?.tags ?? []) if (!OWN_TAGS.has(t[0])) tags.push([...t]);
  const ev = new NDKEvent(ndk, { kind, content: input.description.trim().slice(0, MAX_EVENT_TEXT), tags, pubkey: me });
  await signAndPublishReplaceable(ev, base?.kind === kind ? (base.created_at ?? 0) + 1 : 0);
  if (base && base.kind !== kind) await cancelAddressable(base).catch(() => undefined);
  return ev;
}

/** 自分の予定を取り消す（NIP-09。リレーによっては消えないこともある） */
export const cancelCalendar = (event: NDKEvent) => cancelAddressable(event, t("この予定は取り消しました"));

// ─── 出欠 ──────────────────────────────────────────────

export type RsvpList = { accepted: string[]; tentative: string[]; declined: string[] };
const EMPTY: RsvpList = { accepted: [], tentative: [], declined: [] };

/** 1 人につきいちばん新しい返事だけを数える */
function tally(latest: Map<string, { at: number; s: Rsvp }>): RsvpList {
  const out: RsvpList = { accepted: [], tentative: [], declined: [] };
  for (const [p, { s }] of latest) out[s].push(p);
  return out;
}

function readRsvp(r: NDKEvent): Rsvp | null {
  const s = r.tagValue("status");
  return s === "accepted" || s === "declined" || s === "tentative" ? s : null;
}

/** 予定の出欠（だれが参加・未定・不参加か）。開いているあいだ聞き続ける */
export function useRsvps(event: NDKEvent | null | undefined): RsvpList {
  const coord = event ? coordOf(event) : null;
  const [st, setSt] = useState<{ coord: string | null; list: RsvpList }>({ coord: null, list: EMPTY });
  useEffect(() => {
    if (!coord) return;
    const latest = new Map<string, { at: number; s: Rsvp }>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = ndk.subscribe(
      { kinds: [RSVP_KIND], "#a": [coord], limit: 500 },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (r) =>
          void verified(r).then((ok) => {
            const s = ok ? readRsvp(r) : null;
            if (!s) return;
            const at = r.created_at ?? 0;
            if ((latest.get(r.pubkey)?.at ?? -1) >= at) return;
            latest.set(r.pubkey, { at, s });
            timer ??= setTimeout(() => {
              timer = null;
              setSt({ coord, list: tally(latest) });
            }, 150);
          }),
      },
    );
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [coord]);
  return st.coord === coord ? st.list : EMPTY;
}

/** いくつもの予定の「参加」の人数（一覧で使う。1 つの問い合わせでまとめて読む） */
export function useGoingCounts(events: NDKEvent[]): Map<string, number> {
  const coords = useMemo(() => [...new Set(events.map(coordOf))].slice(0, 200), [events]);
  const key = coords.join("|");
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!key) return;
    const latest = new Map<string, Map<string, { at: number; s: Rsvp }>>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = ndk.subscribe(
      { kinds: [RSVP_KIND], "#a": key.split("|"), limit: 2000 },
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (r) =>
          void verified(r).then((ok) => {
            const s = ok ? readRsvp(r) : null;
            const coord = r.tagValue("a");
            if (!s || !coord) return;
            const m = latest.get(coord) ?? new Map<string, { at: number; s: Rsvp }>();
            const at = r.created_at ?? 0;
            if ((m.get(r.pubkey)?.at ?? -1) >= at) return;
            m.set(r.pubkey, { at, s });
            latest.set(coord, m);
            timer ??= setTimeout(() => {
              timer = null;
              setCounts(new Map([...latest].map(([c, mm]) => [c, [...mm.values()].filter((x) => x.s === "accepted").length])));
            }, 200);
          }),
      },
    );
    return () => {
      if (timer) clearTimeout(timer);
      sub.stop();
    };
  }, [key]);
  return counts;
}

// ─── 始まる前に知らせる（「参加」にした予定） ─────────────────────

/** 知らせる時刻：時刻つきは 1 時間前、日付だけは前の日の 20 時（日本時間） */
export function reminderTime(event: NDKEvent): number | null {
  const info = parseCalendar(event);
  if (!info) return null;
  if (!info.allDay) return info.start - 3600;
  const day = parseDayString(event.tagValue("start"));
  return day ? fromJst({ ...addDays(day, -1), h: 20, min: 0 }) : info.start - 4 * 3600;
}

/** 予定の座標 → 知らせを付けた版の id（書き直しで id が変わったら付け直す。取り消した知らせを勝手に付け直さない） */
const keyOf = (owner: string) => `noroshi.eventReminders.${owner}`;

function readMap(owner: string): Record<string, string> {
  try {
    const v = JSON.parse(kv.getItem(keyOf(owner)) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeMap(owner: string, map: Record<string, string>) {
  const entries = Object.entries(map).slice(-200);
  if (entries.length) kv.setItem(keyOf(owner), JSON.stringify(Object.fromEntries(entries)));
  else kv.removeItem(keyOf(owner));
}

/** ログアウト・アカウントを消すとき：予定の知らせの覚え書きを消す */
export function forgetEventReminders(owner: string) {
  try {
    kv.removeItem(keyOf(owner));
  } catch {}
}

/**
 * 出欠に合わせて、始まる前の知らせを付ける・外す。force：いま「参加」を押した（前に取り消した知らせでも付け直す）。
 * 付けたら知らせる時刻を返す
 */
export function syncEventReminder(event: NDKEvent, status: Rsvp | null, force = false): number | null {
  const owner = useAccount.getState().pubkey;
  if (!owner || !parseCalendar(event)) return null;
  const coord = coordOf(event);
  const map = readMap(owner);
  const prev = map[coord];
  if (status !== "accepted") {
    if (prev) {
      removeReminder(prev);
      delete map[coord];
      writeMap(owner, map);
    }
    return null;
  }
  if (prev === event.id && !force) return reminderFor(event.id)?.at ?? null;
  const at = reminderTime(event);
  if (!at || at <= Math.floor(Date.now() / 1000) + 30) return null;
  if (prev && prev !== event.id) removeReminder(prev);
  const info = parseCalendar(event)!;
  addReminder(event, at, info.location ? t("📅 もうすぐ始まります：{title}（{place}）", { title: info.title, place: info.location }) : t("📅 もうすぐ始まります：{title}", { title: info.title }));
  map[coord] = event.id;
  writeMap(owner, map);
  return at;
}

