// DM（フェーズ3）。NIP-17（kind 1059 ギフトラップ）を送受信し、古い NIP-04（kind 4）は受信・表示だけ。
// 復号は署名者（リモート署名なら Clave）に 1 件ずつ順番に依頼し、結果は端末内に保存して二度と依頼しない。
import {
  NDKEvent,
  NDKKind,
  NDKRelaySet,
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

import { DEV_RELAY_URL } from "@/config/relays";
import { feedback } from "@/lib/feedback";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { isMuted, useMutedPubkeys } from "../mute";
import { ndk } from "../ndk";
import { publishFast, PublishError } from "../publishFast";
import { holdRelay, releaseRelay } from "../relayUse";
import { verified } from "../sigQueue";
import { SignerTimeoutError, withSignerTimeout } from "../signers";
import { clearOwner, loadMessages, loadProcessed, markProcessed, saveMessage } from "./db";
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
};

export const useDmStore = create<DmState>()(() => ({
  owner: null,
  byPeer: {},
  lastRead: {},
  pending: 0,
  failed: 0,
  activePeer: null,
  ready: false,
}));

const lastReadKey = (owner: string) => `sats-os-nostr.dm.lastRead.${owner}`;
const dmRelaysKey = (owner: string) => `noroshi.dm.inboxRelays.${owner}`;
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
export function unreadCount(state: DmState, peer: string): number {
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

/** 1 件の復号を待つ上限。署名アプリが返事をしないときに、ほかの DM まで止まらないように */
const DECRYPT_TIMEOUT_MS = 30_000;

async function decryptOne(owner: string, event: NDKEvent): Promise<DmMessage | null> {
  const signer = ndk.signer;
  if (!signer) return null;
  if (event.kind === NDKKind.GiftWrap) {
    // NDK のキャッシュに平文を残さないよう、キャッシュを持たない写しで開く（復号した本文はこのアプリの DM の保存先にだけ置く）
    const rumor = await giftUnwrap(new NDKEvent(undefined, event.rawEvent()), undefined, signer);
    if (rumor.kind !== NDKKind.PrivateDirectMessage) return null;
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
      if (queue.length % 20 === 0) useDmStore.setState({ pending: queue.length });
      try {
        const m = await withSignerTimeout(decryptOne(owner, event), DECRYPT_TIMEOUT_MS);
        // 復号を待つ間にアカウントが切り替わった・ログアウトしたら、保存も表示もしない（消した記録を書き戻さない）
        if (useDmStore.getState().owner !== owner) break;
        markProcessed(owner, event.id);
        if (m) saveMessage(owner, m);
        processed.add(event.id);
        if (!m) continue;
        addMessage(m);
        const { activePeer } = useDmStore.getState();
        // ギフトラップの時刻はわざとずらしてあるので、中身（rumor）の時刻で新着かどうかを見る
        if (m.sender !== owner && m.createdAt >= liveSince && activePeer !== m.peer && !isMuted(m.peer)) feedback.alert();
      } catch (e) {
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
    useDmStore.setState({ pending: queue.length });
    // 切り替え先のアカウント（または「もう一度読む」で読み直した分）の DM が待っていたら続けて復号する
    const current = useDmStore.getState().owner;
    if (current && queue.length > 0) void drain(current);
  }
}

function enqueue(owner: string, event: NDKEvent) {
  if (processed.has(event.id) || failed.has(event.id) || queue.some((e) => e.id === event.id)) return;
  queue.push(event);
  queueDirty = true;
  useDmStore.setState({ pending: queue.length });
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
// true を返すと、NDK がそのときの署名者で認証のイベント（kind 22242）に署名して送る（署名者がまだなければ、できるまで待つ）
ndk.relayAuthDefaultPolicy = async (relay) => {
  const url = normalizeRelayUrl(relay.url);
  return authRelays.has(url) || (sendingTo.get(url) ?? 0) > 0;
};

/**
 * 認証を断ったあとのリレーは、NDK がもう認証しない（リレーも AUTH を送り直さない）。
 * 認証すると決めたリレーがその状態なら、つなぎ直して認証からやり直す
 */
function reauthIfDeclined(urls: string[]) {
  for (const url of urls) {
    const relay = ndk.pool.relays.get(url);
    if (relay && relay.status === NDKRelayStatus.AUTH_REQUESTED) {
      relay.disconnect();
      relay.connect().catch(() => {});
    }
  }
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
    heldRelays.push(url);
  }
  reauthIfDeclined(urls);
}

/** 購読をやめるときに外すもの（DM 用リレーの「認証できた」の聞き耳など） */
let cleanups: (() => void)[] = [];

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
    const again = () => {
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
  useDmStore.setState({ owner, byPeer: group(loadMessages(owner)), lastRead, ready: false, pending: 0, failed: 0 });
  // 前回わかった DM 用リレー。接続してすぐ認証を求めるリレーにも答えられるよう、取りに行く前から使う
  try {
    authRelays = new Set(JSON.parse(kv.getItem(dmRelaysKey(owner)) ?? "[]") as string[]);
  } catch {
    authRelays = new Set();
  }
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
  // 普段のリレーとは別に、自分の DM 用リレーからも読む（開発リレーのときも、一覧があれば読む）
  dmRelayList(owner)
    .then((urls) => {
      if (useDmStore.getState().owner !== owner || urls.length === 0) return;
      authRelays = new Set(urls);
      kv.setItem(dmRelaysKey(owner), JSON.stringify(urls));
      inboxCache.set(owner, { urls, at: Date.now() });
      keepDmRelays(urls);
      subscribeInbox(urls, giftWraps, opts);
    })
    .catch(() => {});
}

/**
 * 裏から戻ったとき：購読を作り直す（iPhone は裏にいる間に接続が切れ、NDK はつなぎ直しても購読を送り直さない）。
 * 読めなかった DM はそのまま（戻るたびに署名アプリへ頼み直さない）
 */
export function resumeDms() {
  const owner = useDmStore.getState().owner;
  if (!owner) return;
  stopSubs();
  subscribeDms(owner);
}

function stopSubs() {
  subs.forEach((sub) => sub.stop());
  subs = [];
  cleanups.forEach((f) => f());
  cleanups = [];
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
  authRelays = new Set();
  for (const url of heldRelays) releaseRelay(url, "dm");
  heldRelays = [];
  useDmStore.setState({ owner: null, byPeer: {}, lastRead: {}, pending: 0, failed: 0, ready: false });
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
const inboxCache = new Map<string, { urls: string[]; at: number }>();

function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      () => (clearTimeout(timer), resolve(fallback)),
    );
  });
}

/** DM を受け取るリレーの一覧（kind 10050）に書かれたリレー。一覧がなければ空 */
async function dmRelayList(pubkey: string): Promise<string[]> {
  const list = await ndk.fetchEvent(
    { kinds: [NDKKind.DirectMessageReceiveRelayList], authors: [pubkey] },
    { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, groupable: false },
  );
  return [...new Set((list?.tags ?? []).filter((t) => t[0] === "relay" && t[1]).map((t) => norm(t[1])))];
}

/** DM を受け取るリレー（kind 10050）。なければ NIP-65 の読み込みリレー、それもなければ普段のリレー */
async function lookupInbox(pubkey: string): Promise<string[]> {
  const fromList = await within(dmRelayList(pubkey), LOOKUP_MS, []);
  if (fromList.length > 0) return fromList;
  if (usePrefs.getState().relayMode === "dev") return [norm(DEV_RELAY_URL)];
  const nip65 = await within(getRelayListForUser(pubkey, ndk), LOOKUP_MS, undefined);
  if (nip65 && nip65.readRelayUrls.length > 0) return [...new Set(nip65.readRelayUrls.map(norm))];
  return usePrefs.getState().relays.map(norm);
}

async function inboxRelays(pubkey: string, fresh = false): Promise<string[]> {
  const hit = inboxCache.get(pubkey);
  if (!fresh && hit && Date.now() - hit.at < INBOX_TTL_MS) return hit.urls;
  const urls = await lookupInbox(pubkey);
  inboxCache.set(pubkey, { urls, at: Date.now() });
  return urls;
}

/** 会話を開いたとき：相手の DM 用リレーを先に調べておく（送るときに待たないように） */
export function prepareDm(peer: string) {
  void inboxRelays(peer).catch(() => {});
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

  const [peerRelays, myRelays] = await Promise.all([inboxRelays(peer, fresh), inboxRelays(owner, fresh)]);
  // 署名アプリ・ブラウザ拡張に同時に 2 つ頼むと、確認が重なって片方が止まることがあるので、1 つずつ包む
  const toPeer = await withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: peer }), signer));
  const toSelf = peer === owner ? null : await withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: owner }), signer));

  const targets = [...new Set([...peerRelays, ...myRelays])];
  // 送り先のリレーには、認証を求められたら答える（相手の DM 用リレーは、送るのにも認証が要ることが多い）
  for (const url of targets) sendingTo.set(url, (sendingTo.get(url) ?? 0) + 1);
  reauthIfDeclined(targets);
  // ふだんつないでいないリレーは NDK がすぐ切るので、送り終わるまでつないでおく
  for (const url of targets) holdRelay(url, "dm-send");
  const release = () => {
    for (const url of targets) {
      releaseRelay(url, "dm-send");
      const n = (sendingTo.get(url) ?? 1) - 1;
      if (n > 0) sendingTo.set(url, n);
      else sendingTo.delete(url);
    }
  };
  // 自分の送ったものは受信のときに二重に復号しない
  for (const wrap of [toPeer, toSelf]) {
    if (!wrap) continue;
    markProcessed(owner, wrap.id);
    processed.add(wrap.id);
  }
  // 自分宛ては届かなくても相手には届いているので、待たずに裏で送る
  const self = toSelf
    ? publishFast(toSelf, { relaySet: NDKRelaySet.fromRelayUrls(myRelays, ndk), timeoutMs: SEND_TIMEOUT_MS }).then((r) => r.settled, () => undefined)
    : Promise.resolve(undefined);
  try {
    const { first, settled } = await publishFast(toPeer, {
      relaySet: NDKRelaySet.fromRelayUrls(peerRelays, ndk),
      timeoutMs: SEND_TIMEOUT_MS,
      onDelivery: (d) => onDelivered?.(d.ok),
    });
    onDelivered?.([first]);
    // 残りのリレーと自分宛ての分が終わってから、つないでいたリレーを手放す
    void Promise.all([settled, self]).finally(release);
  } catch (e) {
    void self.finally(release);
    if (e instanceof PublishError) throw new Error(explainFailure(peerRelays, e.reasons));
    throw e;
  }
}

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
    const message = e instanceof SignerTimeoutError ? "署名アプリが返事をしませんでした" : e instanceof Error ? e.message : String(e);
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
