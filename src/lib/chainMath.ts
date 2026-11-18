// ビットコインの外部データ（ブロック高・価格・半減期）の計算と、API の返事の読み取り。通信・画面の部品を持たない
// （tests/unit/chainMath.test.ts）。通信は lib/chain.ts

/** 半減期の間隔（ブロック） */
export const HALVING_INTERVAL = 210_000;
/** ブロックの間の目安（秒） */
export const TARGET_BLOCK_SEC = 600;

const isHeight = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v < 100_000_000;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 1_230_000_000 && v < 10_000_000_000;

/** 次の半減期のブロック高（ちょうどその高さのブロックから、報酬が半分になる） */
export function nextHalvingHeight(height: number): number {
  return (Math.floor(height / HALVING_INTERVAL) + 1) * HALVING_INTERVAL;
}

/** 次の半減期まで：残りのブロック数と、目安の時刻（秒）。blockSec：ブロックの間の目安 */
export function halvingCountdown(height: number, nowSec: number, blockSec = TARGET_BLOCK_SEC): { at: number; blocksLeft: number; eta: number } | null {
  if (!isHeight(height) || !Number.isFinite(nowSec)) return null;
  const at = nextHalvingHeight(height);
  const blocksLeft = at - height;
  return { at, blocksLeft, eta: Math.round(nowSec + blocksLeft * blockSec) };
}

/** いまのブロック報酬（sats）。高さ 0 で 50 BTC、半減期ごとに半分（切り捨て） */
export function blockSubsidySats(height: number): number {
  const halvings = Math.floor(height / HALVING_INTERVAL);
  if (halvings >= 64) return 0;
  return Math.floor(5_000_000_000 / 2 ** halvings);
}

export type Price = { time: number; usd: number | null; jpy: number | null };

const money = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e13 ? v : null);

/** /api/v1/prices の返事（{ time, USD, JPY, … }）を読む。形が違えば null */
export function parsePrices(json: unknown): Price | null {
  if (!json || typeof json !== "object") return null;
  const j = json as Record<string, unknown>;
  const usd = money(j.USD);
  const jpy = money(j.JPY);
  if (usd === null && jpy === null) return null;
  return { time: isTime(j.time) ? j.time : 0, usd, jpy };
}

/** 端末に覚えた価格（{ time, usd, jpy }）を確かめる */
export function cleanPrice(v: unknown): Price | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  const usd = money(p.usd);
  const jpy = money(p.jpy);
  if (usd === null && jpy === null) return null;
  return { time: isTime(p.time) ? p.time : 0, usd, jpy };
}

/** /api/v1/historical-price の返事（{ prices: [{ time, USD, JPY }] }）から、はじめの 1 つを読む */
export function parseHistoricalPrice(json: unknown): Price | null {
  if (!json || typeof json !== "object") return null;
  const list = (json as { prices?: unknown }).prices;
  if (!Array.isArray(list) || list.length === 0) return null;
  return parsePrices(list[0]);
}

/** 価格の変わり方（%）。前の値がなければ null */
export function priceChangePct(now: number | null | undefined, before: number | null | undefined): number | null {
  if (typeof now !== "number" || typeof before !== "number" || !(before > 0) || !Number.isFinite(now)) return null;
  return ((now - before) / before) * 100;
}

/** 時刻とブロック高の組（対応表の 1 行） */
export type Anchor = { height: number; time: number };

/** /api/v1/blocks の返事（[{ height, timestamp }, …]）を読む */
export function parseBlocks(json: unknown): Anchor[] {
  if (!Array.isArray(json)) return [];
  const out: Anchor[] = [];
  for (const b of json.slice(0, 40)) {
    if (!b || typeof b !== "object") continue;
    const { height, timestamp } = b as { height?: unknown; timestamp?: unknown };
    if (isHeight(height) && isTime(timestamp)) out.push({ height, time: timestamp });
  }
  return out;
}

/** /api/v1/mining/blocks/timestamp/:ts の返事（{ height, timestamp: "2023-11-14T21:51:06.000Z" }）を読む */
export function parseBlockAtTime(json: unknown): Anchor | null {
  if (!json || typeof json !== "object") return null;
  const { height, timestamp } = json as { height?: unknown; timestamp?: unknown };
  const time = typeof timestamp === "string" ? Math.floor(Date.parse(timestamp) / 1000) : timestamp;
  return isHeight(height) && isTime(time) ? { height, time } : null;
}

/** 対応表に足す（高さごとに 1 つ、高さの順、新しいほうから max 個まで） */
export function mergeAnchors(have: Anchor[], more: Anchor[], max = 240): Anchor[] {
  const byHeight = new Map<number, number>();
  for (const a of [...have, ...more]) if (isHeight(a.height) && isTime(a.time)) byHeight.set(a.height, a.time);
  return [...byHeight.entries()]
    .map(([height, time]) => ({ height, time }))
    .sort((a, b) => a.height - b.height)
    .slice(-max);
}

/** この時間（秒）より離れた対応からの推しはかりは「約」とする */
export const APPROX_BEYOND_SEC = 2 * 3600;

/**
 * 時刻（秒）からブロック高を出す。対応表の 2 つのあいだなら、その時刻より前でいちばん新しいブロック。
 * 表の外は、いちばん近い対応から 10 分に 1 ブロックで推しはかる（approx：推しはかり）。表が空なら null
 */
export function heightAtTime(timeSec: number, anchors: Anchor[]): { height: number; approx: boolean } | null {
  if (!Number.isFinite(timeSec) || anchors.length === 0) return null;
  const sorted = [...anchors].sort((a, b) => a.height - b.height);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const guess = (from: Anchor): { height: number; approx: boolean } => {
    const height = Math.max(0, from.height + Math.floor((timeSec - from.time) / TARGET_BLOCK_SEC));
    return { height, approx: Math.abs(timeSec - from.time) > TARGET_BLOCK_SEC * 2 };
  };
  if (timeSec >= last.time) return guess(last);
  if (timeSec < first.time) return guess(first);
  // 表の中：その時刻より前でいちばん新しい対応。となりの対応と高さが続いていれば、その高さそのもの
  let below = first;
  let above = last;
  for (const a of sorted) {
    if (a.time <= timeSec && a.height >= below.height) below = a;
    if (a.time > timeSec && a.height < above.height) above = a;
  }
  if (above.height - below.height <= 1) return { height: below.height, approx: false };
  // あいだが抜けているとき：2 つの対応のあいだを時刻で按分する
  const span = above.time - below.time;
  const height = span > 0 ? below.height + Math.floor(((timeSec - below.time) / span) * (above.height - below.height)) : below.height;
  return { height, approx: Math.min(timeSec - below.time, above.time - timeSec) > APPROX_BEYOND_SEC };
}

/** 対応表に、この時刻の近く（APPROX_BEYOND_SEC 以内）の対応があるか */
export function hasAnchorNear(timeSec: number, anchors: Anchor[]): boolean {
  return anchors.some((a) => Math.abs(a.time - timeSec) <= APPROX_BEYOND_SEC);
}

/** 価格の 24 時間の変わり方から決める「天気」（遊び機能「価格で天気が変わる」。絵にするだけで、売り買いの助言ではない） */
export type PriceWeather = "clear" | "sunny" | "cloudy" | "rain" | "storm";
/** 大きく動いた・少し動いたの境目（%） */
export const WEATHER_BIG_PCT = 5;
export const WEATHER_SMALL_PCT = 1;

/** 変わり方（%）→ 天気。大きく上げ：快晴、少し上げ：晴れ、横ばい：くもり、少し下げ：雨、大きく下げ：雷雨。変わり方がわからなければ null */
export function priceWeather(pct: number | null | undefined): PriceWeather | null {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return null;
  if (pct >= WEATHER_BIG_PCT) return "clear";
  if (pct >= WEATHER_SMALL_PCT) return "sunny";
  if (pct > -WEATHER_SMALL_PCT) return "cloudy";
  if (pct > -WEATHER_BIG_PCT) return "rain";
  return "storm";
}
