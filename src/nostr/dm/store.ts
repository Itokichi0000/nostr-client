// DM（フェーズ3）。NIP-17（kind 1059 ギフトラップ）を送受信し、古い NIP-04（kind 4）は受信・表示だけ。
// 復号は署名者（リモート署名なら Clave）に 1 件ずつ順番に依頼し、結果は端末内に保存して二度と依頼しない。
import {
  NDKEvent,
  NDKKind,
  NDKNip07Signer,
  NDKNip46Signer,
  NDKPrivateKeySigner,
  NDKRelaySet,
  type NDKRelay,
  NDKRelayStatus,
  NDKSubscriptionCacheUsage,
  getRelayListForUser,
  giftUnwrap,
  giftWrap,
  normalizeRelayUrl,
  type NDKFilter,
  type NDKSigner,
  type NDKSubscription,
  type NostrEvent,
  type NDKSubscriptionOptions,
} from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { clearDmMedia, seedDmMedia } from "@/lib/dmMedia";
import { feedback } from "@/lib/feedback";
import { sendPigeon } from "@/lib/play/liveFx";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { cleanName } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { isSafeRelayUrl } from "@/lib/relayUrl";
import { uploadEncrypted } from "@/lib/upload";
import { isMuted, useMutedPubkeys } from "../mute";
import { NDKBiometricKeySigner } from "../biometricSigner";
import { ndk } from "../ndk";
import { publishFast, PublishError } from "../publishFast";
import { catchUpSubs, markResumed, onReconnect, replayAvailable, setAuthQuery } from "../reconnect";
import { relaySetNow } from "../relayHealth";
import { callSafely, holdRelay, relaysFor, releaseRelay, subscribeRole } from "../relayUse";
import { isForged, verified } from "../sigQueue";
import { copyOf } from "../genuineCopies";
import { FOOTPRINT_KIND, receiveFootprint } from "../footprints";
import { receiveWelcome, WELCOME_KIND } from "../marmot/inbox";
import { receivePrivateStory, receiveStoryView, STORY_KIND, STORY_VIDEO_KIND, STORY_VIEW_KIND } from "../stories";
import { receiveStoryResponse } from "../storyComments";
import { AccountChangedError, SignerTimeoutError, withSignerTimeout } from "../signers";
import { UnlockDeclinedError } from "../keyUnlock";
import { clearOwner, clearProcessed, dbReady, loadMessages, loadProcessed, markProcessed, prepareDb, saveMessage } from "./db";
import { forgetConvPrefs, isConvMuted, loadConvPrefs, setMarkedUnread, useConvPrefs } from "./convPrefs";
import type { DmFile, DmLocalMedia, DmMessage } from "./types";
import { groupKey, isGroupKey, wrapForLater } from "./wrap";
import { isQuiet, mentionsMe, readExtras } from "./extras";
import { loadReceipts, myCapsTag, noteReceiptSupport, receiveRead, receiveTyping } from "./receipts";
import { READ_KIND, TYPING_KIND } from "./receiptMath";
import { isDmRequest, useDmRequestCheck } from "../shield";
import { dmFileTags } from "@/lib/nostrTags";
import { isEnglish, t } from "@/i18n";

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
  /** グループの会話（鍵 → 参加者・名前） */
  groups: Record<string, DmGroup>;
};

/** グループの会話。members は自分を除いた参加者（並べたもの）。名前は NIP-17 の subject タグ（いちばん新しいもの） */
export type DmGroup = { members: string[]; subject?: string; subjectAt?: number; /** グループのアイコン（絵文字。いちばん新しいもの） */ icon?: string; iconAt?: number };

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
  groups: {},
}));

const groupsKey = (owner: string) => `noroshi.dm.groups.${owner}`;

function loadGroups(owner: string): Record<string, DmGroup> {
  try {
    const v = JSON.parse(kv.getItem(groupsKey(owner)) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, DmGroup>) : {};
  } catch {
    return {};
  }
}

/** グループを覚える（メッセージから知ったもの・新しく作ったもの）。名前は新しいものだけで上書きする */
function noteGroup(owner: string, key: string, members: string[], subject?: string, at = 0) {
  const groups = useDmStore.getState().groups;
  const cur = groups[key];
  const nextSubject = subject !== undefined && at >= (cur?.subjectAt ?? -1) ? subject : cur?.subject;
  const nextAt = subject !== undefined && at >= (cur?.subjectAt ?? -1) ? at : cur?.subjectAt;
  if (cur && cur.subject === nextSubject && cur.members.length === members.length) return;
  const next = { ...groups, [key]: { ...cur, members, subject: nextSubject, subjectAt: nextAt } };
  useDmStore.setState({ groups: next });
  kv.setItem(groupsKey(owner), JSON.stringify(next));
}

/** グループのアイコン（絵文字）を覚える（いちばん新しいもの） */
export function noteGroupIcon(owner: string, key: string, icon: string, at: number) {
  const groups = useDmStore.getState().groups;
  const cur = groups[key];
  if (!cur || at < (cur.iconAt ?? -1) || (cur.icon === icon && cur.iconAt === at)) return;
  const next = { ...groups, [key]: { ...cur, icon, iconAt: at } };
  useDmStore.setState({ groups: next });
  kv.setItem(groupsKey(owner), JSON.stringify(next));
}

/** 新しいグループを作る（まだメッセージのない会話）。会話の鍵を返す */
export function createGroup(members: string[], subject?: string): string {
  const owner = useDmStore.getState().owner;
  if (!owner) throw new Error(t("署名方式でログインすると使えます"));
  const others = [...new Set(members.filter((m) => m !== owner))].sort();
  if (others.length < 2) throw new Error(t("グループには 2 人以上を選んでください"));
  if (others.length > MAX_GROUP) throw new Error(t("グループは {n} 人までです", { n: MAX_GROUP }));
  const key = groupKey(owner, others);
  noteGroup(owner, key, others, subject?.trim() || undefined, Math.floor(Date.now() / 1000));
  return key;
}

/** グループの名前を変える（次に送るメッセージから subject タグで伝わる） */
export function renameGroup(key: string, subject: string) {
  const { owner, groups } = useDmStore.getState();
  const g = groups[key];
  if (!owner || !g) return;
  noteGroup(owner, key, g.members, subject.trim(), Math.floor(Date.now() / 1000));
}

/** グループに入れられる人数（自分のほか）。1 人ずつ封筒に入れて送るので、多すぎると送るのに時間がかかる */
export const MAX_GROUP = 20;

/** 会話の相手（1 対 1 は相手、グループは参加者） */
export function membersOf(key: string): string[] {
  if (!isGroupKey(key)) return [key];
  return useDmStore.getState().groups[key]?.members ?? [];
}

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

/**
 * 自分の DM 用リレーを、いま出した一覧で覚える（新しく作ったアカウント・設定で公開し直したとき）。
 * 出した直後はリレーに届いていないことがあり、調べ直すまで自分の DM 用リレーを読まなかった（新しいアカウントに DM が届かなかった）。
 * DM を読んでいるあいだなら、すぐその一覧からも読みはじめる
 */
export function rememberOwnInbox(owner: string, urls: string[]) {
  const list = usableInboxRelays(urls);
  if (list.length === 0) return;
  rememberInbox(owner, list);
  inboxCache.set(owner, { info: { urls: list, source: "inbox" }, at: Date.now() });
  if (useDmStore.getState().owner === owner && subs.length > 0) resumeDms();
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
  // 「未読にする」の印は、開いたら外す
  setMarkedUnread(peer, false);
  const latest = byPeer[peer]?.at(-1)?.createdAt ?? 0;
  if ((lastRead[peer] ?? 0) >= latest) return;
  const next = { ...lastRead, [peer]: latest };
  useDmStore.setState({ lastRead: next });
  kv.setItem(lastReadKey(owner), JSON.stringify(next));
}

/** どこまで読んだか（この時刻より新しい相手のメッセージが未読）。会話を開いたときの「ここから未読」の線に使う */
export function readMark(peer: string): number {
  const state = useDmStore.getState();
  const list = state.byPeer[peer] ?? [];
  const lastMine = list.reduce((t, m) => (m.sender === state.owner ? Math.max(t, m.createdAt) : t), 0);
  return Math.max(state.lastRead[peer] ?? 0, state.lastRead[ALL_READ] ?? 0, lastMine);
}

/** 未読数。自分が返信したところまでは読んだものとみなす */
export function unreadCount(state: Pick<DmState, "byPeer" | "lastRead" | "owner">, peer: string): number {
  const list = state.byPeer[peer] ?? [];
  const lastMine = list.reduce((t, m) => (m.sender === state.owner ? Math.max(t, m.createdAt) : t), 0);
  // ALL_READ：このアプリで初めて DM を読み込んだ時刻。それより前のもの（ほかのアプリで読んだはず）は未読にしない
  const read = Math.max(state.lastRead[peer] ?? 0, state.lastRead[ALL_READ] ?? 0, lastMine);
  const n = list.filter((m) => m.sender !== state.owner && !isQuiet(m) && m.createdAt > read).length;
  // 「未読にする」を押した会話は、読んでいても 1 と数える
  return n === 0 && useConvPrefs.getState().unread.includes(peer) ? 1 : n;
}

/** 会話ごとに数えたもの（会話の配列ごとに覚える。配列は書き換えずに作り直すので、同じ配列なら中身も同じ） */
type PeerFacts = { owner: string | null; lastMine: number; mine: boolean; read: number; n: number; muted?: ReadonlySet<string> };
const peerFacts = new WeakMap<DmMessage[], PeerFacts>();
const NO_MESSAGES: DmMessage[] = [];

/**
 * 未読数（unreadCount と同じ数え方）と、自分が送ったことがあるか。DM の置き場が変わるたびに（復号している
 * あいだは 150 ミリ秒ごと）全部の会話のメッセージを数え直さないよう、変わった会話の分だけ数える
 */
/** muted：ミュートした人（渡すと、その人のメッセージは数えない。グループの中のミュートした人の分） */
export function peerUnread(
  state: Pick<DmState, "byPeer" | "lastRead" | "owner">,
  peer: string,
  muted?: ReadonlySet<string>,
): { n: number; mine: boolean } {
  const list = state.byPeer[peer] ?? NO_MESSAGES;
  let f = peerFacts.get(list);
  if (!f || f.owner !== state.owner) {
    let lastMine = 0;
    let mine = false;
    for (const m of list) {
      if (m.sender !== state.owner) continue;
      mine = true;
      if (m.createdAt > lastMine) lastMine = m.createdAt;
    }
    f = { owner: state.owner, lastMine, mine, read: -1, n: 0 };
    peerFacts.set(list, f);
  }
  const read = Math.max(state.lastRead[peer] ?? 0, state.lastRead[ALL_READ] ?? 0, f.lastMine);
  if (f.read !== read || f.muted !== muted) {
    // 古い順に並んでいるので、新しい方から、読んだところまで数える
    let n = 0;
    for (let i = list.length - 1; i >= 0 && list[i].createdAt > read; i--)
      if (list[i].sender !== state.owner && !isQuiet(list[i]) && !muted?.has(list[i].sender)) n++;
    f.read = read;
    f.muted = muted;
    f.n = n;
  }
  // 「未読にする」を押した会話は、読んでいても 1 と数える
  return { n: f.n === 0 && useConvPrefs.getState().unread.includes(peer) ? 1 : f.n, mine: f.mine };
}

/** 未読の合計（ミュートした人は一覧に出ず開けないので数えない） */
export function useUnreadTotal(): number {
  const muted = useMutedPubkeys();
  const isRequest = useDmRequestCheck();
  // 通知を切った会話・非表示にした会話は数えない（「未読にする」の印が変わったときも数え直す）
  const conv = useConvPrefs();
  return useDmStore((s) => {
    let total = 0;
    for (const peer in s.byPeer) {
      if (muted.has(peer) || conv.muted.includes(peer)) continue;
      const latest = s.byPeer[peer]?.at(-1)?.createdAt ?? 0;
      if ((conv.hidden[peer] ?? -1) >= latest) continue;
      const u = peerUnread(s, peer, muted);
      // 知らない人からの DM（リクエスト）は数えない（グループは、話した人が全員知らない人のとき）
      if (u.n === 0 || isRequest(peer, !!s.owner && u.mine, s.byPeer[peer])) continue;
      total += u.n;
    }
    return total;
  });
}

// ─── 受信 ─────────────────────────────────────────────

let subs: NDKSubscription[] = [];
let processed = new Set<string>();
const failed = new Set<string>();
/** 先に届いた写しの署名が正しくなかった id（あとから届く署名の違う写しを読む） */
const forgedIds = new Set<string>();
let queue: NDKEvent[] = [];
/** 列に入っている封筒の id（届くたびに列を全部なめて同じものを探さない。数百通が届くと 1 通ごとに列の長さだけかかっていた） */
const queued = new Set<string>();
/** 新しく届いて、並べ直しが要るか */
let queueDirty = false;
let draining = false;
let liveSince = Infinity;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

/** 1 件の復号を待つ上限。署名アプリが返事をしないときに、ほかの DM まで止まらないように */
const DECRYPT_TIMEOUT_MS = 30_000;

/** 署名者がまだない（起動直後・アカウントの切り替え中）。読めなかったことにせず、あとで読み直す */
class NoSignerError extends Error {}
/** いまは出さないが、あとの版で出すかもしれない中身。「処理済み」として保存しない */
class SkipForNowError extends Error {}
/** あとの版で出すかもしれない kind（保存しないで、次に開いたときにまた読む） */
const LATER_KINDS = new Set<number>([]);
/** 読む中身：DM（14）・暗号化したファイル（15）・リアクション（7） */
const DM_KINDS = new Set<number>([NDKKind.PrivateDirectMessage, 15, NDKKind.Reaction]);

const tagValue = (tags: string[][], name: string) => tags.find((t) => t[0] === name)?.[1];

/** 本文のカスタム絵文字（NIP-30 の emoji タグ。他人が書いたものなので、形と数を確かめる） */
function readEmojis(tags: string[][]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  let n = 0;
  for (const t of tags) {
    if (t[0] !== "emoji" || !/^[a-zA-Z0-9_+-]{1,64}$/.test(t[1] ?? "") || !isMediaUrl(t[2]) || Object.hasOwn(out, t[1])) continue;
    out[t[1]] = t[2];
    if (++n >= 30) break;
  }
  return n > 0 ? out : undefined;
}

/** kind 15 のタグから、暗号化したファイルの情報を読む（AES-GCM 以外・鍵のないものは読まない） */
function fileOf(content: string, tags: string[][]): DmFile | undefined {
  const alg = tagValue(tags, "encryption-algorithm");
  const key = tagValue(tags, "decryption-key");
  const nonce = tagValue(tags, "decryption-nonce");
  // https だけ（開発・自動の確認のときの、同じパソコンのサーバーは http も）
  const url = content.trim();
  if (alg !== "aes-gcm" || !key || !nonce || !isMediaUrl(url)) return undefined;
  const size = Number(tagValue(tags, "size"));
  return {
    url,
    mime: tagValue(tags, "file-type") ?? "application/octet-stream",
    key,
    nonce,
    hash: tagValue(tags, "x"),
    size: Number.isFinite(size) ? size : undefined,
    dim: tagValue(tags, "dim"),
  };
}

/** 封筒（ギフトラップ）の署名が正しくない */
class ForgedEnvelopeError extends Error {}

async function decryptOne(owner: string, event: NDKEvent): Promise<DmMessage | null> {
  const signer = ndk.signer;
  if (!signer) throw new NoSignerError("署名者がまだありません") /* i18n-ignore（画面に出さない） */;
  if (event.kind === NDKKind.GiftWrap) {
    // 封筒の署名は、開く前に確かめる（購読では NDK に確かめさせない。処理済みの封筒まで開くたびに全部確かめていたため。
    // 差出人の確かめは中の封（seal）の署名で、giftUnwrap が行う）。偽物は「処理済み」にしない（同じ id の本物を読み飛ばさない）
    if (!(await verified(event))) {
      ndk.reportInvalidSignature(event, event.relay);
      throw new ForgedEnvelopeError();
    }
    // NDK のキャッシュに平文を残さないよう、キャッシュを持たない写しで開く（復号した本文はこのアプリの DM の保存先にだけ置く）
    const rumor = await giftUnwrap(new NDKEvent(undefined, event.rawEvent()), undefined, signer);
    const kind = rumor.kind ?? -1;
    // 親しい友達だけのけむり（ストーリー）：DM ではなく、けむりの置き場へ
    if (kind === STORY_KIND || kind === STORY_VIDEO_KIND) {
      // id は中身から計算する（送り手が書いた id で、本物のけむりを隠させない）
      if (!isMuted(rumor.pubkey)) receivePrivateStory(owner, { ...rumor.rawEvent(), id: rumor.getEventHash() });
      return null;
    }
    // 足あと：DM ではなく、足あとの置き場へ（だれが自分のプロフィールを見たか）
    if (kind === FOOTPRINT_KIND) {
      receiveFootprint(owner, { id: rumor.getEventHash(), pubkey: rumor.pubkey, created_at: rumor.created_at, tags: rumor.tags });
      return null;
    }
    // けむりを見た人：DM ではなく、けむりの「見た人」へ
    if (kind === STORY_VIEW_KIND) {
      receiveStoryView(owner, { pubkey: rumor.pubkey, created_at: rumor.created_at, tags: rumor.tags });
      return null;
    }
    // Kemuri へのコメント・答え・リアクション（「自分にだけ」・封をした Kemuri）：DM ではなく、Kemuri の置き場へ。
    // リアクション（kind 7）は k タグが 20・22 のものだけ（DM のリアクションと見分ける。storyCommentMath.ts の isStoryResponseRumor）
    if (receiveStoryResponse(owner, { ...rumor.rawEvent(), id: rumor.getEventHash(), kind })) return null;
    // 既読・入力中（1 対 1）：DM の置き場には入れない（吹き出し・未読の数・新着の音・一覧の最後の行に数えない）。
    // 差出人は、封（seal）の署名で確かめた rumor.pubkey だけを信じる（receipts.ts）
    if (kind === READ_KIND) {
      receiveRead(owner, { pubkey: rumor.pubkey, created_at: rumor.created_at, tags: rumor.tags }, (id) => {
        const mine = useDmStore.getState().byPeer[rumor.pubkey]?.find((x) => x.id === id && x.sender === owner);
        return mine?.createdAt;
      });
      return null;
    }
    if (kind === TYPING_KIND) {
      receiveTyping(owner, { pubkey: rumor.pubkey, created_at: rumor.created_at, tags: rumor.tags });
      return null;
    }
    // Marmot（MLS のグループ）への招待：DM ではなく、招待の置き場へ（参加するかは本人が決める）
    if (kind === WELCOME_KIND) {
      if (!isMuted(rumor.pubkey)) receiveWelcome(owner, { ...rumor.rawEvent(), id: rumor.getEventHash(), kind });
      return null;
    }
    if (!DM_KINDS.has(kind)) {
      if (LATER_KINDS.has(kind)) throw new SkipForNowError("あとの版で出す中身") /* i18n-ignore（画面に出さない） */;
      return null;
    }
    const sender = rumor.pubkey;
    // 会話は、送った人と宛先（p タグ）全員の組で決まる（NIP-17）。自分のほかに 2 人以上いればグループ
    const pTags = rumor.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1]);
    const others = [...new Set([sender, ...pTags])].filter((p) => p !== owner).sort();
    // 何百人も宛先に書いたグループで、開いたとき・返事のときに全員のリレーを調べさせない（作るときと同じ上限）
    if (others.length > MAX_GROUP) return null;
    const isGroup = others.length >= 2;
    // グループなのに、宛先（p タグ）に自分がいないものは読まない（NIP-17 では受け取る人全員を p タグに書く）。
    // 自分宛ての封筒に「ほかの人たちの会話」を入れて、関係のない人とのグループに見せかけられないように
    if (isGroup && sender !== owner && !pTags.includes(owner)) return null;
    const peer = isGroup ? groupKey(owner, others) : (others[0] ?? owner);
    // id はいつも中身から計算する（送り手が書いた id をそのまま使うと、ほかの DM と同じ id にして消し合わせられる）
    const id = rumor.getEventHash();
    // 先の時刻にして、会話のいちばん上に居座ったり既読の位置を未来に進めたりさせない
    const createdAt = Math.min(rumor.created_at ?? 0, Math.floor(Date.now() / 1000) + 900);
    const m: DmMessage = { id, peer, sender, createdAt, content: rumor.content, proto: "nip17" };
    if (isGroup) {
      m.members = others;
      const subject = tagValue(rumor.tags, "subject");
      if (subject) m.subject = cleanName(subject).slice(0, 100);
    }
    const reply = rumor.tags.find((t) => t[0] === "e" && t[1])?.[1];
    if (kind === NDKKind.Reaction) {
      if (!reply) return null;
      const emojiTag = rumor.tags.find((t) => t[0] === "emoji");
      const emoji = rumor.content.trim() || "+";
      const url = emojiTag && `:${emojiTag[1]}:` === emoji ? emojiTag[2] : undefined;
      m.react = { target: reply, emoji, url: isMediaUrl(url) ? url : undefined };
      return m;
    }
    if (reply) m.replyTo = reply;
    // 1 対 1 で相手が書いたもの：既読・入力中に対応しているか（いちばん新しいメッセージの印）を覚える
    if (!isGroup && sender !== owner) noteReceiptSupport(owner, sender, createdAt, rumor.tags);
    const emojis = readEmojis(rumor.tags);
    if (emojis) m.emojis = emojis;
    if (kind === NDKKind.PrivateDirectMessage) {
      const x = readExtras(rumor.tags);
      if (x) m.x = x;
    }
    if (kind === 15) {
      // 暗号化の情報が読めないファイルは、URL を文として出す（暗号化していないファイルを送ってくるアプリもある）
      const file = fileOf(rumor.content, rumor.tags);
      if (file) m.file = file;
    }
    return m;
  }
  // NIP-04（旧形式）は受信だけ。署名を確かめてから復号する（偽の「自分が送った DM」を出さないように）。
  // 偽物は「処理済み」にしない（null を返すと処理済みと記録し、署名だけ壊した写しが先に届くと本物をずっと読まなかった）
  if (!(await verified(event))) {
    ndk.reportInvalidSignature(event, event.relay);
    throw new ForgedEnvelopeError();
  }
  const peer = event.pubkey === owner ? event.tagValue("p") : event.pubkey;
  if (!peer) return null;
  const content = await signer.decrypt(ndk.getUser({ pubkey: peer }), event.content, "nip04");
  return { id: event.id, peer, sender: event.pubkey, createdAt: event.created_at ?? 0, content, proto: "nip04" };
}

/** いま届いたメッセージの会話が、リクエスト（知らない人からで、自分からはまだ送っていない）か */
function isRequestNow(owner: string, m: DmMessage): boolean {
  const prior = useDmStore.getState().byPeer[m.peer];
  const sent = !!prior?.some((x) => x.sender === owner);
  // 置き場に入れるのは少しあと（まとめて入れる）なので、いま届いたものも足して見る
  return isDmRequest(m.peer, sent, undefined, isGroupKey(m.peer) ? [...(prior ?? []), m] : undefined);
}

/**
 * 何度やっても開けない封筒か：鍵が手元にあって聞かずに復号できるのに、NDK が「開けなかった」と返したもの
 * （壊れた封筒・自分宛てに暗号化していないもの・封の署名が正しくないもの）。
 * 署名アプリ・ブラウザ拡張は、本人が断ったのと見分けられないので数えない。Face ID を断ったあとは鍵を持っていない（ready でない）
 */
function neverOpens(e: unknown): boolean {
  if (e !== "Got error unwrapping event! See console log.") return false;
  const s = ndk.signer;
  return s instanceof NDKPrivateKeySigner || (s instanceof NDKBiometricKeySigner && s.ready);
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
      queued.delete(event.id);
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
        if (m.members) noteGroup(owner, m.peer, m.members, m.subject, m.createdAt);
        if (m.x?.icon && m.members) noteGroupIcon(owner, m.peer, m.x.icon, m.createdAt);
        queueAdd(m);
        const { activePeer } = useDmStore.getState();
        // ギフトラップの時刻はわざとずらしてあるので、中身（rumor）の時刻で新着かどうかを見る。
        // 通知を切った会話でも、自分へのメンション（@みんなを含む）は知らせる（LINE・Discord と同じ）
        if (
          m.sender !== owner &&
          !isQuiet(m) &&
          m.createdAt >= liveSince &&
          activePeer !== m.peer &&
          !isMuted(m.sender) &&
          (!isConvMuted(m.peer) || mentionsMe(m.content, owner)) &&
          // 知らない人からの DM（リクエスト）は鳴らさない（グループは、話した人が全員知らない人のとき）
          !isRequestNow(owner, m)
        ) {
          feedback.alert();
          // 伝書鳩（遊び機能）：画面の端から鳩が飛んでくる
          sendPigeon("dm");
        }
      } catch (e) {
        if (e instanceof NoSignerError) {
          // 署名者ができるまで待つ（列に戻して、署名者ができたとき・次に届いたときに続ける）
          queue.unshift(event);
          queued.add(event.id);
          waitingForSigner = true;
          break;
        }
        if (e instanceof SkipForNowError) {
          // このセッションでは読み直さないが、端末には「処理済み」と残さない
          processed.add(event.id);
          continue;
        }
        // 署名の正しくない封筒：何も残さずに飛ばす（同じ id の本物が届いたら、それは読む。onEventDup の写しも）
        if (e instanceof ForgedEnvelopeError) {
          forgedIds.add(event.id);
          if (forgedIds.size > 500) forgedIds.delete(forgedIds.values().next().value as string);
          continue;
        }
        // 何度やっても開けない封筒は「処理済み」にして、次から読まない。自分宛ての封筒（kind 1059）はだれでも作れるので、
        // でたらめな封筒を送られると「N 件のメッセージを読めませんでした」が消えず、開くたびに全部を復号し直していた
        if (neverOpens(e)) {
          markProcessed(owner, event.id);
          processed.add(event.id);
          continue;
        }
        // 復号できなかったもの（署名アプリの拒否・タイムアウトなど）は、「もう一度読む」まで再依頼しない
        failed.add(event.id);
        // 署名アプリが返事をしない・Face ID などを断ったなら、残りも同じなので 1 件ずつ頼まずにまとめて後回しにする
        // （断ったのに、たまっていた DM の数だけ Face ID が出ていた）
        if (e instanceof SignerTimeoutError || e instanceof UnlockDeclinedError) {
          for (const rest of queue) failed.add(rest.id);
          queue = [];
          queued.clear();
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
  if (processed.has(event.id) || failed.has(event.id) || queued.has(event.id)) return;
  queue.push(event);
  queued.add(event.id);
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
  relay.on("auth:failed", () => callSafely(() => authRejected.set(normalizeRelayUrl(relay.url), Date.now())));
}

// true を返すと、NDK がそのときの署名者で認証のイベント（kind 22242）に署名して送る（署名者がまだなければ、できるまで待つ）
ndk.relayAuthDefaultPolicy = async (relay) => {
  const url = normalizeRelayUrl(relay.url);
  const blocked = authBlocked(url);
  noteAuthAsk(relay, url);
  if (blocked) return false;
  const ok = authRelays.has(url) || (sendingTo.get(url) ?? 0) > 0 || (warmAuth.get(url) ?? 0) > 0 || (otherAuth.get(url) ?? 0) > 0;
  if (ok) declined.delete(url);
  else declined.add(url);
  return ok;
};

/** DM のほかに認証してよいリレー（NIP-29 のグループのリレーなど。開いているあいだだけ） */
const otherAuth = new Map<string, number>();

// リレーが購読を「auth-required」で断ったとき、認証が済むのを待って送り直すか（reconnect.ts）。
// 上の決まりと同じものを、記録を残さずに読む（認証しないリレーの断りは、待たずに終わったことにする）
setAuthQuery((url) => {
  const u = normalizeRelayUrl(url);
  if (authBlocked(u)) return false;
  return authRelays.has(u) || (sendingTo.get(u) ?? 0) > 0 || (warmAuth.get(u) ?? 0) > 0 || (otherAuth.get(u) ?? 0) > 0;
});

/** url のリレーに認証（NIP-42）してよいことにする。返す関数でやめる。認証を断っていたら、つなぎ直して認証し直す */
export function allowRelayAuth(url: string): () => void {
  const u = normalizeRelayUrl(url);
  otherAuth.set(u, (otherAuth.get(u) ?? 0) + 1);
  void reauthIfDeclined([u]);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (otherAuth.get(u) ?? 1) - 1;
    if (n > 0) otherAuth.set(u, n);
    else otherAuth.delete(u);
  };
}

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
    // 作り直すたびに足さない（裏から戻るたびに伸びていた）。手放すのは stopDmSync の 1 回なので、つなぐのも 1 回
    if (heldRelays.includes(url)) continue;
    holdRelay(url, "dm");
    heldRelays.push(url);
  }
  void reauthIfDeclined(urls);
}

/** 購読をやめるときに外すもの（DM 用リレーの「認証できた」の聞き耳など） */
let cleanups: (() => void)[] = [];

/** 認証できたリレーで購読を作り直す間の下限 */
const AGAIN_MIN_MS = 5000;
/**
 * 認証できてから、NDK の送り直し（reExecuteAfterAuth）で読み終わる（EOSE）のを待つ時間。
 * これだけ待っても一度も読み終わっていなければ、作り直す（NDK の送り直しが届かなかったときの備え）
 */
const AUTH_EOSE_WAIT_MS = 15_000;
/** 自分の DM 用リレーごとの購読（裏から戻ったときの追いつきに使う） */
const inboxSubs = new Set<NDKSubscription>();

/**
 * 自分の DM 用リレーから読む。リレーごとに購読する。
 * 認証の前に送った購読は「auth-required」で閉じられる。NDK（3.0.3）は REQ を送るときにリレーが認証済みでなければ
 * 「認証できたら送り直す」（reExecuteAfterAuth）を付け、つなぎ直したときは reconnect.ts がそのリレーにだけ
 * since を付けて送り直すので、ここでは作り直さない。
 * 前は認証できるたびに作り直していて（limit 500・since なし）、iPhone で裏から戻るたびに（全部のリレーがつなぎ直しになる）、
 * 認証の要る DM 用リレーごとに封筒 500 通を読み直していた。
 * 作り直すのは、送り直しが使えない NDK の版のときと、認証できたのに一度も読み終わらないとき（備え）だけ
 */
function subscribeInbox(urls: string[], filter: NDKFilter, opts: NDKSubscriptionOptions) {
  for (const url of urls) {
    const relaySet = NDKRelaySet.fromRelayUrls([url], ndk);
    const make = () => {
      const s = ndk.subscribe(filter, { ...opts, groupable: false, relaySet });
      inboxSubs.add(s);
      return s;
    };
    let sub = make();
    const relay = ndk.pool.relays.get(url);
    let lastAgain = 0;
    let check: ReturnType<typeof setTimeout> | null = null;
    const remake = () => {
      lastAgain = Date.now();
      sub.stop();
      inboxSubs.delete(sub);
      sub = make();
    };
    const again = () => {
      // NDK は AUTH を受け取った時点（まだ認証の途中）でも「認証できた」を知らせる。本当に認証できたときだけ。
      // 何度も認証し直すリレーでも、作り直しは 5 秒に 1 回まで（10-24 章）
      if (!relay || relay.status !== NDKRelayStatus.AUTHENTICATED || Date.now() - lastAgain < AGAIN_MIN_MS) return;
      if (!replayAvailable()) return remake();
      // 一度でも読み終わっていれば、つなぎ直し・認証のあとの送り直しは NDK と reconnect.ts に任せる（since つき）
      if (sub.eosesSeen.has(relay) || check) return;
      check = setTimeout(() => {
        check = null;
        if (relay.status === NDKRelayStatus.AUTHENTICATED && !sub.eosesSeen.has(relay) && Date.now() - lastAgain >= AGAIN_MIN_MS) callSafely(remake);
      }, AUTH_EOSE_WAIT_MS);
    };
    // NDK の知らせ（WebSocket の受け口から呼ばれる）の中で投げても、外に出さない（iPhone ではアプリごと落ちる）
    const onAuthed = () => callSafely(again);
    relay?.on("authed", onAuthed);
    cleanups.push(() => {
      relay?.off("authed", onAuthed);
      if (check) clearTimeout(check);
      check = null;
      sub.stop();
      inboxSubs.delete(sub);
    });
  }
}

/** DM の受信を始める（署名者があるときだけ） */
export function startDmSync(owner: string) {
  if (useDmStore.getState().owner === owner && subs.length > 0) return;
  // Web 版：暗号化して置いた DM を開き終えてから始める（そのあいだに止められたら始めない）
  if (!dbReady(owner)) {
    stopDmSync();
    dmWaitingFor = owner;
    void prepareDb(owner).then(() => {
      if (dmWaitingFor === owner) startDmSync(owner);
    });
    return;
  }
  stopDmSync();
  loadConvPrefs(owner);
  loadReceipts(owner);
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
  const loaded = loadMessages(owner);
  // 覚えているグループに、保存してあるメッセージから知ったグループを足す（名前はいちばん新しいもの）
  const groups = loadGroups(owner);
  for (const m of loaded) {
    if (!m.members) continue;
    const g = groups[m.peer];
    if (!g) groups[m.peer] = { members: m.members, subject: m.subject, subjectAt: m.subject ? m.createdAt : undefined };
    else if (m.subject && m.createdAt >= (g.subjectAt ?? -1)) groups[m.peer] = { ...g, subject: m.subject, subjectAt: m.createdAt };
    const icon = m.x?.icon;
    const cur = groups[m.peer];
    if (icon && m.createdAt >= (cur.iconAt ?? -1)) groups[m.peer] = { ...cur, icon, iconAt: m.createdAt };
  }
  useDmStore.setState({ owner, byPeer: group(loaded), lastRead, ready: false, pending: 0, failed: 0, inbox: {}, older: "idle", groups });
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
    // 署名は開く前に確かめる（decryptOne。NIP-04 も同じ）。処理済みの封筒（開くたびに 500 通 × リレーの数が届く）は確かめない。
    // 確かめていないものを端末のキャッシュに入れない（NDK はキャッシュから読んだものを確かめない。10-58 章）
    skipVerification: true,
    // id が中身と合うかも、開く前に確かめる（verified が中身から計算し直す）。処理済みの封筒の id を計算し直さない
    skipValidation: true,
    dontSaveToCache: true,
    onEvent: (e: NDKEvent) => enqueue(owner, e),
    // 先に届いた写しが偽物だった id だけ、署名の違う写しを読む（NDK は同じ id の 2 つ目からをここにしか渡さない）
    onEventDup: (raw: NDKEvent | NostrEvent, relay?: NDKRelay) => {
      if (!raw.id || !raw.sig || !forgedIds.has(raw.id) || isForged(raw.id, raw.sig)) return;
      forgedIds.delete(raw.id);
      enqueue(owner, copyOf(raw, relay));
    },
  };
  const giftWraps = { kinds: [NDKKind.GiftWrap], "#p": [owner], limit: 500 };
  // 自分の DM 用リレーのうち、リレーごとの購読（subscribeInbox）で読んでいるもの。ふだんのリレーの購読はそこへ送らない
  const inboxRead = new Set<string>();
  subs = [
    // 封筒はふだん読むリレー（アプリのリレー＋自分のリレー一覧）と自分の DM 用リレーから読む。前は送り先を NDK に任せていて、
    // 「使うと決めたリレー」全部（NIP-29 の部屋・検索・フィード・相手の DM 用リレーまで）に送り、自分の DM 用リレーには
    // 同じ REQ が 2 つ（こちらとリレーごとの購読）届き、つなぎ直したときの聞き直しも 2 回ずつになっていた
    subscribeRole(giftWraps, opts, "general", { exclude: (u) => inboxRead.has(u) }),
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
    // ふだん読むリレーでもあるものは、上の購読がもう読んでいる（同じ REQ をもう 1 つ送らない）
    const general = new Set(relaysFor("general"));
    const own = fresh.filter((u) => !general.has(u));
    for (const u of own) inboxRead.add(u);
    subscribeInbox(own, giftWraps, opts);
  };
  readInbox(rememberedInbox(owner));
  // 「見つからない」（一覧がない・出したばかりでまだ届いていない）ときも、「調べられない」ときも、少しあとに調べ直す。
  // 前は「見つからない」と一度でも答えが出ると調べ直さず、作ったばかりのアカウントは自分の DM 用リレーを一度も読まなかった
  const again = (attempt: number) => {
    const wait = LOOKUP_RETRY_MS[attempt - 1];
    if (wait === undefined) return;
    const timer = setTimeout(() => {
      if (useDmStore.getState().owner === owner) void lookup(attempt + 1);
    }, wait);
    cleanups.push(() => clearTimeout(timer));
  };
  const lookup = (attempt: number) =>
    dmRelayList(owner)
      .then((urls) => {
        if (useDmStore.getState().owner !== owner) return;
        if (!urls || urls.length === 0) return again(attempt);
        inboxCache.set(owner, { info: { urls, source: "inbox" }, at: Date.now() });
        // DM 用リレーを変えたあとも、前のリレーに残っている DM を読めるよう、前の分も覚えておく
        rememberInbox(owner, urls);
        readInbox(urls);
      })
      .catch(() => again(attempt));
  void lookup(1);

  // リレーがつなぎ直されたら（Wi-Fi と LTE の切り替え・リレーの再起動）作り直す。NDK は REQ を送り直さない
  cleanups.push(onReconnect(resumeDms));
}

/** 自分の DM 用リレーが見つからない・調べられないときに、調べ直すまでの時間（1 回目のあと・2 回目のあと…） */
const LOOKUP_RETRY_MS = [8_000, 30_000, 120_000];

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
      // 開く前に確かめる（decryptOne）。処理済みのものは確かめない（id の計算し直しも）
      skipVerification: true,
      skipValidation: true,
      dontSaveToCache: true,
      onEvent: (e: NDKEvent) => {
        if (useDmStore.getState().owner !== owner) return;
        if (!processed.has(e.id) && !failed.has(e.id) && !queued.has(e.id)) fresh += 1;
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

/**
 * 裏から戻ったとき：DM の購読を、リレーごとに新しい分だけ聞き直す（最後に聞こえた時刻の 2 日 5 分前から。
 * 封筒の時刻は 2 日まで散らしてあるので。reconnect.ts）。前は戻るたびに作り直して、封筒 500 通を全部のリレーから読み直していた。
 * 送り直しが使えない NDK の版では作り直す
 */
export function catchUpDms() {
  if (!useDmStore.getState().owner) return;
  if (catchUpSubs([...subs, ...inboxSubs]) < 0) resumeDms();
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

/** startDmSync が、DM の記録を開き終えるのを待っているアカウント */
let dmWaitingFor: string | null = null;

export function stopDmSync() {
  dmWaitingFor = null;
  stopSubs();
  queue = [];
  queued.clear();
  addBuffer = [];
  if (addTimer) clearTimeout(addTimer);
  addTimer = null;
  authRelays = new Set();
  for (const url of heldRelays) releaseRelay(url, "dm");
  heldRelays = [];
  useDmStore.setState({ owner: null, byPeer: {}, lastRead: {}, pending: 0, failed: 0, ready: false, inbox: {}, older: "idle", groups: {} });
}

/**
 * ログアウトした回数（アカウントごと）。送っている途中にログアウトしたとき、送り終わってから端末に書き戻さないため
 * （前は、送り終わった DM を消したあとの保存先に書き直し、ログアウトしても本文が残っていた）
 */
const forgetCount = new Map<string, number>();
const forgetMark = (owner: string) => forgetCount.get(owner) ?? 0;

/** ログアウト時：端末内の DM も消す */
export function forgetDms(owner: string) {
  forgetCount.set(owner, forgetMark(owner) + 1);
  // 会話ごとの設定（ピン留め・下書きなど）も消す
  forgetConvPrefs(owner, useDmStore.getState().owner === owner ? Object.keys(useDmStore.getState().byPeer) : []);
  // 使っていないアカウントを消すときは、いまのアカウントの受信は止めない
  if (useDmStore.getState().owner === owner) stopDmSync();
  clearOwner(owner);
  // 復号した写真・動画も消す
  clearDmMedia();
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
  kv.removeItem(groupsKey(owner));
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

/**
 * DM 用リレーの一覧（kind 10050）から使うリレーは、この数まで。一覧はだれでも好きに書けるので、
 * 何十ものリレーを並べられると、そのすべてにつないで認証（自分の公開鍵を名乗る）してしまう
 */
const MAX_INBOX_RELAYS = 6;

/** 一覧のうち、つないでよいもの（wss:// で家の中を指さないもの。開発モードでは NDK が開発リレーだけに絞る）を上から */
function usableInboxRelays(urls: string[]): string[] {
  const { relayMode, relays } = usePrefs.getState();
  const ok = relayMode === "dev" ? urls : urls.filter((u) => isSafeRelayUrl(u, relays));
  return [...new Set(ok.map(norm))].slice(0, MAX_INBOX_RELAYS);
}

/** 一覧が 1 つ届いてから、もっと新しい版を待つ時間（全部のリレーの返事はそろうまで長いので待たない） */
const LIST_GRACE_MS = 1200;

/**
 * DM を受け取るリレーの一覧（kind 10050）に書かれたリレー。見つからなければ null、調べられなければ InboxLookupError
 */
function dmRelayList(pubkey: string): Promise<string[] | null> {
  return newestList(pubkey, NDKKind.DirectMessageReceiveRelayList).then((found) =>
    found ? usableInboxRelays(found.tags.filter((t) => t[0] === "relay" && t[1]).map((t) => t[1])) : null,
  );
}

/**
 * その人の置き換え型の一覧（kind 10050・10002）のうち、署名を確かめた本物でいちばん新しいもの。見つからなければ null、
 * 調べられなければ InboxLookupError。
 * - 届いたものは 1 つずつ確かめる（いちばん新しいものが偽物でも、本物のうちいちばん新しいものを使う。前は偽物を見て
 *   「一覧がない人」にし、確かめていない NIP-65 の一覧のリレー＝偽物を書いた人の決めたリレーへ送っていた）
 * - 本物が 1 つ届いたら、少しだけ新しい版を待ってから使う（NDK の「終わり」は半分以上のリレーの返事を待つので、公開リレーでは遅い）
 * - 時間切れでも、届いていればそれを使う
 * - 何も届かないときは、2 つ以上（または半分以上）のリレーが「ない」と答えていれば null（一覧がない人）。
 *   それより少ないときは InboxLookupError（時間切れを「ない」と取りちがえると、相手の DM 用リレーとは別のところへ送ってしまう）
 */
function newestList(pubkey: string, kind: number): Promise<NDKEvent | null> {
  return new Promise((resolve, reject) => {
    /** 署名を確かめた中で、いちばん新しいもの */
    let best: NDKEvent | null = null;
    /** 確かめている途中のもの（終わるまで決めない） */
    const checking = new Set<Promise<void>>();
    /** 確かめに回した写し（id と署名。同じ写しはいくつものリレーから届く） */
    const tried = new Set<string>();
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
    /** 確かめている途中のものが終わってから */
    const afterChecks = (fn: () => void) => void Promise.all([...checking]).then(fn);
    const settle = () => finish(() => afterChecks(() => resolve(best)));
    const consider = (e: NDKEvent) => {
      if (finished || e.pubkey !== pubkey || e.kind !== kind) return;
      const key = `${e.id}:${e.sig ?? ""}`;
      if (tried.has(key) || tried.size >= 50) return;
      tried.add(key);
      const p = verified(e).then((ok) => {
        checking.delete(p);
        if (!ok) return;
        if (!best || (best.created_at ?? 0) < (e.created_at ?? 0)) best = e;
        if (!grace && !finished) grace = setTimeout(settle, LIST_GRACE_MS);
      });
      checking.add(p);
    };
    const filter: NDKFilter = { kinds: [kind], authors: [pubkey] };
    const opts: NDKSubscriptionOptions = {
      closeOnEose: true,
      groupable: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      onEvent: (e: NDKEvent) => consider(e),
      // 署名だけ壊した写しが先に届いても、本物の写しを確かめる（NDK は同じ id の 2 つ目からをここにしか渡さない）
      onEventDup: (raw, relay) => {
        if (!raw.sig || tried.has(`${raw.id}:${raw.sig}`)) return;
        const copy = raw instanceof NDKEvent ? raw : new NDKEvent(ndk, raw);
        if (relay && !copy.relay) copy.relay = relay;
        consider(copy);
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
      // 切れている索引リレーは今つなぐ（connectNow。つながないと決めたリレーはつながない・同じリレーへは 15 秒に 1 回まで）
      subs.push(ndk.subscribe(filter, { ...opts, relaySet: relaySetNow(extra) }));
    }
    const timer = setTimeout(
      () =>
        afterChecks(() => {
          if (finished) return;
          if (best) return settle();
          const answered = subs.reduce((n, sub) => n + sub.eosesSeen.size, 0);
          const asked = subs.reduce((n, sub) => n + (sub.relayFilters?.size ?? 0), 0);
          if (answered >= 2 || (asked > 0 && answered * 2 >= asked)) return settle();
          finish(() => reject(new InboxLookupError(t("相手の DM 用リレーを調べられませんでした"))));
        }),
      LOOKUP_MS,
    );
  });
}

/**
 * 一覧を公開していない人への代わり：NIP-65 の読み込みリレー、それもなければ普段のリレー。
 * NIP-65 の一覧も、署名を確かめた本物だけを使う（NDK の getRelayListForUser は確かめずに、いちばん新しいものを返す）
 */
async function fallbackInbox(pubkey: string): Promise<string[]> {
  if (usePrefs.getState().relayMode === "dev") return [norm(DEV_RELAY_URL)];
  const fromNdk = await within(getRelayListForUser(pubkey, ndk), LOOKUP_MS, undefined);
  let readUrls = fromNdk && fromNdk.pubkey === pubkey && (await verified(fromNdk)) ? fromNdk.readRelayUrls : null;
  if (!readUrls) {
    // NDK のものが偽物（またはない）なら、本物のうちいちばん新しいものを探す
    const list = await newestList(pubkey, NDKKind.RelayList).catch(() => null);
    readUrls = list ? list.tags.filter((t) => t[0] === "r" && t[1] && (!t[2] || t[2] === "read")).map((t) => t[1]) : [];
  }
  // 一覧はだれでも好きに書けるので、DM 用リレーと同じく数と行き先を絞る（何百も並べられると、全部につないで認証していた）
  const usable = usableInboxRelays(readUrls);
  if (usable.length > 0) return usable;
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

/** 「一覧がない」とわかった人（代わりのリレーへ送っている人）を、調べ直さずに使う時間。出したばかりの一覧が、あとから届くことがある */
const FALLBACK_TTL_MS = 60_000;
/** 代わりのリレーを覚えている人を調べ直すときに、送るのを待つ上限 */
const RECHECK_MS = 3000;

async function inboxRelays(pubkey: string, fresh = false): Promise<InboxInfo> {
  if (!fresh) {
    const hit = inboxCache.get(pubkey) ?? persisted()[pubkey];
    // 「一覧がない」は 1 分しか信じない。届いたばかりの一覧を見落としたまま、相手の読まない場所へ送り続けないように
    if (hit && hit.info.source === "fallback" && Date.now() - hit.at >= FALLBACK_TTL_MS) {
      const info = await within(lookupInbox(pubkey), RECHECK_MS, hit.info);
      if (info !== hit.info) remember(pubkey, info);
      return info;
    }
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
export function prepareDm(conv: string): () => void {
  let done = false;
  const held: string[] = [];
  const preAuth = !!ndk.signer && !(ndk.signer instanceof NDKNip07Signer) && !(ndk.signer instanceof NDKNip46Signer);
  // 自分宛ての控えを送る先も、先に調べておく
  const owner = useDmStore.getState().owner;
  if (owner) void myInboxRelays(owner, false).catch(() => {});
  for (const peer of membersOf(conv)) {
    void inboxRelays(peer)
      .then((info) => {
        if (done) return;
        held.push(...info.urls);
        for (const url of info.urls) {
          if (preAuth) warmAuth.set(url, (warmAuth.get(url) ?? 0) + 1);
          holdRelay(url, "dm-open");
        }
        if (preAuth) void reauthIfDeclined(info.urls);
      })
      .catch(() => {});
  }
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

/** NIP-17 は NIP-44 の暗号化が要る（古いブラウザ拡張には、NIP-44 のないものがある） */
async function assertNip44(signer: NDKSigner) {
  const schemes: string[] = await (signer.encryptionEnabled ? signer.encryptionEnabled("nip44" as never) : Promise.resolve([])).catch(() => []);
  if (!schemes.includes("nip44"))
    throw new Error(t("この署名方式は NIP-44 の暗号化に対応していないので、DM を送れません（ブラウザ拡張なら、新しい版や Alby・nos2x を使ってください）"));
}

/** 相手の DM 用リレー。時間切れは 1 回だけやり直す（開いた直後で相手のリレーにまだつながっていないときなど） */
const peerInbox = (peer: string, fresh: boolean) =>
  inboxRelays(peer, fresh).catch((e) => (e instanceof InboxLookupError ? inboxRelays(peer, true) : Promise.reject(e)));

/**
 * 封筒を、受け取る人の DM 用リレーへ送る。1 つ目が受け取ったら返り、残りは裏で送る。
 * 送り先のリレーは送り終わるまでつないでおき、認証を求められたら答える
 */
async function publishToInbox(wrap: NDKEvent, urls: string[], onDelivered?: (relays: string[]) => void): Promise<void> {
  const release = await holdSendRelays(urls);
  try {
    const { first, settled } = await publishFast(wrap, {
      // つなぐのは publishFast（リレーごとに connectNow）
      relaySet: NDKRelaySet.fromRelayUrls(urls, ndk, false),
      timeoutMs: SEND_TIMEOUT_MS,
      onDelivery: (d) => onDelivered?.(d.ok),
    });
    onDelivered?.([first]);
    // 残りのリレーに送り終わってから、つないでいたリレーを手放す
    void settled.finally(release);
  } catch (e) {
    release();
    if (e instanceof PublishError) throw new Error(explainFailure(urls, e.reasons));
    throw e;
  }
}

/** 自分の送ったものは、受信のときに二重に復号しない */
function markMine(owner: string, id: string) {
  markProcessed(owner, id);
  if (useDmStore.getState().owner === owner) processed.add(id);
}

/** 自分宛ての控え（ほかの端末で読むため）を裏で送る。届かなくても相手には届いている */
function sendSelfCopy(wrap: NDKEvent, owner: string, myRelays: Promise<string[]>) {
  void myRelays
    .then(async (urls) => {
      const release = await holdSendRelays(urls);
      return publishFast(wrap, { relaySet: NDKRelaySet.fromRelayUrls(urls, ndk, false), timeoutMs: SEND_TIMEOUT_MS })
        .then((r) => r.settled)
        .finally(release);
    })
    .catch(() => undefined);
}

const reasonText = (e: unknown) =>
  e instanceof SignerTimeoutError
    ? t("署名アプリが返事をしませんでした")
    : e instanceof InboxLookupError
      ? t(LOOKUP_FAILED)
      : e instanceof Error
        ? e.message
        : String(e);

/**
 * 包んで送る（宛先それぞれと、ほかの端末で読むための自分宛て）。届かなかった宛先とわけを返す。
 * 宛先の DM 用リレーは先にまとめて調べ、調べられなかった人には送らない（別のリレーへ送って「送信済み」にしない）。
 * 署名アプリ・ブラウザ拡張に同時に 2 つ頼むと確認が重なって片方が止まることがあるので、包むのは 1 つずつ。
 * 包んだものからすぐ送り出し、自分宛ての控えは最後に包んで裏で送る
 */
async function deliver(
  rumor: NDKEvent,
  owner: string,
  recipients: string[],
  fresh: boolean,
  onDelivered?: (relays: string[]) => void,
  /** selfCopy：自分宛ての控えも送る（既定）。wrapTags：外の封筒に足すタグ */
  opts: { selfCopy?: boolean; wrapTags?: string[][] } = {},
): Promise<Map<string, string>> {
  const signer = ndk.signer;
  if (!signer) throw new Error(t("署名方式でログインすると使えます"));
  // 書き手（owner）といまの署名者が同じときだけ封をする（アカウントを切り替えたあとに、前のアカウントの DM を別の鍵で封をしない）
  if ((await withSignerTimeout(signer.user())).pubkey !== owner || (rumor.pubkey && rumor.pubkey !== owner)) throw new AccountChangedError();
  await assertNip44(signer);
  const failures = new Map<string, string>();
  const lookups = recipients.map((r) => peerInbox(r, fresh));
  // 自分宛ての控えを送る先は、相手宛てを送るのを待たせない（調べられなければ普段のリレーに送る）
  const myRelaysLater = myInboxRelays(owner, fresh);
  const sends: Promise<void>[] = [];
  const reached = new Set<string>();
  for (let i = 0; i < recipients.length; i++) {
    const to = recipients[i];
    let urls: string[];
    try {
      urls = (await lookups[i]).urls;
    } catch (e) {
      failures.set(to, reasonText(e));
      continue;
    }
    let wrap: NDKEvent;
    try {
      // NDK は渡したタグの配列にそのまま p を足すので、宛先ごとに写す
      const params = opts.wrapTags ? { wrapTags: opts.wrapTags.map((t) => [...t]) } : undefined;
      wrap = await withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: to }), signer, params));
    } catch (e) {
      // 署名アプリが返事をしないなら、残りの人も同じなので待たない
      for (const r of recipients.slice(i)) failures.set(r, reasonText(e));
      break;
    }
    markMine(owner, wrap.id);
    sends.push(
      publishToInbox(wrap, urls, (relays) => {
        for (const u of relays) reached.add(u);
        onDelivered?.([...reached]);
      }).catch((e) => {
        failures.set(to, reasonText(e));
      }),
    );
  }
  if (opts.selfCopy !== false && !recipients.includes(owner) && failures.size < recipients.length) {
    void withSignerTimeout(giftWrap(rumor, ndk.getUser({ pubkey: owner }), signer))
      .then((toSelf) => {
        markMine(owner, toSelf.id);
        sendSelfCopy(toSelf, owner, myRelaysLater);
      })
      .catch(() => undefined);
  }
  await Promise.all(sends);
  return failures;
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
const LOOKUP_FAILED = "相手の DM 用リレーを調べられませんでした。通信を確かめて、もう一度送ってください"; // i18n-ignore（出すときに t() を通す）

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 届かなかったわけを、わかる言葉にする */
function explainFailure(targets: string[], reasons: Map<string, string>): string {
  const all = [...reasons.values()].join(" ").toLowerCase();
  const where = targets.slice(0, 3).map(hostOf).join(isEnglish() ? ", " : "、") + (targets.length > 3 ? t(" ほか {n} 個", { n: targets.length - 3 }) : "");
  if (all.includes("auth")) return t("相手の DM 用リレー（{where}）が認証を求めましたが、通りませんでした", { where });
  if (all.includes("blocked") || all.includes("restricted") || all.includes("pay"))
    return t("相手の DM 用リレー（{where}）に受け取りを断られました", { where });
  return t("相手の DM 用リレー（{where}）に届きませんでした。通信を確かめて、もう一度送ってください", { where });
}

/** その人が DM（と Marmot の招待）を受け取るリレー。調べられなければ InboxLookupError */
export async function inboxRelayUrls(pubkey: string): Promise<string[]> {
  return (await peerInbox(pubkey, false)).urls;
}

/** その人の書き込みリレー（NIP-65。署名を確かめた、いちばん新しい一覧から）。一覧がなければ空 */
export async function writeRelayUrls(pubkey: string): Promise<string[]> {
  const list = await newestList(pubkey, NDKKind.RelayList);
  if (!list) return [];
  const urls = list.tags.filter((t) => t[0] === "r" && t[1] && (!t[2] || t[2] === "write")).map((t) => norm(t[1]));
  return [...new Set(urls)].filter((u) => isSafeRelayUrl(u, usePrefs.getState().relays));
}

/**
 * できあがった封筒（Marmot の招待など。封をするのは呼ぶ側）を、受け取る人の DM 用リレーへ送る。
 * DM と同じく、送り終わるまでリレーをつないでおき、認証を求められたら答える。受け取ったリレーを返す
 */
export async function publishWrapToInbox(wrap: NDKEvent, urls: string[]): Promise<string[]> {
  const reached = new Set<string>();
  await publishToInbox(wrap, urls, (relays) => {
    for (const u of relays) reached.add(u);
  });
  return [...reached];
}

/** 親しい友達だけのけむり（stories.ts の buildPrivateStory で作った rumor）を、1 人ずつ封をして送る。届かなかった人とわけを返す */
export async function sendPrivateStory(rumor: NDKEvent, recipients: string[]): Promise<Map<string, string>> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  return deliver(rumor, owner, recipients, false);
}

/**
 * 足あと（footprints.ts の leaveFootprint）・けむりの「見ました」（stories.ts の sendStoryView）・DM の既読と入力中（receipts.ts）の rumor を、
 * 相手にだけ封をして送る。自分宛ての控えは送らない
 */
export async function sendFootprint(rumor: NDKEvent, to: string, wrapTags: string[][]): Promise<boolean> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer || rumor.pubkey !== owner) return false;
  const failures = await deliver(rumor, owner, [to], false, undefined, { selfCopy: false, wrapTags });
  return failures.size === 0;
}

/** DM に添えるもの：返信先・暗号化した画像・送り直すときの宛先 */
export type DmExtra = {
  /** 返信先のメッセージ（rumor の id） */
  replyTo?: string;
  /** 暗号化した画像・ファイル（kind 15 で送る） */
  file?: DmFile;
  /** グループで、届かなかった人にだけ送り直すとき */
  only?: string[];
};

/** 送る中身（rumor）を作る。宛先全員の p タグ、グループの名前（subject）、返信先（e）、ファイルの情報を入れる */
function buildRumor(owner: string, conv: string, text: string, extraTags: string[][], extra: DmExtra, at: number): NDKEvent {
  const members = membersOf(conv);
  const tags: string[][] = members.map((p) => ["p", p]);
  const subject = isGroupKey(conv) ? useDmStore.getState().groups[conv]?.subject : undefined;
  if (subject) tags.push(["subject", subject]);
  if (extra.replyTo) tags.push(["e", extra.replyTo, "", "reply"]);
  const f = extra.file;
  if (f) tags.push(...dmFileTags(f));
  // 1 対 1 の会話では、既読・入力中に対応している印を付ける（相手の Noroshi は、この印のある人にだけ送る）
  if (!isGroupKey(conv) && conv !== owner) {
    const caps = myCapsTag();
    if (caps) tags.push(caps);
  }
  const rumor = new NDKEvent(ndk, {
    kind: f ? 15 : NDKKind.PrivateDirectMessage,
    content: f ? f.url : text,
    // カスタム絵文字（のろしスタンプなど）は NIP-30 の emoji タグを中に入れる
    tags: [...tags, ...extraTags],
    created_at: at,
  });
  rumor.pubkey = owner;
  rumor.id = rumor.getEventHash();
  return rumor;
}

/** 吹き出しに出す、自分のメッセージ */
function localMessage(rumor: NDKEvent, conv: string, owner: string, text: string, extra: DmExtra): DmMessage {
  const m: DmMessage = { id: rumor.id, peer: conv, sender: owner, createdAt: rumor.created_at!, content: text, proto: "nip17" };
  if (isGroupKey(conv)) {
    const g = useDmStore.getState().groups[conv];
    m.members = membersOf(conv);
    if (g?.subject) m.subject = g.subject;
  }
  if (extra.replyTo) m.replyTo = extra.replyTo;
  if (extra.file) {
    m.file = extra.file;
    m.content = extra.file.url;
  }
  const emojis = readEmojis(rumor.tags);
  if (emojis) m.emojis = emojis;
  const x = extra.file ? undefined : readExtras(rumor.tags);
  if (x) m.x = x;
  return m;
}

/**
 * NIP-17 で送る（1 対 1 もグループも）。押したらすぐ「送信中」の吹き出しを出し、届いたら「送信済み」に、
 * 届かなかったら「送れませんでした」にして残す（押すと送り直せる）。グループで一部の人に届かなかったときは、その人たちを覚えておく
 */
export async function sendDm(conv: string, text: string, extraTags: string[][] = [], fresh = false, extra: DmExtra = {}): Promise<void> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const mark = forgetMark(owner);
  /** 端末に保存してよいか（送っているあいだにログアウトしていない） */
  const keep = () => forgetMark(owner) === mark;
  const members = membersOf(conv);
  if (members.length === 0) throw new Error(t("宛先がわかりません"));
  const rumor = buildRumor(owner, conv, text, extraTags, extra, Math.floor(Date.now() / 1000));
  const id = rumor.id;
  const local = localMessage(rumor, conv, owner, text, extra);
  addMessage({ ...local, status: "sending", tags: extraTags });
  markRead(conv);

  const recipients = extra.only?.length ? extra.only : members;
  let failures: Map<string, string>;
  try {
    failures = await deliver(rumor, owner, recipients, fresh, (relays) => {
      if (relays.length > 0 && useDmStore.getState().owner === owner) patchMessage(conv, id, { relays });
    });
  } catch (e) {
    failures = new Map(recipients.map((r) => [r, reasonText(e)]));
  }
  if (useDmStore.getState().owner !== owner) {
    // アカウントを切り替えただけなら、そのアカウントの DM として残す（ログアウトしたなら残さない）
    if (failures.size < recipients.length && keep()) saveMessage(owner, local);
    if (failures.size > 0) throw new Error([...failures.values()][0]);
    return;
  }
  if (failures.size === recipients.length) {
    const message = [...failures.values()][0];
    patchMessage(conv, id, { status: "failed", error: message, failedTo: recipients.length > 1 ? recipients : undefined });
    throw new Error(message);
  }
  // 1 人にでも届いたら端末に保存する（届かなかった人には、吹き出しから送り直せる）
  if (keep()) saveMessage(owner, local);
  if (failures.size > 0) {
    const names = failures.size;
    patchMessage(conv, id, {
      status: "failed",
      error: t("{n} 人に届きませんでした：{reason}", { n: names, reason: [...failures.values()][0] ?? "" }),
      failedTo: [...failures.keys()],
    });
    throw new Error(t("{n} 人に届きませんでした", { n: names }));
  }
  patchMessage(conv, id, { status: undefined, error: undefined, tags: undefined, failedTo: undefined });
}

/** 届かなかったメッセージを送り直す（相手の DM 用リレーも調べ直す）。グループは届かなかった人にだけ */
export async function resendDm(conv: string, id: string): Promise<void> {
  const m = useDmStore.getState().byPeer[conv]?.find((x) => x.id === id);
  if (!m || m.status !== "failed") return;
  removeMessage(conv, id);
  // アップロードの前で止まった写真・動画は、選んだファイルから置き直す
  if (m.local && !m.file) return sendDmMedia(conv, m.local, m.replyTo);
  await sendDm(conv, m.file ? "" : m.content, m.tags ?? [], true, { replyTo: m.replyTo, file: m.file, only: m.failedTo });
}

/** 届かなかったメッセージを消す（端末には保存していないので、一覧から外すだけ） */
export function discardDm(conv: string, id: string) {
  const m = useDmStore.getState().byPeer[conv]?.find((x) => x.id === id);
  if (m?.status === "failed") removeMessage(conv, id);
}

let localSeq = 0;

/**
 * 写真・動画を NIP-17 のファイル（kind 15）として送る。選んだらすぐ写真の吹き出しを出し（この端末の中のファイルで）、
 * 「暗号化しています → アップロードしています → 送信中」と出す。暗号化・アップロードで止まったら、吹き出しに残して送り直せるようにする
 */
export async function sendDmMedia(conv: string, media: DmLocalMedia, replyTo?: string): Promise<void> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const showId = `local:${Date.now()}:${++localSeq}`;
  addMessage({ id: showId, peer: conv, sender: owner, createdAt: Math.floor(Date.now() / 1000), content: "", proto: "nip17", replyTo, local: media, status: "sending", stage: "encrypt" });
  markRead(conv);
  let file: DmFile;
  try {
    // 吹き出しが出てから重い処理を始める（iPhone の暗号化のあいだは、画面が止まることがある）
    await new Promise((r) => setTimeout(r, 30));
    file = await uploadEncrypted(media, usePrefs.getState().mediaServer, () => {
      if (useDmStore.getState().owner === owner) patchMessage(conv, showId, { stage: "upload" });
    });
  } catch (e) {
    const message = e instanceof SignerTimeoutError ? t("署名アプリが返事をしませんでした（アップロードの許可）") : e instanceof Error ? e.message : String(e);
    if (useDmStore.getState().owner === owner) patchMessage(conv, showId, { status: "failed", stage: undefined, error: message });
    throw new Error(message);
  }
  if (useDmStore.getState().owner !== owner) return;
  // 送った写真は、選んだファイルのまま出す（送ったあとに取りに行って復号し直さない）
  seedDmMedia(file, media.uri);
  removeMessage(conv, showId);
  await sendDm(conv, "", [], false, { file, replyTo });
}

/**
 * メッセージにリアクションを付ける（NIP-17 の中で kind 7 を送る。会話の全員に届く）。
 * 吹き出しにはすぐ出し、届かなかったら外す
 */
export async function reactDm(conv: string, target: DmMessage, emoji: string, emojiTag?: { shortcode: string; url: string }): Promise<void> {
  const owner = useDmStore.getState().owner;
  if (!owner || !ndk.signer) throw new Error(t("署名方式でログインすると使えます"));
  const tags: string[][] = membersOf(conv).map((p) => ["p", p]);
  tags.push(["e", target.id], ["k", target.file ? "15" : "14"]);
  if (emojiTag) tags.push(["emoji", emojiTag.shortcode, emojiTag.url]);
  const rumor = new NDKEvent(ndk, { kind: NDKKind.Reaction, content: emoji, tags, created_at: Math.floor(Date.now() / 1000) });
  rumor.pubkey = owner;
  rumor.id = rumor.getEventHash();
  const local: DmMessage = {
    id: rumor.id,
    peer: conv,
    sender: owner,
    createdAt: rumor.created_at!,
    content: emoji,
    proto: "nip17",
    react: { target: target.id, emoji, url: emojiTag?.url },
  };
  if (isGroupKey(conv)) local.members = membersOf(conv);
  addMessage(local);
  const mark = forgetMark(owner);
  const failures = await deliver(rumor, owner, membersOf(conv), false).catch((e) => new Map([[conv, reasonText(e)]]));
  if (failures.size >= membersOf(conv).length) {
    removeMessage(conv, local.id);
    throw new Error([...failures.values()][0] ?? t("送れませんでした"));
  }
  if (useDmStore.getState().owner === owner && forgetMark(owner) === mark) saveMessage(owner, local);
}

// ─── あとで送る DM（予約送信・タイムカプセル） ─────────────────

/** 予約しておく DM。封筒は作って署名まで済ませてある（送るときに署名アプリ・Touch ID を待たない） */
export type PreparedDm = { message: DmMessage; wraps: { to: string; event: NostrEvent }[] };

/** at（unix 秒）に送る DM を、いま包んでおく。中身の時刻は at になる。owner は予約するアカウント */
export async function prepareScheduledDm(owner: string, conv: string, text: string, at: number, extraTags: string[][] = [], extra: DmExtra = {}): Promise<PreparedDm> {
  const signer = ndk.signer;
  if (!useDmStore.getState().owner || !signer) throw new Error(t("署名方式でログインすると使えます"));
  // 予約するアカウントと、いまの署名者・読み込んでいる DM のアカウントが同じときだけ封をする（deliver と同じ。
  // 切り替えの途中に、前のアカウントの会話を別の鍵で封をして、予約の一覧には前のアカウントのものとして置かないように）
  if (useDmStore.getState().owner !== owner || (await withSignerTimeout(signer.user())).pubkey !== owner) throw new AccountChangedError();
  await assertNip44(signer);
  const members = membersOf(conv);
  if (members.length === 0) throw new Error(t("宛先がわかりません"));
  const rumor = buildRumor(owner, conv, text, extraTags, extra, at);
  const wraps: PreparedDm["wraps"] = [];
  for (const to of [...members, ...(members.includes(owner) ? [] : [owner])]) {
    wraps.push({ to, event: await withSignerTimeout(wrapForLater(rumor, to, signer, at)) });
  }
  return { message: localMessage(rumor, conv, owner, text, extra), wraps };
}

/** 予約した DM を送る。宛先の誰かに届いたら、自分の会話に入れる。だれにも届かなければ投げる */
export async function sendPreparedDm(owner: string, prepared: PreparedDm): Promise<void> {
  const { message, wraps } = prepared;
  const mark = forgetMark(owner);
  const failures: string[] = [];
  let reached = 0;
  const myRelays = myInboxRelays(owner, false);
  await Promise.all(
    wraps.map(async ({ to, event }) => {
      const wrap = new NDKEvent(ndk, event);
      markMine(owner, wrap.id);
      if (to === owner) {
        sendSelfCopy(wrap, owner, myRelays);
        return;
      }
      try {
        const { urls } = await peerInbox(to, false);
        await publishToInbox(wrap, urls);
        reached += 1;
      } catch (e) {
        failures.push(reasonText(e));
      }
    }),
  );
  if (reached === 0) throw new Error(failures[0] ?? t("送れませんでした"));
  // 送っているあいだにログアウトしたら、端末に書き戻さない（ログアウトで消した本文が残ってしまう）
  if (forgetMark(owner) !== mark) return;
  saveMessage(owner, message);
  if (message.members) noteGroup(owner, message.peer, message.members, message.subject, message.createdAt);
  if (useDmStore.getState().owner === owner) addMessage(message);
}
