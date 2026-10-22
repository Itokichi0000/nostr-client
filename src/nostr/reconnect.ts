// リレーの接続が切れて戻ったとき（socket のつなぎ直し）に知らせる。
// NDK は socket が戻っても REQ を送り直さないので、長く続ける購読（DM・通知・タイムライン）はこれを受けて作り直す。
// アプリが裏にいた間の切れ方は AppState で扱っているが、前にいるあいだの切れ方（Wi-Fi と LTE の切り替え・リレーの再起動）はここでしかわからない
//
// 知らせるのは「使うと決めてつないでいるリレー」（アプリのリレー・DM 用リレーなど）が切れて、また戻ったときだけ。
// NDK はフォローの人の書き込みリレーなどを一時的につなぎ、30 秒で外してはまたつなぐので、
// 「つながった」だけで知らせると、公開リレーでは 10 秒おきに全部の購読を作り直し続け、使うほど重くなっていた
import { normalizeRelayUrl, type NDKRelay } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";
import { isHeld } from "./relayUse";

/** 作り直す間隔の下限（何度も切れるリレーがあっても、そのたびに読み直さない） */
const MIN_INTERVAL_MS = 10_000;
/** 戻ってから作り直すまでの間（続けていくつか戻るときに 1 回にまとめる） */
const DEBOUNCE_MS = 1500;

const listeners = new Set<() => void>();
/** 使うと決めているのに切れたリレー。戻ったら知らせる */
const dropped = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let lastResumeAt = 0;
let watching = false;
/** 知らせた回数（自動の確認で、知らせすぎていないかを見る） */
let fired = 0;

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** 使うと決めてつないでいるリレーか（一時的なものは入らない） */
function wanted(url: string): boolean {
  const u = norm(url);
  return isHeld(u) || (ndk.explicitRelayUrls ?? []).some((x) => norm(x) === u);
}

function onDisconnect(relay: NDKRelay) {
  // 外したリレー（NDK が一時的なものを外した・アプリが手放した）は、先に一覧から消えている
  if (!ndk.pool.relays.has(relay.url)) return;
  if (wanted(relay.url)) dropped.add(norm(relay.url));
}

function onConnect(relay: NDKRelay) {
  if (!dropped.delete(norm(relay.url))) return;
  if (timer) return;
  const wait = Math.max(DEBOUNCE_MS, lastResumeAt + MIN_INTERVAL_MS - Date.now());
  timer = setTimeout(() => {
    timer = null;
    lastResumeAt = Date.now();
    fired += 1;
    // 写しを回す。作り直す側（DM など）は、自分の聞き手を外して付け直すので、
    // Set をそのまま回すと付け直した分をまた呼び、終わらなくなる（画面が固まっていた）
    for (const fn of [...listeners]) fn();
  }, wait);
}

function watch() {
  if (watching) return;
  watching = true;
  ndk.pool.on("relay:disconnect", onDisconnect);
  ndk.pool.on("relay:connect", onConnect);
  // 自動の確認（Web 版）から、知らせた回数を読めるようにする
  (globalThis as { __noroshiReconnects?: () => number }).__noroshiReconnects = () => fired;
}

/** つなぎ直されたときに呼ぶものを登録する。返す関数で外す */
export function onReconnect(fn: () => void): () => void {
  watch();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** ほかの理由（裏から戻った）で購読を作り直したとき。すぐあとのつなぎ直しで二度作り直さないよう、間をあける */
export function markResumed() {
  lastResumeAt = Date.now();
  dropped.clear();
}
