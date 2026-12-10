// 切れたリレーをつなぎ直す見張り番。
// NDK は、あとから足したリレーの最初の接続や、つなぎ直しの 1 回目に失敗すると、そのままあきらめることがある
// （接続の上限時間がないと次を予約しない。何度も切れると「不安定（flapping）」として止める）。
// そこで、使うと決めたリレー（アプリのリレー・NIP-65・DM 用など）が切れていたら、間をあけながらつなぎ直す
import { NDKRelaySet, NDKRelayStatus, normalizeRelayUrl, type NDKRelay } from "@nostr-dev-kit/ndk";
import { AppState, Platform } from "react-native";

import { kv } from "@/lib/kv";
import { liveSubUses, ndk } from "./ndk";
import { callSafely, isDeadRelay, isHeld, startDeadRelayTracking } from "./relayUse";
import { torGateClosed } from "./tor/gate";

/** 1 回の接続を待つ時間（電波の弱いところや遠いリレーでも間に合うように） */
export const CONNECT_TIMEOUT_MS = 8000;
const CHECK_MS = 15_000;
/** 続けて失敗したリレーは、間を 15 秒 → 30 秒 → … → 5 分まで広げる */
const MAX_BACKOFF_MS = 5 * 60_000;

const backoff = new Map<string, { attempts: number; next: number }>();
/** この時間より長くつながっていたリレーだけ、切れたときに待ち時間を戻す（つないですぐ切れるリレーを 15 秒ごとにつなぎ直さない） */
const STABLE_MS = 60_000;
const connectedAt = new Map<string, number>();

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** NDK の「使うと決めたリレー」（explicitRelayUrls）を、比べられる形にしたもの */
function explicitSet(): Set<string> {
  return new Set((ndk.explicitRelayUrls ?? []).map(norm));
}

/**
 * 使うと決めたリレーか（NDK が一時的に使っているだけのリレーはつなぎ直さない）。
 * たくさんのリレーを続けて見るときは、explicit を 1 回だけ作って渡す（リレーごとに一覧を全部そろえ直さない）
 */
function wanted(relay: NDKRelay, explicit?: Set<string>): boolean {
  if (isHeld(relay.url)) return true;
  // relay.url は NDK がそろえた形
  return (explicit ?? explicitSet()).has(relay.url);
}

/** 「不安定」で止まったリレーを、もう一度つなげる状態に戻す（NDK の中の値。公開されていない） */
function clearFlapping(relay: NDKRelay) {
  const c = (relay as unknown as { connectivity?: { _status: number; _connectionStats?: { durations: number[] } } }).connectivity;
  if (!c) return;
  if (c._connectionStats) c._connectionStats.durations = [];
  c._status = NDKRelayStatus.DISCONNECTED;
}

type Connectivity = {
  resetReconnectionState?: () => void;
  handleStaleConnection?: () => void;
  setupMonitoring?: () => void;
  keepalive?: { stop: () => void; start: () => void };
  sleepDetector?: unknown;
  handlePossibleWake?: () => void;
  /** いまの接続（WebSocket） */
  ws?: { onopen: unknown; onclose: unknown; onerror: unknown; onmessage: unknown; readyState?: number; close?: () => void };
  /** NDK の接続の状態（NDKRelayStatus と同じ数） */
  _status?: number;
  /** つなぎ直しの予約 */
  reconnectTimeout?: unknown;
  connect?: (timeoutMs?: number, reconnect?: boolean) => Promise<void>;
  /** 返事（OK）を待っている送信を、失敗として終わらせる（NDK が接続の「閉じた」で呼ぶもの） */
  clearPendingPublishes?: (error: Error) => void;
};
const connectivityOf = (relay: NDKRelay) => (relay as unknown as { connectivity?: Connectivity }).connectivity;

/**
 * いますぐつなぐ。NDK のつなぎ直しの予約（待つことがある）と「不安定」の印を取り消してからつなぐ。
 * 切れているリレーにだけ効く（つないでいる途中・つながっているものはそのまま）
 */
export function connectNow(relay: NDKRelay) {
  // つながないと決めたリレー（家の中・使わないリレー（kind 10006）・つながらないリレーなど。ndk.ts の relayConnectionFilter）は、
  // NDK が部品だけ返すことがある（pool.getRelay）。ここでつなぐと、その決まりを抜けてしまうので何もしない
  if (!connectAllowed(relay.url)) return;
  // Tor をオンにしたのに Tor につながっていないあいだは、つなぎにいかない（関所が止める。空回りでつなぎ直しの間を延ばさない）
  if (torGateClosed()) return;
  const status = relay.status;
  if (status !== NDKRelayStatus.DISCONNECTED && status !== NDKRelayStatus.FLAPPING) return;
  if (status === NDKRelayStatus.FLAPPING) clearFlapping(relay);
  connectivityOf(relay)?.resetReconnectionState?.();
  relay.connect(CONNECT_TIMEOUT_MS).catch(() => {});
}

/** relaySetNow がつなぎにいった時刻（同じリレーへ、問い合わせのたびにつなぎにいかない） */
const askedAt = new Map<string, number>();
/** relaySetNow が同じリレーへつなぎにいく間 */
const ASK_AGAIN_MS = 15_000;

/**
 * いますぐ読む問い合わせ（相手の DM 用リレーを調べる・プロフィール・タグの手がかり）のリレーの組。切れているものは connectNow でつなぐ。
 * NDK の fromRelayUrls（connect: true）は、切れているリレーを relay.connect でつなぎ、つながないと決めたリレー（使わないリレーなど）も、
 * つなぎ直しの間も気にしなかった。同じリレーへつなぎにいくのは 15 秒に 1 回まで（つながらないリレーを問い合わせのたびに叩かない）
 */
export function relaySetNow(urls: string[]): NDKRelaySet {
  const set = NDKRelaySet.fromRelayUrls(urls, ndk, false);
  const now = Date.now();
  for (const relay of set.relays) {
    if (ndk.pool.relays.get(relay.url) !== relay || relay.status >= NDKRelayStatus.CONNECTING) continue;
    if (now - (askedAt.get(relay.url) ?? 0) < ASK_AGAIN_MS) continue;
    askedAt.set(relay.url, now);
    if (askedAt.size > 300) askedAt.delete(askedAt.keys().next().value as string);
    connectNow(relay);
  }
  return set;
}

/** つないでよいリレーか（ndk.ts の relayConnectionFilter。ほかの作業で外から包まれることもある） */
export function connectAllowed(url: string): boolean {
  const filter = ndk.relayConnectionFilter;
  return typeof filter !== "function" || filter(url) !== false;
}

/**
 * つながっているはずなのに返事がない接続を捨てて、つなぎ直す。
 * Mac のスリープ・回線の切り替えのあと、開いて見えるのに届かない接続が残る（NDK が気づくのは 2 分黙ったあと）
 */
export function reconnectStale(relay: NDKRelay) {
  const c = connectivityOf(relay);
  if (!c?.handleStaleConnection) return;
  patchStaleClose(relay);
  c.handleStaleConnection();
  connectNow(relay);
}

type StaleProto = {
  handleStaleConnection?: (this: Connectivity) => void;
  connect?: (this: Connectivity, timeoutMs?: number, reconnect?: boolean) => Promise<void>;
  __noroshiStaleClose?: boolean;
};

/** WebSocket の「つないでいる途中」 */
const WS_CONNECTING = 0;

/**
 * NDK が黙った接続を捨てるとき（handleStaleConnection。こちらの reconnectStale と、NDK の起きたときの確かめ）、捨てる接続の
 * 知らせを外してから閉じる。外さないと、古い接続の「閉じた」があとから届き、すぐあとにつないだ新しい接続を切れたことにして、
 * 新しい接続で送った頼み・購読まで止めていた（署名アプリへの頼みを送り直しても返事が届かず、12 秒の見張りを待っていた。
 * 10-21 章の「古い接続が閉じきってからつなぐ」と同じこと）。NDK の接続の部品は外から使えないので、リレーから型をたどって直す
 */
function patchStaleClose(relay: NDKRelay) {
  const c = connectivityOf(relay);
  if (!c) return;
  const proto = Object.getPrototypeOf(c) as StaleProto | null;
  const original = proto?.handleStaleConnection;
  if (!proto || !original || proto.__noroshiStaleClose) return;
  proto.__noroshiStaleClose = true;
  proto.handleStaleConnection = function (this: Connectivity) {
    const old = this.ws;
    if (old) {
      old.onopen = null;
      old.onclose = null;
      old.onerror = null;
      old.onmessage = null;
      // 「閉じた」で NDK がしていたことのうち、要るものだけはここでする：返事を待っていた送信を「切れた」で終わらせる
      // （publishFast が、つなぎ直した接続ですぐ送り直す。しないと、返事の来ない古い接続の 8 秒を待っていた）
      try {
        this.clearPendingPublishes?.(new Error("Relay disconnected (stale connection)"));
      } catch {
        // 終わらせられなくても、送信はそれぞれの時間で終わる
      }
    }
    return original.call(this);
  };
  // つなぎ直すとき、つないでいる途中の古い接続を残さない。NDK は、状態が「切れた」「つなぎ直し中」で予約がなければ、
  // いまの接続（this.ws）がつないでいる途中でも、そのまま新しい接続で上書きする。古いほうは知らせを付けたまま残り、
  // あとで「つながった」「閉じた」が届くと、新しい接続を切れたことにして、返事を待っていた送信を止め、もう一度つなぎ直していた。
  // 起きるのは、スリープ・回線の切り替えのあと、半分より多くのリレーがいっせいに黙ったとき（NDK の「全体のつなぎ直し」が
  // つないだ直後に、黙った接続の 0 秒後のつなぎ直しが重なる）と、つなぐのに時間がかかって時間切れでやり直すとき。
  // まだつながっていない接続なので、「つながった」の知らせは出ていない。知らせを外して閉じるだけでよい
  const connect = proto.connect;
  if (typeof connect !== "function") return;
  proto.connect = function (this: Connectivity, timeoutMs?: number, reconnect?: boolean) {
    const old = this.ws;
    const willOpen = !this.reconnectTimeout && (this._status === NDKRelayStatus.DISCONNECTED || this._status === NDKRelayStatus.RECONNECTING);
    if (old && willOpen && old.readyState === WS_CONNECTING) {
      old.onopen = null;
      old.onclose = null;
      old.onerror = null;
      old.onmessage = null;
      try {
        old.close?.();
      } catch {
        // 閉じられなくても、知らせは外してある
      }
      this.ws = undefined;
    }
    return connect.call(this, timeoutMs, reconnect);
  };
}

/**
 * NDK は disconnect() で、切れた接続・スリープからの戻りを見張るタイマーを止め、つなぎ直しても戻さない
 * （DM の認証のやり直しで切ったリレーは、それ以降、黙って切れても気づかなかった）。つながったときに戻す
 */
function restoreMonitoring(relay: NDKRelay) {
  const c = connectivityOf(relay);
  if (!c || c.sleepDetector || typeof c.setupMonitoring !== "function") return;
  c.keepalive?.stop();
  c.setupMonitoring();
  c.keepalive?.start();
}

/** 隠れていたのがこれより長ければ、戻ったときにつながっているリレーも確かめる */
const PROBE_AFTER_HIDDEN_MS = 60_000;

/**
 * つながっているリレーが、本当に返事をするか確かめる（返事がなければ NDK が捨ててつなぎ直す）。
 * 回線が戻ったとき・しばらく隠れていたあとに呼ぶ。投稿してから 8 秒待って気づくより先に、つなぎ直しておく
 */
function probeConnected() {
  for (const relay of [...ndk.pool.relays.values(), ...outboxRelays()]) {
    if (relay.status >= NDKRelayStatus.CONNECTED) callSafely(() => connectivityOf(relay)?.handlePossibleWake?.());
  }
}

/**
 * フォローの人のリレー一覧（kind 10002）を調べるリレー。NDK は ndk.pool とは別のプール（outboxPool）でつなぐ。
 * 前はここを見張っていなかったので、裏から戻ったとき・回線の切り替えのあとの 1 回のつなぎ直しに失敗すると、アプリを開き直すまで
 * 切れたままだった（NDK は、つなぎ直しの 1 回目に失敗すると次を予約しない）。3 つのうち 2 つが切れると、NDK はリレー一覧の
 * 問い合わせを終えられず、フォローの人の書き込みリレーがわからないまま、自分のリレーにある投稿しか届かなくなる
 */
function outboxRelays(): NDKRelay[] {
  const pool = (ndk as unknown as { outboxPool?: { relays?: Map<string, NDKRelay> } }).outboxPool;
  return pool?.relays ? [...pool.relays.values()] : [];
}

/** 切れている索引リレーをつなぎ直す（間はふつうのリレーと同じ。force なら今すぐ） */
function reviveOutbox(relay: NDKRelay, force: boolean) {
  const status = relay.status;
  // ふつうのプールの同じ URL（プロフィールの取得などでつなぐ）とは別の接続なので、待ち時間も別に数える
  const key = `outbox:${norm(relay.url)}`;
  // つながっているのを見たら、待ち時間を戻す（このプールの「つながった」「切れた」の知らせは聞いていない）
  if (status >= NDKRelayStatus.CONNECTED) backoff.delete(key);
  if (status !== NDKRelayStatus.DISCONNECTED && status !== NDKRelayStatus.FLAPPING) return;
  const b = backoff.get(key) ?? { attempts: 0, next: 0 };
  if (!force && Date.now() < b.next) return;
  b.attempts += 1;
  b.next = Date.now() + Math.min(CHECK_MS * 2 ** (b.attempts - 1), MAX_BACKOFF_MS);
  backoff.set(key, b);
  patchStaleClose(relay);
  connectNow(relay);
}

/** 送る前の確かめをした時刻（投稿画面を開くたびに確かめない） */
let checkedForSendAt = 0;
const CHECK_FOR_SEND_MS = 30_000;

/**
 * 投稿画面を開いたとき：使うと決めたリレーのうち、つながって見えるものが本当に返事をするかを、押す前に確かめておく
 * （返事がなければ NDK が捨ててつなぎ直す）。打っているあいだにつなぎ直しが済み、押してから「返事のない接続に 8 秒待つ」
 * ことが減る。切れているものは今つなぐ。30 秒に 1 回まで
 */
export function checkRelaysBeforeSending() {
  const now = Date.now();
  if (now - checkedForSendAt < CHECK_FOR_SEND_MS) return;
  checkedForSendAt = now;
  const explicit = explicitSet();
  for (const relay of ndk.pool.relays.values()) {
    if (!wanted(relay, explicit)) continue;
    if (relay.status >= NDKRelayStatus.CONNECTED) {
      patchStaleClose(relay);
      callSafely(() => connectivityOf(relay)?.handlePossibleWake?.());
    } else connectNow(relay);
  }
}

/** 署名アプリとのやり取りのリレー（nip46.ts）を、送る前に確かめる（checkRelaysBeforeSending と同じこと） */
export function checkRelayNow(relay: NDKRelay) {
  if (relay.status >= NDKRelayStatus.CONNECTED) {
    patchStaleClose(relay);
    callSafely(() => connectivityOf(relay)?.handlePossibleWake?.());
  } else connectNow(relay);
}

function revive(relay: NDKRelay, force: boolean, explicit: Set<string>) {
  const status = relay.status;
  if (status !== NDKRelayStatus.DISCONNECTED && status !== NDKRelayStatus.FLAPPING) return;
  // 使うと決めたリレーのほか、開いたままの購読が使っている一時的なリレー（フォローの人の書き込みリレーなど）もつなぎ直す。
  // NDK は、つなぎ直しの 1 回目に失敗するとあきらめるので、前はそのリレーにしか書かない人の新しい投稿が届かなくなっていた。
  // 何度もつながらないリレー（relayUse.ts）は、しばらく試さない
  const own = wanted(relay, explicit);
  if (!own && (isDeadRelay(relay.url) || !liveSubUses(relay.url))) return;
  const url = norm(relay.url);
  const b = backoff.get(url) ?? { attempts: 0, next: 0 };
  // 待ち時間を気にせず今すぐつなぐのは、使うと決めたリレーだけ。一時的なリレーは、アプリに戻ったときも待ち時間のとおり
  // （前は戻るたびに、つながらない一時的なリレーまで全部を今すぐつなぎにいき、そのたびに購読の送り先の計算が走っていた）
  if (!(force && own) && Date.now() < b.next) return;
  if (own) noteTried(relay.url);
  b.attempts += 1;
  b.next = Date.now() + Math.min(CHECK_MS * 2 ** (b.attempts - 1), MAX_BACKOFF_MS);
  backoff.set(url, b);
  // NDK のつなぎ直しの予約があると connect は何もしないので、取り消してからつなぐ（間はこちらの backoff であける）
  connectNow(relay);
}

/**
 * 切れているリレーをつなぎ直す。force なら、使うと決めたリレーは待ち時間を気にせず今すぐ（「つなぎ直す」ボタン・アプリに戻ったとき）
 */
export function reviveRelays(force = false) {
  // Tor につながるまでは試さない（試すたびに待ち時間が延び、つながったあとのつなぎ直しが遅れる。tor/relays.ts がつながったらすぐ呼ぶ）
  if (torGateClosed()) return;
  const explicit = explicitSet();
  // タイマー・アプリに戻った知らせの中から呼ばれる。1 つのリレーで投げても、ほかのリレーは続け、外に出さない
  for (const relay of ndk.pool.relays.values()) callSafely(revive, relay, force, explicit);
  for (const relay of outboxRelays()) callSafely(reviveOutbox, relay, force);
}

// ─── 長くつながらないリレー（Amethyst の ClassifyRelayHealth と同じ考え方） ─────────────
// 自分のリレー一覧・DM 用リレーに、なくなったリレーが残っていると、そこへ送られた DM・反応が届かない。
// リレーごとに「はじめて試した時刻・最後に試した時刻・最後につながった時刻」を端末に覚え、
// 1 週間つながっていないものを設定の画面で知らせる。リレーの名前と時刻だけを覚える（中身は覚えない）

const SEEN_KEY = "noroshi.relay.seen.v1";
const WEEK_MS = 7 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** 覚えるリレーの数の上限（一時的なリレーが出入りしても増え続けないように） */
const MAX_SEEN = 300;
/** 端末に書くのは 1 分に 1 回まで */
const SAVE_EVERY_MS = 60_000;
type Seen = { first: number; tried: number; ok?: number };
let seen: Record<string, Seen> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function seenMap(): Record<string, Seen> {
  if (seen) return seen;
  try {
    const parsed = JSON.parse(kv.getItem(SEEN_KEY) ?? "{}") as unknown;
    seen = parsed && typeof parsed === "object" ? (parsed as Record<string, Seen>) : {};
  } catch {
    seen = {};
  }
  return seen;
}

function saveSeen() {
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    const map = seenMap();
    const keys = Object.keys(map);
    if (keys.length > MAX_SEEN) {
      keys.sort((a, b) => (map[a].tried ?? 0) - (map[b].tried ?? 0));
      for (const k of keys.slice(0, keys.length - MAX_SEEN)) delete map[k];
    }
    kv.setItem(SEEN_KEY, JSON.stringify(map));
  }, SAVE_EVERY_MS);
}

function noteTried(url: string) {
  const map = seenMap();
  const u = norm(url);
  const now = Date.now();
  const cur = map[u];
  if (cur && now - cur.tried < SAVE_EVERY_MS) return;
  map[u] = { first: cur?.first ?? now, tried: now, ok: cur?.ok };
  saveSeen();
}

function noteOk(url: string) {
  const map = seenMap();
  const u = norm(url);
  const now = Date.now();
  const cur = map[u];
  if (cur?.ok && now - cur.ok < SAVE_EVERY_MS) return;
  map[u] = { first: cur?.first ?? now, tried: now, ok: now };
  saveSeen();
}

/**
 * 1 週間つながっていないリレー（urls のうち）。はじめて試してから 1 週間たっていないもの・この 1 日に試していないもの
 * （アプリを長く開いていなかった）は数えない
 */
export function silentRelays(urls: string[]): string[] {
  const map = seenMap();
  const now = Date.now();
  return urls.filter((url) => {
    const s = map[norm(url)];
    if (!s || now - s.first < WEEK_MS || now - s.tried > DAY_MS) return false;
    return s.ok === undefined || now - s.ok > WEEK_MS;
  });
}

let started = false;

/** アプリを起動したら 1 回だけ呼ぶ */
export function startRelayWatchdog() {
  if (started) return;
  started = true;
  startDeadRelayTracking();
  // 待ち時間を戻すのは、しばらく（1 分）つながっていたリレーが切れたときだけ（Amethyst と同じ）。
  // 前はつながった瞬間に戻していたので、つないですぐ切れるリレーを 15 秒ごとにつなぎ直し続けていた
  // NDK の知らせの聞き手は、NDK の WebSocket の受け口から呼ばれる。投げると NDK の動きが止まり、iPhone ではアプリごと落ちるので外に出さない
  ndk.pool.on("relay:connect", (relay: NDKRelay) =>
    callSafely(() => {
      patchStaleClose(relay);
      connectedAt.set(norm(relay.url), Date.now());
      restoreMonitoring(relay);
      if (wanted(relay)) noteOk(relay.url);
    }),
  );
  ndk.pool.on("relay:connecting", (relay: NDKRelay) =>
    callSafely(() => {
      if (wanted(relay)) noteTried(relay.url);
    }),
  );
  ndk.pool.on("relay:disconnect", (relay: NDKRelay) =>
    callSafely(() => {
      const url = norm(relay.url);
      const at = connectedAt.get(url);
      connectedAt.delete(url);
      if (at !== undefined && Date.now() - at >= STABLE_MS) backoff.delete(url);
    }),
  );
  setInterval(() => reviveRelays(), CHECK_MS);
  // iPhone・Android は、裏にいるあいだに通信が止まり、開いて見えるのに届かない接続が残る（Mac のスリープと同じ。10-25 章）。
  // 1 分以上裏にいたら、戻ったときにつながっているリレーにも返事を確かめる（Web 版は下の visibilitychange で同じことをする）。
  // 裏に回らずに戻ったとき（inactive → active：Face ID の確認・通知センター・コントロールセンター）は、接続は切れていないので
  // 今すぐのつなぎ直しはしない（待ち時間のとおり。前は Face ID のたびに全部のリレーをつなぎにいっていた）
  let backgroundAt = 0;
  AppState.addEventListener("change", (state) => {
    if (state === "background") {
      if (!backgroundAt) backgroundAt = Date.now();
      return;
    }
    if (state !== "active") return;
    const wasBackground = backgroundAt > 0;
    const hiddenFor = wasBackground ? Date.now() - backgroundAt : 0;
    backgroundAt = 0;
    reviveRelays(wasBackground);
    if (Platform.OS !== "web" && hiddenFor > PROBE_AFTER_HIDDEN_MS) probeConnected();
  });
  if (Platform.OS === "web" && typeof window !== "undefined") {
    // 通信が戻ったとき・タブに戻ったとき
    window.addEventListener("online", () => {
      reviveRelays(true);
      probeConnected();
    });
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      reviveRelays(true);
      if (hiddenAt && Date.now() - hiddenAt > PROBE_AFTER_HIDDEN_MS) probeConnected();
    });
  }
}
