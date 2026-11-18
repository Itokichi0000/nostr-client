// タイムラインの景色（遊び機能：ブロック高の時刻表示・新ブロックの区切り線・価格の天気・半減期カウントダウン）の計算。
// 通信・画面の部品を持たない（tests/unit/scene1.test.ts）。外部データの読み取りは lib/chainMath.ts、画面は components/scene

import { HALVING_INTERVAL, heightAtTime, priceChangePct, TARGET_BLOCK_SEC, type Anchor, type Price } from "./chainMath";

/** ビットコインのはじめのブロックの時刻（これより前の時刻に、ブロック高はない） */
const GENESIS_SEC = 1_231_006_505;
/** 先の時刻の投稿（時計のずれ・いたずら）は、ここまでだけブロック高にする */
const FUTURE_SLACK_SEC = TARGET_BLOCK_SEC;
/**
 * 対応表の外は、表のはしからここまでだけ推しはかる（それより離れると、10 分に 1 ブロックの数え方では何百ブロックもずれるので、ふつうの時刻を出す）。
 * 端末に覚えた古い表しかないとき（しばらく開いていなかった）も、最近の投稿に大きくずれた高さを出さない
 */
export const MAX_GUESS_SEC = 7 * 86400;

/**
 * 投稿の時刻 → ブロック高の札。1 つの数にまとめて返す（高さ × 2 ＋ 推しはかりなら 1。わからなければ -1）。
 * 置き場（zustand）の選び方から返すので、同じ中身なら同じ値（数）にして、行を描き直さない
 */
export function blockStampCode(atSec: number | undefined, anchors: Anchor[], nowSec: number): number {
  if (typeof atSec !== "number" || !Number.isFinite(atSec) || atSec < GENESIS_SEC || atSec > nowSec + FUTURE_SLACK_SEC) return -1;
  if (anchors.length === 0) return -1;
  let first = Infinity;
  let last = -Infinity;
  for (const a of anchors) {
    if (a.time < first) first = a.time;
    if (a.time > last) last = a.time;
  }
  if (atSec < first - MAX_GUESS_SEC || atSec > last + MAX_GUESS_SEC) return -1;
  const found = heightAtTime(atSec, anchors);
  if (!found || !Number.isSafeInteger(found.height) || found.height < 0) return -1;
  return found.height * 2 + (found.approx ? 1 : 0);
}

export function readBlockStamp(code: number): { height: number; approx: boolean } | null {
  return code < 0 ? null : { height: Math.floor(code / 2), approx: code % 2 === 1 };
}

/**
 * 対応表のうち、いちばん新しいブロックから高さが続いている分（抜けのない最近のブロック）。新しい順、max 個まで。
 * 区切り線は、この分にだけ引く（抜けのあるところに引くと「このあいだにブロックはなかった」と見えてしまう）
 */
export function recentRun(anchors: readonly Anchor[], max = 36): Anchor[] {
  const sorted = [...anchors].sort((a, b) => b.height - a.height);
  const out: Anchor[] = [];
  for (const a of sorted) {
    if (out.length >= max) break;
    const prev = out[out.length - 1];
    if (prev && prev.height === a.height) continue;
    if (prev && prev.height - a.height !== 1) break;
    out.push(a);
  }
  return out;
}

/** 区切り線 1 本：その行の上で見つかったブロック（続けて見つかったものは 1 本にまとめる。from ≦ to） */
export type BlockLine = { from: number; to: number };

/**
 * 一覧の行（新しい順）のどこに、ブロックの区切り線を引くか。行の id → その行の「上」に引く線。
 * ブロックの時刻より前に書かれた、いちばん新しい行の上に引く（どの行よりも新しいブロックは、いちばん上の行の上）。
 * どの行よりも古いブロックには引かない（まだ読み込んでいない投稿とのあいだ）
 */
export function blockLinesFor(rows: readonly { id: string; at: number }[], blocks: readonly Anchor[]): Map<string, BlockLine> {
  const out = new Map<string, BlockLine>();
  if (rows.length === 0) return out;
  for (const b of blocks) {
    const row = rows.find((r) => r.at <= b.time);
    if (!row) continue;
    const have = out.get(row.id);
    if (have) out.set(row.id, { from: Math.min(have.from, b.height), to: Math.max(have.to, b.height) });
    else out.set(row.id, { from: b.height, to: b.height });
  }
  return out;
}

/** 線を 1 つの文字にする（置き場に入れる形。同じ線なら同じ文字） */
export const lineKey = (l: BlockLine): string => `${l.from}:${l.to}`;

export function readLineKey(key: string | undefined): BlockLine | null {
  if (!key) return null;
  const [a, b] = key.split(":").map(Number);
  return Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b >= a ? { from: a, to: b } : null;
}

/**
 * 読んでいるあいだの線の決め直し：locked 番目までの行（見えている行と、その上）は前のまま、その下の行だけ新しい線にする
 * （見えている行やその上に線が増えると、読んでいる位置がずれる）。locked が -1 なら、全部を新しい線にする
 */
export function mergeLines(rows: readonly { id: string }[], prev: Readonly<Record<string, string>>, next: ReadonlyMap<string, BlockLine>, locked: number): Record<string, string> {
  const out: Record<string, string> = {};
  rows.forEach((r, i) => {
    if (i <= locked) {
      if (Object.hasOwn(prev, r.id)) out[r.id] = prev[r.id];
      return;
    }
    const line = next.get(r.id);
    if (line) out[r.id] = lineKey(line);
  });
  return out;
}

export function sameLines(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}

/** いまの半減期の区間の進みぐあい（0〜1）と、区間の中で何ブロック目か・何回目の半減期のあとか */
export function halvingProgress(height: number): { done: number; ratio: number; era: number } | null {
  if (!Number.isSafeInteger(height) || height < 0) return null;
  const done = height % HALVING_INTERVAL;
  return { done, ratio: done / HALVING_INTERVAL, era: Math.floor(height / HALVING_INTERVAL) };
}

/** 目安の残りの日数（切り上げ。1 日より短ければ 1） */
export function daysUntil(etaSec: number, nowSec: number): number {
  return Math.max(1, Math.ceil((etaSec - nowSec) / 86400));
}

/** 24 時間の価格の変わり方（%）。ドルがあればドル、なければ円で比べる（同じ通貨どうし）。比べられなければ null */
export function dayChangePct(price: Price | null, dayAgo: Price | null): number | null {
  if (!price || !dayAgo) return null;
  return priceChangePct(price.usd, dayAgo.usd) ?? priceChangePct(price.jpy, dayAgo.jpy);
}

/** 変わり方の文字（+2.1%・-0.4%・±0.0%） */
export function pctText(pct: number): string {
  const v = Math.round(pct * 10) / 10;
  if (v === 0) return "±0.0%";
  return `${v > 0 ? "+" : "-"}${Math.abs(v).toFixed(1)}%`;
}

/** sats を BTC の文字にする（末尾の 0 は落とす。312,500,000 → 3.125） */
export function btcText(sats: number): string {
  let s = (sats / 100_000_000).toFixed(8);
  while (s.endsWith("0")) s = s.slice(0, -1);
  return s.endsWith(".") ? s.slice(0, -1) : s;
}
