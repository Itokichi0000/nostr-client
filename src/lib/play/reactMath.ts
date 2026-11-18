// 反応と通知の演出（遊び機能のまとまり react4）の決まった計算。画面の部品・保存の部品を持たない（tests/unit/reactMath.test.ts）。
// - 燃える投稿：反応の数と投稿の古さから、炎の段階（burnLevel）
// - Zap の着信音と振動：受け取った額の段階（zapTier）
// - 連打リアクション：独自タグ noroshi-count の読み書き（rapidCount・rapidTag）
// - 合いの手：文字のリアクションの定型の並び（cleanChimes・parseChimes）
// - リアクションの雨：届いたリアクションの中身を、降らせる絵文字にする（rainGlyph）
// - 割り勘 Zap：合計の額を、重みで分ける（splitSats）
// - 今日の焚き火：1 日の数から火の大きさ（fireHeat）・次に知らせる時刻（nextDailyAt）
// - 投げ銭の瓶：NIP-75 の Zap ゴール（kind 9041）の読み書き（parseGoal・goalTags）と、たまり具合（jarFill）
//
// このファイルは何も import しない（ユニットテストから、そのまま読む）

// ── 燃える投稿 ──────────────────────────────────────────────

/** 炎の段階。0 は燃えていない。1 くすぶり中・2 のろし中・3 大炎上・4 天まで届く */
export type BurnLevel = 0 | 1 | 2 | 3 | 4;

/** 段階ごとの反応の数（リアクション・リポスト・返信の合計）の下限 */
export const BURN_STEPS = [5, 10, 30, 100] as const;
/** くすぶり中・のろし中は、書かれて 3 時間まで（前からの「のろし中」と同じ） */
export const BURN_SHORT_SEC = 3 * 3600;
/** 大炎上・天まで届くは、書かれて 24 時間まで（大きな火は長く燃える） */
export const BURN_LONG_SEC = 24 * 3600;

/** 段階の名前（出すところで t() を通す） */
export const BURN_LABELS: Record<Exclude<BurnLevel, 0>, string> = {
  1: "くすぶり中", // i18n-ignore
  2: "のろし中", // i18n-ignore
  3: "大炎上", // i18n-ignore
  4: "天まで届く", // i18n-ignore
};

const finite = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? n : 0);

/** 反応の数と、書かれてからの秒から、炎の段階を決める（燃える投稿がオンのとき） */
export function burnLevel(reactions: number, ageSec: number): BurnLevel {
  const n = Math.max(0, finite(reactions));
  const age = finite(ageSec);
  // 時計のずれで少し先の投稿は「いま書かれた」とみなす。古すぎるものは燃やさない
  if (age > BURN_LONG_SEC) return 0;
  const young = age <= BURN_SHORT_SEC;
  if (n >= BURN_STEPS[3]) return 4;
  if (n >= BURN_STEPS[2]) return 3;
  if (!young) return 0;
  if (n >= BURN_STEPS[1]) return 2;
  if (n >= BURN_STEPS[0]) return 1;
  return 0;
}

/** 燃える投稿がオフのとき：前からの「のろし中」（3 時間で 10 件から）だけ */
export function legacyHot(reactions: number, ageSec: number): BurnLevel {
  return finite(ageSec) <= BURN_SHORT_SEC && finite(reactions) >= BURN_STEPS[1] ? 2 : 0;
}

// ── Zap の着信音と振動 ─────────────────────────────────────

/** 受け取った Zap の段階（1：1,000 sats 未満、2：1 万 sats 未満、3：それより上） */
export type ZapTier = 1 | 2 | 3;

export function zapTier(sats: number): ZapTier {
  const n = finite(sats);
  return n >= 10_000 ? 3 : n >= 1000 ? 2 : 1;
}

/** 段階ごとに、震え（lib/feedback.ts の zap）に渡す額。ビリビリの回数が 3・7・9 回になる */
export const ZAP_TIER_FEEL: Record<ZapTier, number> = { 1: 21, 2: 1000, 3: 10_000 };

// ── 連打リアクション ────────────────────────────────────────

/** 連打の回数のタグ（kind 7 に付ける。1〜100） */
export const RAPID_TAG = "noroshi-count";
export const RAPID_MAX = 100;

/** kind 7 のタグから、連打の回数を読む（なければ・形が違えば null） */
export function rapidCount(tags: unknown): number | null {
  if (!Array.isArray(tags)) return null;
  for (const t of tags) {
    if (!Array.isArray(t) || t[0] !== RAPID_TAG) continue;
    const v = t[1];
    if (typeof v !== "string" || !/^[0-9]{1,3}$/.test(v)) return null;
    const n = Number(v);
    return n >= 1 && n <= RAPID_MAX ? n : null;
  }
  return null;
}

/** 連打の回数のタグを作る（1〜100 に収める） */
export function rapidTag(n: number): string[] {
  const v = Math.max(1, Math.min(RAPID_MAX, Math.floor(finite(n)) || 1));
  return [RAPID_TAG, String(v)];
}

// ── 合いの手 ────────────────────────────────────────────────

/** はじめの並び（設定で変えられる。出すときは打ったまま送るので、訳さない） */
export const DEFAULT_CHIMES = ["わかる", "それな", "えらい", "草", "天才", "おつ", "すき", "ほんとそれ"]; // i18n-ignore
export const MAX_CHIMES = 12;
export const MAX_CHIME_CHARS = 12;

/** 文字の数（絵文字・サロゲートペアを 1 つと数える） */
const charCount = (s: string) => Array.from(s).length;

/**
 * 合いの手の並びを確かめる：前後の空白を取り、空・長すぎるもの・重なり・リアクションで意味のある記号（+・-）・
 * カスタム絵文字の形（:name:）を捨てて、12 個まで
 */
export function cleanChimes(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    // 見えない文字・改行を取る
    const s = raw.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/g, "").trim();
    if (!s || s === "+" || s === "-" || charCount(s) > MAX_CHIME_CHARS) continue;
    if (/^:[a-zA-Z0-9_+-]{1,40}:$/.test(s)) continue;
    if (out.includes(s)) continue;
    out.push(s);
    if (out.length >= MAX_CHIMES) break;
  }
  return out;
}

/** 設定の入力欄の文（読点・カンマ・改行で区切る）を並びにする */
export function parseChimes(text: string): string[] {
  return cleanChimes(String(text ?? "").slice(0, 600).split(/[、,，\n]/));
}

// ── リアクションの雨 ────────────────────────────────────────

/** 1 回に降らせる絵文字の種類の上限 */
export const RAIN_MAX_GLYPHS = 6;

/**
 * 届いたリアクションの中身（kind 7 の content）を、降らせる絵文字にする。+・空はハート、- は降らせない。
 * カスタム絵文字（:name:）は絵を粒にできないので降らせない（null）。長すぎる文字も降らせない
 */
export function rainGlyph(content: unknown): string | null {
  if (typeof content !== "string") return null;
  const s = content.trim();
  if (s === "" || s === "+" || s === "♥") return "❤️";
  if (s === "-") return null;
  if (/^:[a-zA-Z0-9_+-]+:$/.test(s)) return null;
  if (s.length > 16 || charCount(s) > 4) return null;
  return s;
}

/** たまっている絵文字に 1 つ足す（重ならないように、上限まで） */
export function addRainGlyph(list: string[], glyph: string | null): string[] {
  if (!glyph || list.includes(glyph) || list.length >= RAIN_MAX_GLYPHS) return list;
  return [...list, glyph];
}

/** まとめて届いた数から、雨の強さ（1〜3） */
export const rainStrength = (n: number): 1 | 2 | 3 => (n >= 6 ? 3 : n >= 3 ? 2 : 1);

// ── 割り勘 Zap ──────────────────────────────────────────────

/** 割り勘で分ける人の上限（自分で足せるのは、もとの相手のほかに 4 人） */
export const MAX_SPLIT_PEOPLE = 5;
/** 1 人の重み（1〜5） */
export const MAX_SPLIT_WEIGHT = 5;

/**
 * 合計 total sats を、重み（weights）で分ける。だれも 1 sats 未満にならないように、端数は端数の大きい人から 1 つずつ。
 * 足すと必ず total になる。分けられない（total が人数より少ない・重みがおかしい）ときは null
 */
export function splitSats(total: number, weights: number[]): number[] | null {
  const sum = Math.floor(finite(total));
  if (weights.length === 0 || weights.length > MAX_SPLIT_PEOPLE) return null;
  const w = weights.map((x) => Math.floor(finite(x)));
  if (w.some((x) => x < 1 || x > MAX_SPLIT_WEIGHT)) return null;
  if (sum < weights.length) return null;
  const all = w.reduce((a, b) => a + b, 0);
  // まず全員に 1 sats、残りを重みで分ける
  const rest = sum - w.length;
  const raw = w.map((x) => (rest * x) / all);
  const out = raw.map((x) => 1 + Math.floor(x));
  let left = sum - out.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i] += 1;
  return out;
}

// ── 今日の焚き火 ────────────────────────────────────────────

/** 1 日の数（lib/statsMath.ts の DayStats と同じ形。ここでは import しない） */
export type DayCounts = { posts: number; reactions: number; replies: number; zapsIn: number; satsIn: number; zapsOut: number; satsOut: number };

/** 火の大きさ（0：まだ火がない、1：小さな火、2：焚き火、3：大きな焚き火、4：キャンプファイヤー） */
export type FireHeat = 0 | 1 | 2 | 3 | 4;

export const FIRE_LABELS: Record<FireHeat, string> = {
  0: "まだ火がついていません", // i18n-ignore
  1: "小さな火", // i18n-ignore
  2: "焚き火", // i18n-ignore
  3: "大きな焚き火", // i18n-ignore
  4: "キャンプファイヤー", // i18n-ignore
};

/** その日の数から、火の点（投稿 2・返信 2・反応 1・もらった Zap 3・送った Zap 2） */
export function fireScore(d: Partial<DayCounts> | null | undefined): number {
  if (!d) return 0;
  return finite(d.posts) * 2 + finite(d.replies) * 2 + finite(d.reactions) + finite(d.zapsIn) * 3 + finite(d.zapsOut) * 2;
}

export function fireHeat(d: Partial<DayCounts> | null | undefined): FireHeat {
  const s = fireScore(d);
  return s >= 60 ? 4 : s >= 25 ? 3 : s >= 8 ? 2 : s > 0 ? 1 : 0;
}

/** 夜の知らせの時（初期 21 時） */
export const DAILY_HOUR = 21;

/**
 * 次に「今日の焚き火」を知らせる時刻（UNIX 秒）。nowSec：いま、hour：その日の何時（端末の時刻）、offsetMin：端末の時刻が UTC より何分進んでいるか。
 * いまの時刻がその時を過ぎていたら、次の日
 */
export function nextDailyAt(nowSec: number, hour: number, offsetMin: number): number {
  const h = Math.max(0, Math.min(23, Math.floor(finite(hour))));
  const off = Math.floor(finite(offsetMin)) * 60;
  const local = Math.floor(finite(nowSec)) + off;
  const dayStart = local - (((local % 86400) + 86400) % 86400);
  let at = dayStart + h * 3600;
  if (at <= local) at += 86400;
  return at - off;
}

// ── 投げ銭の瓶（NIP-75 の Zap ゴール） ──────────────────────

export const GOAL_KIND = 9041;
/** 目標の額の上限（sats。2,100 万 BTC） */
export const MAX_GOAL_SATS = 21e14;
export const MAX_GOAL_TITLE = 120;
export const MAX_GOAL_RELAYS = 6;

export type Goal = {
  id: string;
  pubkey: string;
  title: string;
  /** 目標の額（sats） */
  sats: number;
  createdAt: number;
  /** 締め切り（UNIX 秒。NIP-75 の closed_at。ないときは締め切りなし） */
  closedAt?: number;
  summary?: string;
  relays: string[];
};

type RawEvent = { id?: unknown; kind?: unknown; pubkey?: unknown; content?: unknown; tags?: unknown; created_at?: unknown };

const HEX64 = /^[0-9a-f]{64}$/;

/** Zap ゴール（kind 9041）を読む。形が違えば null */
export function parseGoal(ev: RawEvent | null | undefined): Goal | null {
  if (!ev || ev.kind !== GOAL_KIND) return null;
  if (typeof ev.id !== "string" || !HEX64.test(ev.id) || typeof ev.pubkey !== "string" || !HEX64.test(ev.pubkey)) return null;
  if (!Array.isArray(ev.tags)) return null;
  const tags = ev.tags.filter((t): t is string[] => Array.isArray(t) && t.every((x) => typeof x === "string"));
  const tag = (name: string) => tags.find((t) => t[0] === name)?.[1];
  const amount = tag("amount");
  if (!amount || !/^[0-9]{4,19}$/.test(amount)) return null;
  const sats = Math.floor(Number(amount) / 1000);
  if (!(sats >= 1 && sats <= MAX_GOAL_SATS)) return null;
  const title = typeof ev.content === "string" ? ev.content.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, MAX_GOAL_TITLE) : "";
  if (!title) return null;
  const closed = tag("closed_at");
  const closedAt = closed && /^[0-9]{1,12}$/.test(closed) ? Number(closed) : undefined;
  const summaryRaw = tag("summary");
  const summary = summaryRaw ? summaryRaw.trim().slice(0, 300) : undefined;
  const relays = (tags.find((t) => t[0] === "relays") ?? []).slice(1).filter((r) => /^wss?:\/\/[^\s]{1,200}$/.test(r)).slice(0, MAX_GOAL_RELAYS);
  const createdAt = typeof ev.created_at === "number" && Number.isFinite(ev.created_at) ? ev.created_at : 0;
  return { id: ev.id, pubkey: ev.pubkey, title, sats, createdAt, closedAt, summary: summary || undefined, relays };
}

/** Zap ゴールのタグを作る（NIP-75：amount はミリ sats、relays は Zap の受領を読むリレー） */
export function goalTags(g: { sats: number; relays: string[]; closedAt?: number; summary?: string }): string[][] {
  const sats = Math.max(1, Math.min(MAX_GOAL_SATS, Math.floor(finite(g.sats))));
  const tags: string[][] = [
    ["relays", ...g.relays.slice(0, MAX_GOAL_RELAYS)],
    ["amount", String(sats * 1000)],
    ["alt", `Zap goal: ${sats} sats`],
  ];
  if (g.closedAt && Number.isFinite(g.closedAt)) tags.push(["closed_at", String(Math.floor(g.closedAt))]);
  if (g.summary && g.summary.trim()) tags.push(["summary", g.summary.trim().slice(0, 300)]);
  return tags;
}

/** まだ受け付けているか（締め切り前） */
export const goalOpen = (g: Goal, nowSec: number): boolean => !g.closedAt || g.closedAt > nowSec;

/** 瓶のたまり具合（0〜1。目標をこえても 1） */
export function jarFill(raised: number, target: number): number {
  const t = finite(target);
  if (t <= 0) return 0;
  return Math.max(0, Math.min(1, finite(raised) / t));
}

/**
 * 受領を数える：同じ Zap リクエスト（requestId）は 1 回だけ。返すのは合計の sats と、数えたリクエストの数
 */
export function sumGoalZaps(zaps: { requestId: string; sats: number; eventId?: string }[], goalId: string): { sats: number; count: number } {
  const seen = new Set<string>();
  let sats = 0;
  for (const z of zaps) {
    if (z.eventId !== goalId || seen.has(z.requestId)) continue;
    const n = finite(z.sats);
    if (n <= 0 || n > MAX_GOAL_SATS) continue;
    seen.add(z.requestId);
    sats += n;
  }
  return { sats, count: seen.size };
}
