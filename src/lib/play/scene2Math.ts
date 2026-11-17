// 遊び機能「タイムラインの景色・投稿」の 2（scene2）の、決まった答えを出す計算。画面の部品・保存の部品を import しない
// （ユニットテスト tests/unit/scene2.test.ts からそのまま読む）。
// - 去年の今日（onThisDay）：何年前の同じ日の、はじめと終わりの時刻（端末の時刻で）
// - 風の便り（windMail）：タイムラインのどの行の上に、フォローの外の投稿を 1 件差し込むか
// - ラジオモード（radioMode）：読み上げる文（URL・nostr: の参照・絵文字の名前は読まない）
// - 季節フレーム（seasonFrame）：月から季節
// - 消える投稿の煙（vanishSmoke）：一覧から消える時刻

// ── 去年の今日 ─────────────────────────────────────────────

/** さかのぼる年の数（Nostr のはじまりより前は聞いても何もない） */
export const ON_THIS_DAY_YEARS = 5;

export type DayWindow = { yearsAgo: number; since: number; until: number };

/** 端末の時刻での日付の名前（"2026-11-17"）。1 日 1 回だけ問い合わせるための印 */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * 1 年前・2 年前…の同じ日の、はじめ（0 時）と終わり（23:59:59）の時刻（秒）。端末の時刻で決める。
 * 2 月 29 日は、うるう年でない年は 2 月 28 日にする
 */
export function onThisDayWindows(nowMs: number, years = ON_THIS_DAY_YEARS): DayWindow[] {
  const today = new Date(nowMs);
  const month = today.getMonth();
  const date = today.getDate();
  const out: DayWindow[] = [];
  for (let k = 1; k <= years; k++) {
    const y = today.getFullYear() - k;
    const d = month === 1 && date === 29 && !isLeap(y) ? 28 : date;
    const start = new Date(y, month, d, 0, 0, 0, 0).getTime();
    const end = new Date(y, month, d + 1, 0, 0, 0, 0).getTime();
    out.push({ yearsAgo: k, since: Math.floor(start / 1000), until: Math.floor(end / 1000) - 1 });
  }
  return out;
}

/** 投稿の時刻が、何年前の同じ日か（どの窓にも入らなければ null） */
export function yearsAgoOf(createdAt: number, windows: readonly DayWindow[]): number | null {
  const w = windows.find((x) => createdAt >= x.since && createdAt <= x.until);
  return w ? w.yearsAgo : null;
}

// ── 風の便り ───────────────────────────────────────────────

/** だいたい何行に 1 件混ぜるか */
export const WIND_EVERY = 20;
/** 先頭から何行目より下に混ぜるか（開いてすぐのいちばん上には出さない） */
export const WIND_START = 4;

/**
 * どの行の上に、どの風の便りを出すか（行の id → 風の便りの id）。
 * - 前に決めたもの（prev）は、その行と風の便りがまだあれば、そのまま（読んでいる位置をずらさない）
 * - 読んでいるあいだ（locked まで）の行は、前に決めたもののほかは足さない
 * - 新しく足すのは、上下の差し込みから every 行以上はなれた行だけ。はじめの差し込みは start 行目
 * pool：出してよい風の便り（新しい順）。使ったものは、ほかの行に出さない
 */
export function windSlots(
  rows: readonly { id: string }[],
  prev: Readonly<Record<string, string>>,
  pool: readonly string[],
  locked: number,
  every = WIND_EVERY,
  start = WIND_START,
): Record<string, string> {
  const valid = new Set(pool);
  const out: Record<string, string> = {};
  const kept: number[] = [];
  rows.forEach((r, i) => {
    if (!Object.hasOwn(prev, r.id)) return;
    const w = prev[r.id];
    // 読んでいるあいだの行は、出してよいかに関わらずそのまま（消すと位置がずれる）
    if (i <= locked || valid.has(w)) {
      out[r.id] = w;
      kept.push(i);
    }
  });
  const used = new Set(Object.values(out));
  const free = pool.filter((id) => !used.has(id));
  let prevSlot = start - every;
  let k = 0;
  for (let i = 0; i < rows.length && free.length > 0; i++) {
    if (Object.hasOwn(out, rows[i].id)) {
      prevSlot = i;
      continue;
    }
    if (i <= locked || i < start || i - prevSlot < every) continue;
    while (k < kept.length && kept[k] <= i) k++;
    if (k < kept.length && kept[k] - i < every) continue;
    out[rows[i].id] = free.shift() as string;
    prevSlot = i;
  }
  return out;
}

export function sameSlots(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}

// ── ラジオモード ───────────────────────────────────────────

/** 1 つの投稿で読む長さ（長い投稿は頭だけ） */
export const RADIO_MAX = 280;

const URL_RE = /https?:\/\/[^\s]{1,2000}/g;
const NOSTR_RE = /(?:nostr:)?(?:npub|nsec|note|nevent|naddr|nprofile|nrelay)1[0-9a-z]{6,2000}/gi;
const SHORTCODE_RE = /:[a-zA-Z0-9_+-]{1,64}:/g;

/** 読み上げる文。URL・nostr: の参照・カスタム絵文字の名前は読まない。何も残らなければ空 */
export function radioText(content: string, max = RADIO_MAX): string {
  const plain = content.slice(0, 4000).replace(URL_RE, " ").replace(NOSTR_RE, " ").replace(SHORTCODE_RE, " ");
  const words = plain.split(/\s/).filter((w) => w.length > 0);
  const text = words.join(" ");
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

// ── 季節フレーム ───────────────────────────────────────────

export type Season = "spring" | "summer" | "autumn" | "winter";

/** 月（0〜11）から季節（3〜5 月：春、6〜8 月：夏、9〜11 月：秋、12〜2 月：冬） */
export function seasonOfMonth(month: number): Season {
  const m = ((Math.floor(month) % 12) + 12) % 12;
  if (m >= 2 && m <= 4) return "spring";
  if (m >= 5 && m <= 7) return "summer";
  if (m >= 8 && m <= 10) return "autumn";
  return "winter";
}

// ── 消える投稿の煙 ─────────────────────────────────────────

/**
 * 消える投稿（NIP-40）が一覧から消える時刻（秒）。一覧は「いま」を分にそろえて比べる（NoteList の useMinuteNow）ので、
 * 期限のあとの、はじめの分の境目
 */
export function vanishAtSec(expires: number): number {
  return Math.ceil(expires / 60) * 60;
}

/** 煙を出すまでの時間（ミリ秒）。消える少し前に出す。遠すぎる（6 時間より先）・もう過ぎたものは null */
export const VANISH_LEAD_MS = 250;
export const VANISH_WATCH_MS = 6 * 3600 * 1000;
export function vanishDelayMs(expires: number, nowMs: number): number | null {
  const at = vanishAtSec(expires) * 1000 - VANISH_LEAD_MS;
  const wait = at - nowMs;
  if (wait > VANISH_WATCH_MS) return null;
  if (expires * 1000 < nowMs - 60_000) return null;
  return Math.max(0, wait);
}
