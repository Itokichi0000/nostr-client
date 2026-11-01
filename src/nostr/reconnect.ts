// リレーの接続が切れて戻ったときに、続く購読をそのリレーにだけ送り直す（Amethyst の土台 quartz と同じ考え方）。
//
// NDK は socket が戻っても REQ を送り直さない（つながる前に作った購読だけを、つながったときに送る）。
// 前は「使うと決めたリレー」（アプリのリレー・DM 用リレーなど）が戻ったときに、タイムライン・通知・DM の購読を
// 全部作り直していた。そのため
// - フォローの人の書き込みリレー（アウトボックス）など、一時的につないだリレーは、戻っても REQ を送り直さず、
//   そこにしか書かない人の新しい投稿が黙って届かなくなっていた
// - 1 つのリレーが戻るたびに、全部のリレーへ全部の購読を送り直し、数百件を読み直していた（10-17・10-18 章の重さ）
// いまは、切れたときにそのリレーで動いていた購読を覚えておき、戻ったら同じリレーにだけ送り直す。
// 続く購読は「最後にそのリレーから聞こえた時刻」の少し前からだけを聞く（since）。DM の封筒（kind 1059）は
// 時刻を 2 日まで散らしてあるので、2 日ぶん前から聞く。
//
// リレーの断り（CLOSED）もここで扱う：
// - auth-required：認証（NIP-42）が本当に済んだら、そのリレーにだけ送り直す（認証してよいかは dm/store.ts の決まりのまま）
// - rate-limited：間をあけて送り直す
// - そのほか（restricted・blocked・invalid など）：送り直さない。1 回で終わる問い合わせは、待たずに終わったことにする
//
// NDK の中（公開されていない値）を使うので、形が違う版では使わず、前のやり方（全部作り直す）に戻す
import { NDKRelayStatus, NDKSubscription, normalizeRelayUrl, type NDKFilter, type NDKRelay } from "@nostr-dev-kit/ndk";
import { AppState } from "react-native";

import { ndk } from "./ndk";
import { isHeld } from "./relayUse";

// ─── NDK の中の形（3.0.3）。変わっていたら送り直しを使わない ───────────────

/** NDK の NDKRelaySubscriptionStatus（公開されていない） */
const PENDING = 1;
const RUNNING = 3;
const CLOSED = 4;

type Item = { subscription: NDKSubscription; filters: NDKFilter[] };
type RelaySub = {
  status: number;
  items: Map<string, Item>;
  _subId?: string;
  readonly subId: string;
  eosed?: boolean;
  execute: () => void;
  reExecuteAfterAuth?: () => void;
  removeItem?: (subscription: NDKSubscription) => void;
  cleanup?: () => void;
};
type Internals = {
  subs?: { subscriptions?: Map<string, RelaySub[]> };
  connectivity?: {
    openSubs?: Map<string, RelaySub>;
    keepalive?: { lastActivity?: number };
  };
};

const internals = (relay: NDKRelay) => relay as unknown as Internals;

/** このリレーで、送り直しに要る NDK の中の値がそろっているか */
function canReplay(relay: NDKRelay): boolean {
  const r = internals(relay);
  return r.subs?.subscriptions instanceof Map && r.connectivity?.openSubs instanceof Map;
}

/** そのリレーで動いている（REQ を送った）購読 */
function relaySubsOf(relay: NDKRelay): RelaySub[] {
  const out: RelaySub[] = [];
  const map = internals(relay).subs?.subscriptions;
  if (!map) return out;
  for (const list of map.values())
    for (const rs of list) {
      if (rs.status !== RUNNING) continue;
      // NDK の形が変わっていたら、送り直しをやめて前のやり方（全部作り直す）に戻す
      if (typeof rs.execute !== "function" || !(rs.items instanceof Map)) {
        replayReady = false;
        return [];
      }
      out.push(rs);
    }
  return out;
}

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};
const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");
const nowSec = () => Math.floor(Date.now() / 1000);

// ─── since（どこから聞き直すか） ──────────────────────────────────

/** 最後に聞こえた時刻より、これだけ前から聞く（時計のずれ・届く順の入れ違いの分） */
export const CATCH_UP_MARGIN_SEC = 5 * 60;
/** DM の封筒（NIP-59）は時刻を 2 日まで過去に散らすので、2 日ぶん前から聞く */
export const WRAP_MARGIN_SEC = 2 * 24 * 60 * 60 + CATCH_UP_MARGIN_SEC;

/** 続く購読の条件に since を足す（もう since が後ろなら、そのまま。until・ids のあるもの（過去を読むもの）は触らない） */
export function withSince(filters: NDKFilter[], heardSec: number): NDKFilter[] {
  return filters.map((f) => {
    if (f.until !== undefined || f.ids) return f;
    const margin = f.kinds?.includes(1059) ? WRAP_MARGIN_SEC : CATCH_UP_MARGIN_SEC;
    const since = Math.max(f.since ?? 0, heardSec - margin);
    return since > 0 ? { ...f, since } : f;
  });
}

// ─── 送り直す ─────────────────────────────────────────────────

/** 送り直した回数（自動の確認・重さの記録で見る） */
let replays = 0;
/** 作り直しの道筋（onReconnect の聞き手）を呼んだ回数 */
let fired = 0;

/**
 * 1 つの REQ（NDK のリレーごとの購読）を、そのリレーにもう一度送る。
 * heardSec があり、そのリレーで一度終わり（EOSE）まで読めていれば、続く購読は since を足して新しい分だけ聞く。
 * closeOld：同じ接続に古い REQ が残っているので CLOSE する（裏から戻ったときの追いつき）。
 * 接続が新しいとき（つなぎ直し）・リレーが断ったとき（CLOSED）は、リレーはもう覚えていないので送らない
 */
function reexecute(relay: NDKRelay, rs: RelaySub, heardSec: number | null, closeOld: boolean): boolean {
  if (rs.status !== RUNNING || rs.items.size === 0) return false;
  const conn = internals(relay).connectivity;
  if (!conn?.openSubs) return false;
  const old = rs.subId;
  if (closeOld && relay.connected) relay.close(old);
  else conn.openSubs.delete(old);
  if (heardSec !== null && rs.eosed) {
    // 一度読み終わっているので、前の分は読み直さない（since を条件に残しておく。また切れたときも、もっと前には戻らない）
    for (const item of rs.items.values()) if (!item.subscription.closeOnEose) item.filters = withSince(item.filters, heardSec);
  }
  rs._subId = undefined;
  // NDK は認証の前に送った REQ に「認証できたら送り直す」を 1 回付ける。重ねて付けない
  if (rs.reExecuteAfterAuth) relay.off("authed", rs.reExecuteAfterAuth);
  rs.status = PENDING;
  rs.execute();
  replays += 1;
  return true;
}

/** 切れたときに、そのリレーで動いていた REQ（戻ったら送り直すもの） */
const stale = new WeakMap<NDKRelay, Set<RelaySub>>();
/** リレーごとの、最後に聞こえた時刻（秒）。切れたときに覚え、戻ってしばらくつながっていたら忘れる */
const heard = new Map<string, number>();
/** 覚えておくリレーの数の上限（一時的なリレーが出入りしても増え続けないように） */
const MAX_HEARD = 500;
/** 戻ってからこれだけつながっていたら、覚えていた時刻を忘れる（すぐまた切れたら、前の時刻から聞き直す） */
const FORGET_HEARD_MS = 30_000;
const drops = new Map<string, number>();

function lastActivitySec(relay: NDKRelay): number {
  const at = internals(relay).connectivity?.keepalive?.lastActivity;
  const ms = typeof at === "number" && at > 0 ? Math.min(at, Date.now()) : Date.now();
  return Math.floor(ms / 1000);
}

function onDisconnect(relay: NDKRelay) {
  // 作り直しの道筋（前のやり方）：使うと決めたリレーが戻ったら知らせる
  if (!replayReady) {
    if (ndk.pool.relays.has(relay.url) && wanted(relay.url)) dropped.add(norm(relay.url));
    return;
  }
  if (!canReplay(relay)) return;
  const set = stale.get(relay) ?? new Set<RelaySub>();
  for (const rs of relaySubsOf(relay)) set.add(rs);
  stale.set(relay, set);
  const url = norm(relay.url);
  const sec = lastActivitySec(relay);
  heard.set(url, Math.min(heard.get(url) ?? Infinity, sec));
  if (heard.size > MAX_HEARD) heard.delete(heard.keys().next().value as string);
  drops.set(url, (drops.get(url) ?? 0) + 1);
}

function onReady(relay: NDKRelay) {
  if (!replayReady) return onLegacyConnect(relay);
  const set = stale.get(relay);
  stale.delete(relay);
  const url = norm(relay.url);
  if (set && set.size > 0) {
    const sec = heard.get(url) ?? nowSec();
    let n = 0;
    for (const rs of set) {
      if (!reexecute(relay, rs, sec, false)) continue;
      n += 1;
      // 送り直した REQ は、すぐあとの裏から戻ったときの追いつき（catchUpSubs）でもう一度送り直さない。
      // reexecute は rs.eosed を戻さないので、記録しておかないと CLOSE → REQ がもう 1 本出ていた
      caughtUp.set(rs, Date.now());
    }
    if (n > 0) replayLog.push({ relay: hostOf(url), reqs: n, at: Date.now() });
    if (replayLog.length > 50) replayLog.shift();
  }
  // しばらくつながっていたら、覚えていた時刻を忘れる
  const seq = drops.get(url) ?? 0;
  setTimeout(() => {
    if ((drops.get(url) ?? 0) === seq && relay.status >= NDKRelayStatus.CONNECTED) heard.delete(url);
  }, FORGET_HEARD_MS);
}

/** 送り直しの記録（自動の確認で、どのリレーにいくつ送り直したかを見る） */
const replayLog: { relay: string; reqs: number; at: number }[] = [];

// ─── 裏から戻ったときの追いつき ─────────────────────────────────

/** アプリを裏に回した時刻（戻ったときに、その少し前から聞く） */
let hiddenAt = 0;
/** 追いついた REQ と時刻（同じ REQ を続けて送り直さない） */
const caughtUp = new WeakMap<RelaySub, number>();
const CATCH_UP_DEDUPE_MS = 5000;

/**
 * 裏から戻ったとき：subs の続く購読を、つながっているリレーごとに「最後に聞こえた時刻（裏に回ったときより後にはしない）」の
 * 少し前から聞き直す。前は通知 300 件・DM の封筒 500 通を、戻るたびに全部のリレーから読み直していた。
 * 切れていたリレーは、つながったときに送り直す（onReady）ので、ここでは触らない。送り直した REQ の数を返す。
 * 送り直しが使えない版では -1（呼ぶ側が前のやり方で作り直す）
 */
export function catchUpSubs(subs: Iterable<NDKSubscription | null | undefined>): number {
  if (!replayReady) return -1;
  const ids = new Set<string>();
  for (const s of subs) if (s) ids.add(s.internalId);
  if (ids.size === 0) return 0;
  const cap = hiddenAt > 0 ? Math.floor(hiddenAt / 1000) : nowSec();
  let n = 0;
  for (const relay of ndk.pool.relays.values()) {
    if (!relay.connected || !canReplay(relay)) continue;
    const sec = Math.min(lastActivitySec(relay), cap, heard.get(norm(relay.url)) ?? Infinity);
    for (const rs of relaySubsOf(relay)) {
      if (![...rs.items.keys()].some((id) => ids.has(id))) continue;
      // まだ終わり（EOSE）まで読めていない REQ は、そのまま待つ（送り直すと最初から読み直しになる）。
      // NDK は同じ形の購読（通知と DM の封筒など）を 1 つの REQ にまとめるので、続けて呼ばれても 1 回だけ
      if (!rs.eosed || Date.now() - (caughtUp.get(rs) ?? 0) < CATCH_UP_DEDUPE_MS) continue;
      if (reexecute(relay, rs, sec, true)) {
        caughtUp.set(rs, Date.now());
        n += 1;
      }
    }
  }
  return n;
}

// ─── リレーの断り（CLOSED） ───────────────────────────────────

/**
 * 後回しの仕事（タイマー・queueMicrotask）を包む。ここで投げると捕まえる人がいない（iPhone の Release ではアプリごと落ちる）。
 * settle が呼ぶ購読の onEose・送り直しの execute などが投げても、ここで止める
 */
const guarded =
  <A extends unknown[]>(fn: (...args: A) => void) =>
  (...args: A): void => {
    try {
      fn(...args);
    } catch {
      // 断りの扱い・送り直しで失敗しても、アプリは止めない
    }
  };

type ClosedKind = "auth" | "rate" | "refused";

const classify = (reason: string): ClosedKind => {
  const r = reason.trim().toLowerCase();
  if (r.startsWith("auth-required")) return "auth";
  if (r.startsWith("rate-limited")) return "rate";
  return "refused";
};
/** 断りのわけの頭（「restricted:」など）。重さの記録に数える */
const prefixOf = (reason: string) => {
  const head = reason.trim().toLowerCase().split(":")[0].slice(0, 24);
  return /^[a-z-]+$/.test(head) ? head : "other";
};

/** リレーごとの、断りのわけの数（重さの記録で見る。ホスト名とわけの頭だけ） */
const closedCounts = new Map<string, number>();
/** NOTICE の数（リレーごと） */
const noticeCounts = new Map<string, number>();
const bump = (m: Map<string, number>, key: string) => {
  m.set(key, (m.get(key) ?? 0) + 1);
  if (m.size > 200) m.delete(m.keys().next().value as string);
};

/** 認証してよいリレーか（dm/store.ts の決まりから。登録がなければ「わからない」＝認証を待ってみる） */
let authQuery: ((url: string) => boolean) | null = null;
export function setAuthQuery(fn: (url: string) => boolean) {
  authQuery = fn;
}

/** 断られたあとに送り直した回数（REQ ごと）。認証・間をあけるものは、これより多くは送り直さない */
const retries = new WeakMap<RelaySub, { auth: number; rate: number; since: number }>();
const MAX_AUTH_RETRIES = 3;
const RATE_DELAYS_MS = [2000, 5000, 15_000, 30_000];
const RETRY_WINDOW_MS = 10 * 60_000;
/** 認証が済むのを待つ上限 */
const AUTH_WAIT_MS = 2 * 60_000;

function retryState(rs: RelaySub) {
  let s = retries.get(rs);
  if (!s || Date.now() - s.since > RETRY_WINDOW_MS) {
    s = { auth: 0, rate: 0, since: Date.now() };
    retries.set(rs, s);
  }
  return s;
}

/**
 * 断られた REQ のうち、1 回で終わる問い合わせを「終わった」にする（リレーは EOSE を返さないので、そのままだと時間切れまで待つ）。
 * 続く購読は、そのリレーではもう届かない（送り直さない）
 */
function settle(relay: NDKRelay, rs: RelaySub) {
  for (const { subscription } of [...rs.items.values()]) {
    if (!subscription.closeOnEose) continue;
    subscription.eoseReceived(relay);
    rs.removeItem?.(subscription);
  }
  if (rs.items.size === 0 && rs.status === RUNNING) {
    internals(relay).connectivity?.openSubs?.delete(rs.subId);
    rs.status = CLOSED;
    rs.cleanup?.();
  }
}

/**
 * 断られたあと、ほかのところ（NDK の「認証できたら送り直す」・DM の作り直しなど）がもう送り直していなければ、送り直す。
 * 両方から送ると、リレーに同じ購読が 2 つ残る（片方の返事は捨てられ、リレーの購読の数だけ使う）
 */
function retryClosed(relay: NDKRelay, rs: RelaySub, closedSubId: string) {
  if (rs.status !== RUNNING || rs.subId !== closedSubId) return;
  reexecute(relay, rs, null, false);
}

/** 認証が済んだら送り直すもの（リレーごと。断られたときの REQ の id と） */
const waitingAuth = new Map<NDKRelay, { subs: Map<RelaySub, string>; off: () => void }>();

function replayAfterAuth(relay: NDKRelay, rs: RelaySub) {
  const st = retryState(rs);
  if (st.auth >= MAX_AUTH_RETRIES) return settle(relay, rs);
  const closedSubId = rs.subId;
  // もう認証できている（ほかの用途で認証した直後に届いた断り）：少し待って送り直す
  if (relay.status === NDKRelayStatus.AUTHENTICATED) {
    st.auth += 1;
    setTimeout(guarded(() => retryClosed(relay, rs, closedSubId)), 1000);
    return;
  }
  let w = waitingAuth.get(relay);
  if (!w) {
    // NDK は認証の途中（署名する前）でも authed を知らせる。本当に認証できたとき（AUTHENTICATED）だけ送り直す（10-24 章）
    const onAuthed = () => {
      if (relay.status !== NDKRelayStatus.AUTHENTICATED) return;
      const cur = waitingAuth.get(relay);
      if (!cur) return;
      cur.off();
      // ほかの聞き手（DM の作り直しなど）が先に止めた REQ は送り直さない
      setTimeout(
        guarded(() => {
          for (const [sub, id] of cur.subs) {
            retryState(sub).auth += 1;
            retryClosed(relay, sub, id);
          }
        }),
        0,
      );
    };
    const timer = setTimeout(
      guarded(() => {
        const cur = waitingAuth.get(relay);
        if (!cur) return;
        cur.off();
        for (const [sub, id] of cur.subs) if (sub.subId === id) settle(relay, sub);
      }),
      AUTH_WAIT_MS,
    );
    relay.on("authed", onAuthed);
    w = {
      subs: new Map(),
      off: () => {
        clearTimeout(timer);
        relay.off("authed", onAuthed);
        waitingAuth.delete(relay);
      },
    };
    waitingAuth.set(relay, w);
  }
  w.subs.set(rs, closedSubId);
}

function handleClosed(relay: NDKRelay, rs: RelaySub, reason: string) {
  const url = norm(relay.url);
  bump(closedCounts, `${hostOf(url)} ${prefixOf(reason)}`);
  const kind = classify(reason);
  if (kind === "auth") {
    // 認証しないと決めているリレー（DM 用でも、開いている部屋でもない）：待たずに終わったことにする
    if (authQuery && !authQuery(url)) return settle(relay, rs);
    return replayAfterAuth(relay, rs);
  }
  if (kind === "rate") {
    const st = retryState(rs);
    const wait = RATE_DELAYS_MS[st.rate];
    if (wait === undefined) return settle(relay, rs);
    st.rate += 1;
    const closedSubId = rs.subId;
    setTimeout(
      guarded(() => {
        if (relay.connected) retryClosed(relay, rs, closedSubId);
      }),
      wait,
    );
    return;
  }
  settle(relay, rs);
}

/** 1 つの断りは、まとめた購読の数だけ NDK から知らされるので、REQ ごとに 1 回にまとめる */
const closedQueue = new Map<RelaySub, { relay: NDKRelay; reason: string }>();

function onClosedReceived(subscription: NDKSubscription, relay: NDKRelay, reason: string) {
  if (!replayReady || !canReplay(relay) || typeof reason !== "string") return;
  const rs = relaySubsOf(relay).find((r) => r.items.has(subscription.internalId));
  if (!rs || closedQueue.has(rs)) return;
  closedQueue.set(rs, { relay, reason });
  queueMicrotask(
    guarded(() => {
      const job = closedQueue.get(rs);
      closedQueue.delete(rs);
      if (job) handleClosed(job.relay, rs, job.reason);
    }),
  );
}

// ─── 前のやり方（NDK の形が違うときだけ）：使うと決めたリレーが戻ったら、全部の購読を作り直す ──────

/** 作り直す間隔の下限（何度も切れるリレーがあっても、そのたびに読み直さない） */
const MIN_INTERVAL_MS = 10_000;
/** 戻ってから作り直すまでの間（続けていくつか戻るときに 1 回にまとめる） */
const DEBOUNCE_MS = 1500;
const listeners = new Set<() => void>();
const dropped = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let lastResumeAt = 0;

/** 使うと決めてつないでいるリレーか（一時的なものは入らない） */
function wanted(url: string): boolean {
  const u = norm(url);
  return isHeld(u) || (ndk.explicitRelayUrls ?? []).some((x) => norm(x) === u);
}

function onLegacyConnect(relay: NDKRelay) {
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

// ─── 始める ─────────────────────────────────────────────────

let watching = false;
/** 送り直しが使えるか（NDK の中の形が合っている） */
let replayReady = false;

type ClosedProto = { closedReceived?: (this: NDKSubscription, relay: NDKRelay, reason: string) => void };

function watch() {
  if (watching) return;
  watching = true;
  const proto = NDKSubscription.prototype as unknown as ClosedProto;
  const original = proto.closedReceived;
  const sample = ndk.pool.relays.values().next().value as NDKRelay | undefined;
  replayReady =
    typeof original === "function" && typeof (ndk.pool as unknown as { on?: unknown }).on === "function" && (!sample || canReplay(sample));
  if (replayReady && original) {
    proto.closedReceived = function (this: NDKSubscription, relay: NDKRelay, reason: string) {
      original.call(this, relay, reason);
      try {
        onClosedReceived(this, relay, reason);
      } catch {
        // 断りの扱いで失敗しても、NDK の動きは止めない
      }
    };
  }
  // つながる・切れるの知らせは、NDK の WebSocket の受け口から呼ばれる。ここで投げても NDK の動きを止めない
  ndk.pool.on("relay:disconnect", guarded(onDisconnect));
  ndk.pool.on("relay:ready", guarded(onReady));
  ndk.pool.on("notice", guarded((relay: NDKRelay) => bump(noticeCounts, hostOf(relay.url))));
  AppState.addEventListener("change", (state) => {
    if (state !== "active") hiddenAt ||= Date.now();
    else setTimeout(() => (hiddenAt = 0), 5000);
  });
  // 自動の確認（Web 版）から、作り直し・送り直しの回数を読めるようにする
  const g = globalThis as { __noroshiReconnects?: () => number; __noroshiReplays?: () => { replays: number; log: typeof replayLog } };
  g.__noroshiReconnects = () => fired;
  g.__noroshiReplays = () => ({ replays, log: [...replayLog] });
}

// ndk の準備ができたら（このファイルを読み込んだら）すぐ見張る。onReconnect を呼ぶ画面がなくても送り直す
watch();

/** つなぎ直されたときに呼ぶものを登録する（送り直しが使えない NDK の版のときだけ呼ぶ）。返す関数で外す */
export function onReconnect(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 送り直しが使えるか（使えなければ、呼ぶ側が前のやり方で作り直す） */
export function replayAvailable(): boolean {
  return replayReady;
}

/** ほかの理由（裏から戻った）で購読を作り直したとき。すぐあとのつなぎ直しで二度作り直さないよう、間をあける */
export function markResumed() {
  lastResumeAt = Date.now();
  dropped.clear();
}

/** 重さの記録：リレーごとの断り（CLOSED）・NOTICE の数、送り直した REQ の数 */
export function relayRefusals(): { closed: [string, number][]; notices: [string, number][]; replays: number } {
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 6);
  return { closed: top(closedCounts), notices: top(noticeCounts), replays };
}
