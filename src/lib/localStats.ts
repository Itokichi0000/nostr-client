// 端末内の統計：1 日ごとの投稿数・もらった反応・Zap と、連続投稿日数。アカウントごとに端末にだけ置く（リレーには出さない）。
// 計算は statsMath.ts。フェーズ 7（実績・育つ焚き火・年間まとめ）と、フェーズ 4 の「今日の焚き火」が使う。
//
// 数えるもの：
// - 投稿：この端末の Noroshi から上げた kind 1（nostr/actions.ts の publishSigned）。ほかのクライアント・端末で上げたものは数えない
// - もらった反応・返信・Zap：通知（nostr/alerts.ts）に、署名を確かめてから出したもの。記録を始めたあとに書かれたものだけ
//   （開いたときに届く昔の通知を数えない）
// - 送った Zap：払えたとき（nostr/wallet.ts・app/zap.tsx）
//
// 同じイベントを 2 回数えない：通知は開くたびに最近の分が届き直す。開いたときの下限（前に数えたいちばん新しい時刻の 2 時間前）
// より新しいものだけを数え、そのあいだの id は覚えておく（statsMath.ts の countable・pruneSeen）
import { create } from "zustand";

import { kv } from "./kv";
import { addToDay, cleanDays, countable, dayKey, nextFloor, pruneSeen, seenKey, type Days, type SeenEntry, type StatField } from "./statsMath";

const storageKey = (pubkey: string) => `noroshi.stats.${pubkey}`;
const HEX64 = /^[0-9a-f]{64}$/;
/** 開いているあいだに覚えておく「数えたイベント」の数 */
const MAX_SESSION_SEEN = 6000;
/** まとめて保存するまでの間（通知はまとまって届く） */
const SAVE_MS = 1200;

type Ledger = {
  /** 記録を始めた時刻（秒） */
  since: number;
  /** 数えたいちばん新しい時刻（秒） */
  until: number;
  days: Days;
  /** 開いたときの下限（これより前は数えない） */
  floor: number;
  seen: Map<string, number>;
  timer: ReturnType<typeof setTimeout> | null;
};

const ledgers = new Map<string, Ledger>();

/** 画面に見せる分（アカウントごとの 1 日ごとの数と、記録を始めた時刻） */
export const useLocalStats = create<{ byOwner: Record<string, { days: Days; since: number }> }>()(() => ({ byOwner: {} }));

const nowSec = () => Math.floor(Date.now() / 1000);
/** 端末の時刻が UTC より何分進んでいるか（日本は 540） */
const offsetMin = () => -new Date().getTimezoneOffset();

/** 今日の日にち（端末の時刻） */
export const todayKey = (): string => dayKey(nowSec(), offsetMin());

function load(pubkey: string): Ledger | null {
  if (!HEX64.test(pubkey)) return null;
  const have = ledgers.get(pubkey);
  if (have) return have;
  let since = nowSec();
  let until = 0;
  let days: Days = {};
  let seen: SeenEntry[] = [];
  try {
    const raw = kv.getItem(storageKey(pubkey));
    if (raw) {
      const j = JSON.parse(raw) as { since?: unknown; until?: unknown; days?: unknown; seen?: unknown };
      if (typeof j.since === "number" && Number.isFinite(j.since) && j.since > 0) since = Math.min(j.since, since);
      if (typeof j.until === "number" && Number.isFinite(j.until) && j.until > 0) until = Math.min(j.until, nowSec());
      days = cleanDays(j.days);
      if (Array.isArray(j.seen)) seen = pruneSeen(j.seen as SeenEntry[], until);
    }
  } catch {
    // 読めなければ、今日から数え直す
  }
  const ledger: Ledger = { since, until, days, floor: until > 0 ? nextFloor(until) : since, seen: new Map(seen), timer: null };
  ledgers.set(pubkey, ledger);
  publish(pubkey, ledger);
  return ledger;
}

function publish(pubkey: string, ledger: Ledger) {
  useLocalStats.setState((s) => ({ byOwner: { ...s.byOwner, [pubkey]: { days: ledger.days, since: ledger.since } } }));
}

function save(pubkey: string, ledger: Ledger) {
  ledger.timer = null;
  // 忘れた（ログアウトした）あとに、待っていた保存が書き戻さないように
  if (ledgers.get(pubkey) !== ledger) return;
  try {
    kv.setItem(storageKey(pubkey), JSON.stringify({ v: 1, since: ledger.since, until: ledger.until, days: ledger.days, seen: pruneSeen([...ledger.seen.entries()], ledger.until) }));
  } catch {
    // 保存できなくても、開いているあいだの数は出す
  }
}

function touch(pubkey: string, ledger: Ledger) {
  publish(pubkey, ledger);
  if (!ledger.timer) ledger.timer = setTimeout(() => save(pubkey, ledger), SAVE_MS);
}

/**
 * 1 つ数える。id があれば、同じ id は 1 回だけ。own：この端末がいま起こしたこと（自分の投稿・送った Zap）。
 * 届いたもの（own でない）は、記録を始める前・前の回までに数えたはずの古いものを数えない
 */
function record(pubkey: string, field: StatField, n: number, createdAt: number, id?: string, also?: { field: StatField; n: number }, own = false) {
  const ledger = load(pubkey);
  if (!ledger) return;
  const now = nowSec();
  if (!own && !countable(createdAt, ledger.since, ledger.floor, now)) return;
  if (id) {
    const key = seenKey(id);
    if (ledger.seen.has(key)) return;
    ledger.seen.set(key, createdAt);
    if (ledger.seen.size > MAX_SESSION_SEEN) ledger.seen.delete(ledger.seen.keys().next().value as string);
  }
  const at = Math.min(createdAt, now);
  const day = dayKey(at, offsetMin());
  ledger.days = addToDay(ledger.days, day, field, n);
  if (also && also.n > 0) ledger.days = addToDay(ledger.days, day, also.field, also.n);
  if (at > ledger.until) ledger.until = at;
  touch(pubkey, ledger);
}

/**
 * 自分の投稿を上げた（リレーが受け取ったあとに呼ぶ）。数える日は、上げた日（いま）。
 * 投稿の時刻（created_at）は使わない：送信の取り消しの待ち・予約送信では、署名した時刻が上げた時刻より前になる
 */
export function recordPost(pubkey: string, eventId: string) {
  record(pubkey, "posts", 1, nowSec(), eventId, undefined, true);
}

/** 反応・返信・Zap をもらった（署名を確かめたあとに呼ぶ） */
export function recordIncoming(owner: string, kind: "reaction" | "reply" | "zap", eventId: string, createdAt: number, sats = 0) {
  if (kind === "zap") record(owner, "zapsIn", 1, createdAt, eventId, { field: "satsIn", n: sats });
  else record(owner, kind === "reaction" ? "reactions" : "replies", 1, createdAt, eventId);
}

/** Zap を送れた（払えたあとに呼ぶ） */
export function recordZapOut(pubkey: string | null | undefined, sats: number) {
  if (!pubkey) return;
  record(pubkey, "zapsOut", 1, nowSec(), undefined, { field: "satsOut", n: sats }, true);
}

/** そのアカウントの記録を読み込んでおく（設定の画面などが開いたとき） */
export function loadLocalStats(pubkey: string | null | undefined) {
  if (pubkey) load(pubkey);
}

/** そのアカウントの記録を消す（ログアウト・設定の「記録を消す」） */
export function forgetLocalStats(pubkey: string) {
  const ledger = ledgers.get(pubkey);
  if (ledger?.timer) clearTimeout(ledger.timer);
  ledgers.delete(pubkey);
  useLocalStats.setState((s) => {
    const byOwner = { ...s.byOwner };
    delete byOwner[pubkey];
    return { byOwner };
  });
  try {
    kv.removeItem(storageKey(pubkey));
  } catch {}
}
