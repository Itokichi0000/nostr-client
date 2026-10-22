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
  type NDKSubscription,
} from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { DEV_RELAY_URL } from "@/config/relays";
import { feedback } from "@/lib/feedback";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { isMuted, useMutedPubkeys } from "../mute";
import { ndk } from "../ndk";
import { holdRelay, releaseRelay } from "../relayUse";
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
  // NIP-04（旧形式）は受信だけ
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

/** DM を受け取るリレー（kind 10050）では、読むのに NIP-42 の認証が要ることが多い。そのリレーにだけ認証する */
let authRelays = new Set<string>();
// true を返すと、NDK がそのときの署名者で認証のイベント（kind 22242）に署名して送る（署名者がまだなければ、できるまで待つ）
ndk.relayAuthDefaultPolicy = async (relay) => authRelays.has(normalizeRelayUrl(relay.url));
/** DM のためにつないでいるリレー。受信をやめるときに手放す（ほかで使っていれば切れない） */
let heldRelays: string[] = [];

/**
 * DM 用リレーを、受信している間ずっとつないでおく。
 * （一時的なリレーとして使うと、NDK が 30 秒で切ってしまい、あとから届く DM を受け取れない）
 * すでにつながっていて、DM 用だとわかる前に認証を断ってしまったリレーは、つなぎ直して認証し直す
 */
function keepDmRelays(urls: string[]) {
  for (const url of urls) {
    const relay = ndk.pool.relays.get(url);
    holdRelay(url, "dm");
    heldRelays.push(url);
    if (relay && (relay.status === NDKRelayStatus.AUTH_REQUESTED || relay.status === NDKRelayStatus.AUTHENTICATING)) {
      relay.disconnect();
      relay.connect().catch(() => {});
    }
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
  // 普段のリレーとは別に、自分の DM 用リレーからも読む
  if (usePrefs.getState().relayMode === "dev") return;
  dmRelayList(owner)
    .then((urls) => {
      if (useDmStore.getState().owner !== owner || urls.length === 0) return;
      authRelays = new Set(urls);
      kv.setItem(dmRelaysKey(owner), JSON.stringify(urls));
      keepDmRelays(urls);
      subs.push(ndk.subscribe(giftWraps, { ...opts, relaySet: NDKRelaySet.fromRelayUrls(urls, ndk) }));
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
  subs.forEach((sub) => sub.stop());
  subscribeDms(owner);
}

/** 読めなかった DM をもう一度読む（署名アプリを開き直したあとなど） */
export function retryDms() {
  const owner = useDmStore.getState().owner;
  if (!owner) return;
  stopDmSync();
  startDmSync(owner);
}

export function stopDmSync() {
  subs.forEach((s) => s.stop());
  subs = [];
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

/** DM を受け取るリレーの一覧（kind 10050）に書かれたリレー。一覧がなければ空 */
async function dmRelayList(pubkey: string): Promise<string[]> {
  const list = await ndk.fetchEvent(
    { kinds: [NDKKind.DirectMessageReceiveRelayList], authors: [pubkey] },
    { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, groupable: false },
  );
  return (list?.tags ?? []).filter((t) => t[0] === "relay" && t[1]).map((t) => normalizeRelayUrl(t[1]));
}

/** DM を受け取るリレー（kind 10050）。なければ NIP-65 の読み込みリレー、それもなければ普段のリレー */
async function inboxRelays(pubkey: string): Promise<string[]> {
  if (usePrefs.getState().relayMode === "dev") return [DEV_RELAY_URL];
  const fromList = await dmRelayList(pubkey);
  if (fromList.length > 0) return fromList;
  const nip65 = await getRelayListForUser(pubkey, ndk).catch(() => undefined);
  if (nip65 && nip65.readRelayUrls.length > 0) return nip65.readRelayUrls;
  return usePrefs.getState().relays;
}

/** 1 つのリレーに届くまで待つ時間 */
const SEND_TIMEOUT_MS = 10_000;

/** NIP-17 で送る。相手宛てと自分宛て（ほかの端末で読むため）の 2 通を包んで送る */
export async function sendDm(peer: string, text: string, extraTags: string[][] = []): Promise<void> {
  const owner = useDmStore.getState().owner;
  const signer = ndk.signer;
  if (!owner || !signer) throw new Error("署名方式でログインすると使えます");

  const rumor = new NDKEvent(ndk, {
    kind: NDKKind.PrivateDirectMessage,
    content: text,
    // カスタム絵文字（のろしスタンプなど）は NIP-30 の emoji タグを中に入れる
    tags: [["p", peer], ...extraTags],
    created_at: Math.floor(Date.now() / 1000),
  });
  rumor.pubkey = owner;

  const [toPeer, toSelf, peerRelays, myRelays] = await Promise.all([
    withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: peer }), signer)),
    withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: owner }), signer)),
    inboxRelays(peer),
    inboxRelays(owner),
  ]);

  // ふだんつないでいないリレーは NDK がすぐ切るので、送り終わるまでつないでおく。
  // つなぎたてのリレーは返事が遅いので、1 つあたり 10 秒まで待つ
  const held = [...new Set([...peerRelays, ...myRelays])].filter((url) => !ndk.pool.relays.has(url));
  for (const url of held) holdRelay(url, "dm-send");
  try {
    try {
      await toPeer.publish(NDKRelaySet.fromRelayUrls(peerRelays, ndk), SEND_TIMEOUT_MS);
    } catch {
      throw new Error(`相手の DM 用リレー（${peerRelays.length} 個）のどれにも届きませんでした。通信を確かめて、もう一度送ってください`);
    }
    await toSelf.publish(NDKRelaySet.fromRelayUrls(myRelays, ndk), SEND_TIMEOUT_MS).catch(() => {});
  } finally {
    for (const url of held) releaseRelay(url, "dm-send");
  }

  // 自分の送ったものはその場で保存し、受信時に二重に復号しない
  const id = rumor.getEventHash();
  const m: DmMessage = { id, peer, sender: owner, createdAt: rumor.created_at!, content: text, proto: "nip17" };
  saveMessage(owner, m);
  addMessage(m);
  for (const wrap of [toPeer, toSelf]) {
    markProcessed(owner, wrap.id);
    processed.add(wrap.id);
  }
  markRead(peer);
}
