// リレーを常時購読し、登録された公開鍵宛て（p タグ）のイベントを通知にする
// id を差し替えた偽物を NDK が通さないよう、NDK より先に直しを読み込む
import "./eventId.js";
import NDK, { NDKRelaySet, NDKSubscriptionCacheUsage, normalizeRelayUrl } from "@nostr-dev-kit/ndk";

import { buildGroupMessage, buildMessage, buildReactionSummary, HEX64, notifyType, zapRequest } from "./format.js";
import { createZapVerifier } from "./lnurl.js";
import { reviveRelays } from "./reconnect.js";
import { copyFilter, fetchLatestVerified, matches, rawOf } from "./verify.js";

const KINDS = [1, 6, 7, 16, 9735];
// DM（NIP-17 のギフトラップ）は別の購読で聞く。ギフトラップの時刻は 2 日以内の過去にずらしてある（NIP-59。
// NDK は 約 28 時間、Amethyst は 2 日）ので、since を 2 日前（と時計のずれの 10 分）にしないとリレーにも NDK にも落とされる
const DM_KIND = 1059;
const DM_BACK_SEC = 2 * 86400 + 600;
// 購読を始めたときにリレーがためていた分（EOSE より前）は知らせないので、たくさんは受け取らない
const DM_BACKLOG_LIMIT = 20;
// グループチャット（Marmot）のメッセージ（kind 445。使い捨ての鍵で署名した暗号文。h タグがグループの番号）
const GROUP_KIND = 445;
/** 同じグループの知らせは、この間に 1 回まで（中身を読めないので、続けて届いたものを 1 つにまとめる） */
export const GROUP_GAP_MS = 3 * 60 * 1000;
/** NDK に渡す「署名をすべて確かめる」設定（inbox.js でも使う） */
export const VERIFY_ALL = { initialValidationRatio: 1, lowestValidationRatio: 1, validationRatioFn: () => 1 };
const NAME_TTL = 6 * 3600 * 1000;
const NAME_MAX = 2000;
const NOTE_MAX = 1000;
const FOLLOWS_TTL = 3600 * 1000;
const FOLLOWS_RETRY = 10 * 60 * 1000;
// リレーにつなぎ直したら、2 秒まとめてから購読し直す。5 分ごとの見回りでも切れたリレーをつなぎ、購読し直す
const RESUB_DEBOUNCE_MS = 2000;
const WATCHDOG_MS = 5 * 60 * 1000;
const RESUB_BACK_SEC = 60;
// 今より 10 分以上先の時刻のイベントは通知しない（先の時刻に作った本物は since をいつまでも越えるので、
// 送ったイベントの覚え書き（5,000 件）があふれたあとに流し直されると、また通知になってしまう）。
// DM のギフトラップ（kind 1059）は時刻を過去にだけずらす（NIP-59）ので、これで落ちることはない
const FUTURE_SEC = 600;
// 届いたイベントは順番待ちに入れ、同時に 2 件まで処理する
const QUEUE_MAX = 500;
const CONCURRENCY = 2;
// 送り主ごと 1 分に 3 件・1 時間に 20 件、受け取る人ごとに 1 時間に 60 件（DM は 20 件）まで。
// 受け取る人ごとに分けるのは、ある人へのいたずら（使い捨ての鍵で大量に送る）で、ほかの人の通知まで止めないため
export const LIMIT = { minute: 3, hour: 20, global: 60, dm: 20 };
/** 引用する投稿の本文は、通知に出す分だけ覚える */
const NOTE_KEEP = 200;
const REACTION_WINDOW_MS = 5 * 60 * 1000;
const NAME_LEN = 24;
/** まとめ中の いいね の数の上限（でたらめな投稿 id への いいね で、タイマーと覚え書きをふくらませない） */
const GROUPS_MAX = 2000;
/** DM が上限を超えたあと、まとめて 1 件の知らせにするまでの間 */
export const DM_DIGEST_MS = 10 * 60 * 1000;

const short = (pubkey) => `${pubkey.slice(0, 8)}…`;

/** プロフィールの名前。文字列だけ受け付け、制御文字を消して 24 文字まで。使えなければ undefined */
export function cleanName(value) {
  if (typeof value !== "string") return undefined;
  const s = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  if (!s) return undefined;
  return [...s].slice(0, NAME_LEN).join("");
}

export class Watcher {
  /**
   * fixed は端末の登録なしで、.env に書いた公開鍵を見張って届ける先（ntfy）
   * @param {{
   *   store: import("./store.js").Store,
   *   send: (tokens: string[], message: object) => Promise<void>,
   *   defaultRelays: string[],
   *   fixed?: Fixed[],
   *   log?: (...a: unknown[]) => void,
   *   now?: () => number,
   *   followsOnly?: boolean,
   *   reactionWindowMs?: number,
   *   zapProvider?: (owner: string) => Promise<string | null>,
   *   fetchImpl?: typeof fetch,
   *   fetchLatest?: (ndk: unknown, filter: object) => Promise<object | null>,
   * }} opts
   */
  constructor({ store, send, defaultRelays, fixed = [], log = console.log, now = Date.now, followsOnly = false, reactionWindowMs = REACTION_WINDOW_MS, zapProvider, fetchImpl, fetchLatest = fetchLatestVerified }) {
    this.store = store;
    this.send = send;
    this.fixed = fixed;
    this.defaultRelays = defaultRelays;
    this.log = log;
    this.now = now;
    this.followsOnly = followsOnly;
    this.reactionWindowMs = reactionWindowMs;
    this.ndk = null;
    /** 名前・引用・フォロー一覧の読み込み（署名を自分で確かめた、いちばん新しいもの。verify.js） */
    this.fetchLatest = fetchLatest;
    /** @type {Map<string, import("@nostr-dev-kit/ndk").NDKSubscription[]>} リレーごとの購読（反応などと DM） */
    this.subs = new Map();
    /** @type {Map<string, Set<string>>} リレーごとに見張る公開鍵 */
    this.relayPubkeys = new Map();
    /** @type {Map<string, Set<string>>} リレーごとに見張るグループ（h タグ） */
    this.relayGroups = new Map();
    /** @type {Map<string, Set<string>>} グループ（h タグ）ごとに知らせる公開鍵 */
    this.groupOwners = new Map();
    /** @type {Map<string, number>} 公開鍵とグループごとの、最後に知らせた時刻 */
    this.groupNotified = new Map();
    /** つなぎ直して、購読を作り直すのを待っているリレー */
    this.reconnected = new Set();
    /** 届いた写しの確かめ（購読を作り直しても使い続ける） */
    this.pass = null;
    this.pubkeys = [];
    this.subscribedAt = 0;
    this.lastSeen = 0;
    this.names = new Map();
    this.notes = new Map();
    this.follows = new Map();
    /** @type {Map<string, number[]>} 送り主ごとの送った時刻 */
    this.rate = new Map();
    /** @type {Map<string, number[]>} 受け取る人ごと（DM は "dm:" を付けた別の枠）の送った時刻 */
    this.ownerHits = new Map();
    /** @type {Map<string, { owner: string, target: string, actors: Set<string>, timer: NodeJS.Timeout }>} まとめ中の いいね */
    this.groups = new Map();
    /** @type {Map<string, { count: number, timer: NodeJS.Timeout }>} 上限を超えて見送った DM（受け取る人ごと。あとで 1 件にまとめて知らせる） */
    this.dmDigest = new Map();
    this.queue = [];
    this.running = 0;
    this.dropped = 0;
    this.resubTimer = null;
    this.watchdog = null;
    this.onRelayConnect = null;
    this.startedAt = Math.floor(now() / 1000);
    const verifier = createZapVerifier({ fetchImpl, now, log, fetchLatest });
    this.zapProvider =
      zapProvider ??
      ((owner) => {
        const opts = this.lookupOpts(owner);
        return opts ? verifier.providerPubkey(this.ndk, owner, opts) : Promise.resolve(null);
      });
  }

  /**
   * owner あての通知のために、名前・引用・フォロー一覧・Zap の出どころを読むリレー：サーバーの決めたリレー（DEFAULT_RELAYS）と、
   * owner 自身が足したリレー（登録・.env の自分のリレー）だけ。ほかの人が足したリレーには聞かない（足した人のリレーに、
   * ほかの登録者や送り主の公開鍵を知らせない・EOSE を返さずに読み込みを止めさせない）。読めるリレーがなければ null（読まない）
   * @param {string} [owner]
   * @returns {{ relaySet?: NDKRelaySet } | null}
   */
  lookupOpts(owner) {
    const relays = this.ndk?.pool?.relays;
    // テストの NDK のまね（リレーの一覧がない）は、そのまま渡す
    if (!(relays instanceof Map)) return {};
    const keys = new Set();
    for (const url of this.defaultRelays) {
      try {
        keys.add(normalizeRelayUrl(url));
      } catch {
        // 読めない URL は使わない
      }
    }
    if (owner) for (const [url, pubkeys] of this.relayPubkeys) if (pubkeys.has(owner)) keys.add(url);
    const picked = new Set();
    for (const key of keys) {
      const relay = relays.get(key);
      if (relay) picked.add(relay);
    }
    return picked.size > 0 ? { relaySet: new NDKRelaySet(picked, this.ndk) } : null;
  }

  /** lookupOpts(owner) のリレーだけで、確かめた いちばん新しいもの を読む（読めるリレーがなければ null） */
  async lookup(filter, owner) {
    const opts = this.lookupOpts(owner);
    return opts ? this.fetchLatest(this.ndk, filter, opts) : null;
  }

  /** 登録が変わったら、リレーを足し引きして購読し直す（NDK は 1 つを使い続ける） */
  async refresh() {
    const watch = this.watchList();
    this.pubkeys = [...watch.keys()];
    // リレーごとに、そのリレーで見張る公開鍵：サーバーの決めたリレー（DEFAULT_RELAYS）には全員、
    // 登録で足されたリレーには、そのリレーを登録した人だけ（足した人のリレーに、ほかの登録者の公開鍵を知らせない）
    const relayPubkeys = new Map();
    const add = (url, pubkeys) => {
      let key;
      try {
        key = normalizeRelayUrl(url);
      } catch {
        // 読めない URL は見張らない
        return;
      }
      const set = relayPubkeys.get(key) ?? new Set();
      for (const pk of pubkeys) set.add(pk);
      relayPubkeys.set(key, set);
    };
    for (const url of this.defaultRelays) add(url, this.pubkeys);
    for (const [pubkey, relays] of watch) for (const url of relays) add(url, [pubkey]);
    this.relayPubkeys = relayPubkeys;
    // グループチャット（Marmot）：グループのリレーで、そのグループの番号だけを聞く
    const relayGroups = new Map();
    const groupOwners = new Map();
    for (const [h, { owners, relays }] of this.groupList()) {
      groupOwners.set(h, owners);
      for (const url of relays) {
        let key;
        try {
          key = normalizeRelayUrl(url);
        } catch {
          continue;
        }
        const set = relayGroups.get(key) ?? new Set();
        set.add(h);
        relayGroups.set(key, set);
      }
    }
    this.relayGroups = relayGroups;
    this.groupOwners = groupOwners;
    const wanted = new Set([...relayPubkeys.keys(), ...relayGroups.keys()]);

    if (!this.ndk) {
      // 署名はすべて確かめる。NDK は既定だと 10 件確かめたあと 1 割しか確かめず、あとから足したリレーでは
      // 割合の計算が NaN になって 1 件も確かめなくなる（3.0.3）ので、割合を決める関数ごと 1 に固定する
      this.ndk = new NDK({ explicitRelayUrls: [...wanted], enableOutboxModel: false, ...VERIFY_ALL });
      this.onRelayConnect = (relay) => this.relayConnected(relay);
      this.ndk.pool.on("relay:connect", this.onRelayConnect);
      await this.ndk.connect(3000).catch(() => {});
      this.watchdog = setInterval(() => this.check(), WATCHDOG_MS);
      this.watchdog.unref?.();
    } else {
      for (const url of wanted) if (!this.ndk.pool.relays.has(url)) this.ndk.addExplicitRelay(url);
      for (const url of [...this.ndk.pool.relays.keys()]) {
        if (wanted.has(url)) continue;
        this.ndk.pool.removeRelay(url);
        this.ndk.explicitRelayUrls = (this.ndk.explicitRelayUrls ?? []).filter((u) => u !== url);
      }
    }
    this.subscribe();
    this.log(`[watch] ${this.pubkeys.length} 人 / ${wanted.size} リレーを見張っています`);
  }

  /**
   * 購読を作り直す（only を渡したときは、そのリレーの分だけ）。リレーごとに、そのリレーで見張る公開鍵だけを聞く
   * （反応・返信などの購読と、DM の購読の 2 つ）。
   * 反応などは、2 回目からは最後に見たイベントの 60 秒前から（同じものは markSeen で 1 回だけ）
   * @param {Set<string> | null} only つなぎ直したリレー（normalizeRelayUrl したもの）
   */
  subscribe(only = null) {
    if (!only) {
      for (const list of this.subs.values()) for (const sub of list) sub.stop();
      this.subs.clear();
    }
    if (!this.ndk || (this.pubkeys.length === 0 && this.relayGroups.size === 0)) return;
    // 起動前のイベントは通知しない（再起動のたびに過去の通知が届かないように）
    const since = Math.max(this.startedAt, this.lastSeen - RESUB_BACK_SEC);
    const nowSec = Math.floor(this.now() / 1000);
    // 署名は NDK に確かめさせず、届いた写しを 1 つずつ確かめる（verify.js）。偽の写しが先に届いても、
    // あとから届いた本物（NDK は onEventDup にしか渡さない）を通知にする。
    // 確かめた id は購読を作り直しても覚えておく（つなぎ直しのたびに同じイベントを確かめ直さない）
    this.pass ??= copyFilter({ futureSec: FUTURE_SEC, now: this.now });
    for (const url of new Set([...this.relayPubkeys.keys(), ...this.relayGroups.keys()])) {
      if (only && !only.has(url)) continue;
      for (const sub of this.subs.get(url) ?? []) sub.stop();
      this.subs.delete(url);
      const relay = this.ndk.pool.relays.get(url);
      const pubkeys = this.relayPubkeys.get(url) ?? new Set();
      const hs = this.relayGroups.get(url) ?? new Set();
      if (!relay || (pubkeys.size === 0 && hs.size === 0)) continue;
      const opts = {
        closeOnEose: false,
        groupable: false,
        relaySet: new NDKRelaySet(new Set([relay]), this.ndk),
        exclusiveRelay: true,
        skipVerification: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
      };
      const filter = { kinds: KINDS, "#p": [...pubkeys], since };
      // 頼んだ条件（宛先・since）に合うものだけ（NDK も確かめているが、それに頼らない。verify.js）
      const take = (event) => {
        const raw = rawOf(event);
        if (!matches(filter, raw)) return;
        const ok = this.pass(raw);
        if (ok) this.enqueue(ok);
      };
      // DM：時刻をずらしてあるので since は 2 日前から。その代わり、購読を始めたときにリレーがためていた分（EOSE より前）は
      // 知らせず、EOSE のあとに届いたもの（いま届いた DM）だけを知らせる。起動・つなぎ直し・見回りで購読を作り直すたびに、
      // また EOSE までは「ためていた分」として扱う（前に知らせた DM がもう一度届いても、markSeen で 1 回だけ）。
      // 自分が送った DM の控え（自分宛てのギフトラップ）は暗号文なので、届いた DM と見分けられない。
      // 自分で送ったときにも「新しいDMが届きました」が出ることがある
      const dmFilter = { kinds: [DM_KIND], "#p": [...pubkeys], since: nowSec - DM_BACK_SEC, limit: DM_BACKLOG_LIMIT };
      let live = false;
      const takeDm = (event) => {
        if (!live) return;
        const raw = rawOf(event);
        if (!matches(dmFilter, raw)) return;
        const ok = this.pass(raw);
        if (ok) this.enqueue(ok);
      };
      const list = [];
      if (pubkeys.size > 0) {
        list.push(
          this.ndk.subscribe(filter, { ...opts, onEvent: take, onEventDup: take }),
          this.ndk.subscribe(dmFilter, {
            ...opts,
            onEvent: takeDm,
            onEventDup: takeDm,
            onEose: () => {
              live = true;
            },
          }),
        );
      }
      if (hs.size > 0) {
        // グループのメッセージ：DM と同じく、購読を始めたときにためていた分は知らせず、EOSE のあとに届いたものだけ
        const groupFilter = { kinds: [GROUP_KIND], "#h": [...hs], since: nowSec - RESUB_BACK_SEC, limit: DM_BACKLOG_LIMIT };
        let groupLive = false;
        const takeGroup = (event) => {
          if (!groupLive) return;
          const raw = rawOf(event);
          if (!matches(groupFilter, raw)) return;
          const ok = this.pass(raw);
          if (ok) this.enqueue(ok);
        };
        list.push(
          this.ndk.subscribe(groupFilter, {
            ...opts,
            onEvent: takeGroup,
            onEventDup: takeGroup,
            onEose: () => {
              groupLive = true;
            },
          }),
        );
      }
      this.subs.set(url, list);
    }
    if (!only) this.subscribedAt = this.now();
  }

  /** リレーがつなぎ直したとき。NDK は購読を送り直さないので、そのリレーの購読を作り直す（2 秒まとめてから） */
  relayConnected(relay) {
    if (this.subs.size === 0 || this.now() - this.subscribedAt < RESUB_DEBOUNCE_MS) return;
    let url;
    try {
      url = normalizeRelayUrl(relay.url);
    } catch {
      return;
    }
    this.reconnected.add(url);
    clearTimeout(this.resubTimer);
    this.resubTimer = setTimeout(() => {
      const urls = new Set(this.reconnected);
      this.reconnected.clear();
      this.log(`[watch] ${[...urls].join(", ")} につなぎ直したので購読し直します`);
      this.subscribe(urls);
    }, RESUB_DEBOUNCE_MS);
    this.resubTimer.unref?.();
  }

  /** 5 分ごとの見回り：切れたままのリレーをつなぎ、購読を作り直す */
  check() {
    if (!this.ndk) return;
    const revived = reviveRelays(this.ndk);
    if (revived > 0) this.log(`[watch] 切れていた ${revived} 個のリレーにつなぎ直します`);
    if (this.subs.size > 0) this.subscribe();
  }

  /** @param {string} [owner] だれあての通知のために読むか（読むリレーを決める） */
  async name(pubkey, owner) {
    const hit = this.names.get(pubkey);
    if (hit && hit.at > this.now() - NAME_TTL) {
      this.names.delete(pubkey);
      this.names.set(pubkey, hit);
      return hit.name;
    }
    let name = short(pubkey);
    try {
      const ev = await this.lookup({ kinds: [0], authors: [pubkey] }, owner);
      const p = JSON.parse(ev?.pubkey === pubkey && typeof ev.content === "string" ? ev.content : "{}");
      name = cleanName(p?.display_name) ?? cleanName(p?.displayName) ?? cleanName(p?.name) ?? name;
    } catch {
      // 名前が取れなくても通知は送る
    }
    this.names.set(pubkey, { name, at: this.now() });
    while (this.names.size > NAME_MAX) this.names.delete(this.names.keys().next().value);
    return name;
  }

  /** @param {string} [owner] だれあての通知のために読むか（読むリレーを決める） */
  async note(id, owner) {
    if (!HEX64.test(id)) return undefined;
    if (this.notes.has(id)) return this.notes.get(id);
    const ev = await this.lookup({ ids: [id] }, owner).catch(() => null);
    const text = ev?.id === id && typeof ev.content === "string" ? ev.content.slice(0, NOTE_KEEP) : undefined;
    this.notes.set(id, text);
    if (this.notes.size > NOTE_MAX) this.notes.delete(this.notes.keys().next().value);
    return text;
  }

  /** フォロー一覧（kind 3）。1 時間おぼえ、取れなければ前のもの（なければ null） */
  async followsOf(owner) {
    const hit = this.follows.get(owner);
    if (hit && hit.at > this.now() - (hit.set ? FOLLOWS_TTL : FOLLOWS_RETRY)) return hit.set;
    let set = hit?.set ?? null;
    try {
      const ev = await this.lookup({ kinds: [3], authors: [owner] }, owner);
      if (ev?.pubkey === owner) set = new Set(ev.tags.filter((t) => t[0] === "p" && HEX64.test(t[1] ?? "")).map((t) => t[1]));
    } catch {
      // 前のものを使う
    }
    this.follows.set(owner, { set, at: this.now() });
    return set;
  }

  /** 見張るグループチャット（アプリから登録された端末＋ .env の固定の宛先の groups） */
  groupList() {
    const map = this.store.groupWatch();
    for (const f of this.fixed) {
      for (const g of f.groups ?? []) {
        const item = map.get(g.h) ?? { owners: new Set(), relays: new Set() };
        item.owners.add(f.pubkey);
        g.relays.forEach((r) => item.relays.add(r));
        map.set(g.h, item);
      }
    }
    return map;
  }

  /** グループのメッセージが届いた：そのグループの人に「新しいメッセージ」を知らせる（3 分に 1 回まで） */
  async handleGroup(event) {
    const h = event.tags.find((t) => t[0] === "h")?.[1];
    if (typeof h !== "string" || !HEX64.test(h)) return;
    for (const owner of this.groupOwners.get(h) ?? []) {
      if (!this.store.markSeen(`${owner}:${event.id}`)) continue;
      const key = `${owner}:${h}`;
      const last = this.groupNotified.get(key) ?? 0;
      if (this.now() - last < GROUP_GAP_MS) continue;
      this.groupNotified.set(key, this.now());
      if (this.groupNotified.size > 5000) this.groupNotified.delete(this.groupNotified.keys().next().value);
      const message = buildGroupMessage();
      const hasTarget = this.store.tokensFor(owner, message.type).length > 0 || this.fixed.some((f) => f.pubkey === owner && f.types.includes(message.type));
      if (!hasTarget) continue;
      if (!this.allow(owner, null, "dm")) continue;
      await this.sendTo(owner, message);
    }
  }

  /** 見張る公開鍵とリレー（アプリから登録された端末＋ .env の固定の宛先） */
  watchList() {
    const watch = this.store.watchList();
    for (const f of this.fixed) {
      const relays = watch.get(f.pubkey) ?? new Set();
      f.relays.forEach((r) => relays.add(r));
      watch.set(f.pubkey, relays);
    }
    return watch;
  }

  /** リレーから届いたイベントを順番待ちに入れる（あふれたら捨てる） */
  enqueue(event) {
    if (this.queue.length >= QUEUE_MAX) {
      this.dropped += 1;
      if (this.dropped % 100 === 1) this.log(`[watch] 順番待ちがいっぱいなので捨てました（${this.dropped} 件目）`);
      return;
    }
    this.queue.push(event);
    this.pump();
  }

  pump() {
    while (this.running < CONCURRENCY && this.queue.length > 0) {
      const event = this.queue.shift();
      this.running += 1;
      this.handle(event)
        .catch((e) => this.log("[watch] error", e))
        .finally(() => {
          this.running -= 1;
          this.pump();
        });
    }
  }

  /** 1 件のイベントを、宛先の公開鍵ごとに通知する */
  async handle(event) {
    if (!event || typeof event !== "object" || !Array.isArray(event.tags) || typeof event.pubkey !== "string") return;
    if (event.kind === GROUP_KIND) return this.handleGroup(event);
    const nowSec = Math.floor(this.now() / 1000);
    if (Number.isFinite(event.created_at)) this.lastSeen = Math.max(this.lastSeen, Math.min(event.created_at, nowSec));
    const owners = new Set(event.tags.filter((t) => t[0] === "p").map((t) => t[1]));
    const watching = new Set(this.pubkeys.length > 0 ? this.pubkeys : this.watchList().keys());
    for (const owner of owners) {
      if (!watching.has(owner)) continue;
      // 同じイベントは 1 回だけ（複数のリレーから届いても）
      if (!this.store.markSeen(`${owner}:${event.id}`)) continue;
      const built = await this.messageFor(event, owner);
      if (!built) continue;
      await this.deliver(owner, built.message, built.actor);
    }
  }

  /** 通知の文言と、送り主（しぼる単位）。通知しないなら null */
  async messageFor(event, owner) {
    const type = notifyType(event, owner);
    if (!type) return null;

    let actor = event.pubkey;
    let zapVerified = true;
    if (type === "zap") {
      const req = zapRequest(event);
      const provider = await this.zapProvider(owner);
      if (provider && event.pubkey !== provider) {
        this.log(`[zap] 出どころの違うレシートを捨てました（${short(event.pubkey)}）`);
        return null;
      }
      zapVerified = Boolean(provider && req);
      actor = zapVerified ? req.pubkey : null;
    }
    // DM の差出人は暗号化されていてわからない（ギフトラップの鍵は使い捨て）
    if (type === "dm") actor = null;

    // 名前・引用を読みに行く前に、送り主の上限を見る（使い捨ての鍵で、読み込みの順番待ちを埋めさせない）
    if (actor && !this.actorAllowed(actor)) return null;

    if (this.followsOnly && type !== "dm") {
      const follows = await this.followsOf(owner);
      if (!actor || !follows?.has(actor)) {
        this.log(`[watch] フォローしていない人からの ${type} は通知しません`);
        return null;
      }
    }

    const eTags = event.tags.filter((t) => t[0] === "e").map((t) => t[1]);
    const target = type === "zap" ? eTags[0] : eTags.at(-1);
    const targetId = typeof target === "string" && HEX64.test(target) ? target : undefined;

    // 同じ投稿への いいね は、最初の 1 件だけすぐ送り、5 分のあいだのぶんは 1 件にまとめる
    if (type === "reaction" && targetId) {
      const key = `${owner}:${targetId}`;
      const group = this.groups.get(key);
      if (group) {
        if (group.actors.size < 100) group.actors.add(actor);
        return null;
      }
      if (this.groups.size >= GROUPS_MAX) return null;
      const timer = setTimeout(() => this.summarize(key).catch((e) => this.log("[watch] error", e)), this.reactionWindowMs);
      timer.unref?.();
      this.groups.set(key, { owner, target: targetId, actors: new Set(), timer });
    }

    // 名前と引用は先に取っておき、文言づくりは同期関数に任せる（DM は名前を引かない）
    const names = new Map();
    const notes = new Map();
    if (actor) names.set(actor, await this.name(actor, owner));
    if (targetId && event.kind !== 1) notes.set(targetId, await this.note(targetId, owner));
    const message = buildMessage(event, owner, { name: (pk) => names.get(pk) ?? short(pk), note: (id) => notes.get(id) }, { zapVerified });
    return message ? { message, actor: actor ?? event.pubkey } : null;
  }

  /** まとめていた いいね を 1 件の通知にする */
  async summarize(key) {
    const group = this.groups.get(key);
    this.groups.delete(key);
    if (!group || group.actors.size === 0) return;
    const [first] = group.actors;
    const message = buildReactionSummary(await this.name(first, group.owner), group.actors.size, group.target, { note: () => this.notes.get(group.target) });
    await this.deliver(group.owner, message, null);
  }

  /** 送り主の上限におさまっているか（記録はしない。読み込みの前に見る） */
  actorAllowed(actor) {
    const t = this.now();
    const hits = (this.rate.get(actor) ?? []).filter((h) => h > t - 3600 * 1000);
    return hits.length < LIMIT.hour && hits.filter((h) => h > t - 60 * 1000).length < LIMIT.minute;
  }

  /**
   * DM が受け取る人の上限を超えたとき：捨てずに数えておき、DM_DIGEST_MS ごとに「N 件届きました」を 1 件だけ送る
   * （使い捨ての鍵から 20 通送るだけで、その 1 時間の本物の DM の知らせを全部止められないように）
   */
  deferDm(owner) {
    const hit = this.dmDigest.get(owner);
    if (hit) {
      hit.count += 1;
      return;
    }
    const timer = setTimeout(() => {
      const d = this.dmDigest.get(owner);
      this.dmDigest.delete(owner);
      if (!d) return;
      const message = { type: "dm", title: `新しいDMが ${d.count} 件届きました`, body: "本文はアプリを開くと表示されます", url: "/dm" };
      this.sendTo(owner, message).catch((e) => this.log("[watch] error", e));
    }, DM_DIGEST_MS);
    timer.unref?.();
    this.dmDigest.set(owner, { count: 1, timer });
  }

  /** 送り主ごと・受け取る人ごとの上限におさまっていれば true（送った時刻を記録する） */
  allow(owner, actor, type) {
    const t = this.now();
    const prune = (arr, ms) => {
      while (arr.length > 0 && arr[0] <= t - ms) arr.shift();
    };
    const bucketKey = type === "dm" ? `dm:${owner}` : owner;
    const bucket = this.ownerHits.get(bucketKey) ?? [];
    prune(bucket, 3600 * 1000);
    if (bucket.length >= (type === "dm" ? LIMIT.dm : LIMIT.global)) return false;
    let hits = null;
    if (actor) {
      hits = this.rate.get(actor) ?? [];
      prune(hits, 3600 * 1000);
      if (hits.length >= LIMIT.hour || hits.filter((h) => h > t - 60 * 1000).length >= LIMIT.minute) return false;
      hits.push(t);
      this.rate.set(actor, hits);
      if (this.rate.size > 5000) for (const [k, v] of this.rate) if (v.at(-1) <= t - 3600 * 1000) this.rate.delete(k);
    }
    bucket.push(t);
    this.ownerHits.set(bucketKey, bucket);
    if (this.ownerHits.size > 5000) for (const [k, v] of this.ownerHits) if (v.at(-1) <= t - 3600 * 1000) this.ownerHits.delete(k);
    return true;
  }

  /** @param {string | null} actor 送り主（null なら全体の上限だけ） */
  async deliver(owner, message, actor) {
    const hasTarget = this.store.tokensFor(owner, message.type).length > 0 || this.fixed.some((f) => f.pubkey === owner && f.types.includes(message.type));
    if (!hasTarget) return;
    if (!this.allow(owner, actor, message.type)) {
      this.log(`[watch] ${message.type} が多すぎるので見送りました（${actor ? short(actor) : "全体"}）`);
      if (message.type === "dm") this.deferDm(owner);
      return;
    }
    await this.sendTo(owner, message);
  }

  /** 上限を見ずに届ける（deliver が上限を見たあと・まとめた DM の知らせ） */
  async sendTo(owner, message) {
    const tokens = this.store.tokensFor(owner, message.type);
    const fixed = this.fixed.filter((f) => f.pubkey === owner && f.types.includes(message.type));
    if (tokens.length > 0) {
      await this.send(tokens, message);
      this.log(`[push] ${message.type} → ${tokens.length} 台`);
    }
    for (const f of fixed) {
      await f.deliver(message);
      this.log(`[${f.name}] ${message.type}`);
    }
  }

  stop() {
    clearTimeout(this.resubTimer);
    clearInterval(this.watchdog);
    for (const g of this.groups.values()) clearTimeout(g.timer);
    this.groups.clear();
    for (const d of this.dmDigest.values()) clearTimeout(d.timer);
    this.dmDigest.clear();
    for (const list of this.subs.values()) for (const sub of list) sub.stop();
    this.subs.clear();
    if (this.ndk && this.onRelayConnect) this.ndk.pool.off("relay:connect", this.onRelayConnect);
    this.ndk?.pool?.relays?.forEach((r) => r.disconnect());
  }
}

/**
 * @typedef {object} Fixed
 * @property {string} name     ログに出す名前（ntfy）
 * @property {string} pubkey   見張る公開鍵（hex）
 * @property {string[]} relays 見張るリレー
 * @property {{ h: string, relays: string[] }[]} [groups] 見張るグループチャット（Marmot。h タグとリレー）
 * @property {string[]} types  届ける通知の種類
 * @property {(message: object) => Promise<void>} deliver
 */
