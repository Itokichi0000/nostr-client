// 通知（フェーズ3）。自分宛て（p タグ）のリアクション・返信・メンション・リポスト・Zap を集める
import {
  NDKKind,
  NDKRelaySet,
  NDKSubscriptionCacheUsage,
  getReplyTag,
  getRootTag,
  type NDKEvent,
  type NDKRelay,
  type NDKSubscription,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";
import { useFollows } from "@nostr-dev-kit/react";
import { useMemo } from "react";
import { create } from "zustand";

import { feedback } from "@/lib/feedback";
import { kv } from "@/lib/kv";
import { isMediaUrl } from "@/lib/mediaUrl";
import { usePrefs } from "@/lib/prefs";
import { enqueueSkyShow } from "@/lib/skyShows";
import { holdRelay, releaseRelay, subscribeRole } from "./relayUse";
import { catchUpSubs } from "./reconnect";
import { isForged, verified } from "./sigQueue";
import { isMuted, useMutedPubkeys } from "./mute";
import { strangerRule, strangerState, useReports, useShieldPrefs, useStrangerCheck, useStrangerRule } from "./shield";
import { ndk } from "./ndk";
import { remember } from "./eventCache";
import { copyOf } from "./genuineCopies";
import { isOwnZapProvider } from "./zapProvider";
import { recordIncoming } from "@/lib/localStats";
import { liveAlertFx, resetLiveFx } from "@/lib/play/liveFx";
import { isPlayOn } from "@/lib/play/flags";
import { checkZapRequest, previewZapReceipt, readZapReceipt, type ZapInfo } from "./zapReceipt";
// ミュート一覧（kind 10000）で通知を切った会話・検索のリレーの一覧（kind 10007）（Amethyst・リスト）
import { listedThreads, useListedThreads } from "./muteSync";
import { searchRelayUrls } from "./searchRelays";
import { classifyExtra, extraAlertSubs, startExtraAlerts, stopExtraAlerts } from "./alertsExtra";
// 共同投稿のお願い・承認（nostr/collab.ts・collabTags.ts）
import { considerCollabAccept, useCollabResponses, useDeclinedCollabs } from "./collab";
import { collabInvitees, isCollabAccept } from "./collabTags";

export type AlertType = "zap" | "like" | "reply" | "repost" | "mention" | "quote" | "keyword" | "post" | "reminder" | "badge" | "rsvp" | "vote" | "collab";

export type AlertItem = {
  /** 一覧の key（いいねは対象の投稿ごとにまとめる） */
  key: string;
  type: AlertType;
  createdAt: number;
  actors: string[];
  /** 反応された自分の投稿（返信・メンションでは相手の投稿そのもの） */
  targetId?: string;
  /** 返信・メンションの本文、Zap のコメント */
  text?: string;
  /** 本文のタグ（カスタム絵文字・画像の情報） */
  tags?: string[][];
  sats?: number;
  /** いいねにまとめたリアクションの絵文字（「+」以外。カスタム絵文字は画像の URL つき） */
  reactions?: { label: string; url?: string }[];
  /** 開く先のイベント（返信・メンションは相手の投稿、それ以外は対象の投稿） */
  openId?: string;
  /** キーワード通知：当たった言葉 */
  word?: string;
  /** 返信・メンションが属する会話のいちばん上の投稿（「この会話の通知を切る」に使う） */
  thread?: string;
  /** バッジ（kind 30009）・イベントの予定（31922・31923）の座標（alertsExtra.ts） */
  coord?: string;
  /** 予定への出欠の答え（accepted・tentative・declined） */
  status?: "accepted" | "tentative" | "declined";
  /** 共同投稿の承認の印が付いたリポスト（承認として効くかは、投稿の noroshi-collab を見て決める。collab.ts） */
  collab?: "accept";
};

type AlertsState = {
  owner: string | null;
  items: Record<string, AlertItem>;
  lastSeen: number;
  ready: boolean;
  /** ready が EOSE ではなく時間切れで立った（リレーが応えなかった） */
  timedOut: boolean;
  /** 一覧を開いて、後回しにしていた読んだ通知を確かめている途中（空でも「まだありません」と言い切らない） */
  catchingUp?: boolean;
};

export const useAlertsStore = create<AlertsState>()(() => ({ owner: null, items: {}, lastSeen: 0, ready: false, timedOut: false }));

const lastSeenKey = (owner: string) => `sats-os-nostr.alerts.lastSeen.${owner}`;
/** 花火を上げ終わった Zap の時刻（閉じていたあいだに届いた Zap を、開いたときに 1 回だけ上げるため） */
const lastFireworkKey = (owner: string) => `sats-os-nostr.sky.lastZap.${owner}`;
/** 開いたときにまとめて上げる花火の数の上限 */
const CATCH_UP_FIREWORKS = 3;
const seenEvents = new Set<string>();
let sub: NDKSubscription | null = null;
let liveSince = Infinity;
/** リレーが EOSE を返さなくても（つながっていないときなど）、これだけ待ったら「読み込み終わり」にする */
const READY_TIMEOUT_MS = 8000;
let readyTimer: ReturnType<typeof setTimeout> | null = null;

function markReady(owner: string, timedOut = false) {
  if (readyTimer) clearTimeout(readyTimer);
  readyTimer = null;
  const st = useAlertsStore.getState();
  if (st.owner !== owner) return;
  if (st.ready) {
    // 8 秒で打ち切ったあとに、遅れて EOSE が届いた：「読み込めませんでした」を外す
    if (st.timedOut && !timedOut) useAlertsStore.setState({ timedOut: false });
    return;
  }
  liveSince = Math.floor(Date.now() / 1000);
  // まとめて書く前のものを書いてから「読み込み終わり」にする（一瞬「通知はまだありません」が出ないように）
  flushItems();
  useAlertsStore.setState({ ready: true, timedOut });
  catchUpFireworks(owner);
  if (wantAll) backfill(owner);
}

function reactionGlyph(event: NDKEvent): { label: string; url?: string }[] | undefined {
  const label = event.content.trim();
  if (!label || label === "+") return undefined;
  const code = label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  const url = code ? event.tags.find((t) => t[0] === "emoji" && t[1] === code)?.[2] : undefined;
  return [{ label, url: isMediaUrl(url) ? url : undefined }];
}

/** イベントを通知の 1 項目に変える。自分宛てでないものは null */
function zapAlert(zap: ZapInfo | null, owner: string, lastP: string | undefined, at: number): AlertItem | null {
  if (!zap || zap.sender === owner || lastP !== owner) return null;
  return {
    // 同じ Zap リクエストを包み直した受領（id だけ違う）は 1 つにまとめる
    key: `zap:${zap.requestId}`,
    type: "zap",
    createdAt: at,
    actors: [zap.sender],
    targetId: zap.eventId,
    openId: zap.eventId,
    text: zap.comment,
    sats: zap.sats,
  };
}

export function classify(event: NDKEvent, owner: string): AlertItem | null {
  const at = event.created_at ?? 0;
  const lastE = event.tags.filter((t) => t[0] === "e").at(-1)?.[1];
  // リアクション・リポストの最後の p タグは、反応された投稿の作者（NIP-25・NIP-18）。
  // ほかの p タグは返信先などを写しただけなので、自分の投稿への反応でなければ通知にしない
  const lastP = event.tags.filter((t) => t[0] === "p").at(-1)?.[1];
  switch (event.kind) {
    case NDKKind.Zap:
      // 中の Zap リクエストの署名・宛先・額を確かめる（偽の「X から 100 万 sats」を出さないように）
      return zapAlert(readZapReceipt(event), owner, lastP, at);
    case NDKKind.Reaction:
      if (event.content === "-" || !lastE || lastP !== owner) return null;
      return {
        key: `like:${lastE}`,
        type: "like",
        createdAt: at,
        actors: [event.pubkey],
        targetId: lastE,
        openId: lastE,
        reactions: reactionGlyph(event),
      };
    case NDKKind.Repost:
    case NDKKind.GenericRepost:
      if (!lastE || lastP !== owner) return null;
      return { key: event.id, type: "repost", createdAt: at, actors: [event.pubkey], targetId: lastE, openId: lastE, ...(isCollabAccept(event) ? { collab: "accept" as const } : null) };
    case NDKKind.Text: {
      const isReply = !!getReplyTag(event);
      // 共同投稿のお願い：いっしょに書いた人に自分の名前が書かれている投稿（返信は除く）
      if (!isReply && collabInvitees(event).includes(owner))
        return { key: event.id, type: "collab", createdAt: at, actors: [event.pubkey], targetId: event.id, openId: event.id, text: event.content, tags: event.tags };
      // 引用（NIP-18 の q タグ）。返信の中の引用は返信として扱う
      const quoted = isReply ? undefined : event.tags.find((t) => t[0] === "q" && t[1])?.[1];
      return {
        key: event.id,
        type: isReply ? "reply" : quoted ? "quote" : "mention",
        createdAt: at,
        actors: [event.pubkey],
        targetId: isReply ? getReplyTag(event)?.[1] : quoted,
        openId: event.id,
        text: event.content,
        tags: event.tags,
        thread: isReply ? getRootTag(event)?.[1] : undefined,
      };
    }
    // NIP-22 のコメント・バッジ・出欠・投票の答え（alertsExtra.ts）
    case NDKKind.GenericReply:
    case 8:
    case 31925:
    case 1018:
      return classifyExtra(event, owner);
    default:
      return null;
  }
}

function mergeReactions(a: AlertItem["reactions"], b: AlertItem["reactions"]): AlertItem["reactions"] {
  if (!b) return a;
  if (!a) return b;
  return [...a, ...b.filter((r) => !a.some((x) => x.label === r.label))];
}

let pendingItems: AlertItem[] = [];
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

function mergeItem(prev: AlertItem | undefined, item: AlertItem): AlertItem {
  return prev
    ? {
        ...prev,
        createdAt: Math.max(prev.createdAt, item.createdAt),
        actors: prev.actors.includes(item.actors[0]) ? prev.actors : [item.actors[0], ...prev.actors],
        reactions: mergeReactions(prev.reactions, item.reactions),
      }
    : item;
}

function flushItems() {
  pendingTimer = null;
  const batch = pendingItems;
  pendingItems = [];
  if (batch.length === 0) return;
  useAlertsStore.setState((s) => {
    const items = { ...s.items };
    for (const item of batch) items[item.key] = mergeItem(items[item.key], item);
    return { items };
  });
}

/** 書きかけの通知を捨てる（アカウントの切り替え・ログアウト） */
function dropPending() {
  resetLiveFx();
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = null;
  pendingItems = [];
}

/**
 * 確かめている途中の id と、その写しの署名。NDK は購読ごとに id で重なりを除くので、署名だけ壊した写しが先に届くと、
 * 本物の写しは onEventDup にしか来ない（前はそこで捨てていた）。確かめているあいだに届いた署名の違う写しは取っておき、
 * 先の写しが偽物だったら、それを確かめる
 */
const checking = new Map<string, { sig: string | undefined; first?: NDKEvent; others: NDKEvent[] }>();
/** 1 つの id について取っておく写しの数 */
const MAX_OTHER_COPIES = 3;
/** 先に届いた写しが偽物で、まだ本物を見ていない id（あとから届く署名の違う写しを確かめる） */
const failedIds = new Set<string>();
const MAX_FAILED = 500;

function add(event: NDKEvent, owner: string) {
  if (seenEvents.has(event.id) || event.pubkey === owner) return;
  if (event.created_at && event.created_at < oldestSeen) oldestSeen = event.created_at;
  // Zap の受領は、中の Zap リクエストの署名をその場で確かめず、下の確かめ（署名の確かめの列）と一緒に確かめる。
  // 受領は開いたときにまとめて何百と届き、その場で確かめると JS が数秒止まっていた（2026-11-26）
  const zap = event.kind === NDKKind.Zap ? previewZapReceipt(event) : null;
  const item = event.kind === NDKKind.Zap ? zapAlert(zap?.info ?? null, owner, event.tags.filter((t) => t[0] === "p").at(-1)?.[1], event.created_at ?? 0) : classify(event, owner);
  if (!item) return;
  seenEvents.add(event.id);
  const wait = { sig: event.sig, first: event, others: [] as NDKEvent[] };
  checking.set(event.id, wait);
  // 署名を確かめてから出す。NDK は確かめる前に渡してくるので、確かめないと、ほかの人の名前でのいいね・返信や、
  // 自分の Lightning アドレスのサーバーを名乗った偽の Zap（花火・音つき）を出してしまう。
  // 急ぐのはまだ読んでいない通知だけ。読んだもの（開いたときに届く昔の通知、数百件）は後回しの列で確かめる
  // （iPhone では 1 件 10ms ほどかかり、急ぐ列に入れると、画面に出す投稿の確かめが何秒も待たされていた。2026-11-03）
  const at = event.created_at ?? 0;
  const unread = at > useAlertsStore.getState().lastSeen;
  // 開いたあとに届いたもの（いま届いた通知）は、いつもすぐ確かめる（音・花火・未読の数のため）
  const live = at >= liveSince;
  // まだ読んでいない通知も、開いたときに何百と届いたら（はじめてのログイン・長く開いていなかったとき）、
  // 未読の数（99+ まで）に足りる分だけ確かめ、はじめの分だけ先に回す
  const nth = unread && !live ? ++unreadSeen : 0;
  const soon = live || (unread && nth <= UNREAD_SOON);
  const run = (first = soon) => check(event, owner, item, wait, zap?.request ?? null, first);
  if (live || wantAll || (unread && nth <= UNREAD_CHECK)) void run();
  else {
    // 読んだ通知は、通知の一覧（か星座）を開くまで確かめない（wantAllAlerts）。フォローの多い人では開くたびに何百と届き、
    // 後回しの列でも iPhone の JS の 7 割を 1 分ほど使っていた（2026-11-26）。数が多すぎるときは古いものから捨てる
    deferred.push({ at: event.created_at ?? 0, run });
    if (deferred.length > MAX_DEFERRED) {
      deferred.sort((a, b) => b.at - a.at);
      deferred.length = MAX_DEFERRED;
    }
  }
}

/** 開いたときに届いた未読の通知の数（startAlerts で 0 に戻す） */
let unreadSeen = 0;
/** 開いたときに届いた未読の通知のうち、先に回す列で確かめる数・すぐ確かめる数（残りは一覧を開いたとき） */
const UNREAD_SOON = 40;
const UNREAD_CHECK = 150;
/** 読んだ通知のうち、まだ確かめていないもの（通知の一覧を開いたら、新しいものから確かめる） */
let deferred: { at: number; run: (soon?: boolean) => Promise<void> }[] = [];
/** 一覧を開いたときに先に回す列で確かめる数（画面に入る分。残りは後回しの列で） */
const FIRST_SCREEN = 24;
const MAX_DEFERRED = 1500;
/** 通知の一覧（か星座）を開いた：届いたものは全部確かめる */
let wantAll = false;

/** 通知の一覧・星座を開いたときに呼ぶ。読んだ通知も確かめて出す（新しいものから、後回しの列で） */
export function wantAllAlerts() {
  openMain?.();
  if (wantAll) return;
  wantAll = true;
  const st = useAlertsStore.getState();
  if (st.owner && st.ready) backfill(st.owner);
  const list = deferred.sort((a, b) => b.at - a.at);
  deferred = [];
  if (list.length === 0) return;
  let left = list.length;
  const owner = useAlertsStore.getState().owner;
  useAlertsStore.setState({ catchingUp: true });
  const done = () => {
    left -= 1;
    if (left === 0 && useAlertsStore.getState().owner === owner) {
      flushItems();
      useAlertsStore.setState({ catchingUp: false });
    }
  };
  list.forEach((d, i) => void d.run(i < FIRST_SCREEN).finally(done));
}

function check(event: NDKEvent, owner: string, item: AlertItem, wait: { sig: string | undefined; others: NDKEvent[] }, zapRequest: Parameters<typeof checkZapRequest>[0] | null, unread: boolean) {
  const checks = zapRequest ? Promise.all([verified(event, unread), checkZapRequest(zapRequest, unread)]).then(([a, b]) => a && b) : verified(event, unread);
  return checks.then((ok) => {
    if (checking.get(event.id) === wait) checking.delete(event.id);
    if (!ok) {
      // 署名だけ壊した写しが先に届いても、あとから届く本物を通す
      seenEvents.delete(event.id);
      failedIds.add(event.id);
      if (failedIds.size > MAX_FAILED) failedIds.delete(failedIds.values().next().value as string);
      for (const other of wait.others) add(other, owner);
      return;
    }
    failedIds.delete(event.id);
    if (useAlertsStore.getState().owner !== owner) return;
    if (event.kind === NDKKind.Text) remember(event);
    if (item.type === "zap") {
      // 受領を書いたのが自分の Lightning アドレスのサーバーか確かめてから出す（確かめられないときは出さない。開発リレーでも確かめる）
      void isOwnZapProvider(owner, event.pubkey).then((own) => {
        if (own && useAlertsStore.getState().owner === owner) deliver(item, event, owner);
      });
      return;
    }
    deliver(item, event, owner);
  });
}

/** 2 つ目からの写し（onEventDup）。署名の違う写しだけ：確かめている途中なら取っておき、先の写しが偽物だったなら確かめる */
function addCopy(raw: NDKEvent | NostrEvent, relay: NDKRelay | undefined, owner: string) {
  if (!raw.id || !raw.sig) return;
  const wait = checking.get(raw.id);
  if (wait) {
    // 署名が違う写しと、署名は同じでも中身の違う写し（NDK に id を計算させていないので、中身だけ書き換えた写しが先に届くことがある）
    const f = wait.first;
    const differs = raw.sig !== wait.sig || (f !== undefined && (raw.content !== f.content || raw.created_at !== f.created_at || raw.pubkey !== f.pubkey || raw.kind !== f.kind || raw.tags.length !== f.tags.length));
    if (differs && wait.others.length < MAX_OTHER_COPIES && !wait.others.some((o) => o.sig === raw.sig && o.content === raw.content))
      wait.others.push(copyOf(raw, relay));
    return;
  }
  // 先の写しが偽物で、まだ本物を見ていないときだけ
  if (failedIds.has(raw.id) && !seenEvents.has(raw.id) && !isForged(raw.id, raw.sig)) add(copyOf(raw, relay), owner);
}

/** 確かめ終えた通知を出し、端末内の統計（lib/localStats.ts）にも数える */
function deliver(item: AlertItem, event: NDKEvent, owner: string) {
  const at = event.created_at ?? 0;
  // 共同投稿の承認のリポスト：投稿の noroshi-collab の人のものなら、名前の行に並べる（collab.ts が投稿と一緒に確かめる）
  if (item.collab === "accept") considerCollabAccept(event);
  if (item.type === "zap") recordIncoming(owner, "zap", event.id, at, item.sats ?? 0);
  else if (item.type === "like" || item.type === "repost") recordIncoming(owner, "reaction", event.id, at);
  else if (item.type === "reply" || item.type === "mention" || item.type === "quote") recordIncoming(owner, "reply", event.id, at);
  push(item);
}

function push(item: AlertItem) {
  const { owner, items } = useAlertsStore.getState();
  if (!owner) return;
  // 同じ Zap（包み直した受領）は 2 回目を出さない（花火・音も）
  if (item.type === "zap" && (items[item.key] || pendingItems.some((i) => i.key === item.key))) return;
  // 1 件ずつ書くと、通知の一覧と未読の数がそのたびに数え直されるので、まとめて書く
  pendingItems.push(item);
  if (!pendingTimer) pendingTimer = setTimeout(flushItems, 60);
  // 出さない通知（ミュートした人・通知を切った会話・フォローしていない人）では、音・触覚・花火を出さない
  if (item.createdAt >= liveSince && !alertSilenced(item, silencer())) {
    // 遊び機能（リアクションの雨・伝書鳩・Zap の着信音と振動）。Zap の音と震えを返したら、いつもの音は鳴らさない
    if (!liveAlertFx(item)) feedback.alert();
    if (item.type === "zap") firework(item, owner);
  }
}

/** Zap の花火を空の順番待ちに入れる */
function firework(item: AlertItem, owner: string) {
  // 設定（遊び機能の「Zap で空に花火」）がオフ・「演出オフ」のあいだは上げない
  if (!isPlayOn("zapFireworks")) return;
  enqueueSkyShow({ id: `zap:${item.key}`, kind: "firework", sats: item.sats ?? 0, from: item.actors[0] });
  const last = Number(kv.getItem(lastFireworkKey(owner)) ?? 0);
  if (item.createdAt > last) kv.setItem(lastFireworkKey(owner), String(Math.min(item.createdAt, Math.floor(Date.now() / 1000) + 900)));
}

/** 閉じていたあいだに届いた Zap の花火（新しいものから数個）。初めて開いたときは昔の Zap を上げない */
function catchUpFireworks(owner: string) {
  const stored = kv.getItem(lastFireworkKey(owner));
  if (stored === null) {
    kv.setItem(lastFireworkKey(owner), String(Math.floor(Date.now() / 1000)));
    return;
  }
  const missed = Object.values(useAlertsStore.getState().items)
    .filter((i) => i.type === "zap" && i.createdAt > Number(stored))
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-CATCH_UP_FIREWORKS);
  for (const item of missed) firework(item, owner);
}

/**
 * 開いたときにリレーごとに読む通知の数。前は 300 で、自分宛ての反応の多いアカウントでは、開いて 1 秒のあいだに
 * 1,000 件近くが届き、受け取る（id の計算）だけで iPhone の JS が 0.5 秒ほど止まっていた（2026-11-26）。
 * それより前の通知は、通知の一覧を開いたときに読む（backfill）。未読の数（99+ まで）にはこれで足りる
 */
const INITIAL_LIMIT = 100;
const BACKFILL_LIMIT = 200;
/** 通知の本体の購読に届いた、いちばん古い時刻（backfill はここより前を読む） */
let oldestSeen = Infinity;
let backfillSub: NDKSubscription | null = null;
let backfilled = false;

/** 通知の一覧を開いた：開いたときに読んだ分より前の通知を、1 回だけ読む */
function backfill(owner: string) {
  if (backfilled || !Number.isFinite(oldestSeen)) return;
  backfilled = true;
  backfillSub = subscribeRole(
    {
      kinds: [NDKKind.Text, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction, NDKKind.Zap],
      "#p": [owner],
      until: oldestSeen,
      limit: BACKFILL_LIMIT,
    },
    {
      closeOnEose: true,
      cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
      skipVerification: true,
      dontSaveToCache: true,
      onEvent: (e) => add(e, owner),
      onEventDup: (e, relay) => addCopy(e, relay, owner),
    },
    "general",
  );
}

/**
 * 通知の本体の購読は、アプリを読み込んでから少したってから始める。開いた直後はタイムラインの読み込み・最初の描画と重なり、
 * 同じ量を受け取っても何倍も時間がかかって、JS が 0.5 秒ほど止まっていた（2026-11-26）。未読の数は少し遅れて出る。
 * 通知の一覧を先に開いたときは、すぐ始める（wantAllAlerts）
 */
const LOADED_AT = Date.now();
const MAIN_AFTER_MS = 2500;
let mainTimer: ReturnType<typeof setTimeout> | null = null;
let openMain: (() => void) | null = null;

/** コメント・バッジ・投票の答えの購読は、開いて少したってから（急がない。通知の本体・タイムラインと重ねない） */
const EXTRA_DELAY_MS = 4000;
let extraTimer: ReturnType<typeof setTimeout> | null = null;

/** refresh：作り直し（キーワード通知の項目と購読はそのまま） */
export function startAlerts(owner: string, refresh = false) {
  if (!refresh && useAlertsStore.getState().owner === owner && (sub || mainTimer)) return;
  if (refresh) stopMain(true);
  else stopAlerts();
  const lastSeen = Number(kv.getItem(lastSeenKey(owner)) ?? 0);
  useAlertsStore.setState((s) => ({ owner, items: refresh ? s.items : {}, lastSeen, ready: false, timedOut: false }));
  liveSince = Infinity;
  unreadSeen = 0;
  if (mainTimer) clearTimeout(mainTimer);
  mainTimer = null;
  const wait = refresh ? 0 : LOADED_AT + MAIN_AFTER_MS - Date.now();
  if (wait > 0) {
    openMain = () => {
      if (mainTimer) clearTimeout(mainTimer);
      mainTimer = null;
      openMain = null;
      if (useAlertsStore.getState().owner === owner) openAlerts(owner, refresh);
    };
    mainTimer = setTimeout(openMain, wait);
  } else openAlerts(owner, refresh);
  if (!refresh) {
    startKeywordAlerts(owner, usePrefs.getState().alertWords);
    postKey = "";
    startPostAlerts(owner, usePrefs.getState().postAlerts);
  }
}

function openAlerts(owner: string, refresh: boolean) {
  // 自分宛ての反応は、ふだん読むリレー（アプリのリレー・自分のリレー一覧）にだけ聞く（DM 用リレー・部屋などには送らない）
  sub = subscribeRole(
    {
      kinds: [NDKKind.Text, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction, NDKKind.Zap],
      "#p": [owner],
      limit: INITIAL_LIMIT,
    },
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      // 署名は add() が確かめる（まだ読んでいないものはすぐ、読んだものは一覧を開いてから）。NDK にも全部を確かめさせると、
      // 読んだ通知（何百件）まで後回しの列に積まれる。確かめていないものは端末のキャッシュに入れない
      skipVerification: true,
      // id を中身から計算し直すのも add() の確かめ（verified()）に任せる。NDK にも計算させると、開いたときに届く数百件で
      // 0.25 秒ほど JS が止まっていた（2026-11-26）。中身を書き換えた写しが先に届いても、verified() は偽物の印を付けないので、
      // あとから届く本物の写し（onEventDup → addCopy）を通す
      skipValidation: true,
      dontSaveToCache: true,
      onEvent: (e) => add(e, owner),
      onEventDup: (e, relay) => addCopy(e, relay, owner),
      onEose: () => markReady(owner),
    },
    "general",
  );
  // NIP-22 のコメント・バッジ・出欠・投票の答え（alertsExtra.ts。ほかの通知と同じく add で確かめてから出す）
  if (extraTimer) clearTimeout(extraTimer);
  extraTimer = setTimeout(
    () => {
      extraTimer = null;
      if (useAlertsStore.getState().owner === owner) startExtraAlerts(owner, (e) => add(e, owner), (e, relay) => addCopy(e, relay, owner));
    },
    refresh ? 0 : EXTRA_DELAY_MS,
  );
  // リレーにつながっていないと EOSE が来ないので、読み込み中の影をいつまでも出さない
  if (readyTimer) clearTimeout(readyTimer);
  readyTimer = setTimeout(() => markReady(owner, true), READY_TIMEOUT_MS);
}

/** keepKeyword：作り直すときは、キーワード通知の項目を残す（検索リレーには聞き直さないので） */
function stopMain(keepKeyword = false) {
  sub?.stop();
  sub = null;
  if (mainTimer) clearTimeout(mainTimer);
  mainTimer = null;
  openMain = null;
  backfillSub?.stop();
  backfillSub = null;
  if (extraTimer) clearTimeout(extraTimer);
  extraTimer = null;
  stopExtraAlerts();
  if (readyTimer) clearTimeout(readyTimer);
  readyTimer = null;
  dropPending();
  seenEvents.clear();
  checking.clear();
  deferred = [];
  failedIds.clear();
  oldestSeen = Infinity;
  backfilled = false;
  useAlertsStore.setState((s) => ({
    owner: null,
    items: keepKeyword ? Object.fromEntries(Object.entries(s.items).filter(([, i]) => i.type === "keyword" || i.type === "post" || i.type === "reminder")) : {},
    lastSeen: 0,
    ready: false,
    timedOut: false,
    catchingUp: false,
  }));
}

export function stopAlerts() {
  stopMain();
  // アカウントが替わったら、また一覧を開くまで読んだ通知の確かめを後回しにする
  wantAll = false;
  stopKeywordAlerts();
  stopPostAlerts();
}

/**
 * 引っぱって更新・つなぎ直したとき：購読し直す（取りこぼしを拾う）。既読の位置はそのまま。
 * キーワード通知は、検索リレーに聞き直さず（つないで切ってを繰り返さない）、新着の購読だけを作り直す
 */
export function refreshAlerts() {
  const { owner } = useAlertsStore.getState();
  if (!owner) return;
  startAlerts(owner, true);
  restartKeywordLive(owner);
  restartPostLive(owner);
}

/**
 * 裏から戻ったとき：通知の購読を、リレーごとに新しい分だけ聞き直す（最後に聞こえた時刻の 5 分前から。reconnect.ts）。
 * 前は戻るたびに作り直して、300 件を全部のリレーから読み直していた。送り直しが使えない NDK の版では作り直す
 */
export function catchUpAlerts() {
  if (!useAlertsStore.getState().owner) return;
  if (catchUpSubs([sub, keywordLive, postLive, ...extraAlertSubs()]) < 0) refreshAlerts();
}

/** 通知タブを見たら既読にする */
export function markAlertsSeen() {
  const { owner, items, lastSeen } = useAlertsStore.getState();
  if (!owner) return;
  // 先の時刻の通知で既読の位置を未来に進めない
  const latest = Math.min(Math.max(lastSeen, ...Object.values(items).map((i) => i.createdAt)), Math.floor(Date.now() / 1000) + 900);
  if (latest === lastSeen) return;
  useAlertsStore.setState({ lastSeen: latest });
  kv.setItem(lastSeenKey(owner), String(latest));
}

// ---- 出さない通知：ミュートした人・通知を切った会話・（選んだときは）フォローしていない人 ----

export type AlertSilencer = {
  muted: (pubkey: string) => boolean;
  threads: Set<string>;
  follows: Set<string> | null;
  /** 安全の設定：知らない人か（「そのまま」のときは null） */
  stranger?: ((pubkey: string) => boolean) | null;
  /** 安全の設定：フォローしている人が通報した人か */
  reported?: ((pubkey: string) => boolean) | null;
  /** 安全の設定：スパムらしさを見る */
  spam?: boolean;
  /** 断った共同投稿の id（端末の中だけ。collab.ts） */
  declined?: ReadonlySet<string>;
};

const SOCIAL: ReadonlySet<AlertType> = new Set<AlertType>(["like", "reply", "repost", "mention", "quote"]);
const EXTRA_SOCIAL: ReadonlySet<AlertType> = new Set<AlertType>(["badge", "rsvp", "vote", "collab"]);

/** この通知を一覧・未読の数・音から外すか */
export function alertSilenced(item: AlertItem, s: AlertSilencer): boolean {
  if (item.actors.every(s.muted)) return true;
  // 断った共同投稿のお願い
  if (item.type === "collab" && item.openId && s.declined?.has(item.openId)) return true;
  for (const id of [item.thread, item.targetId, item.openId]) if (id && s.threads.has(id)) return true;
  // 安全の設定：フォローしている人が通報した人・知らない人・スパムらしいもの（たくさんの人へのメンション）
  if (s.reported && item.actors.length > 0 && item.actors.every(s.reported)) return true;
  if (SOCIAL.has(item.type)) {
    if (s.stranger && item.actors.length > 0 && item.actors.every(s.stranger)) return true;
    if (s.spam && new Set((item.tags ?? []).filter((t) => t[0] === "p").map((t) => t[1])).size > 15) return true;
  }
  // バッジ・出欠・投票の答えも、知らない人・「フォローしている人だけ」のきまりに従う（知らない人のバッジのばらまきを出さない）
  if (EXTRA_SOCIAL.has(item.type)) {
    if (s.stranger && item.actors.length > 0 && item.actors.every(s.stranger)) return true;
    if (s.follows && !item.actors.some((a) => s.follows!.has(a))) return true;
  }
  // 「フォローしている人だけ」：Zap（お金が届いた）・キーワード・投稿の通知（自分で選んだもの）は残す
  if (s.follows && (item.type === "like" || item.type === "reply" || item.type === "repost" || item.type === "mention" || item.type === "quote"))
    return !item.actors.some((a) => s.follows!.has(a));
  return false;
}

/** フォローしている人（Services が入れる。音を鳴らすかを決めるのに使う） */
let followSnapshot: Set<string> = new Set();
export function setAlertFollows(follows: Set<string>) {
  followSnapshot = follows;
}

/** いまの設定で、出さない通知を決める（画面の外で使う。Apple Watch に渡す一覧など） */
export function currentAlertSilencer(): AlertSilencer {
  return silencer();
}

function silencer(): AlertSilencer {
  const p = usePrefs.getState();
  const sp = useShieldPrefs.getState();
  const reports = useReports.getState().pubkeys;
  return {
    muted: isMuted,
    threads: new Set([...p.mutedThreads, ...listedThreads()]),
    follows: p.alertsFollowingOnly ? followSnapshot : null,
    stranger: strangerRule(sp) === "show" ? null : (pk) => strangerState(pk) === true,
    reported: sp.reportsFrom > 0 ? (pk) => (reports[pk] ?? 0) >= sp.reportsFrom : null,
    spam: sp.spamGuess,
    declined: new Set(useCollabResponses.getState().declined),
  };
}

/** 画面で使う：出さない通知を決める関数（ミュート・会話・フォローが変わったら作り直す） */
export function useAlertSilencer(opts?: { showStrangers?: boolean }): AlertSilencer {
  const follows = useFollows();
  const muted = useMutedPubkeys();
  const threads = usePrefs((s) => s.mutedThreads);
  const listed = useListedThreads();
  const followingOnly = usePrefs((s) => s.alertsFollowingOnly);
  const isStranger = useStrangerCheck();
  const rule = useStrangerRule();
  const reportsFrom = useShieldPrefs((s) => s.reportsFrom);
  const spam = useShieldPrefs((s) => s.spamGuess);
  const reports = useReports((s) => s.pubkeys);
  const declined = useDeclinedCollabs();
  // 「たたむ」のときは、通知の画面で「見る」を押すと出す（出さないときは出さない）
  const showStrangers = !!opts?.showStrangers && rule === "fold";
  return useMemo(
    () => ({
      muted: (a: string) => muted.has(a),
      threads: new Set([...threads, ...listed]),
      follows: followingOnly ? follows : null,
      stranger: rule === "show" || showStrangers ? null : isStranger,
      reported: reportsFrom > 0 ? (pk: string) => (reports[pk] ?? 0) >= reportsFrom : null,
      spam,
      declined,
    }),
    [muted, threads, listed, followingOnly, follows, rule, showStrangers, isStranger, reportsFrom, reports, spam, declined],
  );
}

/** 新着の数（出さない通知は、一覧に出ないので数えない） */
export function useNewAlertCount(): number {
  const silence = useAlertSilencer();
  return useAlertsStore((s) => Object.values(s.items).filter((i) => i.createdAt > s.lastSeen && !alertSilenced(i, silence)).length);
}

// ---- キーワード通知：だれの投稿でも、決めた言葉を含むものを「通知」に出す ----

const KEYWORD_DAY = 86400;
const KEYWORD_REASON = "keyword-alerts";
let keywordSubs: NDKSubscription[] = [];
let keywordKey = "";

/** 本文に当たった言葉（大文字・小文字は区別しない）。なければ undefined */
export function matchWord(content: string, words: string[]): string | undefined {
  const text = content.toLowerCase();
  return words.find((w) => text.includes(w.toLowerCase()));
}

/**
 * 確かめている途中の写し（id と署名の組）。キーワード通知・投稿の通知は、確かめて本物だったときだけ「見た」にする
 * （先に「見た」にすると、署名だけ壊した写しが先に届いたとき、あとから届く本物が通知に出なかった。10-79 章）
 */
const checkingCopies = new Set<string>();

/** 写しを確かめて、本物なら once を 1 回だけ呼ぶ（同じ id の本物が別の署名でもう 1 つ届いても 2 回出さない） */
function checkOnce(event: NDKEvent, seen: Set<string>, once: () => void) {
  if (!event.id || !event.sig || seen.has(event.id) || isForged(event.id, event.sig)) return;
  const key = `${event.id}:${event.sig}`;
  if (checkingCopies.has(key)) return;
  checkingCopies.add(key);
  void verified(event).then((ok) => {
    checkingCopies.delete(key);
    if (!ok || seen.has(event.id)) return;
    seen.add(event.id);
    once();
  });
}

function addKeyword(event: NDKEvent, owner: string, words: string[]) {
  if (event.kind !== NDKKind.Text || event.pubkey === owner || seenEvents.has(event.id)) return;
  // 自分宛て（返信・メンション）は、ふつうの通知の方に出す
  if (event.tags.some((t) => t[0] === "p" && t[1] === owner)) return;
  const word = matchWord(event.content, words);
  if (!word) return;
  // 言葉の購読は数が多いので、当たったものだけを確かめる
  checkOnce(event, seenEvents, () => {
    if (useAlertsStore.getState().owner !== owner) return;
    remember(event);
    pendingItems.push({
      key: `kw:${event.id}`,
      type: "keyword",
      createdAt: event.created_at ?? 0,
      actors: [event.pubkey],
      openId: event.id,
      text: event.content,
      tags: event.tags,
      word,
    });
    if (!pendingTimer) pendingTimer = setTimeout(flushItems, 60);
  });
}

/** 2 つ目からの写し（NDK は同じ id の 2 つ目を onEventDup にしか渡さない）。先の写しが偽物だったときに、こちらを確かめる */
const keywordCopy = (owner: string, words: string[]) => (e: NDKEvent | NostrEvent, relay?: NDKRelay) => addKeyword(copyOf(e, relay), owner, words);

/** 言葉が変わったら購読し直す。言葉がなければ止める */
export function startKeywordAlerts(owner: string, words: string[]) {
  const key = `${owner}:${[...words].sort().join("\u0000")}`;
  if (key === keywordKey && (keywordSubs.length > 0 || keywordLive)) return;
  stopKeywordAlerts();
  // 外した言葉の通知は一覧から消す
  useAlertsStore.setState((s) => {
    const items = Object.fromEntries(
      Object.entries(s.items).filter(([, i]) => i.type !== "keyword" || (i.word && words.includes(i.word))),
    );
    return { items };
  });
  if (words.length === 0) return;
  keywordKey = key;
  const now = Math.floor(Date.now() / 1000);
  const dev = usePrefs.getState().relayMode === "dev";
  const opts = {
    // 届いたものはほとんどが当たらないので、当たったものだけを addKeyword で確かめる
    skipVerification: true,
    cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
    // 当たらなかった投稿まで端末に残さない（当たったものは addKeyword で remember する）
    dontSaveToCache: true,
    onEvent: (e: NDKEvent) => addKeyword(e, owner, words),
    onEventDup: keywordCopy(owner, words),
  };
  // アプリを開いているあいだの新着（開発リレーでは、この 1 日の分もここで拾う）
  keywordLive = subscribeKeywordLive(owner, words, dev ? now - KEYWORD_DAY : now);
  keywordWords = words;
  if (dev) return;
  // 閉じていたあいだの分：検索リレー（NIP-50）に、言葉ごとにこの 1 日を聞く
  const searchRelays = (keywordSearchRelays = searchRelayUrls());
  for (const url of searchRelays) holdRelay(url, KEYWORD_REASON);
  // 手放すのは 1 回だけ（読み終わったとき・止めたときのどちらか先。relayUse は数えているので、2 回手放すとほかの分まで減る）
  const releaseSearch = () => {
    if (keywordSearchRelays !== searchRelays) return;
    keywordSearchRelays = [];
    for (const url of searchRelays) releaseRelay(url, KEYWORD_REASON);
  };
  const relaySet = NDKRelaySet.fromRelayUrls(searchRelays, ndk);
  let open = words.length;
  const backfill: NDKSubscription[] = [];
  // 検索リレーの 1 つが返事をしないと、NDK の「終わり」が来ず、問い合わせが開いたまま、検索リレーもつないだままになる
  // （見張り番が、つながらない検索リレーをつなぎ直し続ける）。15 秒で読むのをやめて手放す
  setTimeout(() => {
    if (open <= 0) return;
    open = 0;
    for (const s of backfill) s.stop();
    releaseSearch();
  }, KEYWORD_BACKFILL_MS);
  for (const word of words) {
    const sub = ndk.subscribe(
      { kinds: [NDKKind.Text], search: word, since: now - KEYWORD_DAY, limit: 30 },
      {
        ...opts,
        closeOnEose: true,
        onEose: () => {
          open -= 1;
          if (open === 0) releaseSearch();
        },
      },
      relaySet,
    );
    backfill.push(sub);
    keywordSubs.push(sub);
  }
}

/** 閉じていたあいだの分を検索リレーに聞くのは、ここまで */
const KEYWORD_BACKFILL_MS = 15_000;

/** キーワード通知の新着の購読（言葉に当たったものだけを通知に入れる） */
let keywordLive: NDKSubscription | null = null;
/** キーワード通知で聞いている検索のリレー（止めるときに、つないだものを手放す） */
let keywordSearchRelays: string[] = [];
let keywordWords: string[] = [];

function subscribeKeywordLive(owner: string, words: string[], since: number): NDKSubscription {
  const dev = usePrefs.getState().relayMode === "dev";
  // 送るのは、ふだん読むリレーのうちの日本語圏のリレーだけ（relayUse.ts の local）。前は「使うと決めたリレー」全部（世界中の投稿が
  // 流れる大きなリレー・DM 用リレー・部屋・nsite まで）に「すべての投稿」を流してもらっていた（数を確かめ、条件に当てるだけでも重い）。
  // ほかのリレーの分は、開いたときの検索（NIP-50）で拾う
  return subscribeRole(
    { kinds: [NDKKind.Text], since, ...(dev ? { limit: 500 } : {}) },
    {
      // 届いたものはほとんどが当たらないので、当たったものだけを addKeyword で確かめる
      skipVerification: true,
      cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
      // 当たらなかった投稿まで端末に残さない（当たったものは addKeyword で remember する）
      dontSaveToCache: true,
      closeOnEose: false,
      onEvent: (e: NDKEvent) => addKeyword(e, owner, words),
      onEventDup: keywordCopy(owner, words),
    },
    "local",
  );
}

/** 新着の購読だけを作り直す（つなぎ直したあとは、NDK が REQ を送り直さないため）。少し前から聞いて取りこぼしを拾う */
function restartKeywordLive(owner: string) {
  if (!keywordLive || keywordWords.length === 0) return;
  keywordLive.stop();
  keywordLive = subscribeKeywordLive(owner, keywordWords, Math.floor(Date.now() / 1000) - 10 * 60);
}

export function stopKeywordAlerts() {
  keywordLive?.stop();
  keywordLive = null;
  keywordWords = [];
  for (const s of keywordSubs) s.stop();
  for (const url of keywordSearchRelays) releaseRelay(url, KEYWORD_REASON);
  keywordSearchRelays = [];
  keywordSubs = [];
  keywordKey = "";
}

// ─── 投稿したら知らせる（X・Instagram のベル） ───────────────────
// 選んだ人の投稿（返信は除く）を「通知」に出す。開いていなかったあいだの分は、この 1 日まで拾う

const POST_ALERT_DAY = 24 * 60 * 60;
let postLive: NDKSubscription | null = null;
let postKey = "";
let postPeople: string[] = [];
const seenPosts = new Set<string>();

/** 返信か（NIP-10。mention の印の e タグは引用なので返信ではない） */
function isReply(event: NDKEvent): boolean {
  return event.tags.some((t) => t[0] === "e" && t[3] !== "mention");
}

function addPost(event: NDKEvent, owner: string, people: Set<string>) {
  if (event.kind !== NDKKind.Text || !people.has(event.pubkey) || seenPosts.has(event.id) || isReply(event)) return;
  // 名前の下に出すので、署名を確かめてから（本物だったときだけ「見た」にする）
  checkOnce(event, seenPosts, () => {
    if (useAlertsStore.getState().owner !== owner) return;
    remember(event);
    pendingItems.push({
      key: `post:${event.id}`,
      type: "post",
      createdAt: event.created_at ?? 0,
      actors: [event.pubkey],
      openId: event.id,
      text: event.content,
      tags: event.tags,
    });
    if (!pendingTimer) pendingTimer = setTimeout(flushItems, 60);
  });
}

function subscribePosts(owner: string, people: string[], since: number): NDKSubscription {
  const set = new Set(people);
  return ndk.subscribe(
    { kinds: [NDKKind.Text], authors: people, since },
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
      // 返信は通知にしないので、届いたものを全部は確かめない。通知にするものは addPost が確かめてから出す。
      // 確かめていないものは端末のキャッシュに入れない
      skipVerification: true,
      dontSaveToCache: true,
      onEvent: (e: NDKEvent) => addPost(e, owner, set),
      onEventDup: (e: NDKEvent | NostrEvent, relay?: NDKRelay) => addPost(copyOf(e, relay), owner, set),
    },
  );
}

/** 知らせる人が変わったら購読し直す。いなければ止める */
export function startPostAlerts(owner: string, people: string[]) {
  const key = `${owner}:${[...people].sort().join(",")}`;
  if (key === postKey && postLive) return;
  stopPostAlerts();
  // 外した人の通知は一覧から消す
  const keep = new Set(people);
  useAlertsStore.setState((s) => ({
    items: Object.fromEntries(Object.entries(s.items).filter(([, i]) => i.type !== "post" || keep.has(i.actors[0]))),
  }));
  if (people.length === 0) return;
  postKey = key;
  postPeople = people;
  postLive = subscribePosts(owner, people, Math.floor(Date.now() / 1000) - POST_ALERT_DAY);
}

/** 新着の購読だけを作り直す（つなぎ直したあと）。少し前から聞いて取りこぼしを拾う */
function restartPostLive(owner: string) {
  if (!postLive || postPeople.length === 0) return;
  postLive.stop();
  postLive = subscribePosts(owner, postPeople, Math.floor(Date.now() / 1000) - 10 * 60);
}

export function stopPostAlerts() {
  postLive?.stop();
  postLive = null;
  postPeople = [];
  postKey = "";
  seenPosts.clear();
}
