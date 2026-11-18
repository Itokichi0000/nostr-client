// 予約送信（投稿・DM・タイムカプセル）。Nostr には「あとで送る」仕組みがないので、
// 予約したときに署名まで済ませて（DM は封筒まで作って）この端末に置いておき、時刻が来たら、開いている Noroshi が送り出す。
//   - Mac アプリ：予約があるあいだは、ウインドウを閉じても裏で動き続ける（desktop/main.js）
//   - iPhone・ブラウザ：開いているあいだだけ送る。閉じていたら、次に開いたときに送る
// 署名済みのものしか置かないので、送るときに署名アプリ・Touch ID を待たない（秘密鍵も置かない）
import { NDKEvent, type NostrEvent } from "@nostr-dev-kit/ndk";
import { AppState, Platform } from "react-native";
import { create } from "zustand";

import { desktop } from "@/lib/desktop";
import { kv } from "@/lib/kv";
import { prepareScheduledDm, sendPreparedDm, type DmExtra, type PreparedDm } from "./dm/store";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { recordPost } from "@/lib/localStats";
import { signEvent } from "./signers";
import { t } from "@/i18n";

export type ScheduledItem = {
  id: string;
  owner: string;
  /** 送る時刻（unix 秒） */
  at: number;
  /** 一覧に出す、ひとこと */
  preview: string;
  status: "waiting" | "sending" | "failed";
  error?: string;
  attempts: number;
  /** 最後に送ってみた時刻（ミリ秒） */
  triedAt?: number;
} & (
  | { kind: "note"; events: NostrEvent[] }
  /** DM の封筒と、送れたら会話に出すメッセージ。会話の鍵は prepared.message.peer */
  | { kind: "dm"; prepared: PreparedDm; capsule?: boolean; tags?: string[][] }
);

// 予約は端末の中だけに置く（DM の予約は、送れたら会話に出す本文も持つ。ログアウトで消す）
const KEY = "noroshi.schedule.v1";

function load(): ScheduledItem[] {
  try {
    const v = JSON.parse(kv.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as ScheduledItem[]).map((i) => (i.status === "sending" ? { ...i, status: "waiting" as const } : i)) : [];
  } catch {
    return [];
  }
}

export const useSchedule = create<{ items: ScheduledItem[] }>()(() => ({ items: load() }));

function save(items: ScheduledItem[]) {
  useSchedule.setState({ items });
  kv.setItem(KEY, JSON.stringify(items));
  desktop()?.setScheduled?.(items.filter((i) => i.status !== "failed").length);
}

function patch(id: string, p: Partial<ScheduledItem>) {
  save(useSchedule.getState().items.map((i) => (i.id === id ? ({ ...i, ...p } as ScheduledItem) : i)));
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** 予約できる、いちばん先の時刻（5 年） */
export const MAX_AHEAD_SEC = 5 * 365 * 24 * 60 * 60;

function check(at: number) {
  const now = Math.floor(Date.now() / 1000);
  if (at <= now + 30) throw new Error(t("予約の時刻は、いまより後にしてください"));
  if (at > now + MAX_AHEAD_SEC) throw new Error(t("予約できるのは 5 年先までです"));
}

/** 署名済みの投稿（連投なら順に）を予約する */
export function scheduleNotes(owner: string, events: NDKEvent[], at: number, preview: string): ScheduledItem {
  check(at);
  const item: ScheduledItem = {
    id: newId(),
    owner,
    at,
    preview: preview.slice(0, 120),
    status: "waiting",
    attempts: 0,
    kind: "note",
    events: events.map((e) => e.rawEvent()),
  };
  save([...useSchedule.getState().items, item]);
  return item;
}

/** DM を予約する（いま封筒を作っておく）。capsule は「この日に届く DM」（タイムカプセル）として一覧に出す */
export async function scheduleDm(
  owner: string,
  conv: string,
  text: string,
  at: number,
  extraTags: string[][] = [],
  extra: DmExtra = {},
  capsule = false,
): Promise<ScheduledItem> {
  check(at);
  const prepared = await prepareScheduledDm(owner, conv, text, at, extraTags, extra);
  const item: ScheduledItem = {
    id: newId(),
    owner,
    at,
    preview: (extra.file ? t("画像") : text).slice(0, 120),
    status: "waiting",
    attempts: 0,
    kind: "dm",
    prepared,
    capsule,
    tags: extraTags,
  };
  save([...useSchedule.getState().items, item]);
  return item;
}

/**
 * 予約の時刻を変える（署名し直す・封筒を作り直す）。予約したアカウントでログインしているときだけ。
 * 連投は返信でつながっていて、1 つ目を署名し直すと 2 つ目のつながりが切れるので、取り消して作り直してもらう
 */
export async function rescheduleItem(id: string, at: number) {
  check(at);
  const item = useSchedule.getState().items.find((i) => i.id === id);
  if (!item) return;
  if (!ndk.signer || ndk.signer.pubkey !== item.owner) throw new Error(t("予約したアカウントに切り替えてから変えてください"));
  if (item.kind === "note") {
    if (item.events.length > 1) throw new Error(t("連投の時刻は変えられません。取り消して、もう一度予約してください"));
    const raw = item.events[0];
    const next = new NDKEvent(ndk, { kind: raw.kind, content: raw.content, tags: raw.tags, created_at: at });
    await signEvent(next);
    patch(id, { at, events: [next.rawEvent()], status: "waiting", attempts: 0, error: undefined } as Partial<ScheduledItem>);
    return;
  }
  const m = item.prepared.message;
  const prepared = await prepareScheduledDm(item.owner, m.peer, m.file ? "" : m.content, at, item.tags ?? [], { replyTo: m.replyTo, file: m.file });
  patch(id, { at, prepared, status: "waiting", attempts: 0, error: undefined } as Partial<ScheduledItem>);
}

export function cancelScheduled(id: string) {
  save(useSchedule.getState().items.filter((i) => i.id !== id));
}

/** ログアウトしたアカウントの予約を消す（DM の本文も持っているので残さない） */
export function forgetScheduled(owner: string) {
  save(useSchedule.getState().items.filter((i) => i.owner !== owner));
}

/** 届かなかったときの、次に送ってみるまでの間（1 分・2 分・4 分…最大 15 分）と、あきらめるまでの回数 */
const RETRY_BASE_MS = 60_000;
const MAX_ATTEMPTS = 8;

async function sendItem(item: ScheduledItem) {
  patch(item.id, { status: "sending", triedAt: Date.now(), attempts: item.attempts + 1 });
  try {
    if (item.kind === "note") {
      // 連投は順に。送れたものから外していく（途中で止まっても、送ったものを二重に送らない）
      let rest = item.events;
      while (rest.length > 0) {
        const sent = rest[0];
        const { settled } = await publishFast(new NDKEvent(ndk, sent));
        void settled;
        // 端末内の統計（lib/localStats.ts）：予約して上げた投稿も、上げた日の投稿として数える
        if (sent.kind === 1 && sent.pubkey && sent.id) recordPost(sent.pubkey, sent.id);
        rest = rest.slice(1);
        if (rest.length > 0) patch(item.id, { events: rest } as Partial<ScheduledItem>);
      }
    } else {
      await sendPreparedDm(item.owner, item.prepared);
    }
    save(useSchedule.getState().items.filter((i) => i.id !== item.id));
  } catch (e) {
    const attempts = item.attempts + 1;
    patch(item.id, {
      status: attempts >= MAX_ATTEMPTS ? "failed" : "waiting",
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

let running = false;

/** 時刻の来た予約を送る（前に届かなかったものは、間をあけて送り直す） */
export async function runDue() {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    const due = useSchedule
      .getState()
      .items.filter(
        (i) =>
          i.status === "waiting" &&
          i.at * 1000 <= now &&
          (i.attempts === 0 || now - (i.triedAt ?? 0) >= Math.min(RETRY_BASE_MS * 2 ** (i.attempts - 1), 15 * 60_000)),
      )
      .sort((a, b) => a.at - b.at);
    for (const item of due) await sendItem(item);
  } finally {
    running = false;
  }
}

/** 一覧から「いま送る」（届かなかったものも、もう一度試す） */
export async function sendScheduledNow(id: string) {
  const item = useSchedule.getState().items.find((i) => i.id === id);
  if (!item || item.status === "sending") return;
  await sendItem({ ...item, attempts: item.status === "failed" ? 0 : item.attempts });
}

const TICK_MS = 20_000;
let started = false;

/** アプリを起動したら 1 回だけ呼ぶ */
export function startScheduler() {
  if (started) return;
  started = true;
  desktop()?.setScheduled?.(useSchedule.getState().items.filter((i) => i.status !== "failed").length);
  // 起動したばかりはリレーにまだつながっていないので、少し待ってから
  setTimeout(() => void runDue(), 4000);
  setInterval(() => void runDue(), TICK_MS);
  AppState.addEventListener("change", (state) => {
    if (state === "active") void runDue();
  });
  if (Platform.OS === "web" && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void runDue();
    });
    window.addEventListener("online", () => void runDue());
  }
}
