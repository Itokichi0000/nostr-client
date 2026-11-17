// みんなで遊ぶ（まとまり live8）の決まった計算：一斉投稿の時刻・深夜の時間・焚き火部屋の「いる」・乾杯・チェックインの文。
// 画面の部品・保存の部品・@/ の値を import しない（ユニットテストからそのまま読む。tests/unit/live8.test.ts）
import { sha256 } from "@noble/hashes/sha2.js";

// ─── 一斉投稿モード（bigBang）──────────────────────────────

/** 日本時間（UTC+9） */
const JST_OFFSET = 9 * 3600;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDay(sec: number): string {
  const d = new Date((sec + JST_OFFSET) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 日本時間のその日の 0:00（UNIX 秒）。形の違う日付は NaN */
export function jstMidnight(day: string): number {
  if (!DAY_RE.test(day)) return NaN;
  return Date.parse(`${day}T00:00:00Z`) / 1000 - JST_OFFSET;
}

/** 一斉投稿の時刻を選ぶ範囲（日本時間の 9:00〜21:59。夜中・早朝に鳴らさない） */
export const BIGBANG_FROM_MIN = 9 * 60;
export const BIGBANG_SPAN_MIN = 13 * 60;
/** 一斉投稿の前後の幅（秒）。この間に書いた投稿が「一斉に」 */
export const BIGBANG_WINDOW = 5 * 60;

/**
 * その日（日本時間）の一斉投稿の時刻（UNIX 秒）。だれが計算しても同じになるよう、
 * 文字列 "noroshi-bigbang:<日付>" の sha256 の先頭 4 バイト（大きい順の符号なし整数）を BIGBANG_SPAN_MIN で割った余りの分を、9:00 に足す
 */
export function bigBangAt(day: string): number {
  const base = jstMidnight(day);
  if (!Number.isFinite(base)) return NaN;
  const h = sha256(new TextEncoder().encode(`noroshi-bigbang:${day}`));
  const n = ((h[0] << 24) >>> 0) + (h[1] << 16) + (h[2] << 8) + h[3];
  return base + (BIGBANG_FROM_MIN + (n % BIGBANG_SPAN_MIN)) * 60;
}

export type BigBang = { day: string; at: number; from: number; to: number };

/** 日本時間の今日の一斉投稿 */
export function bigBangOn(day: string): BigBang {
  const at = bigBangAt(day);
  return { day, at, from: at - BIGBANG_WINDOW, to: at + BIGBANG_WINDOW };
}

export const bigBangToday = (now: number): BigBang => bigBangOn(jstDay(now));

/** いま、一斉投稿の前後 5 分の中か */
export function inBigBang(now: number): boolean {
  const b = bigBangToday(now);
  return now >= b.from && now <= b.to;
}

/** これからの一斉投稿（今日がまだなら今日から）を n 日分 */
export function upcomingBigBangs(now: number, n: number): BigBang[] {
  const out: BigBang[] = [];
  for (let i = 0; out.length < n && i < n + 1; i++) {
    const b = bigBangOn(jstDay(now + i * 86400));
    if (b.at > now) out.push(b);
  }
  return out;
}

// ─── 深夜タイムライン（midnightTL）。時間は端末の時刻 ───────────────

/** 深夜（0:00〜4:59）の終わりの時 */
export const MORNING_HOUR = 5;

export const isMidnight = (d: Date): boolean => d.getHours() < MORNING_HOUR;

/** その日の 0:00（端末の時刻。UNIX 秒） */
export function midnightStart(d: Date): number {
  return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).getTime() / 1000);
}

/** 次の朝 5:00（端末の時刻。UNIX 秒）。深夜のあいだはその日の 5:00、それより後は次の日の 5:00 */
export function nextMorning(d: Date): number {
  const add = d.getHours() < MORNING_HOUR ? 0 : 1;
  return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, MORNING_HOUR, 0, 0).getTime() / 1000);
}

/** 次に深夜が開くまでの秒（深夜のあいだは 0） */
export function midnightOpensIn(d: Date): number {
  if (isMidnight(d)) return 0;
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0).getTime();
  return Math.max(0, Math.ceil((next - d.getTime()) / 1000));
}

/** 投稿の期限（NIP-40）を朝 5 時にする。前から期限があれば、早いほうを残す */
export function withMorningExpiry(tags: string[][], morning: number): string[][] {
  const prev = tags.find((t) => t[0] === "expiration");
  const prevAt = prev ? Number(prev[1]) : NaN;
  const at = Number.isFinite(prevAt) && prevAt > 0 ? Math.min(prevAt, morning) : morning;
  return [...tags.filter((t) => t[0] !== "expiration"), ["expiration", String(at)]];
}

// ─── 焚き火部屋（campfireRoom）・乾杯（kanpai）─────────────────────

/** 「いる」を出しなおす間（秒） */
export const PRESENCE_EVERY = 60;
/** これだけ「いる」が来なければ消す（秒） */
export const PRESENCE_TTL = 120;
/** 届いた一時イベントの時刻が、これより離れていたら捨てる（古いものを送り直されたとき） */
export const PRESENCE_SKEW = 5 * 60;
/** 部屋の名前の長さ */
export const ROOM_MAX = 24;
export const DEFAULT_ROOM = "ひろば"; // i18n-ignore（部屋の名前。リレーに送る値）
/** 部屋に並べる人の上限 */
export const ROOM_SEATS = 24;
/** 同じ時間に押したら乾杯になる幅（秒） */
export const KANPAI_WINDOW = 10;

/** 部屋の名前を確かめる（前後の空白は外す）。使えなければ null */
export function cleanRoom(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (s.length === 0 || [...s].length > ROOM_MAX) return null;
  // 見えない文字・改行・区切りに使う記号は入れない
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 || c === 0x7f || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || c === 0xfeff) return null;
  }
  return s;
}

/** 焚き火部屋の一時イベントのタグ（t タグで探せるように・部屋の名前） */
export function campfireTags(room: string, campfireTag: string, roomTag: string): string[][] {
  return [
    ["t", campfireTag],
    [roomTag, room],
  ];
}

/** 一時イベントの部屋の名前（焚き火部屋の印がなければ null） */
export function campfireRoomOf(tags: string[][], campfireTag: string, roomTag: string): string | null {
  if (!tags.some((t) => t[0] === "t" && t[1] === campfireTag)) return null;
  return cleanRoom(tags.find((t) => t[0] === roomTag)?.[1]);
}

/** 届いた一時イベントの時刻が、いまから離れすぎていないか */
export const freshEnough = (createdAt: number | undefined, now: number): boolean => typeof createdAt === "number" && Math.abs(now - createdAt) <= PRESENCE_SKEW;

/** 「いる」の記録（公開鍵 → 最後に届いた時刻。届いた時刻はこの端末の時計） */
export type Presence = Record<string, number>;

/** 「いる」が届いた。古いものは消す（数の上限つき） */
export function notePresence(prev: Presence, pubkey: string, at: number): Presence {
  const next: Presence = {};
  for (const [pk, t] of Object.entries(prev)) if (at - t <= PRESENCE_TTL) next[pk] = t;
  next[pubkey] = Math.max(at, next[pubkey] ?? 0);
  const keys = Object.keys(next);
  if (keys.length > ROOM_SEATS * 4) {
    keys.sort((a, b) => next[b] - next[a]);
    for (const k of keys.slice(ROOM_SEATS * 4)) delete next[k];
  }
  return next;
}

/** いまいる人（新しく来た順、上限まで） */
export function presentNow(p: Presence, now: number, max = ROOM_SEATS): string[] {
  return Object.keys(p)
    .filter((pk) => now - p[pk] <= PRESENCE_TTL)
    .sort((a, b) => p[b] - p[a] || (a < b ? -1 : 1))
    .slice(0, max);
}

/** 焚き火のまわりの席（中心からの角度。上から時計まわり。0 人は空） */
export function seatAngles(n: number): number[] {
  if (n <= 0) return [];
  return Array.from({ length: n }, (_x, i) => -Math.PI / 2 + (2 * Math.PI * i) / n);
}

export type Cheer = { pubkey: string; at: number };

/** 乾杯の相手：自分が押した時刻の前後 KANPAI_WINDOW 秒に押した、ほかの人（1 人 1 回） */
export function kanpaiPartners(cheers: Cheer[], mine: number, me: string): string[] {
  const out: string[] = [];
  for (const c of cheers) {
    if (c.pubkey === me || out.includes(c.pubkey)) continue;
    if (Math.abs(c.at - mine) <= KANPAI_WINDOW) out.push(c.pubkey);
  }
  return out;
}

// ─── 会場チェックイン（checkin）────────────────────────────

const BECH32 = /^[02-9ac-hj-np-z]$/;

/** 本文の中の nostr:naddr1…（最初の 1 つ）。上限つきで読む */
export function findNaddr(content: string): string | null {
  const at = content.indexOf("nostr:naddr1");
  if (at < 0) return null;
  let end = at + "nostr:naddr1".length;
  const stop = Math.min(content.length, end + 1000);
  while (end < stop && BECH32.test(content[end])) end++;
  const s = content.slice(at + "nostr:".length, end);
  return s.length > "naddr1".length + 10 ? s : null;
}
