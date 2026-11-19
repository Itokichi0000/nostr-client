// ビットコインの外部データ：最新のブロック高・新しいブロックの知らせ・価格・時刻とブロック高の対応（mempool.space の公開 API）。
// 計算と返事の読み取りは chainMath.ts。
//
// 決まり：
// - **使う機能がオンで、その画面が見えていて、アプリが前にあるあいだだけ**問い合わせる（useChainWatch）。
//   だれも使っていなければ、どこにも問い合わせない（開いた人の IP を外に知らせない）
// - 取れなかったら、だまって何もしない（前の値のまま。画面は値がなければ出さない）
// - 返事は時間（8 秒）と大きさの上限つきで読み、転送は受けない（lib/safeFetch.ts）
// - 価格と対応表は端末に覚える（開き直してもすぐ出せる）。ブロック高は覚えない（最初に読んだ高さでは「新しいブロック」としない）
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState } from "react-native";
import { create } from "zustand";

import { cleanPrice, mergeAnchors, parseBlocks, parseHistoricalPrice, parsePrices, type Anchor, type Price } from "./chainMath";
import { kv } from "./kv";
import { fetchNoRedirect, readTextUpTo, timeoutSignal } from "./safeFetch";

const API = "https://mempool.space/api";
const CACHE_KEY = "noroshi.chain.v1";
const TIP_MS = 60_000;
const PRICE_MS = 10 * 60_000;
const DAY_AGO_MS = 60 * 60_000;
const TIMEOUT_MS = 8000;
/** 端末に覚えた価格を使うのは、ここまで（古い価格を「いまの価格」として出さない） */
const PRICE_FRESH_SEC = 6 * 3600;

/** 何を見張るか。tip：ブロック高、blocks：ブロックの時刻（時刻とブロック高の対応）、price：価格と 24 時間前の価格 */
type ChainWant = "tip" | "blocks" | "price";

type ChainState = {
  /** いちばん新しいブロックの高さ（まだ読めていなければ null） */
  height: number | null;
  price: Price | null;
  /** 24 時間前の価格（変わり方を出すため） */
  dayAgo: Price | null;
  /** 時刻とブロック高の対応表 */
  anchors: Anchor[];
};

function restore(): Pick<ChainState, "price" | "dayAgo" | "anchors"> {
  try {
    const raw = kv.getItem(CACHE_KEY);
    if (!raw) return { price: null, dayAgo: null, anchors: [] };
    const j = JSON.parse(raw) as { price?: unknown; anchors?: unknown };
    const fresh = (p: Price | null) => (p && p.time > Date.now() / 1000 - PRICE_FRESH_SEC ? p : null);
    const price = fresh(cleanPrice(j.price));
    return { price, dayAgo: null, anchors: mergeAnchors([], Array.isArray(j.anchors) ? (j.anchors as Anchor[]) : []) };
  } catch {
    return { price: null, dayAgo: null, anchors: [] };
  }
}

export const useChain = create<ChainState>()(() => ({ height: null, ...restore() }));

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const { price, anchors } = useChain.getState();
    try {
      kv.setItem(CACHE_KEY, JSON.stringify({ price, anchors }));
    } catch {}
  }, 1500);
}

/** JSON を取る。取れない・形が読めない・大きすぎるときは null（投げない） */
async function getJson(path: string, maxBytes: number): Promise<unknown> {
  try {
    const res = await fetchNoRedirect(`${API}${path}`, { signal: timeoutSignal(TIMEOUT_MS) });
    if (!res.ok) return null;
    const { text, cut } = await readTextUpTo(res, maxBytes);
    if (cut) return null;
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const blockListeners = new Set<(height: number) => void>();

/** 新しいブロックが掘られたら呼ぶ（最初に読んだ高さでは呼ばない）。返り値で外す */
export function onNewBlock(fn: (height: number) => void): () => void {
  blockListeners.add(fn);
  return () => {
    blockListeners.delete(fn);
  };
}

async function pollTip() {
  const height = await getJson("/blocks/tip/height", 32);
  if (typeof height !== "number" || !Number.isSafeInteger(height) || height <= 0) return;
  const prev = useChain.getState().height;
  if (prev !== null && height <= prev) return;
  useChain.setState({ height });
  if (prev !== null) {
    // 聞き手の側で外して付け直しても止まらないよう、写しを回す
    for (const fn of [...blockListeners]) {
      try {
        fn(height);
      } catch {
        // 聞き手のエラーで見張りを止めない
      }
    }
  }
  if (wants.blocks > 0) void pollBlocks();
}

/** ブロックの一覧を、開いてから 1 回は読んだか */
let blocksAsked = false;
async function pollBlocks() {
  blocksAsked = true;
  const blocks = parseBlocks(await getJson("/v1/blocks", 256 * 1024));
  if (blocks.length === 0) return;
  useChain.setState((s) => ({ anchors: mergeAnchors(s.anchors, blocks) }));
  saveSoon();
}

let lastDayAgo = 0;
async function pollPrice() {
  const price = parsePrices(await getJson("/v1/prices", 4096));
  if (price) {
    useChain.setState({ price });
    saveSoon();
  }
  if (Date.now() - lastDayAgo < DAY_AGO_MS && useChain.getState().dayAgo) return;
  lastDayAgo = Date.now();
  const at = Math.floor(Date.now() / 1000) - 86400;
  const dayAgo = parseHistoricalPrice(await getJson(`/v1/historical-price?timestamp=${at}`, 16 * 1024));
  if (dayAgo) useChain.setState({ dayAgo });
}

const wants: Record<ChainWant, number> = { tip: 0, blocks: 0, price: 0 };
let tipTimer: ReturnType<typeof setInterval> | null = null;
let priceTimer: ReturnType<typeof setInterval> | null = null;
let appActive = AppState.currentState === "active";

/** 見張りを、いまの「ほしい人の数」と、アプリが前にあるかに合わせる */
function sync() {
  const tip = appActive && wants.tip + wants.blocks > 0;
  if (tip && !tipTimer) {
    void pollTip();
    if (wants.blocks > 0 && useChain.getState().anchors.length === 0) void pollBlocks();
    tipTimer = setInterval(() => void pollTip(), TIP_MS);
  } else if (!tip && tipTimer) {
    clearInterval(tipTimer);
    tipTimer = null;
  }
  const price = appActive && wants.price > 0;
  if (price && !priceTimer) {
    void pollPrice();
    priceTimer = setInterval(() => void pollPrice(), PRICE_MS);
  } else if (!price && priceTimer) {
    clearInterval(priceTimer);
    priceTimer = null;
  }
}

AppState.addEventListener("change", (state) => {
  appActive = state === "active";
  sync();
});

/** 見張りを頼む。返り値で手放す（部品の外から。画面の部品は useChainWatch） */
export function watchChain(want: ChainWant): () => void {
  wants[want]++;
  sync();
  // ブロック高だけを見張っていたところへ、あとから対応表がほしい人が来たとき（設定でオンにして戻った、など）：
  // 次の新しいブロックを待たずに、1 回読む（まだ高さを読めていなければ、pollTip が読み終えたときに読む）
  if (want === "blocks" && appActive && !blocksAsked && useChain.getState().height !== null) void pollBlocks();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    wants[want] = Math.max(0, wants[want] - 1);
    sync();
  };
}

/** この画面が見えていて、enabled のあいだだけ見張る（結果は useChain で読む） */
export function useChainWatch(want: ChainWant, enabled: boolean) {
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      return watchChain(want);
    }, [want, enabled]),
  );
}

