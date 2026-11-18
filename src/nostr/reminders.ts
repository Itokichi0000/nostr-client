// あとで知らせる（Slack の「リマインダー」・X のブックマークに時刻を付けたもの）。
// 投稿を選んだ時刻に「通知」に出す。この端末の中だけに置き、リレーには出さない（アプリを開いているあいだに知らせる）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo } from "react";
import { create } from "zustand";

import { feedback } from "@/lib/feedback";
import { kv } from "@/lib/kv";
import { snippet } from "@/lib/format";
import { cancelLocalNotice, scheduleLocalNotice } from "@/lib/localNotify";
import { isPlayOn } from "@/lib/play/flags";
import { t } from "@/i18n";
import { useAccount } from "./account";
import { useAlertsStore, type AlertItem } from "./alerts";

export type Reminder = {
  /** 投稿の id */
  id: string;
  author: string;
  /** 知らせる時刻（UNIX 秒） */
  at: number;
  /** 投稿の冒頭（一覧に出す） */
  text: string;
  fired?: boolean;
};

const keyOf = (owner: string) => `noroshi.reminders.${owner}`;
/** 待たせておける数 */
export const MAX_REMINDERS = 100;
/** 知らせたものを「通知」に残しておく日数 */
const KEEP_FIRED = 7 * 86400;
const HEX64 = /^[0-9a-f]{64}$/;

export const useReminders = create<{ owner: string | null; items: Reminder[] }>()(() => ({ owner: null, items: [] }));

function load(owner: string): Reminder[] {
  try {
    const v = JSON.parse(kv.getItem(keyOf(owner)) ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter(
        (r): r is Reminder =>
          !!r && typeof r === "object" && HEX64.test(r.id) && HEX64.test(r.author) && typeof r.at === "number" && Number.isFinite(r.at) && typeof r.text === "string",
      )
      .map((r) => ({ id: r.id, author: r.author, at: r.at, text: r.text.slice(0, 200), fired: r.fired === true }))
      .slice(-MAX_REMINDERS);
  } catch {
    return [];
  }
}

/** いま使っているアカウントのリマインダー（アカウントが替わったら読み直す） */
function ensure(): string | null {
  const owner = useAccount.getState().pubkey ?? null;
  if (useReminders.getState().owner !== owner) useReminders.setState({ owner, items: owner ? load(owner) : [] });
  return owner;
}

function save(items: Reminder[]) {
  const owner = ensure();
  if (!owner) return;
  useReminders.setState({ items });
  if (items.length) kv.setItem(keyOf(owner), JSON.stringify(items));
  else kv.removeItem(keyOf(owner));
}

/** 投稿を at（UNIX 秒）に知らせる。同じ投稿は時刻を置き換える。text：通知に出す文（なければ投稿の冒頭。予定の知らせなど） */
export function addReminder(event: NDKEvent, at: number, text?: string) {
  if (!ensure()) return;
  const rest = useReminders.getState().items.filter((r) => r.id !== event.id);
  const body = text?.slice(0, 200) ?? snippet(event.content, 120);
  save([...rest, { id: event.id, author: event.pubkey, at, text: body }].slice(-MAX_REMINDERS));
  // 端末のローカル通知（遊び機能の「リマインダーを端末の通知でも」。iPhone・Android）：アプリを閉じていても、その時刻に知らせる。
  // 通知の許可は、ここではじめて聞く。断られても、アプリの中の「通知」には出る
  if (isPlayOn("reminderNotify")) void scheduleLocalNotice(noticeKey(event.id), at, t("リマインダー"), body || t("あとで知らせる、と決めた投稿です"), event.id);
}

/** 端末のローカル通知の鍵（投稿ごと。同じ投稿の時刻を変えたら置き換わる） */
const noticeKey = (id: string) => `reminder:${id}`;

export function removeReminder(id: string) {
  if (!ensure()) return;
  cancelLocalNotice(noticeKey(id));
  save(useReminders.getState().items.filter((r) => r.id !== id));
  useAlertsStore.setState((s) => {
    if (!s.items[`reminder:${id}`]) return s;
    const items = { ...s.items };
    delete items[`reminder:${id}`];
    return { items };
  });
}

/** 待っている（まだ知らせていない）リマインダー。時刻の早い順 */
export function usePendingReminders(): Reminder[] {
  const owner = useAccount((s) => s.pubkey) ?? null;
  const ready = useReminders((s) => s.owner === owner);
  const items = useReminders((s) => s.items);
  // アカウントが替わったら読み直す（描いているあいだに置き場を書き換えない）
  useEffect(() => {
    if (!ready) ensure();
  }, [ready]);
  return useMemo(() => (ready ? items.filter((r) => !r.fired).sort((a, b) => a.at - b.at) : []), [ready, items]);
}

export const reminderFor = (id: string) => (ensure() ? useReminders.getState().items.find((r) => r.id === id && !r.fired) : undefined);

const toAlert = (r: Reminder): AlertItem => ({
  key: `reminder:${r.id}`,
  type: "reminder",
  createdAt: r.at,
  actors: [r.author],
  targetId: r.id,
  openId: r.id,
  text: r.text,
});

/** 時刻の来たものを「通知」に出す（Services が開いたとき・1 分ごとに呼ぶ）。知らせたものは 7 日のあいだ「通知」に残す */
export function sweepReminders(now = Math.floor(Date.now() / 1000)) {
  const owner = ensure();
  if (!owner) return;
  const items = useReminders.getState().items;
  let changed = false;
  let rang = false;
  const next: Reminder[] = [];
  for (const r of items) {
    if (r.fired && r.at < now - KEEP_FIRED) {
      changed = true;
      continue;
    }
    if (!r.fired && r.at <= now) {
      next.push({ ...r, fired: true });
      changed = true;
      rang = true;
    } else next.push(r);
  }
  if (changed) save(next);
  // 「通知」に出す（アカウントを切り替えた・読み直したあとも、知らせたものは残す）
  const alerts = useAlertsStore.getState();
  if (alerts.owner !== owner) return;
  const missing = next.filter((r) => r.fired && !alerts.items[`reminder:${r.id}`]);
  if (missing.length) useAlertsStore.setState((s) => ({ items: { ...s.items, ...Object.fromEntries(missing.map((r) => [`reminder:${r.id}`, toAlert(r)])) } }));
  if (rang) feedback.alert();
}

/** ログアウトのとき */
export function forgetReminders(owner: string) {
  // 端末に頼んであった通知も取り消す（ログアウトしたあとに、前のアカウントのリマインダーを鳴らさない）
  for (const r of load(owner)) if (!r.fired) cancelLocalNotice(noticeKey(r.id));
  kv.removeItem(keyOf(owner));
  if (useReminders.getState().owner === owner) useReminders.setState({ owner: null, items: [] });
}
