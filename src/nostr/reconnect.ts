// リレーの接続が切れて戻ったとき（socket のつなぎ直し）に知らせる。
// NDK は socket が戻っても REQ を送り直さないので、長く続ける購読（DM・通知・タイムライン）はこれを受けて作り直す。
// アプリが裏にいた間の切れ方は AppState で扱っているが、前にいるあいだの切れ方（Wi-Fi と LTE の切り替え・リレーの再起動）はここでしかわからない
import type { NDKRelay } from "@nostr-dev-kit/ndk";

import { ndk } from "./ndk";

/** 作り直す間隔の下限（何度も切れるリレーがあっても、そのたびに読み直さない） */
const MIN_INTERVAL_MS = 10_000;
/** 戻ってから作り直すまでの間（続けていくつか戻るときに 1 回にまとめる） */
const DEBOUNCE_MS = 1500;

const listeners = new Set<() => void>();
/** 1 回目の接続が済んだリレー。これ以降の connect はつなぎ直し */
const connectedOnce = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let lastResumeAt = 0;
let watching = false;

function onConnect(relay: NDKRelay) {
  if (!connectedOnce.has(relay.url)) {
    connectedOnce.add(relay.url);
    return;
  }
  if (timer) return;
  const wait = Math.max(DEBOUNCE_MS, lastResumeAt + MIN_INTERVAL_MS - Date.now());
  timer = setTimeout(() => {
    timer = null;
    lastResumeAt = Date.now();
    // 写しを回す。作り直す側（DM など）は、自分の聞き手を外して付け直すので、
    // Set をそのまま回すと付け直した分をまた呼び、終わらなくなる（画面が固まっていた）
    for (const fn of [...listeners]) fn();
  }, wait);
}

function watch() {
  if (watching) return;
  watching = true;
  for (const r of ndk.pool.connectedRelays()) connectedOnce.add(r.url);
  ndk.pool.on("relay:connect", onConnect);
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
}
