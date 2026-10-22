// のろし便（予約投稿）。書いたときに「予約した時刻」で署名しておき、その時刻が来たら送る。
// 署名済みなので、その時刻に署名アプリ（Clave など）や Face ID がなくても上げられる。
// 送るのはアプリを開いているあいだ（時刻を過ぎていたら、次に開いたとき）。閉じているときは、時刻に端末の通知で知らせる
import { NDKEvent, type NostrEvent } from "@nostr-dev-kit/ndk";
import { AppState } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { toast } from "@/components/overlay/Toast";
import { feedback } from "@/lib/feedback";
import { kv } from "@/lib/kv";
import { cancelLocal, scheduleLocal } from "@/lib/localNotify";
import { snippet } from "@/lib/format";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { signEvent } from "./signers";

export type ScheduledPost = {
  /** 1 つ目の投稿の id */
  id: string;
  /** 署名した人 */
  pubkey: string;
  /** 上げる時刻（秒） */
  at: number;
  /** 署名済みのイベント（連投なら順に）。送るのはこれだけ */
  events: NostrEvent[];
  status: "waiting" | "sending" | "sent" | "failed";
  error?: string;
  /** 時刻に出す端末の通知 */
  notificationId?: string;
  sentAt?: number;
};

/** 上げたものは、この日数だけ一覧に残す */
const KEEP_SENT_DAYS = 3;

type Store = { posts: ScheduledPost[] };

export const useScheduled = create<Store>()(
  persist(() => ({ posts: [] as ScheduledPost[] }), {
    name: "sats-os-nostr.scheduled",
    storage: createJSONStorage(() => kv),
    version: 1,
  }),
);

const patch = (id: string, p: Partial<ScheduledPost>) =>
  useScheduled.setState((s) => ({ posts: s.posts.map((x) => (x.id === id ? { ...x, ...p } : x)) }));

/** 予約する（署名済みのイベントを渡す）。時刻に端末の通知も予約する */
export async function schedulePost(events: NDKEvent[]): Promise<ScheduledPost> {
  const first = events[0];
  if (!first?.sig) throw new Error("署名してから予約してください");
  const at = first.created_at ?? Math.floor(Date.now() / 1000);
  const post: ScheduledPost = { id: first.id, pubkey: first.pubkey, at, events: events.map((e) => e.rawEvent()), status: "waiting" };
  useScheduled.setState((s) => ({ posts: [...s.posts.filter((p) => p.id !== post.id), post].sort((a, b) => a.at - b.at) }));
  const notificationId = await scheduleLocal(at, "のろし便の時間です", `アプリを開くと上げます：${snippet(first.content, 40)}`, "/scheduled");
  if (notificationId) patch(post.id, { notificationId });
  return post;
}

/** 予約を取り消す（まだ送っていないので、リレーには何も残らない） */
export async function cancelScheduled(id: string) {
  const post = useScheduled.getState().posts.find((p) => p.id === id);
  useScheduled.setState((s) => ({ posts: s.posts.filter((p) => p.id !== id) }));
  await cancelLocal(post?.notificationId);
}

/** 先の時刻で署名したものは、多くのリレーが受け取らない（15 分より先など）。早めに上げるときは今の時刻で署名し直す */
const FUTURE_OK = 60;

async function resignNow(post: ScheduledPost): Promise<NostrEvent[]> {
  if (!ndk.signer || ndk.signer.pubkey !== post.pubkey) throw new Error("予約したアカウントに切り替えてから、もう一度押してください");
  const renamed = new Map<string, string>();
  const out: NostrEvent[] = [];
  let at = Math.floor(Date.now() / 1000);
  for (const raw of post.events) {
    // 連投は前の投稿への返信なので、署名し直した前の投稿の id につなぎ直す
    const tags = raw.tags.map((t) => (t[0] === "e" && renamed.has(t[1]) ? [t[0], renamed.get(t[1])!, ...t.slice(2)] : [...t]));
    const e = new NDKEvent(ndk, { kind: raw.kind, content: raw.content, tags, created_at: at++ });
    await signEvent(e);
    renamed.set(raw.id!, e.id);
    out.push(e.rawEvent());
  }
  return out;
}

/** ログアウトしたアカウントの予約を取り消す（ログアウトしたのに、あとから上がらないように） */
export function forgetScheduled(pubkey: string) {
  for (const p of useScheduled.getState().posts) if (p.pubkey === pubkey) void cancelLocal(p.notificationId);
  useScheduled.setState((s) => ({ posts: s.posts.filter((p) => p.pubkey !== pubkey) }));
}

/** 今すぐ（または時刻が来たので）送る */
export async function sendScheduled(id: string): Promise<void> {
  const post = useScheduled.getState().posts.find((p) => p.id === id);
  if (!post || post.status === "sending" || post.status === "sent") return;
  patch(id, { status: "sending", error: undefined });
  try {
    let events = post.events;
    if (post.at > Math.floor(Date.now() / 1000) + FUTURE_OK) {
      events = await resignNow(post);
      patch(id, { events, at: events[0].created_at });
    }
    for (const raw of events) await publishFast(new NDKEvent(ndk, raw));
    patch(id, { status: "sent", sentAt: Math.floor(Date.now() / 1000) });
    await cancelLocal(post.notificationId);
  } catch (e) {
    patch(id, { status: "failed", error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

let started = false;
let timer: ReturnType<typeof setInterval> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;

/** 時刻の来た予約を送る。うまくいかなかったものは、次に見に来たときにもう一度 */
async function tick() {
  const now = Math.floor(Date.now() / 1000);
  const keepFrom = now - KEEP_SENT_DAYS * 86400;
  // 上げてから日がたったものは片づける
  useScheduled.setState((s) => ({ posts: s.posts.filter((p) => p.status !== "sent" || (p.sentAt ?? 0) > keepFrom) }));
  const due = useScheduled.getState().posts.filter((p) => (p.status === "waiting" || p.status === "failed") && p.at <= now);
  if (due.length === 0) return;
  // 開いた直後はまだリレーにつながっていない。失敗にせず、少ししてから見直す
  if (ndk.pool.connectedRelays().length === 0) {
    if (!retry) retry = setTimeout(() => ((retry = null), void tick()), 3000);
    return;
  }
  for (const p of due) {
    try {
      await sendScheduled(p.id);
      feedback.sent();
      toast(`のろし便を上げました：${snippet(p.events[0]?.content ?? "", 24)}`);
    } catch {
      // 失敗は一覧に出す（次の見回りでもう一度）
    }
  }
}

/** アプリが前にあるあいだ、20 秒ごとに見回る。前に戻ったときもすぐ見る */
export function startScheduler(): () => void {
  if (started) return () => {};
  started = true;
  void tick();
  timer = setInterval(() => void tick(), 20_000);
  const sub = AppState.addEventListener("change", (s) => {
    if (s === "active") void tick();
  });
  return () => {
    started = false;
    if (timer) clearInterval(timer);
    timer = null;
    sub.remove();
  };
}
