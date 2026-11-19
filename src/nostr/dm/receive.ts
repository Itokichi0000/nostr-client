// DM の受信：購読・封筒の列・復号（decryptOne / drain）・受信の始め止め・ログアウトで消す（forgetDms）。
// 復号は署名者に 1 件ずつ順番に頼み、開けたものは端末に保存して二度と頼まない。列・購読などの状態はこのファイルだけが持つ
import {
  NDKEvent,
  NDKKind,
  NDKPrivateKeySigner,
  NDKRelaySet,
  type NDKRelay,
  NDKRelayStatus,
  NDKSubscriptionCacheUsage,
  giftUnwrap,
  type NDKFilter,
  type NDKSubscription,
  type NostrEvent,
  type NDKSubscriptionOptions,
} from "@nostr-dev-kit/ndk";

import { clearDmMedia } from "@/lib/dmMedia";
import { feedback } from "@/lib/feedback";
import { sendPigeon } from "@/lib/play/liveFx";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { cleanName } from "@/lib/format";
import { isMuted } from "../mute";
import { NDKBiometricKeySigner } from "../biometricSigner";
import { ndk } from "../ndk";
import { catchUpSubs, markResumed, onReconnect, replayAvailable } from "../reconnect";
import { callSafely, holdRelay, relaysFor, releaseRelay, subscribeRole } from "../relayUse";
import { isForged, verified } from "../sigQueue";
import { copyOf } from "../genuineCopies";
import { FOOTPRINT_KIND, receiveFootprint } from "../footprints";
import { receiveWelcome, WELCOME_KIND } from "../marmot/inbox";
import { receivePrivateStory, receiveStoryView, STORY_KIND, STORY_VIEW_KIND } from "../stories";
import { SignerTimeoutError, withSignerTimeout } from "../signers";
import { UnlockDeclinedError } from "../keyUnlock";
import { clearOwner, clearProcessed, loadMessages, loadProcessed, markProcessed, saveMessage } from "./db";
import { forgetConvPrefs, isConvMuted, loadConvPrefs } from "./convPrefs";
import type { DmFile, DmMessage } from "./types";
import { groupKey, isGroupKey } from "./wrap";
import { isQuiet, mentionsMe, readExtras } from "./extras";
import { isDmRequest } from "../shield";
import { ALL_READ, group, groupsKey, lastReadKey, loadGroups, MAX_GROUP, noteGroup, noteGroupIcon, useDmStore } from "./state";
import { cacheInbox, dmRelayList, dmRelaysKey, forgetPeerInboxes, rememberedInbox, rememberInbox, usableInboxRelays } from "./inboxRelays";
import { addInboxAuthRelay, reauthIfDeclined, setInboxAuthRelays } from "./relayAuth";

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
export function readEmojis(tags: string[][]): Record<string, string> | undefined {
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
    if (kind === STORY_KIND) {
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
  stopDmSync();
  loadConvPrefs(owner);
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
  setInboxAuthRelays(rememberedInbox(owner));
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
      addInboxAuthRelay(u);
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
        cacheInbox(owner, { urls, source: "inbox" });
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

export function stopDmSync() {
  stopSubs();
  queue = [];
  queued.clear();
  addBuffer = [];
  if (addTimer) clearTimeout(addTimer);
  addTimer = null;
  setInboxAuthRelays([]);
  for (const url of heldRelays) releaseRelay(url, "dm");
  heldRelays = [];
  useDmStore.setState({ owner: null, byPeer: {}, lastRead: {}, pending: 0, failed: 0, ready: false, inbox: {}, older: "idle", groups: {} });
}

/**
 * ログアウトした回数（アカウントごと）。送っている途中にログアウトしたとき、送り終わってから端末に書き戻さないため
 * （前は、送り終わった DM を消したあとの保存先に書き直し、ログアウトしても本文が残っていた）
 */
const forgetCount = new Map<string, number>();
export const forgetMark = (owner: string) => forgetCount.get(owner) ?? 0;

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
  forgetPeerInboxes();
}

/** 自分の送ったものは、受信のときに二重に復号しない */
export function markMine(owner: string, id: string) {
  markProcessed(owner, id);
  if (useDmStore.getState().owner === owner) processed.add(id);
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
  cacheInbox(owner, { urls: list, source: "inbox" });
  if (useDmStore.getState().owner === owner && subs.length > 0) resumeDms();
}
