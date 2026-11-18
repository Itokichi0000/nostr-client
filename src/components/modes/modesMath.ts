// 表示モード（modes1）の計算。画面の部品・保存の部品・@/ の値を import しない（ユニットテストからそのまま読む。tests/unit/modes1.test.ts）
import { sha256 } from "@noble/hashes/sha2.js";

/** 日本時間（UTC+9） */
const JST_OFFSET = 9 * 3600;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDateKey(sec: number): string {
  const d = new Date((sec + JST_OFFSET) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 日本時間の「きのう」の始まりと終わり（秒。start 以上・end 未満） */
export function jstYesterday(nowSec: number): { start: number; end: number } {
  const local = nowSec + JST_OFFSET;
  const todayStart = local - (((local % 86400) + 86400) % 86400) - JST_OFFSET;
  return { start: todayStart - 86400, end: todayStart };
}

/** 日本時間の日時の部品 */
export function jstParts(sec: number): { y: number; mo: number; d: number; wd: number; h: number; mi: number; s: number } {
  const t = new Date((sec + JST_OFFSET) * 1000);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds() };
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** バイト列の base64（パディングなし）。Buffer・btoa を使わない（iPhone でも同じ答え） */
export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += B64[n & 63];
  }
  return out;
}

/**
 * 2 ちゃんねるモードの ID：公開鍵と日付（日本時間）の SHA-256 を base64 にした頭 8 文字。
 * だれが見ても同じで、日ごとに変わる（同じ人でも、きのうと今日の ID は違う）
 */
export function chanId(pubkey: string, sec: number): string {
  const bytes = sha256(new TextEncoder().encode(`noroshi-2ch:${pubkey.toLowerCase()}:${jstDateKey(sec)}`));
  return base64(bytes).slice(0, 8);
}

/** 2 ちゃんねるモードの日付（「2026/11/17(火) 12:34:56」の形。曜日の名前は渡す） */
export function chanDate(sec: number, weekdays: readonly string[]): string {
  const p = jstParts(sec);
  return `${p.y}/${pad(p.mo)}/${pad(p.d)}(${weekdays[p.wd] ?? ""}) ${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`;
}

/** パソコン通信モードの番号（4 桁にそろえる。1 万からはそのまま） */
export function pasocomNo(n: number): string {
  return `No.${pad(Math.max(0, Math.floor(n)), 4)}`;
}

/** パソコン通信モードの日時（日本時間「26/11/17 12:34」） */
export function pasocomDate(sec: number): string {
  const p = jstParts(sec);
  return `${pad(p.y % 100)}/${pad(p.mo)}/${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}`;
}

/** 本文の 1 行目（空の行は飛ばす。前後の空白をつめ、max 文字を超えたら「…」）。行が 1 つもなければ空 */
export function firstLine(text: string, max = 80): string {
  for (const raw of text.split("\n")) {
    const line = raw.split(/\s/).filter(Boolean).join(" ");
    if (line) return [...line].length > max ? `${[...line].slice(0, max).join("")}…` : line;
  }
  return "";
}

/** 1 行目のほかに、まだ文があるか */
export function hasMoreLines(text: string): boolean {
  let seen = false;
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    if (seen) return true;
    seen = true;
  }
  return false;
}

export type Points = { likes: number; reposts: number; zapSats: number };

/** Zap の点（額が大きくても伸びすぎないように平方根。21 sats で 1 点、2,100 sats で 15 点） */
export function zapPoints(sats: number): number {
  if (!Number.isFinite(sats) || sats <= 0) return 0;
  return Math.floor(Math.sqrt(sats) / 3);
}

/** Hacker News モードの点：反応（いいね・リアクション＋リポスト）＋Zap の点 */
export function hnPoints(s: Points | undefined): number {
  if (!s) return 0;
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return n(s.likes) + n(s.reposts) + zapPoints(s.zapSats);
}

/** 並べる強さ（HN の数え方に近い形）：点が多いほど上、古くなるほど下がる。点のない新しい投稿も並ぶように +1 */
export function hnRank(points: number, ageSec: number): number {
  const hours = Math.max(0, ageSec) / 3600;
  return (Math.max(0, points) + 1) / Math.pow(hours + 2, 1.5);
}

/** 点と新しさで並べる（強さが同じなら新しい順・id の順）。並べた id を返す */
export function hnOrder(items: readonly { id: string; points: number; createdAt: number }[], nowSec: number): string[] {
  return items
    .map((it) => ({ it, r: hnRank(it.points, nowSec - it.createdAt) }))
    .sort((a, b) => b.r - a.r || b.it.createdAt - a.it.createdAt || (a.it.id < b.it.id ? -1 : 1))
    .map((x) => x.it.id);
}

/** 朝刊モード：一面（点のいちばん多いもの。同じ点なら早く書かれたもの）と、残り（点の多い順・同じなら新しい順） */
export function newspaperLayout<T extends { id: string; points: number; createdAt: number }>(items: readonly T[]): { front: T | null; rest: T[] } {
  if (items.length === 0) return { front: null, rest: [] };
  let front = items[0];
  for (const it of items) if (it.points > front.points || (it.points === front.points && it.createdAt < front.createdAt)) front = it;
  const rest = items.filter((it) => it !== front).sort((a, b) => b.points - a.points || b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
  return { front, rest };
}

/** 番号（古いものから 1、2、3…）。events は新しい順で渡す。id → 番号 */
export function numberOldestFirst(ids: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  ids.forEach((id, i) => out.set(id, ids.length - i));
  return out;
}

export type TerminalCommand =
  | { cmd: "post"; text: string }
  | { cmd: "like"; n: number }
  | { cmd: "open"; n: number }
  | { cmd: "help" }
  | { cmd: "clear" }
  | { cmd: "empty" }
  | { cmd: "bad"; name: string; usage?: string };

/** ターミナルモードのコマンドを読む。番号は「[12]」の 12（# を付けてもよい）。zap など知らないものは bad */
export function parseTerminal(line: string): TerminalCommand {
  const s = line.trim().replace(/^\$\s?/, "");
  if (!s) return { cmd: "empty" };
  const sp = s.search(/\s/);
  const name = (sp < 0 ? s : s.slice(0, sp)).toLowerCase();
  const rest = sp < 0 ? "" : s.slice(sp + 1).trim();
  const num = () => {
    const m = /^#?(\d{1,6})$/.exec(rest);
    return m ? Number(m[1]) : NaN;
  };
  switch (name) {
    case "post":
      return rest ? { cmd: "post", text: rest } : { cmd: "bad", name, usage: "post <text>" };
    case "like":
    case "open": {
      const n = num();
      return Number.isInteger(n) && n > 0 ? { cmd: name, n } : { cmd: "bad", name, usage: `${name} <n>` };
    }
    case "help":
    case "?":
      return { cmd: "help" };
    case "clear":
      return { cmd: "clear" };
    default:
      return { cmd: "bad", name: name.slice(0, 20) };
  }
}

/** RPG モード：長い本文をウィンドウに入る長さごとに分ける（改行・句読点のあとで切れるなら、そこで切る） */
export function rpgPages(text: string, perPage = 70): string[] {
  const chars = [...text.trim()];
  if (chars.length === 0) return [""];
  const pages: string[] = [];
  let i = 0;
  while (i < chars.length) {
    let end = Math.min(chars.length, i + perPage);
    if (end < chars.length) {
      // 後ろの半分のうち、最後の改行・句読点のあとで切る
      for (let j = end; j > i + Math.floor(perPage / 2); j--) {
        if ("\n。、！？!?．.".includes(chars[j - 1])) { // i18n-ignore（句読点）
          end = j;
          break;
        }
      }
    }
    const page = chars.slice(i, end).join("").trim();
    if (page) pages.push(page);
    i = end;
  }
  return pages.length > 0 ? pages : [""];
}
