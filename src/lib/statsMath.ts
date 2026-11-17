// 端末内の統計（投稿数・もらった反応・Zap・連続投稿日数）の計算。保存・画面の部品を持たない（tests/unit/statsMath.test.ts）。
// 保存は lib/localStats.ts。日にちは端末の時刻で区切る（「今日」は使っている人の今日）

/** 1 日ぶんの数 */
export type DayStats = {
  /** 自分の投稿（kind 1。返信も数える） */
  posts: number;
  /** もらったリアクション・リポスト */
  reactions: number;
  /** もらった返信・メンション */
  replies: number;
  /** もらった Zap（回数と sats） */
  zapsIn: number;
  satsIn: number;
  /** 送った Zap（回数と sats） */
  zapsOut: number;
  satsOut: number;
};

export type StatField = keyof DayStats;
export const STAT_FIELDS: StatField[] = ["posts", "reactions", "replies", "zapsIn", "satsIn", "zapsOut", "satsOut"];

/** 日にち（"2026-11-17"）→ その日の数 */
export type Days = Record<string, DayStats>;

/** 覚えておく日数 */
export const MAX_DAYS = 800;

export const emptyDay = (): DayStats => ({ posts: 0, reactions: 0, replies: 0, zapsIn: 0, satsIn: 0, zapsOut: 0, satsOut: 0 });

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * 時刻（UNIX 秒）の日にち。offsetMin：その端末の時刻が UTC より何分進んでいるか（日本は 540）。
 * new Date().getTimezoneOffset() は符号が逆（日本で -540）なので、渡すときは符号を返す
 */
export function dayKey(timeSec: number, offsetMin: number): string {
  const d = new Date((timeSec + offsetMin * 60) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const KEY = /^\d{4}-\d{2}-\d{2}$/;

/** 日にちを n 日ずらす */
export function shiftDay(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), 1e12) : 0);

/** 保存してあった値を確かめる（形の違う日・数は捨てる。新しいほうから MAX_DAYS 日） */
export function cleanDays(raw: unknown): Days {
  const out: Days = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const keys = Object.keys(raw as object)
    .filter((k) => KEY.test(k))
    .sort()
    .slice(-MAX_DAYS);
  for (const k of keys) {
    const v = (raw as Record<string, unknown>)[k];
    if (!v || typeof v !== "object") continue;
    const day = emptyDay();
    for (const f of STAT_FIELDS) day[f] = count((v as Record<string, unknown>)[f]);
    out[k] = day;
  }
  return out;
}

/** その日の数に足す（もとの表は書き換えない）。日数が多すぎたら古い日を落とす */
export function addToDay(days: Days, key: string, field: StatField, n = 1): Days {
  if (!KEY.test(key) || !(n > 0) || !Number.isFinite(n)) return days;
  const next: Days = { ...days, [key]: { ...(days[key] ?? emptyDay()) } };
  next[key][field] = count(next[key][field] + n);
  const keys = Object.keys(next);
  if (keys.length > MAX_DAYS) for (const old of keys.sort().slice(0, keys.length - MAX_DAYS)) delete next[old];
  return next;
}

/**
 * 連続投稿日数（今日まで続いている日数）。今日まだ投稿していなくても、きのうまで続いていれば、その日数のまま
 * （今日のうちに投稿すれば続く）。atRisk：今日まだ投稿していない
 */
export function currentStreak(days: Days, today: string): { days: number; atRisk: boolean } {
  const posted = (k: string) => (days[k]?.posts ?? 0) > 0;
  const atRisk = !posted(today);
  let cursor = atRisk ? shiftDay(today, -1) : today;
  let n = 0;
  while (posted(cursor) && n < MAX_DAYS) {
    n++;
    cursor = shiftDay(cursor, -1);
  }
  return { days: n, atRisk: n > 0 && atRisk };
}

/** いちばん長く続いた日数 */
export function longestStreak(days: Days): number {
  const keys = Object.keys(days)
    .filter((k) => KEY.test(k) && days[k].posts > 0)
    .sort();
  let best = 0;
  let run = 0;
  let prev = "";
  for (const k of keys) {
    run = prev && shiftDay(prev, 1) === k ? run + 1 : 1;
    if (run > best) best = run;
    prev = k;
  }
  return best;
}

/** from から to まで（どちらも含む。省くと全部）の合計 */
export function sumDays(days: Days, from?: string, to?: string): DayStats {
  const total = emptyDay();
  for (const [k, v] of Object.entries(days)) {
    if (!KEY.test(k) || (from && k < from) || (to && k > to)) continue;
    for (const f of STAT_FIELDS) total[f] += v[f];
  }
  return total;
}

/** いまより先の時刻を名乗るイベントを数えるのは、ここまで（秒） */
export const FUTURE_SLACK_SEC = 600;
/** 前に数えたいちばん新しい時刻より、ここまで前のものは、もう一度届いても見分けられるよう覚えておく（秒） */
export const SEEN_SLACK_SEC = 2 * 3600;
/** 端末に覚えておく「数えたイベント」の数 */
export const MAX_SEEN = 1500;

/** 数えたイベント（id の頭と、その時刻） */
export type SeenEntry = [id: string, time: number];

export const seenKey = (id: string): string => id.slice(0, 16);

/**
 * 届いたイベントを数えてよいか（時刻だけの判断。同じ id かどうかは呼ぶ側が見る）。
 * since：記録を始めた時刻（それより前の昔のものは数えない）。floor：このアプリを開いたときの下限
 * （前に数えたいちばん新しい時刻の SEEN_SLACK_SEC 前。それより前は、前の回までに数えたか、もう数えないもの）
 */
export function countable(createdAt: number, since: number, floor: number, nowSec: number): boolean {
  if (!Number.isFinite(createdAt)) return false;
  return createdAt >= since && createdAt >= floor && createdAt <= nowSec + FUTURE_SLACK_SEC;
}

/** 次に開いたときの下限 */
export const nextFloor = (until: number): number => until - SEEN_SLACK_SEC;

/** 端末に残す「数えたイベント」：次に開いたときの下限より新しいものだけ（新しいほうから MAX_SEEN 個） */
export function pruneSeen(seen: SeenEntry[], until: number): SeenEntry[] {
  const floor = nextFloor(until);
  return seen
    .filter((e) => Array.isArray(e) && typeof e[0] === "string" && e[0].length > 0 && typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] >= floor)
    .sort((a, b) => a[1] - b[1])
    .slice(-MAX_SEEN);
}
