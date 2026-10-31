// メモリが足りなくなりそうなときに、覚えているもの（画像の大きさ・本文の解析・取り寄せた投稿・一覧の古い投稿など）を減らす。
// iPhone は「メモリの警告」（AppState の memoryWarning）、Web 版・Mac アプリは JavaScript のメモリの使い方を 1 分ごとに見る。
// 長く裏に回っていたあとも少し減らす（Amethyst も、メモリの具合とアプリの出入りで覚えているものを減らす：MemoryTrimmingService.kt）
import { AppState, Platform } from "react-native";

/** soft：裏に長くいた・少し減らす。hard：メモリが足りない・大きく減らす */
export type MemoryPressure = "soft" | "hard";

const handlers = new Set<(level: MemoryPressure) => void>();
/** JavaScript のメモリがこの割合を超えたら減らす（Web 版・Mac アプリ） */
const HEAP_RATIO = 0.7;
const WATCH_MS = 60_000;
/** 続けて減らすときは、これだけあける */
const MIN_GAP_MS = 120_000;
/** これより長く裏にいたら、戻ったときに少し減らす */
const LONG_AWAY_MS = 5 * 60_000;

let lastTrim = 0;
let started = false;

/** 減らす。同じ時に何度も呼ばれても、間をあける（「メモリの警告」は続けて来る） */
export function trimMemory(level: MemoryPressure) {
  const now = Date.now();
  if (level === "hard" && now - lastTrim < MIN_GAP_MS / 4) return;
  if (level === "soft" && now - lastTrim < MIN_GAP_MS) return;
  lastTrim = now;
  // 聞き手の側で外して付け直しても止まらないよう、写しを回す
  for (const fn of [...handlers]) {
    try {
      fn(level);
    } catch {
      // 1 つが失敗しても、ほかは減らす
    }
  }
}

type HeapInfo = { usedJSHeapSize: number; jsHeapSizeLimit: number };
const heap = (): HeapInfo | undefined => (globalThis.performance as unknown as { memory?: HeapInfo } | undefined)?.memory;

function start() {
  if (started) return;
  started = true;
  // iPhone：OS からのメモリの警告
  try {
    AppState.addEventListener("memoryWarning", () => trimMemory("hard"));
  } catch {
    // Web 版では来ない
  }
  // 長く裏にいたあと
  let awayAt = 0;
  AppState.addEventListener("change", (next) => {
    if (next === "active") {
      if (awayAt && Date.now() - awayAt > LONG_AWAY_MS) trimMemory("soft");
      awayAt = 0;
    } else if (!awayAt) awayAt = Date.now();
  });
  // Web 版・Mac アプリ：メモリの使い方を見張る（Chrome・Electron だけが数を出す）
  if (Platform.OS === "web" && heap()) {
    setInterval(() => {
      const m = heap();
      if (m && m.jsHeapSizeLimit > 0 && m.usedJSHeapSize / m.jsHeapSizeLimit > HEAP_RATIO && Date.now() - lastTrim > MIN_GAP_MS) trimMemory("hard");
    }, WATCH_MS);
  }
}

/** メモリが足りないときに減らすものを登録する。返すのは外す関数 */
export function onMemoryPressure(fn: (level: MemoryPressure) => void): () => void {
  start();
  handlers.add(fn);
  return () => {
    handlers.delete(fn);
  };
}

// 自動の確認（scripts/e2e/run.mjs）から減らせるように（減らすだけなので、公開している版でも困らない）
(globalThis as { __noroshiTrimMemory?: (level: MemoryPressure) => void }).__noroshiTrimMemory = (level) => {
  lastTrim = 0;
  trimMemory(level);
};
