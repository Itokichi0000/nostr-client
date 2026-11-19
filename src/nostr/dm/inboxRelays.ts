// DM 用リレーの調べ方（kind 10050。公開していない人は NIP-65 の読み込みリレーで代わり）と、わかった一覧の覚え方（端末・メモリ）。
// 他人が書いた一覧は署名を確かめた本物だけを使い、数と行き先を絞る（usableInboxRelays）。覚えたものを消すのは forgetPeerInboxes
import {
  NDKEvent,
  NDKKind,
  NDKSubscriptionCacheUsage,
  getRelayListForUser,
  normalizeRelayUrl,
  type NDKFilter,
  type NDKSubscription,
  type NDKSubscriptionOptions,
} from "@nostr-dev-kit/ndk";

import { DEV_RELAY_URL, METADATA_RELAYS } from "@/config/relays";
import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";
import { isSafeRelayUrl } from "@/lib/relayUrl";
import { ndk } from "../ndk";
import { relaySetNow } from "../relayHealth";
import { verified } from "../sigQueue";
import { t } from "@/i18n";
import { useDmStore, type InboxInfo } from "./state";

export const dmRelaysKey = (owner: string) => `noroshi.dm.inboxRelays.${owner}`;
/** 覚えておく DM 用リレーの数（新しくわかったものを先に。変えたあとの前のリレーも、この数まで読み続ける） */
const MAX_REMEMBERED_INBOX = 12;

export function rememberedInbox(owner: string): string[] {
  try {
    const list = JSON.parse(kv.getItem(dmRelaysKey(owner)) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === "string") : [];
  } catch {
    return [];
  }
}

export function rememberInbox(owner: string, urls: string[]) {
  const merged = [...new Set([...urls, ...rememberedInbox(owner)])].slice(0, MAX_REMEMBERED_INBOX);
  kv.setItem(dmRelaysKey(owner), JSON.stringify(merged));
}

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
export function usableInboxRelays(urls: string[]): string[] {
  const { relayMode, relays } = usePrefs.getState();
  const ok = relayMode === "dev" ? urls : urls.filter((u) => isSafeRelayUrl(u, relays));
  return [...new Set(ok.map(norm))].slice(0, MAX_INBOX_RELAYS);
}

/** 一覧が 1 つ届いてから、もっと新しい版を待つ時間（全部のリレーの返事はそろうまで長いので待たない） */
const LIST_GRACE_MS = 1200;

/**
 * DM を受け取るリレーの一覧（kind 10050）に書かれたリレー。見つからなければ null、調べられなければ InboxLookupError
 */
export function dmRelayList(pubkey: string): Promise<string[] | null> {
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

export async function inboxRelays(pubkey: string, fresh = false): Promise<InboxInfo> {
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
export async function myInboxRelays(owner: string, fresh: boolean): Promise<string[]> {
  const known = rememberedInbox(owner);
  if (!fresh && known.length > 0) return known;
  return inboxRelays(owner, fresh).then(
    (i) => i.urls,
    () => (known.length > 0 ? known : usePrefs.getState().relays.map(norm)),
  );
}


/** 相手の DM 用リレー。時間切れは 1 回だけやり直す（開いた直後で相手のリレーにまだつながっていないときなど） */
export const peerInbox = (peer: string, fresh: boolean) =>
  inboxRelays(peer, fresh).catch((e) => (e instanceof InboxLookupError ? inboxRelays(peer, true) : Promise.reject(e)));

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

/** わかった DM 用リレーを覚える（自分の一覧を調べた・出したとき） */
export function cacheInbox(pubkey: string, info: InboxInfo) {
  inboxCache.set(pubkey, { info, at: Date.now() });
}

/** 覚えた相手の DM 用リレーを、端末からもメモリからも消す（ログアウトの forgetDms から） */
export function forgetPeerInboxes() {
  kv.removeItem(PEER_INBOX_KEY);
  persistedInbox = null;
  inboxCache.clear();
}
