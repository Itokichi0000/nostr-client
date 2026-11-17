// i18n-ignore-file（実績・焚き火の段の名前の表。出すところで t() を通す。英語の訳は src/i18n/en/playCollect7.ts に手で足す）
// 「集める・育てる・続ける」の遊び機能（まとまり collect7）の計算。画面・保存の部品を持たない（tests/unit/collect7.test.ts が Node で読む）。
// - 実績バッジ（achievements）：端末内の統計（lib/localStats.ts）の合計から決まる。端末の中だけで解く（公開しない）
// - 育つ焚き火（growingFire）：直近 7 日の投稿・交流を、新しい日ほど重く数えて 5 段階に
// - gm ストリーク（gmStreak）：連続投稿日数の節目（7・30・100 日）を、続いているひと続きごとに 1 回だけ祝う
// - 日付で決める（今日のお題・フォローおみくじ）：日本時間の日付と FNV-1a の 32 ビットのハッシュ
// - 相性チェック（compat）・絵文字図鑑（emojiDex）・はじめましてボタン（hello）・年間まとめ（yearReview）
import { longestStreak, shiftDay, sumDays, type Days, type DayStats } from "../statsMath";

// ── 実績バッジ

export type Totals = DayStats & {
  /** いちばん長く続いた連続投稿日数 */
  longest: number;
  /** 投稿した日の数（続いていなくてもよい） */
  activeDays: number;
};

export type Metric = keyof Totals;

export type Achievement = {
  id: string;
  label: string;
  desc: string;
  /** components/icons のアイコンの名前 */
  icon: string;
  metric: Metric;
  goal: number;
};

/** 実績の一覧（id は変えない。保存してある「解いた」の鍵になる）。上から順に出す */
export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: "post1", label: "はじめてののろし", desc: "はじめて投稿した", icon: "flame", metric: "posts", goal: 1 },
  { id: "post10", label: "のろし 10 本", desc: "10 回投稿した", icon: "flame", metric: "posts", goal: 10 },
  { id: "post100", label: "のろし 100 本", desc: "100 回投稿した", icon: "flame", metric: "posts", goal: 100 },
  { id: "post1000", label: "のろし 1000 本", desc: "1000 回投稿した", icon: "flame", metric: "posts", goal: 1000 },
  { id: "streak3", label: "三日坊主こえ", desc: "3 日続けて投稿した", icon: "calendar", metric: "longest", goal: 3 },
  { id: "streak10", label: "10 日連続", desc: "10 日続けて投稿した", icon: "calendar", metric: "longest", goal: 10 },
  { id: "streak50", label: "50 日連続", desc: "50 日続けて投稿した", icon: "calendar", metric: "longest", goal: 50 },
  { id: "days30", label: "30 日ののろし", desc: "投稿した日が 30 日になった", icon: "clock", metric: "activeDays", goal: 30 },
  { id: "react1", label: "はじめての反応", desc: "はじめてリアクションをもらった", icon: "heart", metric: "reactions", goal: 1 },
  { id: "react100", label: "100 リアクション", desc: "リアクションを 100 回もらった", icon: "heart", metric: "reactions", goal: 100 },
  { id: "react1000", label: "1000 リアクション", desc: "リアクションを 1000 回もらった", icon: "heart", metric: "reactions", goal: 1000 },
  { id: "reply1", label: "はじめての返信", desc: "はじめて返信・メンションをもらった", icon: "reply", metric: "replies", goal: 1 },
  { id: "zapIn1", label: "はじめての Zap", desc: "はじめて Zap を受け取った", icon: "zap", metric: "zapsIn", goal: 1 },
  { id: "sats21k", label: "21,000 sats", desc: "Zap で合わせて 21,000 sats を受け取った", icon: "bitcoin", metric: "satsIn", goal: 21_000 },
  { id: "zapOut1", label: "はじめて Zap を送った", desc: "はじめて Zap を送った", icon: "zap", metric: "zapsOut", goal: 1 },
];

const ACH_IDS = new Set(ACHIEVEMENTS.map((a) => a.id));

/** 日ごとの数から、実績に使う合計 */
export function totalsOf(days: Days): Totals {
  const sum = sumDays(days);
  let activeDays = 0;
  for (const d of Object.values(days)) if (d.posts > 0) activeDays++;
  return { ...sum, longest: longestStreak(days), activeDays };
}

/** その実績を解いているか */
export const isUnlocked = (a: Achievement, t: Totals): boolean => (t[a.metric] ?? 0) >= a.goal;

/** 進みぐあい（0〜1） */
export const progressOf = (a: Achievement, t: Totals): number => Math.max(0, Math.min(1, (t[a.metric] ?? 0) / a.goal));

/** まだ記録していない、新しく解いた実績（一覧の順） */
export function newlyUnlocked(t: Totals, have: Readonly<Record<string, number>>): string[] {
  return ACHIEVEMENTS.filter((a) => !Object.hasOwn(have, a.id) && isUnlocked(a, t)).map((a) => a.id);
}

/** 保存してあった「解いた」の記録を確かめる（知らない id・形の違う値は捨てる）。id → 解いた時刻（秒） */
export function cleanUnlocked(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (ACH_IDS.has(id) && typeof v === "number" && Number.isFinite(v) && v > 0) out[id] = Math.floor(v);
  }
  return out;
}

// ── 育つ焚き火

/** 焚き火の段（0〜4）の名前 */
export const FIRE_LEVELS: readonly { label: string; hint: string }[] = [
  { label: "消えかけ", hint: "しばらく火の番をしていません" },
  { label: "くすぶり", hint: "小さな火がついています" },
  { label: "ぱちぱち", hint: "火が育ってきました" },
  { label: "めらめら", hint: "よく燃えています" },
  { label: "大焚き火", hint: "丘の上まで煙がのぼっています" },
];

/** 段に上がる点（level i は FIRE_STEPS[i] 点から） */
export const FIRE_STEPS = [0, 1, 8, 20, 45] as const;
/** 焚き火を数える日数 */
export const FIRE_WINDOW = 7;
/** 1 日に数える点の上限（1 日にたくさん投稿しても、それだけで大焚き火にしない） */
export const FIRE_DAY_CAP = 30;

/** その日の点：投稿 3・返信をもらう 2・Zap（もらう・送る）2・リアクション 1 */
export function dayPoints(d: DayStats | undefined): number {
  if (!d) return 0;
  return Math.min(FIRE_DAY_CAP, d.posts * 3 + d.replies * 2 + d.zapsIn * 2 + d.zapsOut * 2 + d.reactions);
}

/** 直近 7 日の点。今日は 7/7、6 日前は 1/7 の重み（放っておくと日ごとに小さくなる） */
export function fireScore(days: Days, today: string): number {
  let score = 0;
  for (let age = 0; age < FIRE_WINDOW; age++) score += (dayPoints(days[shiftDay(today, -age)]) * (FIRE_WINDOW - age)) / FIRE_WINDOW;
  return Math.round(score * 10) / 10;
}

/** 点から段（0〜4） */
export function fireLevel(score: number): number {
  let level = 0;
  for (let i = 1; i < FIRE_STEPS.length; i++) if (score >= FIRE_STEPS[i]) level = i;
  return level;
}

/** 次の段まであと何点か（いちばん上なら null） */
export function toNextLevel(score: number): number | null {
  const level = fireLevel(score);
  if (level >= FIRE_STEPS.length - 1) return null;
  return Math.max(0.1, Math.round((FIRE_STEPS[level + 1] - score) * 10) / 10);
}

// ── gm ストリーク

export const GM_MILESTONES = [7, 30, 100] as const;

/**
 * いま祝う節目。streak は currentStreak（statsMath.ts）の結果。今日まだ投稿していない（atRisk）ときは祝わない。
 * 鍵はひと続きの始まりの日つき（同じひと続きで同じ節目を 2 回祝わない。とぎれてまた 7 日続いたら、また祝う）。
 * いくつも越えていたら（機能をあとでオンにした）、いちばん大きいものだけ
 */
export function milestoneToCelebrate(streak: { days: number; atRisk: boolean }, today: string, celebrated: readonly string[]): { milestone: number; key: string } | null {
  if (streak.atRisk || streak.days <= 0) return null;
  const start = shiftDay(today, -(streak.days - 1));
  let pick: number | null = null;
  for (const m of GM_MILESTONES) if (streak.days >= m) pick = m;
  if (pick === null) return null;
  const key = `${pick}:${start}`;
  return celebrated.includes(key) ? null : { milestone: pick, key };
}

/** 次の節目（なければ null） */
export const nextMilestone = (days: number): number | null => GM_MILESTONES.find((m) => m > days) ?? null;

// ── 日付で決める

/** FNV-1a（32 ビット）。文字列は UTF-16 の単位ごとに混ぜる */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDay(sec: number): string {
  const d = new Date((sec + 9 * 3600) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** seed から 0〜n-1 を決める（n が 0 以下なら -1） */
export function dailyIndex(seed: string, n: number): number {
  if (!Number.isInteger(n) || n <= 0) return -1;
  return fnv1a(seed) % n;
}

/** 今日のお題の番号（日本時間の日付だけで決まる。だれが見ても同じ） */
export const topicIndex = (day: string, n: number): number => dailyIndex(`noroshi-topic:${day}`, n);

/** フォローおみくじ：候補（公開鍵）を並べ直してから、日付と自分の公開鍵で 1 人選ぶ（候補が届く順によらない） */
export function omikujiPick(candidates: readonly string[], day: string, me: string): string | null {
  const list = [...new Set(candidates)].sort();
  const i = dailyIndex(`noroshi-follow-omikuji:${day}:${me}`, list.length);
  return i < 0 ? null : list[i];
}

// ── 相性チェック

export type CompatInput = {
  myFollows: readonly string[];
  theirFollows: readonly string[];
  myTags: readonly string[];
  theirTags: readonly string[];
  /** やりとりの数（おたがいへの返信・メンション・リアクション） */
  interactions: number;
};

export type CompatResult = {
  /** 0〜100 */
  score: number;
  commonFollows: number;
  commonTags: string[];
  parts: { follows: number; tags: number; talk: number };
};

/**
 * 相性（%）：共通のフォロー（40 点）・共通のタグ（30 点）・やりとり（30 点）。
 * 共通のフォローは、少ないほうのフォローの 3 割（5 人より少なければ 5 人）で満点。タグは 5 つ、やりとりは 10 回で満点
 */
export function compatScore(input: CompatInput): CompatResult {
  const a = new Set(input.myFollows);
  const b = new Set(input.theirFollows);
  let common = 0;
  for (const p of a) if (b.has(p)) common++;
  const followGoal = Math.max(5, Math.min(a.size, b.size) * 0.3);
  const follows = Math.min(1, common / followGoal) * 40;
  const mine = new Set(input.myTags.map((x) => x.toLowerCase()));
  const commonTags = [...new Set(input.theirTags.map((x) => x.toLowerCase()))].filter((x) => mine.has(x)).sort();
  const tags = Math.min(1, commonTags.length / 5) * 30;
  const n = Number.isFinite(input.interactions) && input.interactions > 0 ? input.interactions : 0;
  const talk = Math.min(1, n / 10) * 30;
  const round1 = (v: number) => Math.round(v * 10) / 10;
  return {
    score: Math.max(0, Math.min(100, Math.round(follows + tags + talk))),
    commonFollows: common,
    commonTags: commonTags.slice(0, 12),
    parts: { follows: round1(follows), tags: round1(tags), talk: round1(talk) },
  };
}

/** 投稿のタグから、ハッシュタグ（t タグ）を集める（1 つ 40 文字まで、全部で 300 まで） */
export function hashtagsOf(tagLists: readonly (readonly (readonly string[])[])[]): string[] {
  const out = new Set<string>();
  for (const tags of tagLists)
    for (const t of tags) {
      if (t[0] !== "t" || typeof t[1] !== "string") continue;
      const v = t[1].trim().toLowerCase();
      if (v.length > 0 && v.length <= 40) out.add(v);
      if (out.size >= 300) return [...out];
    }
  return [...out];
}

// ── 絵文字図鑑

export type DexEntry = { code: string; url: string; at: number };

/** 図鑑に入れる数の上限（いっぱいになったら、それ以上は足さない） */
export const DEX_MAX = 500;
/** 1 つの投稿から拾う数 */
export const DEX_PER_EVENT = 20;
const SHORTCODE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_URL = 1000;

/** イベントの emoji タグ（NIP-30）から、名前と画像を拾う。ok：使ってよい画像の URL か（https だけ、など。呼ぶ側が決める） */
export function emojiTagsOf(tags: readonly (readonly string[])[], ok: (url: string) => boolean): { code: string; url: string }[] {
  const out: { code: string; url: string }[] = [];
  for (const t of tags) {
    if (out.length >= DEX_PER_EVENT) break;
    if (t[0] !== "emoji") continue;
    const code = t[1];
    const url = t[2];
    if (typeof code !== "string" || typeof url !== "string" || !SHORTCODE.test(code) || url.length > MAX_URL || /\s/.test(url) || !ok(url)) continue;
    out.push({ code, url });
  }
  return out;
}

/** 図鑑に足す（同じ画像は 1 つだけ。もとの並びは書き換えない）。added：足した数 */
export function addToDex(list: readonly DexEntry[], found: readonly { code: string; url: string }[], now: number): { list: DexEntry[]; added: number } {
  if (found.length === 0 || list.length >= DEX_MAX) return { list: list as DexEntry[], added: 0 };
  const have = new Set(list.map((e) => e.url));
  const next = [...list];
  let added = 0;
  for (const f of found) {
    if (next.length >= DEX_MAX) break;
    if (have.has(f.url)) continue;
    have.add(f.url);
    next.push({ code: f.code, url: f.url, at: now });
    added++;
  }
  return added > 0 ? { list: next, added } : { list: list as DexEntry[], added: 0 };
}

/** 保存してあった図鑑を確かめる */
export function cleanDex(raw: unknown, ok: (url: string) => boolean): DexEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: DexEntry[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    if (out.length >= DEX_MAX) break;
    if (!e || typeof e !== "object") continue;
    const { code, url, at } = e as Record<string, unknown>;
    if (typeof code !== "string" || typeof url !== "string" || typeof at !== "number" || !Number.isFinite(at)) continue;
    if (!SHORTCODE.test(code) || url.length > MAX_URL || /\s/.test(url) || !ok(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({ code, url, at });
  }
  return out;
}

// ── はじめましてボタン

/** 1 日に送れるあいさつの数 */
export const HELLO_DAILY_MAX = 10;
/** あいさつした人を覚えておく数 */
export const HELLO_REMEMBER = 2000;

export type HelloLog = { greeted: string[]; day: string; count: number };

export const EMPTY_HELLO: HelloLog = { greeted: [], day: "", count: 0 };

/** この人にあいさつできるか（同じ人には 1 回だけ・1 日 10 回まで） */
export function canHello(log: HelloLog, pubkey: string, today: string): "ok" | "already" | "limit" {
  if (log.greeted.includes(pubkey)) return "already";
  if (log.day === today && log.count >= HELLO_DAILY_MAX) return "limit";
  return "ok";
}

/** あいさつしたことを足す（もとの記録は書き換えない） */
export function recordHello(log: HelloLog, pubkey: string, today: string): HelloLog {
  const greeted = [...log.greeted.filter((p) => p !== pubkey), pubkey].slice(-HELLO_REMEMBER);
  return { greeted, day: today, count: log.day === today ? log.count + 1 : 1 };
}

const HEX64 = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function cleanHelloLog(raw: unknown): HelloLog {
  if (!raw || typeof raw !== "object") return { ...EMPTY_HELLO, greeted: [] };
  const r = raw as Record<string, unknown>;
  const greeted = Array.isArray(r.greeted) ? r.greeted.filter((p): p is string => typeof p === "string" && HEX64.test(p)).slice(-HELLO_REMEMBER) : [];
  const day = typeof r.day === "string" && DAY.test(r.day) ? r.day : "";
  const count = typeof r.count === "number" && Number.isInteger(r.count) && r.count > 0 ? Math.min(r.count, 1000) : 0;
  return { greeted, day, count };
}

// ── 年間まとめ

export type YearSummary = {
  year: number;
  total: number;
  activeDays: number;
  /** 月ごとの投稿の数（12 個。0 が 1 月） */
  monthly: number[];
  /** いちばん投稿した月（0 が 1 月。なければ null） */
  bestMonth: number | null;
  /** 曜日ごとの数（7 個。0 が月曜） */
  weekdays: number[];
  /** いちばん投稿した曜日（0 が月曜。なければ null） */
  bestWeekday: number | null;
  /** その年でいちばん長く続いた連続投稿日数 */
  longest: number;
};

const argmax = (xs: number[]): number | null => {
  let best = 0;
  let at = -1;
  for (let i = 0; i < xs.length; i++)
    if (xs[i] > best) {
      best = xs[i];
      at = i;
    }
  return at < 0 ? null : at;
};

/** 日付（YYYY-MM-DD）ごとの投稿の数から、その年のまとめ */
export function yearSummary(counts: Iterable<[string, number]>, year: number): YearSummary {
  const monthly = new Array<number>(12).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  const posted: string[] = [];
  let total = 0;
  const prefix = `${year}-`;
  for (const [key, n] of counts) {
    if (!DAY.test(key) || !key.startsWith(prefix) || !(n > 0)) continue;
    const [y, m, d] = key.split("-").map(Number);
    total += n;
    monthly[m - 1] += n;
    weekdays[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7] += n;
    posted.push(key);
  }
  posted.sort();
  let longest = 0;
  let run = 0;
  let prev = "";
  for (const k of posted) {
    run = prev && shiftDay(prev, 1) === k ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = k;
  }
  return { year, total, activeDays: posted.length, monthly, bestMonth: argmax(monthly), weekdays, bestWeekday: argmax(weekdays), longest };
}
