// DM（フェーズ3）。NIP-17（kind 1059 ギフトラップ）を送受信し、古い NIP-04（kind 4）は受信・表示だけ。
// 復号は署名者（リモート署名なら Clave）に 1 件ずつ順番に依頼し、結果は端末内に保存して二度と依頼しない。
import {
  NDKEvent,
  NDKKind,
  NDKNip07Signer,
  NDKNip46Signer,
  NDKRelaySet,
  type NDKRelay,
  NDKRelayStatus,
  NDKSubscriptionCacheUsage,
  getRelayListForUser,
  giftUnwrap,
  giftWrap,
  normalizeRelayUrl,
  type NDKFilter,
  type NDKSubscription,
  type NDKSubscriptionOptions,
} from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { feedback } from "@/lib/feedback";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { isMuted, useMutedPubkeys } from "../mute";
import { ndk } from "../ndk";
import { publishFast, PublishError } from "../publishFast";
import { markResumed, onReconnect } from "../reconnect";
import { holdRelay, releaseRelay } from "../relayUse";
import { verified } from "../sigQueue";
import { SignerTimeoutError, withSignerTimeout } from "../signers";
import { clearOwner, clearProcessed, loadMessages, loadProcessed, markProcessed, saveMessage } from "./db";
import type { DmMessage } from "./types";

type DmState = {
  owner: string | null;
  /** 相手ごとの会話（古い順） */
  byPeer: Record<string, DmMessage[]>;
  /** 相手ごとの既読位置（created_at） */
  lastRead: Record<string, number>;
  /** 復号待ちの件数 */
  pending: number;
  /** 復号できなかった件数（署名アプリの拒否・タイムアウトなど）。「もう一度読む」でやり直せる */
  failed: number;
  /** いま開いている会話の相手（新着の触覚を鳴らさないため） */
  activePeer: string | null;
  ready: boolean;
  /** 相手ごとの、DM を送る先のリレー（調べられたものだけ）。fallback は kind 10050 を公開していない人 */
  inbox: Record<string, InboxInfo>;
  /** 「もっと前の DM を読む」の状態。done はもう前がない */
  older: "idle" | "loading" | "done";
};

/** DM を送る先のリレー。inbox は本人が公開した kind 10050、fallback はそれがない人への代わり（NIP-65 の読み込みリレーなど） */
export type InboxInfo = { urls: string[]; source: "inbox" | "fallback" };

export const useDmStore = create<DmState>()(() => ({
  owner: null,
  byPeer: {},
  lastRead: {},
  pending: 0,
  failed: 0,
  activePeer: null,
  ready: false,
  inbox: {},
  older: "idle",
}));

const lastReadKey = (owner: string) => `sats-os-nostr.dm.lastRead.${owner}`;
const dmRelaysKey = (owner: string) => `noroshi.dm.inboxRelays.${owner}`;
/** 覚えておく DM 用リレーの数（新しくわかったものを先に。変えたあとの前のリレーも、この数まで読み続ける） */
const MAX_REMEMBERED_INBOX = 12;

function rememberedInbox(owner: string): string[] {
  try {
    const list = JSON.parse(kv.getItem(dmRelaysKey(owner)) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === "string") : [];
  } catch {
    return [];
  }
}

function rememberInbox(owner: string, urls: string[]) {
  const merged = [...new Set([...urls, ...rememberedInbox(owner)])].slice(0, MAX_REMEMBERED_INBOX);
  kv.setItem(dmRelaysKey(owner), JSON.stringify(merged));
}
const ALL_READ = "*";

function group(messages: DmMessage[]): Record<string, DmMessage[]> {
  const out: Record<string, DmMessage[]> = {};
  for (const m of messages) (out[m.peer] ??= []).push(m);
  for (const list of Object.values(out)) list.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}

function addMessage(m: DmMessage) {
  useDmStore.setState((s) => {
    const list = s.byPeer[m.peer] ?? [];
    if (list.some((x) => x.id === m.id)) return s;
    const next = [...list, m].sort((a, b) => a.createdAt - b.createdAt);
    return { byPeer: { ...s.byPeer, [m.peer]: next } };
  });
}

/**
 * 復号した DM は、まとめて画面に出す（1 通ずつ出すと、たまっていた DM を開くときに一覧と会話が数百回描き直され、
 * DM を開いた途端に重くなっていた）
 */
const ADD_FLUSH_MS = 150;
let addBuffer: DmMessage[] = [];
let addTimer: ReturnType<typeof setTimeout> | null = null;

function flushAdds() {
  if (addTimer) clearTimeout(addTimer);
  addTimer = null;
  const batch = addBuffer;
  addBuffer = [];
  if (batch.length === 0) return;
  useDmStore.setState((s) => {
    const byPeer = { ...s.byPeer };
    const touched = new Set<string>();
    for (const m of batch) {
      const list = byPeer[m.peer] ?? [];
      if (list.some((x) => x.id === m.id)) continue;
      // この回で写しを作った会話には、そのまま足す（前の配列は書き換えない）
      if (touched.has(m.peer)) list.push(m);
      else byPeer[m.peer] = [...list, m];
      touched.add(m.peer);
    }
    if (touched.size === 0) return s;
    for (const peer of touched) byPeer[peer].sort((a, b) => a.createdAt - b.createdAt);
    return { byPeer, pending: queue.length };
  });
}

function queueAdd(m: DmMessage) {
  addBuffer.push(m);
  addTimer ??= setTimeout(flushAdds, ADD_FLUSH_MS);
}

/** 重さの記録（diagnostics.ts）が読む数：復号した数・かかった時間（署名アプリ・拡張の返事を待つ時間を含む） */
export const dmCounters = { decrypted: 0, decryptMs: 0 };
export const dmQueueLength = () => queue.length;

/** 送っている途中・届かなかったメッセージの状態を変える */
function patchMessage(peer: string, id: string, patch: Partial<DmMessage>) {
  useDmStore.setState((s) => {
    const list = s.byPeer[peer];
    if (!list?.some((m) => m.id === id)) return s;
    return { byPeer: { ...s.byPeer, [peer]: list.map((m) => (m.id === id ? { ...m, ...patch } : m)) } };
  });
}

function removeMessage(peer: string, id: string) {
  useDmStore.setState((s) => {
    const list = s.byPeer[peer];
    if (!list) return s;
    return { byPeer: { ...s.byPeer, [peer]: list.filter((m) => m.id !== id) } };
  });
}

/** 会話を開いたら既読にする */
export function markRead(peer: string) {
  const { owner, byPeer, lastRead } = useDmStore.getState();
  if (!owner) return;
  const latest = byPeer[peer]?.at(-1)?.createdAt ?? 0;
  if ((lastRead[peer] ?? 0) >= latest) return;
  const next = { ...lastRead, [peer]: latest };
  useDmStore.setState({ lastRead: next });
  kv.setItem(lastReadKey(owner), JSON.stringify(next));
}

/** 未読数。自分が返信したところまでは読んだものとみなす */
export function unreadCount(state: Pick<DmState, "byPeer" | "lastRead" | "owner">, peer: string): number {
  const list = state.byPeer[peer] ?? [];
  const lastMine = list.reduce((t, m) => (m.sender === state.owner ? Math.max(t, m.createdAt) : t), 0);
  // ALL_READ：このアプリで初めて DM を読み込んだ時刻。それより前のもの（ほかのアプリで読んだはず）は未読にしない
  const read = Math.max(state.lastRead[peer] ?? 0, state.lastRead[ALL_READ] ?? 0, lastMine);
  return list.filter((m) => m.sender !== state.owner && m.createdAt > read).length;
}

/** 未読の合計（ミュートした人は一覧に出ず開けないので数えない） */
export function useUnreadTotal(): number {
  const muted = useMutedPubkeys();
  return useDmStore((s) =>
    Object.keys(s.byPeer).reduce((n, peer) => (muted.has(peer) ? n : n + unreadCount(s, peer)), 0),
  );
}

// ─── 受信 ─────────────────────────────────────────────

let subs: NDKSubscription[] = [];
let processed = new Set<string>();
const failed = new Set<string>();
let queue: NDKEvent[] = [];
/** 新しく届いて、並べ直しが要るか */
let queueDirty = false;
let draining = false;
let liveSince = Infinity;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

/** 1 件の復号を待つ上限。署名アプリが返事をしないときに、ほかの DM まで止まらないように */
const DECRYPT_TIMEOUT_MS = 30_000;

/** 署名者がまだない（起動直後・アカウントの切り替え中）。読めなかったことにせず、あとで読み直す */
class NoSignerError extends Error {}
/** いまは出さないが、あとの版で出すかもしれない中身（NIP-17 のファイル kind 15）。「処理済み」として保存しない */
class SkipForNowError extends Error {}
/** あとの版で出すかもしれない kind（保存しないで、次に開いたときにまた読む） */
const LATER_KINDS = new Set<number>([15]);

async function decryptOne(owner: string, event: NDKEvent): Promise<DmMessage | null> {
  const signer = ndk.signer;
  if (!signer) throw new NoSignerError("署名者がまだありません");
  if (event.kind === NDKKind.GiftWrap) {
    // NDK のキャッシュに平文を残さないよう、キャッシュを持たない写しで開く（復号した本文はこのアプリの DM の保存先にだけ置く）
    const rumor = await giftUnwrap(new NDKEvent(undefined, event.rawEvent()), undefined, signer);
    if (rumor.kind !== NDKKind.PrivateDirectMessage) {
      if (LATER_KINDS.has(rumor.kind ?? -1)) throw new SkipForNowError("あとの版で出す中身");
      return null;
    }
    const sender = rumor.pubkey;
    const peer = sender === owner ? (rumor.tags.find((t) => t[0] === "p" && t[1] !== owner)?.[1] ?? owner) : sender;
    // id の入っていない rumor もあるので、そのときは中身から計算する（空の id どうしで消し合わないように）
    const id = rumor.id || rumor.getEventHash();
    return { id, peer, sender, createdAt: rumor.created_at ?? 0, content: rumor.content, proto: "nip17" };
  }
  // NIP-04（旧形式）は受信だけ。署名を確かめてから復号する（偽の「自分が送った DM」を出さないように）
  if (!(await verified(event))) return null;
  const peer = event.pubkey === owner ? event.tagValue("p") : event.pubkey;
  if (!peer) return null;
  const content = await signer.decrypt(ndk.getUser({ pubkey: peer }), event.content, "nip04");
  return { id: event.id, peer, sender: event.pubkey, createdAt: event.created_at ?? 0, content, proto: "nip04" };
}

async function drain(owner: string) {
  if (draining) return;
  draining = true;
  try {
    // 鍵が手元にある（アプリ内保存・秘密鍵）と復号はその場で終わるので、続けて回すと画面が固まる。
    // 8 ミリ秒ごとに画面へ順番を返す
    let sliceStart = Date.now();
    while (queue.length > 0 && useDmStore.getState().owner === owner) {
      if (Date.now() - sliceStart > 8) {
        await new Promise((r) => setTimeout(r, 0));
        sliceStart = Date.now();
        if (queue.length === 0 || useDmStore.getState().owner !== owner) break;
      }
      // 新しいものから復号する（会話一覧の上のほうが早く埋まる）。並べ直すのは新しく届いたときだけ
      if (queueDirty) {
        queue.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
        queueDirty = false;
      }
      const event = queue.shift()!;
      const t0 = Date.now();
      try {
        const m = await withSignerTimeout(decryptOne(owner, event), DECRYPT_TIMEOUT_MS);
        dmCounters.decrypted += 1;
        dmCounters.decryptMs += Date.now() - t0;
        // 復号を待つ間にアカウントが切り替わった・ログアウトしたら、保存も表示もしない（消した記録を書き戻さない）
        if (useDmStore.getState().owner !== owner) break;
        // 届いたものから順に保存してから「処理済み」にする（保存に失敗したら、次に開いたときにまた読む）
        if (m) saveMessage(owner, m);
        markProcessed(owner, event.id);
        processed.add(event.id);
        if (!m) continue;
        queueAdd(m);
        const { activePeer } = useDmStore.getState();
        // ギフトラップの時刻はわざとずらしてあるので、中身（rumor）の時刻で新着かどうかを見る
        if (m.sender !== owner && m.createdAt >= liveSince && activePeer !== m.peer && !isMuted(m.peer)) feedback.alert();
      } catch (e) {
        if (e instanceof NoSignerError) {
          // 署名者ができるまで待つ（列に戻して、署名者ができたとき・次に届いたときに続ける）
          queue.unshift(event);
          waitingForSigner = true;
          break;
        }
        if (e instanceof SkipForNowError) {
          // このセッションでは読み直さないが、端末には「処理済み」と残さない
          processed.add(event.id);
          continue;
        }
        // 復号できなかったもの（署名アプリの拒否・タイムアウトなど）は、「もう一度読む」まで再依頼しない
        failed.add(event.id);
        // 署名アプリが返事をしないなら、残りも同じなので 1 件ずつ待たずにまとめて後回しにする
        if (e instanceof SignerTimeoutError) {
          for (const rest of queue) failed.add(rest.id);
          queue = [];
        }
        useDmStore.setState({ failed: failed.size });
      }
    }
  } finally {
    draining = false;
    flushAdds();
    useDmStore.setState({ pending: queue.length });
    // 切り替え先のアカウント（または「もう一度読む」で読み直した分）の DM が待っていたら続けて復号する
    const current = useDmStore.getState().owner;
    if (current && queue.length > 0 && !waitingForSigner) void drain(current);
  }
}

/** 署名者がなくて復号を待っているか。署名者ができたら（Services の useEffect が呼ぶ）続ける */
let waitingForSigner = false;

/** いちばん古い封筒の時刻（「もっと前を読む」の起点）。kind 1059 と NIP-04（kind 4）で別に数える */
let oldestAt: { wrap: number | null; nip04: number | null } = { wrap: null, nip04: null };

function noteOldest(event: NDKEvent) {
  const at = event.created_at ?? 0;
  if (at <= 0) return;
  const key = event.kind === NDKKind.GiftWrap ? "wrap" : "nip04";
  const cur = oldestAt[key];
  if (cur === null || at < cur) oldestAt[key] = at;
}

function enqueue(owner: string, event: NDKEvent) {
  noteOldest(event);
  if (processed.has(event.id) || failed.has(event.id) || queue.some((e) => e.id === event.id)) return;
  queue.push(event);
  queueDirty = true;
  // 待っている数は、まとめて出す（封筒が数百届くとき、1 通ごとに画面を描き直さない）
  pendingTimer ??= setTimeout(() => {
    pendingTimer = null;
    useDmStore.setState({ pending: queue.length });
  }, ADD_FLUSH_MS);
  if (!waitingForSigner || ndk.signer) {
    waitingForSigner = false;
    drain(owner);
  }
}

/** 署名者ができた・変わったときに呼ぶ。署名者を待っていた DM があれば続けて読む */
export function signerReadyForDms() {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer || !waitingForSigner) return;
  waitingForSigner = false;
  drain(owner);
}

/**
 * DM を受け取るリレー（kind 10050）では、読み書きに NIP-42 の認証が要ることが多い。認証するのは次のリレーだけ：
 * - 自分の DM 用リレー（読むため）
 * - いま DM を送っている先のリレー（相手の DM 用リレーが、送るのにも認証を求めるため）
 */
let authRelays = new Set<string>();
/** 送っている先のリレーと、そこへ送っている数（同時に送っても、終わった方が先に外さないように） */
const sendingTo = new Map<string, number>();
/** 会話を開いていて、送る前から認証しておくリレー（prepareDm） */
const warmAuth = new Map<string, number>();
/** 認証の求めを断ったリレー（DM 用だとわかる前に、フィード・アウトボックスなどでつないだもの） */
const declined = new Set<string>();

/** 認証を断られたリレー（会員だけのリレーなど）と、その時刻。このあいだは認証し直さない */
const authRejected = new Map<string, number>();
const AUTH_RETRY_MS = 10 * 60_000;
/** リレーごとの、認証を求められた時刻。短いあいだに何度も求めるリレーには、しばらく答えない */
const authAsks = new Map<string, number[]>();
const ASK_WINDOW_MS = 30_000;
const ASK_LIMIT = 4;
const watchedRelays = new WeakSet<NDKRelay>();

/**
 * 認証しても無駄なリレーか。会員だけのリレー（nostr.wine など）は認証を断り、REQ のたびに AUTH を送り直す。
 * NDK は AUTH が来るたびに署名して送り、すぐ「認証できた」を知らせて購読を送り直すので、答え続けると
 * REQ → AUTH → 署名 → REQ… が止まらず、画面が数秒ずつ止まり、メモリも増え続けていた。
 * 答えなければ NDK はそのリレーを「認証中」のまま止め、AUTH が来ても何もしなくなる
 */
function authBlocked(url: string): boolean {
  const at = authRejected.get(url);
  if (at !== undefined && Date.now() - at < AUTH_RETRY_MS) return true;
  const recent = (authAsks.get(url) ?? []).filter((t) => Date.now() - t < ASK_WINDOW_MS);
  return recent.length >= ASK_LIMIT;
}

function noteAuthAsk(relay: NDKRelay, url: string) {
  const recent = (authAsks.get(url) ?? []).filter((t) => Date.now() - t < ASK_WINDOW_MS);
  recent.push(Date.now());
  authAsks.set(url, recent);
  if (watchedRelays.has(relay)) return;
  watchedRelays.add(relay);
  relay.on("auth:failed", () => authRejected.set(normalizeRelayUrl(relay.url), Date.now()));
}

// true を返すと、NDK がそのときの署名者で認証のイベント（kind 22242）に署名して送る（署名者がまだなければ、できるまで待つ）
ndk.relayAuthDefaultPolicy = async (relay) => {
  const url = normalizeRelayUrl(relay.url);
  const blocked = authBlocked(url);
  noteAuthAsk(relay, url);
  if (blocked) return false;
  const ok = authRelays.has(url) || (sendingTo.get(url) ?? 0) > 0 || (warmAuth.get(url) ?? 0) > 0;
  if (ok) declined.delete(url);
  else declined.add(url);
  return ok;
};

/** 古い接続が閉じきるのを待つ上限 */
const CLOSE_WAIT_MS = 3000;

/**
 * 認証を断ったあとのリレーは、NDK が「認証中」のまま止め、二度と認証しない（リレーも AUTH を送り直さない）。
 * そこへ送った DM は「auth-required」で断られ、NDK は認証のあとに送り直すつもりで待ち続けるので、届かないまま時間切れになっていた。
 * 認証すると決めたリレーがその状態なら、つなぎ直して認証からやり直す。
 * 古い接続が閉じきってからつなぐ（すぐつなぐと、古い接続の「閉じた」が新しい接続を切れたことにして、送ったものを捨てていた）
 */
function reauthIfDeclined(urls: string[]): Promise<void> {
  const waits: Promise<void>[] = [];
  for (const url of urls) {
    const relay = ndk.pool.relays.get(url);
    if (!relay || authBlocked(url)) continue;
    const stuck = relay.status === NDKRelayStatus.AUTH_REQUESTED || relay.status === NDKRelayStatus.AUTHENTICATING;
    if (!declined.has(url) && !stuck) continue;
    declined.delete(url);
    if (relay.status < NDKRelayStatus.CONNECTED) continue;
    waits.push(
      new Promise<void>((resolve) => {
        let done = false;
        const again = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          relay.off("disconnect", again);
          relay.connect().catch(() => {});
          resolve();
        };
        const timer = setTimeout(again, CLOSE_WAIT_MS);
        relay.on("disconnect", again);
        relay.disconnect();
      }),
    );
  }
  return Promise.all(waits).then(() => undefined);
}
/** DM のためにつないでいるリレー。受信をやめるときに手放す（ほかで使っていれば切れない） */
let heldRelays: string[] = [];

/**
 * DM 用リレーを、受信している間ずっとつないでおく。
 * （一時的なリレーとして使うと、NDK が 30 秒で切ってしまい、あとから届く DM を受け取れない）
 * すでにつながっていて、DM 用だとわかる前に認証を断ってしまったリレーは、つなぎ直して認証し直す
 */
function keepDmRelays(urls: string[]) {
  for (const url of urls) {
    holdRelay(url, "dm");
    // 作り直すたびに足さない（裏から戻るたびに伸びていた）
    if (!heldRelays.includes(url)) heldRelays.push(url);
  }
  void reauthIfDeclined(urls);
}

/** 購読をやめるときに外すもの（DM 用リレーの「認証できた」の聞き耳など） */
let cleanups: (() => void)[] = [];

/** 認証できたリレーで購読を作り直す間の下限 */
const AGAIN_MIN_MS = 5000;

/**
 * 自分の DM 用リレーから読む。リレーごとに購読し、認証が終わったら作り直す
 * （認証の前に送った購読は「auth-required」で閉じられ、NDK は送り直さないため）
 */
function subscribeInbox(urls: string[], filter: NDKFilter, opts: NDKSubscriptionOptions) {
  for (const url of urls) {
    const relaySet = NDKRelaySet.fromRelayUrls([url], ndk);
    const make = () => ndk.subscribe(filter, { ...opts, groupable: false, relaySet });
    let sub = make();
    const relay = ndk.pool.relays.get(url);
    let lastAgain = 0;
    const again = () => {
      // NDK は AUTH を受け取った時点（まだ認証の途中）でも「認証できた」を知らせる。本当に認証できたときだけ作り直す。
      // 何度も認証し直すリレーでも、作り直しは 5 秒に 1 回まで
      if (relay?.status !== NDKRelayStatus.AUTHENTICATED || Date.now() - lastAgain < AGAIN_MIN_MS) return;
      lastAgain = Date.now();
      sub.stop();
      sub = make();
    };
    relay?.on("authed", again);
    cleanups.push(() => {
      relay?.off("authed", again);
      sub.stop();
    });
  }
}

/** DM の受信を始める（署名者があるときだけ） */
export function startDmSync(owner: string) {
  if (useDmStore.getState().owner === owner && subs.length > 0) return;
  stopDmSync();
  processed = loadProcessed(owner);
  failed.clear();
  let lastRead: Record<string, number> = {};
  const savedRead = kv.getItem(lastReadKey(owner));
  try {
    lastRead = JSON.parse(savedRead ?? "{}");
  } catch {
    lastRead = {};
  }
  // 初めて読み込むときは、いままでの DM を既読として始める（全部が未読のバッジにならないように）
  if (savedRead === null) {
    lastRead = { [ALL_READ]: Math.floor(Date.now() / 1000) };
    kv.setItem(lastReadKey(owner), JSON.stringify(lastRead));
  }
  oldestAt = { wrap: null, nip04: null };
  waitingForSigner = false;
  useDmStore.setState({ owner, byPeer: group(loadMessages(owner)), lastRead, ready: false, pending: 0, failed: 0, inbox: {}, older: "idle" });
  // 前回わかった DM 用リレー。接続してすぐ認証を求めるリレーにも答えられるよう、取りに行く前から使う
  authRelays = new Set(rememberedInbox(owner));
  liveSince = Infinity;
  subscribeDms(owner);
}

/** DM の購読を作る（受信を始めたとき・裏から戻ったとき） */
function subscribeDms(owner: string) {
  const opts = {
    closeOnEose: false,
    cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
    onEvent: (e: NDKEvent) => enqueue(owner, e),
  };
  const giftWraps = { kinds: [NDKKind.GiftWrap], "#p": [owner], limit: 500 };
  subs = [
    ndk.subscribe(giftWraps, opts),
    ndk.subscribe(
      [
        { kinds: [NDKKind.EncryptedDirectMessage], "#p": [owner], limit: 200 },
        { kinds: [NDKKind.EncryptedDirectMessage], authors: [owner], limit: 200 },
      ],
      {
        ...opts,
        onEose: () => {
          if (liveSince === Infinity) liveSince = Math.floor(Date.now() / 1000);
          useDmStore.setState({ ready: true });
        },
      },
    ),
  ];

  // NIP-17 の DM は、受け取る人の DM 用リレー（kind 10050）にしか置かれないことが多い。
  // 普段のリレーとは別に、自分の DM 用リレーからも読む（開発リレーのときも、一覧があれば読む）。
  // 前にわかった一覧（端末に覚えている）からすぐ読み始める。一覧を探すのに失敗しても、DM 用リレーを読まないままにしない
  // （前は探し終わるまで読まず、失敗するとそのまま一度も読まなかったので、前の DM が丸ごと出てこなかった）
  const reading = new Set<string>();
  const readInbox = (urls: string[]) => {
    const fresh = urls.filter((u) => !reading.has(u));
    if (fresh.length === 0) return;
    for (const u of fresh) {
      reading.add(u);
      authRelays.add(u);
    }
    keepDmRelays(fresh);
    subscribeInbox(fresh, giftWraps, opts);
  };
  readInbox(rememberedInbox(owner));
  const lookup = (attempt: number) =>
    dmRelayList(owner)
      .then((urls) => {
        if (useDmStore.getState().owner !== owner || !urls || urls.length === 0) return;
        inboxCache.set(owner, { info: { urls, source: "inbox" }, at: Date.now() });
        // DM 用リレーを変えたあとも、前のリレーに残っている DM を読めるよう、前の分も覚えておく
        rememberInbox(owner, urls);
        readInbox(urls);
      })
      .catch(() => {
        // 調べられなかったら、少しあとにもう一度（覚えている一覧は読み続けている）
        if (attempt < 3 && useDmStore.getState().owner === owner) setTimeout(() => void lookup(attempt + 1), 20_000 * attempt);
      });
  void lookup(1);

  // リレーがつなぎ直されたら（Wi-Fi と LTE の切り替え・リレーの再起動）作り直す。NDK は REQ を送り直さない
  cleanups.push(onReconnect(resumeDms));
}

/** 1 回に読む封筒の数 */
const PAGE = 500;
/** 「もっと前を読む」で返事を待つ上限 */
const OLDER_TIMEOUT_MS = 15_000;

/**
 * もっと前の DM を読む。いちばん古い封筒の時刻より前のものを 1 ページ読む（購読の limit より前は、こうしないと読めない）。
 * 新しく読めたものがなければ done
 */
export async function loadOlderDms(): Promise<void> {
  const { owner, older } = useDmStore.getState();
  if (!owner || older === "loading") return;
  const filters: NDKFilter[] = [];
  if (oldestAt.wrap !== null) filters.push({ kinds: [NDKKind.GiftWrap], "#p": [owner], until: oldestAt.wrap, limit: PAGE });
  if (oldestAt.nip04 !== null) {
    filters.push(
      { kinds: [NDKKind.EncryptedDirectMessage], "#p": [owner], until: oldestAt.nip04, limit: PAGE },
      { kinds: [NDKKind.EncryptedDirectMessage], authors: [owner], until: oldestAt.nip04, limit: PAGE },
    );
  }
  if (filters.length === 0) {
    useDmStore.setState({ older: "done" });
    return;
  }
  useDmStore.setState({ older: "loading" });
  let fresh = 0;
  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sub.stop();
      resolve();
    };
    const sub = ndk.subscribe(filters, {
      closeOnEose: true,
      groupable: false,
      cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
      onEvent: (e: NDKEvent) => {
        if (useDmStore.getState().owner !== owner) return;
        if (!processed.has(e.id) && !failed.has(e.id) && !queue.some((q) => q.id === e.id)) fresh += 1;
        enqueue(owner, e);
      },
      onEose: finish,
    });
    const timer = setTimeout(finish, OLDER_TIMEOUT_MS);
  });
  if (useDmStore.getState().owner !== owner) return;
  useDmStore.setState({ older: fresh === 0 ? "done" : "idle" });
}

/**
 * 裏から戻ったとき：購読を作り直す（iPhone は裏にいる間に接続が切れ、NDK はつなぎ直しても購読を送り直さない）。
 * 読めなかった DM はそのまま（戻るたびに署名アプリへ頼み直さない）
 */
export function resumeDms() {
  const owner = useDmStore.getState().owner;
  if (!owner) return;
  markResumed();
  stopSubs();
  subscribeDms(owner);
}

function stopSubs() {
  subs.forEach((sub) => sub.stop());
  subs = [];
  cleanups.forEach((f) => f());
  cleanups = [];
}

/**
 * DM を最初から読み直す。「読んだ」の記録を消して、届いている封筒を全部もう一度開く（読めた本文は残る・同じものは二重に出ない）。
 * 以前の版には、署名の準備ができる前に届いた DM を、開かないまま「読んだ」と記録してしまう不具合があり、
 * その DM は二度と出てこなかった。それを取り戻すためのもの。署名アプリ・ブラウザ拡張に、封筒の数だけ復号を頼む
 */
export function rereadAllDms() {
  const owner = useDmStore.getState().owner;
  if (!owner) return;
  clearProcessed(owner);
  stopDmSync();
  startDmSync(owner);
}

/** 読めなかった DM をもう一度読む（署名アプリを開き直したあとなど） */
export function retryDms() {
  const owner = useDmStore.getState().owner;
  if (!owner) return;
  stopDmSync();
  startDmSync(owner);
}

export function stopDmSync() {
  stopSubs();
  queue = [];
  addBuffer = [];
  if (addTimer) clearTimeout(addTimer);
  addTimer = null;
  authRelays = new Set();
  for (const url of heldRelays) releaseRelay(url, "dm");
  heldRelays = [];
  useDmStore.setState({ owner: null, byPeer: {}, lastRead: {}, pending: 0, failed: 0, ready: false, inbox: {}, older: "idle" });
}

/** ログアウト時：端末内の DM も消す */
export function forgetDms(owner: string) {
  // 使っていないアカウントを消すときは、いまのアカウントの受信は止めない
  if (useDmStore.getState().owner === owner) stopDmSync();
  clearOwner(owner);
  // 以前の版が NDK のキャッシュに残した、復号済みの DM も消す
  try {
    (ndk.cacheAdapter as unknown as { db?: { runSync: (sql: string) => void } } | undefined)?.db?.runSync(
      "DELETE FROM decrypted_events;",
    );
  } catch {
    // キャッシュの形が違う（Web 版など）ときは何もしない
  }
  kv.removeItem(lastReadKey(owner));
  kv.removeItem(dmRelaysKey(owner));
  // だれと DM しているかがわかるので、覚えた相手の DM 用リレーも消す（共用のパソコンで残さない）
  kv.removeItem(PEER_INBOX_KEY);
  persistedInbox = null;
  inboxCache.clear();
}

// ─── 送信 ─────────────────────────────────────────────

const norm = (url: string) => {
  try {
    return normalizeRelayUrl(url);
  } catch {
    return url;
  }
};

/** リレー一覧を探す上限（見つからないリレーの返事を待ちすぎない） */
const LOOKUP_MS = 6000;
/** わかった DM 用リレーを覚えておく時間 */
const INBOX_TTL_MS = 10 * 60_000;
const inboxCache = new Map<string, { info: InboxInfo; at: number }>();

/** 相手のリレー一覧を調べられなかった（リレーが返事をしない・つながっていない）。「一覧がない」とは別 */
export class InboxLookupError extends Error {}

function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      () => (clearTimeout(timer), resolve(fallback)),
    );
  });
}

/** 一覧が 1 つ届いてから、もっと新しい版を待つ時間（全部のリレーの返事はそろうまで長いので待たない） */
const LIST_GRACE_MS = 1200;

/**
 * DM を受け取るリレーの一覧（kind 10050）に書かれたリレー。見つからなければ null、調べられなければ InboxLookupError。
 * - 一覧が届いたら、少しだけ新しい版を待ってから使う（NDK の「終わり」は半分以上のリレーの返事を待つので、公開リレーでは遅い）
 * - 時間切れでも、届いていればそれを使う
 * - 何も届かないときは、2 つ以上（または半分以上）のリレーが「ない」と答えていれば null（一覧がない人）。
 *   それより少ないときは InboxLookupError（時間切れを「ない」と取りちがえると、相手の DM 用リレーとは別のところへ送ってしまう）
 */
function dmRelayList(pubkey: string): Promise<string[] | null> {
  return new Promise((resolve, reject) => {
    let best: NDKEvent | null = null;
    let finished = false;
    let grace: ReturnType<typeof setTimeout> | null = null;
    const subs: NDKSubscription[] = [];
    let eosed = 0;
    const finish = (fn: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      for (const sub of subs) sub.stop();
      fn();
    };
    const settle = () =>
      finish(() => {
        const found = best;
        // 偽の署名の一覧は土台にしない（いちばん新しいものが偽物なら、一覧がないものとして扱う）
        (found ? verified(found) : Promise.resolve(false)).then((ok) => {
          if (!ok || !found) return resolve(null);
          resolve([...new Set(found.tags.filter((t) => t[0] === "relay" && t[1]).map((t) => norm(t[1])))]);
        });
      });
    const filter: NDKFilter = { kinds: [NDKKind.DirectMessageReceiveRelayList], authors: [pubkey] };
    const opts: NDKSubscriptionOptions = {
      closeOnEose: true,
      groupable: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e: NDKEvent) => {
        if (!best || (best.created_at ?? 0) < (e.created_at ?? 0)) best = e;
        if (!grace) grace = setTimeout(settle, LIST_GRACE_MS);
      },
      onEose: () => {
        eosed += 1;
        if (eosed >= subs.length) settle();
      },
    };
    // NDK の探し方（相手の NIP-65 の書き込みリレー・つないでいるリレー）に加えて、
    // リレー一覧を集めている索引リレー（purplepag.es など）とアプリのリレーにも同時に聞く（相手の NIP-65 がわからないと、NDK だけでは見つけられないことがある）
    subs.push(ndk.subscribe(filter, opts));
    const { relayMode, relays } = usePrefs.getState();
    if (relayMode !== "dev") {
      const extra = [...new Set([...METADATA_RELAYS, ...relays].map(norm))];
      subs.push(ndk.subscribe(filter, { ...opts, relaySet: NDKRelaySet.fromRelayUrls(extra, ndk) }));
    }
    const timer = setTimeout(() => {
      if (best) return settle();
      const answered = subs.reduce((n, sub) => n + sub.eosesSeen.size, 0);
      const asked = subs.reduce((n, sub) => n + (sub.relayFilters?.size ?? 0), 0);
      if (answered >= 2 || (asked > 0 && answered * 2 >= asked)) return settle();
      finish(() => reject(new InboxLookupError("相手の DM 用リレーを調べられませんでした")));
    }, LOOKUP_MS);
  });
}

/** 一覧を公開していない人への代わり：NIP-65 の読み込みリレー、それもなければ普段のリレー */
async function fallbackInbox(pubkey: string): Promise<string[]> {
  if (usePrefs.getState().relayMode === "dev") return [norm(DEV_RELAY_URL)];
  const nip65 = await within(getRelayListForUser(pubkey, ndk), LOOKUP_MS, undefined);
  if (nip65 && nip65.readRelayUrls.length > 0) return [...new Set(nip65.readRelayUrls.map(norm))];
  return usePrefs.getState().relays.map(norm);
}

/** DM を受け取るリレー（kind 10050）。公開していない人には代わりのリレー（fallback）。調べられなければ InboxLookupError */
async function lookupInbox(pubkey: string): Promise<InboxInfo> {
  const fromList = await dmRelayList(pubkey);
  if (fromList && fromList.length > 0) return { urls: fromList, source: "inbox" };
  return { urls: await fallbackInbox(pubkey), source: "fallback" };
}

/**
 * 調べた結果は端末にも覚えておき（開き直しても使う）、送るときは覚えているものをすぐ使う。
 * 古くなっていたら裏で調べ直す（Coracle の welshman と同じく、送るたびに調べに行って待たない）。
 * 時間切れはおぼえず、次に送るときにまた調べる
 */
const PEER_INBOX_KEY = "noroshi.dm.peerInbox.v1";
/** 端末に覚えておく相手の数 */
const MAX_PEER_INBOX = 200;
let persistedInbox: Record<string, { info: InboxInfo; at: number }> | null = null;

function persisted(): Record<string, { info: InboxInfo; at: number }> {
  if (persistedInbox) return persistedInbox;
  try {
    persistedInbox = JSON.parse(kv.getItem(PEER_INBOX_KEY) ?? "{}") as Record<string, { info: InboxInfo; at: number }>;
  } catch {
    persistedInbox = {};
  }
  return persistedInbox;
}

function remember(pubkey: string, info: InboxInfo) {
  const at = Date.now();
  inboxCache.set(pubkey, { info, at });
  const all = persisted();
  all[pubkey] = { info, at };
  const keys = Object.keys(all);
  if (keys.length > MAX_PEER_INBOX) {
    for (const k of keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - MAX_PEER_INBOX)) delete all[k];
  }
  kv.setItem(PEER_INBOX_KEY, JSON.stringify(all));
  useDmStore.setState((s) => ({ inbox: { ...s.inbox, [pubkey]: info } }));
}

const refreshing = new Set<string>();
function refreshInBackground(pubkey: string) {
  if (refreshing.has(pubkey)) return;
  refreshing.add(pubkey);
  lookupInbox(pubkey)
    .then((info) => remember(pubkey, info))
    .catch(() => {})
    .finally(() => refreshing.delete(pubkey));
}

async function inboxRelays(pubkey: string, fresh = false): Promise<InboxInfo> {
  if (!fresh) {
    const hit = inboxCache.get(pubkey) ?? persisted()[pubkey];
    if (hit && hit.info.urls.length > 0) {
      if (!inboxCache.has(pubkey)) inboxCache.set(pubkey, hit);
      useDmStore.setState((s) => (s.inbox[pubkey] ? s : { inbox: { ...s.inbox, [pubkey]: hit.info } }));
      if (Date.now() - hit.at >= INBOX_TTL_MS) refreshInBackground(pubkey);
      return hit.info;
    }
  }
  const info = await lookupInbox(pubkey);
  remember(pubkey, info);
  return info;
}

/** 自分の DM 用リレー（控えを送る先）。覚えている一覧があればすぐ使い、なければ調べる。調べられなければ普段のリレー */
async function myInboxRelays(owner: string, fresh: boolean): Promise<string[]> {
  const known = rememberedInbox(owner);
  if (!fresh && known.length > 0) return known;
  return inboxRelays(owner, fresh).then(
    (i) => i.urls,
    () => (known.length > 0 ? known : usePrefs.getState().relays.map(norm)),
  );
}

/** 会話を開いたとき：相手の DM 用リレーを先に調べておく（送るときに待たないように） */
/**
 * 会話を開いているあいだ、相手の DM 用リレーにつないでおく（送るときにつなぐ・認証するのを待たない）。
 * 鍵がこのアプリの中にあるとき（Mac に保存・アプリ内保存）は、認証（NIP-42）も先に済ませておく。
 * ブラウザ拡張・リモート署名は、開いただけで確認の画面が出ないよう、認証は送るときにする。返す関数で手放す
 */
export function prepareDm(peer: string): () => void {
  let done = false;
  let held: string[] = [];
  const preAuth = !!ndk.signer && !(ndk.signer instanceof NDKNip07Signer) && !(ndk.signer instanceof NDKNip46Signer);
  // 自分宛ての控えを送る先も、先に調べておく
  const owner = useDmStore.getState().owner;
  if (owner) void myInboxRelays(owner, false).catch(() => {});
  void inboxRelays(peer)
    .then((info) => {
      if (done) return;
      held = info.urls;
      for (const url of held) {
        if (preAuth) warmAuth.set(url, (warmAuth.get(url) ?? 0) + 1);
        holdRelay(url, "dm-open");
      }
      if (preAuth) void reauthIfDeclined(held);
    })
    .catch(() => {});
  return () => {
    done = true;
    for (const url of held) {
      releaseRelay(url, "dm-open");
      if (!preAuth) continue;
      const n = (warmAuth.get(url) ?? 1) - 1;
      if (n > 0) warmAuth.set(url, n);
      else warmAuth.delete(url);
    }
  };
}

/** 1 つのリレーに届くまで待つ時間（認証が要るリレーは、署名を待つぶん長めに） */
const SEND_TIMEOUT_MS = 20_000;

/** 包んで送る（相手宛てと、ほかの端末で読むための自分宛て）。相手の DM 用リレーの 1 つ目が受け取ったら返す */
async function deliver(rumor: NDKEvent, owner: string, peer: string, fresh: boolean, onDelivered?: (relays: string[]) => void) {
  const signer = ndk.signer;
  if (!signer) throw new Error("署名方式でログインすると使えます");
  // NIP-17 は NIP-44 の暗号化が要る（古いブラウザ拡張には、NIP-44 のないものがある）
  const schemes: string[] = await (signer.encryptionEnabled ? signer.encryptionEnabled("nip44" as never) : Promise.resolve([])).catch(() => []);
  if (!schemes.includes("nip44"))
    throw new Error("この署名方式は NIP-44 の暗号化に対応していないので、DM を送れません（ブラウザ拡張なら、新しい版や Alby・nos2x を使ってください）");

  // 相手の分は、調べられなければ送らない（別のリレーへ送って「送信済み」にしない）。
  // 時間切れは 1 回だけやり直す（開いた直後で相手のリレーにまだつながっていないときなど）
  const { urls: peerRelays } = await inboxRelays(peer, fresh).catch((e) =>
    e instanceof InboxLookupError ? inboxRelays(peer, true) : Promise.reject(e),
  );
  // 自分宛ての控えを送る先は、相手宛てを送るのを待たせない（前は両方を調べ終わるまで送らず、初めての送信が遅かった）。
  // 控えは届かなくても相手には届いているので、調べられなければ普段のリレーに送る（おぼえない）
  const myRelaysLater = myInboxRelays(owner, fresh);
  // 相手宛てを先に包んで、すぐ送り出す。自分宛ての控えは、そのあとで包んで裏で送る
  // （前は控えを包み終わるまで相手宛てを出さず、署名アプリだとそのぶん数秒待っていた）。
  // 署名アプリ・ブラウザ拡張に同時に 2 つ頼むと確認が重なって片方が止まることがあるので、同時には頼まない
  const toPeer = await withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: peer }), signer));
  // 自分の送ったものは受信のときに二重に復号しない
  markProcessed(owner, toPeer.id);
  processed.add(toPeer.id);

  const releasePeer = await holdSendRelays(peerRelays);
  const peerSend = publishFast(toPeer, {
    relaySet: NDKRelaySet.fromRelayUrls(peerRelays, ndk),
    timeoutMs: SEND_TIMEOUT_MS,
    onDelivery: (d) => onDelivered?.(d.ok),
  });
  // 自分宛ての控え：相手宛てを出したあとで包んで、裏で送る（届かなくても相手には届いている）
  if (peer !== owner) {
    void withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: owner }), signer))
      .then(async (toSelf) => {
        markProcessed(owner, toSelf.id);
        processed.add(toSelf.id);
        const myRelays = await myRelaysLater;
        const releaseMine = await holdSendRelays(myRelays);
        return publishFast(toSelf, { relaySet: NDKRelaySet.fromRelayUrls(myRelays, ndk), timeoutMs: SEND_TIMEOUT_MS })
          .then((r) => r.settled)
          .finally(releaseMine);
      })
      .catch(() => undefined);
  }
  try {
    const { first, settled } = await peerSend;
    onDelivered?.([first]);
    // 残りのリレーに送り終わってから、つないでいたリレーを手放す
    void settled.finally(releasePeer);
  } catch (e) {
    releasePeer();
    if (e instanceof PublishError) throw new Error(explainFailure(peerRelays, e.reasons));
    throw e;
  }
}

/**
 * 送り先のリレーを、送り終わるまでつないでおき、認証を求められたら答える（相手の DM 用リレーは、送るのにも認証が要ることが多い）。
 * ふだんつないでいないリレーは NDK がすぐ切るので、つないでおく。返す関数で手放す
 */
async function holdSendRelays(urls: string[]): Promise<() => void> {
  for (const url of urls) sendingTo.set(url, (sendingTo.get(url) ?? 0) + 1);
  for (const url of urls) holdRelay(url, "dm-send");
  await reauthIfDeclined(urls);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const url of urls) {
      releaseRelay(url, "dm-send");
      const n = (sendingTo.get(url) ?? 1) - 1;
      if (n > 0) sendingTo.set(url, n);
      else sendingTo.delete(url);
    }
  };
}

/** 相手の DM 用リレーを調べられなかったときの文（送り直せるように、吹き出しに残す） */
const LOOKUP_FAILED = "相手の DM 用リレーを調べられませんでした。通信を確かめて、もう一度送ってください";

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 届かなかったわけを、わかる言葉にする */
function explainFailure(targets: string[], reasons: Map<string, string>): string {
  const all = [...reasons.values()].join(" ").toLowerCase();
  const where = targets.slice(0, 3).map(hostOf).join("、") + (targets.length > 3 ? ` ほか ${targets.length - 3} 個` : "");
  if (all.includes("auth")) return `相手の DM 用リレー（${where}）が認証を求めましたが、通りませんでした`;
  if (all.includes("blocked") || all.includes("restricted") || all.includes("pay"))
    return `相手の DM 用リレー（${where}）に受け取りを断られました`;
  return `相手の DM 用リレー（${where}）に届きませんでした。通信を確かめて、もう一度送ってください`;
}

/**
 * NIP-17 で送る。押したらすぐ「送信中」の吹き出しを出し、届いたら「送信済み」に、
 * 届かなかったら「送れませんでした」にして残す（押すと送り直せる）
 */
export async function sendDm(peer: string, text: string, extraTags: string[][] = [], fresh = false): Promise<void> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error("署名方式でログインすると使えます");

  const rumor = new NDKEvent(ndk, {
    kind: NDKKind.PrivateDirectMessage,
    content: text,
    // カスタム絵文字（のろしスタンプなど）は NIP-30 の emoji タグを中に入れる
    tags: [["p", peer], ...extraTags],
    created_at: Math.floor(Date.now() / 1000),
  });
  rumor.pubkey = owner;
  const id = rumor.getEventHash();
  const local: DmMessage = { id, peer, sender: owner, createdAt: rumor.created_at!, content: text, proto: "nip17" };
  addMessage({ ...local, status: "sending", tags: extraTags });
  markRead(peer);

  try {
    await deliver(rumor, owner, peer, fresh, (relays) => {
      if (relays.length > 0 && useDmStore.getState().owner === owner) patchMessage(peer, id, { relays });
    });
  } catch (e) {
    const message =
      e instanceof SignerTimeoutError
        ? "署名アプリが返事をしませんでした"
        : e instanceof InboxLookupError
          ? LOOKUP_FAILED
          : e instanceof Error
            ? e.message
            : String(e);
    if (useDmStore.getState().owner === owner) patchMessage(peer, id, { status: "failed", error: message });
    throw new Error(message);
  }
  // 届いたものだけを端末に保存する
  if (useDmStore.getState().owner !== owner) return;
  saveMessage(owner, local);
  patchMessage(peer, id, { status: undefined, error: undefined, tags: undefined });
}

/** 届かなかったメッセージを送り直す（相手の DM 用リレーも調べ直す） */
export async function resendDm(peer: string, id: string): Promise<void> {
  const m = useDmStore.getState().byPeer[peer]?.find((x) => x.id === id);
  if (!m || m.status !== "failed") return;
  removeMessage(peer, id);
  await sendDm(peer, m.content, m.tags ?? [], true);
}

/** 届かなかったメッセージを消す（端末には保存していないので、一覧から外すだけ） */
export function discardDm(peer: string, id: string) {
  const m = useDmStore.getState().byPeer[peer]?.find((x) => x.id === id);
  if (m?.status === "failed") removeMessage(peer, id);
}
