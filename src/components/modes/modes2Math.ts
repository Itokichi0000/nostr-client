// 表示モード（modes2：mixi・Discord・回覧板・草・早送り・星空・水槽・デスクトップ・文通）の計算。
// 画面の部品・保存の部品・@/ の値を import しない（ユニットテストからそのまま読む。tests/unit/modes2.test.ts）

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const DAY = 86400;

// ─── 日付（端末の時刻。のろしの記録 useDiary と同じ数え方） ─────────────

/** 端末の日付（YYYY-MM-DD）。diary.ts の dayKey と同じ */
export function localDayKey(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** その時刻を含む、端末の日付の 0 時と次の日の 0 時（秒） */
export function localDayRange(sec: number): { start: number; end: number } {
  const d = new Date(sec * 1000);
  const start = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000);
  const end = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() / 1000);
  return { start, end };
}

/** YYYY-MM-DD を、その日の端末の 0 時と次の日の 0 時に（読めなければ null） */
export function dayKeyRange(key: string): { start: number; end: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const start = Math.floor(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() / 1000);
  const end = Math.floor(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1).getTime() / 1000);
  if (!Number.isFinite(start)) return null;
  return { start, end };
}

// ─── 草モード：GitHub の草のマス目 ─────────────────────────────

export type KusaCell = { key: string; n: number; level: 0 | 1 | 2 | 3 | 4; future: boolean };

/**
 * 週ごとの列（日曜が上）のマス目。いちばん右の列が今週。weeks 列。
 * level は 0（なし）〜 4（その期間でいちばん多い日の 4 分の 3 より多い）。dayKeyOf は日付の付け方（端末の日付）
 */
export function kusaGrid(counts: ReadonlyMap<string, number>, nowSec: number, weeks: number, dayKeyOf: (sec: number) => string = localDayKey): KusaCell[][] {
  const today = new Date(nowSec * 1000);
  // 今週の日曜（端末の日付）
  const sunday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay());
  const cols: { key: string; n: number; future: boolean }[][] = [];
  let max = 0;
  for (let w = weeks - 1; w >= 0; w--) {
    const col: { key: string; n: number; future: boolean }[] = [];
    for (let d = 0; d < 7; d++) {
      const day = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() - w * 7 + d, 12);
      const sec = Math.floor(day.getTime() / 1000);
      const key = dayKeyOf(sec);
      const future = sec - 12 * 3600 > nowSec;
      const n = future ? 0 : (counts.get(key) ?? 0);
      if (n > max) max = n;
      col.push({ key, n, future });
    }
    cols.push(col);
  }
  return cols.map((col) => col.map((c) => ({ ...c, level: kusaLevel(c.n, max) })));
}

/** 草の濃さ（0〜4） */
export function kusaLevel(n: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (n <= 0 || max <= 0) return 0;
  const r = n / max;
  if (r > 0.75) return 4;
  if (r > 0.5) return 3;
  if (r > 0.25) return 2;
  return 1;
}

/** 投稿の時刻を、日付ごとに数える */
export function countByDay(times: Iterable<number>, dayKeyOf: (sec: number) => string = localDayKey): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of times) {
    const k = dayKeyOf(t);
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

// ─── 早送りモード：1 日分を 1 分で流す ─────────────────────────────

/** 早送りの 1 日の長さ（ミリ秒。速さ 1 のとき） */
export const FF_DAY_MS = 60_000;

/** 再生を始めてから elapsedMs たったときの、1 日の中の時刻（秒）。end を超えない */
export function ffClock(start: number, end: number, elapsedMs: number, speed = 1, dayMs = FF_DAY_MS): number {
  if (end <= start) return end;
  const span = end - start;
  const at = start + (span * elapsedMs * speed) / dayMs;
  return Math.min(end, Math.max(start, at));
}

/** 時刻の並び（古い順）のうち、clock までに書かれたいちばん新しいものの番号（なければ -1） */
export function ffIndex(sortedTimes: readonly number[], clock: number): number {
  let lo = 0;
  let hi = sortedTimes.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedTimes[mid] <= clock) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** 1 日の中の位置（0〜1） */
export function ffProgress(start: number, end: number, clock: number): number {
  if (end <= start) return 1;
  return Math.min(1, Math.max(0, (clock - start) / (end - start)));
}

/** 時刻を HH:MM（端末の時刻） */
export function hhmm(sec: number): string {
  const d = new Date(sec * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ─── 星空・水槽：公開鍵から決まる場所・色 ─────────────────────────────

/** 公開鍵の一部から 0〜1 の数（同じ人はいつも同じ） */
export function unitOf(pubkey: string, slot: number): number {
  const s = pubkey.slice((slot * 8) % 56, ((slot * 8) % 56) + 8);
  const n = parseInt(s, 16);
  return Number.isFinite(n) ? n / 0xffffffff : 0.5;
}

/** 星の場所（0〜1 の x・y）。公開鍵から決まり、近すぎる星は少しずらす */
export function starPositions(pubkeys: readonly string[]): { pubkey: string; x: number; y: number }[] {
  const out: { pubkey: string; x: number; y: number }[] = [];
  for (const pk of pubkeys) {
    let x = 0.06 + unitOf(pk, 0) * 0.88;
    let y = 0.08 + unitOf(pk, 1) * 0.84;
    for (let tries = 0; tries < 6; tries++) {
      const near = out.some((p) => Math.abs(p.x - x) < 0.07 && Math.abs(p.y - y) < 0.07);
      if (!near) break;
      x = 0.06 + ((x - 0.06 + 0.37) % 0.88);
      y = 0.08 + ((y - 0.08 + 0.23) % 0.84);
    }
    out.push({ pubkey: pk, x, y });
  }
  return out;
}

/** 星の明るさ（0.3〜1）。score はその人の反応の数、top はいちばん多い人の数 */
export function starGlow(score: number, top: number): number {
  if (top <= 0 || score <= 0) return 0.3;
  return 0.3 + 0.7 * Math.min(1, Math.sqrt(score / top));
}

/** 魚の泳ぐ深さ（0〜1）と、片道の秒数（8〜16 秒。人ごとに決まる） */
export function fishSwim(pubkey: string, i: number, n: number): { depth: number; seconds: number; flip: boolean } {
  const lane = n <= 1 ? 0.5 : 0.1 + (0.8 * i) / (n - 1);
  const jitter = (unitOf(pubkey, 2) - 0.5) * 0.06;
  return { depth: Math.min(0.92, Math.max(0.06, lane + jitter)), seconds: 8 + Math.round(unitOf(pubkey, 3) * 8), flip: unitOf(pubkey, 4) > 0.5 };
}

// ─── Discord：続けて書いた人をまとめる ─────────────────────────────

/** 同じ人が 7 分以内に続けて書いたものは、見出し（名前・アイコン）を 1 つにする。古い順の並びを受け取り、見出しを出すかを返す */
export function discordHeads(items: readonly { pubkey: string; createdAt: number }[], gapSec = 7 * 60): boolean[] {
  return items.map((it, i) => {
    const prev = items[i - 1];
    return !prev || prev.pubkey !== it.pubkey || it.createdAt - prev.createdAt > gapSec;
  });
}

/** チャンネル名（ハッシュタグ）の形をそろえる（小文字・# なし・空白なし・64 文字まで。読めなければ null） */
export function channelName(tag: string): string | null {
  const s = tag.replace(/^#/, "").trim().toLowerCase();
  if (!s || s.length > 64 || /\s/.test(s)) return null;
  return s;
}

// ─── デスクトップ：人ごとのウィンドウ ─────────────────────────────

/** 新しい順の投稿から、書いた人ごとに最新の perWindow 件をまとめる（新しく書いた人から max 人） */
export function windowsByAuthor<T extends { pubkey: string }>(events: readonly T[], max: number, perWindow: number): { pubkey: string; items: T[] }[] {
  const by = new Map<string, T[]>();
  for (const e of events) {
    const list = by.get(e.pubkey);
    if (list) {
      if (list.length < perWindow) list.push(e);
    } else {
      if (by.size >= max) continue;
      by.set(e.pubkey, [e]);
    }
  }
  return [...by.entries()].map(([pubkey, items]) => ({ pubkey, items }));
}

/** ウィンドウのはじめの場所（少しずつ右下へずらして重ねる。はみ出したら左上へ戻る） */
export function cascadeAt(i: number, areaW: number, areaH: number, winW: number, winH: number, step = 34): { x: number; y: number } {
  const maxX = Math.max(0, areaW - winW - 8);
  const maxY = Math.max(0, areaH - winH - 8);
  return { x: 8 + ((i * step) % (maxX + 1)), y: 8 + ((i * step) % (maxY + 1)) };
}

/** ドラッグした場所を、置ける範囲に収める */
export function clampWindow(x: number, y: number, areaW: number, areaH: number, winW: number): { x: number; y: number } {
  return { x: Math.min(Math.max(-winW + 80, x), Math.max(0, areaW - 80)), y: Math.min(Math.max(0, y), Math.max(0, areaH - 40)) };
}

// ─── 文通：届くまでの時間 ─────────────────────────────

export const LETTER_DEFAULT_HOURS = 3;
export const LETTER_HOURS = [1, 3, 6, 12, 24] as const;
const HEX64 = /^[0-9a-f]{64}$/;

/** 「公開鍵:時間」の並び（端末の設定）を読む。時間は 1〜24 の整数だけ */
export function parseDelays(list: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of list) {
    const [pk, h] = s.split(":");
    const n = Number(h);
    if (pk && HEX64.test(pk) && Number.isInteger(n) && n >= 1 && n <= 24) out.set(pk, n);
  }
  return out;
}

/** その人の時間を変えた並び（初期の時間と同じなら外す。60 人まで、新しく変えた人を残す） */
export function withDelay(list: readonly string[], pubkey: string, hours: number, max = 60): string[] {
  const rest = list.filter((s) => s.split(":")[0] !== pubkey);
  if (!HEX64.test(pubkey) || !Number.isInteger(hours) || hours < 1 || hours > 24) return rest.slice(-max);
  if (hours === LETTER_DEFAULT_HOURS) return rest.slice(-max);
  return [...rest, `${pubkey}:${hours}`].slice(-max);
}

/** 届く時刻（秒） */
export const letterArrival = (createdAt: number, hours: number) => createdAt + hours * 3600;

/** 届くまでの残り（時間。切り上げ。届いていれば 0） */
export function hoursLeft(createdAt: number, hours: number, nowSec: number): number {
  const left = letterArrival(createdAt, hours) - nowSec;
  return left <= 0 ? 0 : Math.ceil(left / 3600);
}

/**
 * 届いた手紙（新しく届いた順）と、運ばれている人ごとのいちばん早く届く手紙（早く届く順）に分ける
 */
export function sortLetters<T extends { pubkey: string; createdAt: number }>(
  items: readonly T[],
  delays: ReadonlyMap<string, number>,
  nowSec: number,
  fallback = LETTER_DEFAULT_HOURS,
): { arrived: T[]; coming: { pubkey: string; hoursLeft: number; count: number }[] } {
  const arrived: { item: T; at: number }[] = [];
  const coming = new Map<string, { pubkey: string; at: number; count: number }>();
  for (const it of items) {
    const h = delays.get(it.pubkey) ?? fallback;
    const at = letterArrival(it.createdAt, h);
    if (at <= nowSec) arrived.push({ item: it, at });
    else {
      const c = coming.get(it.pubkey);
      if (!c) coming.set(it.pubkey, { pubkey: it.pubkey, at, count: 1 });
      else {
        c.count++;
        if (at < c.at) c.at = at;
      }
    }
  }
  arrived.sort((a, b) => b.at - a.at);
  return {
    arrived: arrived.map((a) => a.item),
    coming: [...coming.values()].sort((a, b) => a.at - b.at).map((c) => ({ pubkey: c.pubkey, hoursLeft: Math.max(1, Math.ceil((c.at - nowSec) / 3600)), count: c.count })),
  };
}

// ─── 回覧板：ハンコ ─────────────────────────────

/** ハンコに入れる 1 文字（名前のはじめの文字。絵文字・記号だけなら「印」） */
export function hankoChar(name: string): string {
  for (const ch of name.trim()) {
    if (/[\p{L}\p{N}]/u.test(ch)) return ch.toUpperCase();
  }
  return "印"; // i18n-ignore
}

/** 投稿の日付の短い形（M/D HH:MM。端末の時刻） */
export function shortDate(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 秒の差を「N 日」などの日数に（切り捨て） */
export const daysBetween = (a: number, b: number) => Math.floor(Math.abs(b - a) / DAY);
