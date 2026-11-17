// 遊び機能「去年の今日」（onThisDay・初期オン）の置き場。1 年前・2 年前…の今日に自分が書いた投稿を読む。
// - 問い合わせは 1 日 1 回（端末の日付ごと。結果が空でも、その日はもう聞かない）。結果は端末に覚えて、開き直しても聞き直さない
// - 出すのは、署名を確かめた自分の投稿（kind 1）だけ。ほかの人への返信は出さない
// - カードを閉じたら、その日はもう出さない
// - 端末に覚えるのはアカウントごと（noroshi.onThisDay.<公開鍵>）。forgetAccountData で消す
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKFilter } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { dayKey, onThisDayWindows, yearsAgoOf } from "@/lib/play/scene2Math";
import { ndk } from "@/nostr/ndk";
import { verified } from "@/nostr/sigQueue";

/** 1 つの年から読む数・覚えておく数 */
const PER_YEAR = 20;
const MAX_KEEP = 30;
const FETCH_MS = 12_000;

export type Memory = { event: NDKEvent; yearsAgo: number };

type State = { owner: string | null; day: string | null; items: Memory[]; dismissed: boolean; loading: boolean };

export const useOnThisDay = create<State>()(() => ({ owner: null, day: null, items: [], dismissed: false, loading: false }));

const key = (owner: string) => `noroshi.onThisDay.${owner}`;

type Saved = { day: string; events: unknown[]; dismissed: boolean };

function readSaved(owner: string): Saved | null {
  try {
    const raw = kv.getItem(key(owner));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Saved>;
    if (typeof v.day !== "string" || !Array.isArray(v.events)) return null;
    return { day: v.day, events: v.events.slice(0, MAX_KEEP), dismissed: v.dismissed === true };
  } catch {
    return null;
  }
}

function save(owner: string, day: string, items: Memory[], dismissed: boolean) {
  try {
    kv.setItem(key(owner), JSON.stringify({ day, events: items.map((m) => m.event.rawEvent()), dismissed }));
  } catch {
    // 覚えられなくても、出すことはできる
  }
}

/** ほかの人への返信か（自分の連投・メンションの e タグは返信としない） */
const isReplyToOther = (e: NDKEvent) => e.tags.some((t) => t[0] === "e" && t[3] !== "mention") && e.tags.some((t) => t[0] === "p" && t[1] && t[1] !== e.pubkey);

/** 自分の投稿で、どれかの年の今日のもの・署名の正しいものだけ（新しい年から、同じ年は古い順） */
async function pick(owner: string, events: NDKEvent[], nowMs: number): Promise<Memory[]> {
  const windows = onThisDayWindows(nowMs);
  const seen = new Set<string>();
  const out: Memory[] = [];
  for (const e of events) {
    if (!e.id || seen.has(e.id) || e.pubkey !== owner || e.kind !== NDKKind.Text || isReplyToOther(e)) continue;
    const yearsAgo = yearsAgoOf(e.created_at ?? 0, windows);
    if (yearsAgo === null) continue;
    seen.add(e.id);
    // 急がない確かめ（カードは開いてすぐでなくてよい）
    if (!(await verified(e, false))) continue;
    out.push({ event: e, yearsAgo });
  }
  return out.sort((a, b) => a.yearsAgo - b.yearsAgo || (a.event.created_at ?? 0) - (b.event.created_at ?? 0)).slice(0, MAX_KEEP);
}

function fetchYears(owner: string, nowMs: number): Promise<NDKEvent[]> {
  const filters: NDKFilter[] = onThisDayWindows(nowMs).map((w) => ({ kinds: [NDKKind.Text], authors: [owner], since: w.since, until: w.until, limit: PER_YEAR }));
  return new Promise((resolve) => {
    const got: NDKEvent[] = [];
    let done = false;
    // EOSE が subscribe の中で先に届くことがある（端末のキャッシュ）ので、sub はあとから入れる
    let sub: ReturnType<typeof ndk.subscribe> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sub?.stop();
      resolve(got);
    };
    const timer = setTimeout(finish, FETCH_MS);
    sub = ndk.subscribe(filters, {
      closeOnEose: true,
      groupable: false,
      // 自分の昔の投稿は、端末のキャッシュにあればそれも使う
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e) => {
        if (got.length < PER_YEAR * 6) got.push(e);
      },
      onEose: () => finish(),
    });
    if (done) sub.stop();
  });
}

let running: string | null = null;

/** 今日の分を読む（カードが出たときに呼ぶ。同じ日・同じ人なら何もしない） */
export async function loadOnThisDay(owner: string, nowMs = Date.now()): Promise<void> {
  const day = dayKey(nowMs);
  const st = useOnThisDay.getState();
  if ((st.owner === owner && st.day === day) || running === `${owner}:${day}`) return;
  running = `${owner}:${day}`;
  try {
    const saved = readSaved(owner);
    if (saved && saved.day === day) {
      const events = saved.events.map((raw) => new NDKEvent(ndk, raw as ConstructorParameters<typeof NDKEvent>[1]));
      const items = await pick(owner, events, nowMs);
      useOnThisDay.setState({ owner, day, items, dismissed: saved.dismissed, loading: false });
      return;
    }
    useOnThisDay.setState({ owner, day: null, items: [], dismissed: false, loading: true });
    const items = await pick(owner, await fetchYears(owner, nowMs), nowMs);
    // 読んでいるあいだにアカウントを替えたら、捨てる
    if (useOnThisDay.getState().owner !== owner) return;
    save(owner, day, items, false);
    useOnThisDay.setState({ owner, day, items, dismissed: false, loading: false });
  } finally {
    running = null;
  }
}

/** 今日はもう出さない */
export function dismissOnThisDay() {
  const { owner, day, items } = useOnThisDay.getState();
  if (!owner || !day) return;
  save(owner, day, items, true);
  useOnThisDay.setState({ dismissed: true });
}

export function forgetOnThisDay(owner: string) {
  kv.removeItem(key(owner));
  if (useOnThisDay.getState().owner === owner) useOnThisDay.setState({ owner: null, day: null, items: [], dismissed: false, loading: false });
}
