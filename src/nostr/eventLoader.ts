// 1 件ずつのイベントの取り寄せ（引用・リポストの中身・通知の対象・naddr のカードなど）を、100 ミリ秒ためて
// まとめて 1 つの問い合わせにする。前は 1 件ごとに ndk.fetchEvent を呼び、引用の多い一覧・通知のタブを開くと
// 数十の REQ をリレーに送っていた（Amethyst も、足りない投稿は 1 つの REQ にまとめて取る：FilterMissingEvents.kt）。
//
// NDK のまとめ（groupable）は使わない。まとめた REQ で取り寄せた返信先が返ってこず、返信できなかった（10-60 章）。
// ここでは id・座標ごとに待っている人を覚えておき、届いたイベントを署名を確かめてから、その人にだけ返す
import { NDKEvent, NDKRelaySet, NDKSubscriptionCacheUsage, nip19, normalizeRelayUrl, type NDKFilter, type NDKRelay, type NDKSubscription, type NostrEvent } from "@nostr-dev-kit/ndk";

import { onMemoryPressure } from "@/lib/memoryTrim";

import { ndk } from "./ndk";
import { relaySetNow } from "./relayHealth";
import { readRelaySet, relaysFor } from "./relayUse";
import { verified } from "./sigQueue";

/** ためる時間（この間に頼まれたものを 1 つの問い合わせにする） */
const BATCH_MS = 100;
/** 1 つの条件に入れる id の数 */
const CHUNK = 100;
/** 返事がそろわなくても、この時間で問い合わせを閉じる（つながらないリレーは EOSE を返さない） */
const TIMEOUT_MS = 12_000;
/** 見つけた投稿を覚えておく数（一覧の行が使い回されても、同じ引用を取り直さない） */
const KEEP_FOUND = 500;
/** 置き換え型（naddr）は新しい版が出るので、覚えておくのは少しのあいだだけ */
const COORD_TTL_MS = 2 * 60_000;
/** 他人が書いたリレーの手がかりは、これだけ使う */
const MAX_HINTS = 4;

type Target =
  | { type: "id"; id: string; author?: string; kind?: number; hints: string[] }
  | { type: "coord"; kind: number; pubkey: string; d: string; hints: string[] };

const HEX64 = /^[0-9a-f]{64}$/i;
const COORD = /^(\d{1,6}):([0-9a-f]{64}):([\s\S]{0,512})$/i;

/** 取り寄せる先を読む（読めないものは null。ndk.fetchEvent に任せる） */
function parseTarget(target: string): Target | null {
  if (HEX64.test(target)) return { type: "id", id: target.toLowerCase(), hints: [] };
  const coord = COORD.exec(target);
  if (coord) return { type: "coord", kind: Number(coord[1]), pubkey: coord[2].toLowerCase(), d: coord[3], hints: [] };
  if (!/^n(ote|event|addr)1[02-9ac-hj-np-z]+$/.test(target)) return null;
  try {
    const decoded = nip19.decode(target);
    const hints = (relays?: string[]) =>
      (relays ?? [])
        .filter((r) => typeof r === "string" && /^wss?:\/\//i.test(r))
        .slice(0, MAX_HINTS)
        .map((r) => {
          try {
            return normalizeRelayUrl(r);
          } catch {
            return r;
          }
        });
    if (decoded.type === "note") return { type: "id", id: decoded.data, hints: [] };
    if (decoded.type === "nevent")
      return { type: "id", id: decoded.data.id, author: decoded.data.author || undefined, kind: decoded.data.kind, hints: hints(decoded.data.relays) };
    if (decoded.type === "naddr")
      return { type: "coord", kind: decoded.data.kind, pubkey: decoded.data.pubkey, d: decoded.data.identifier ?? "", hints: hints(decoded.data.relays) };
  } catch {
    // 壊れた bech32
  }
  return null;
}

const coordKey = (kind: number, pubkey: string, d: string) => `${kind}:${pubkey}:${d}`;

type Request = { target: Target; key: string; resolve: (e: NDKEvent | null) => void; promise: Promise<NDKEvent | null> };

/** いま待っているもの（同じものを同時にいくつもの行が頼んでも、1 回だけ聞く） */
const inflight = new Map<string, Request>();
/** 次にまとめて聞くもの */
let queue: Request[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

/** 見つけた（署名を確かめた）もの：頼んだ文字列 → イベント（入れた順。古いものから忘れる） */
const found = new Map<string, { event: NDKEvent; at: number }>();

function keep(key: string, event: NDKEvent) {
  found.delete(key);
  found.set(key, { event, at: Date.now() });
  if (found.size > KEEP_FOUND) found.delete(found.keys().next().value as string);
}

/** 覚えているなら、取りに行かずにすぐ返す（未取得・期限切れは undefined） */
export function peekLoaded(target: string): NDKEvent | undefined {
  const hit = found.get(target);
  if (!hit) return undefined;
  if (hit.event.isReplaceable() && Date.now() - hit.at > COORD_TTL_MS) {
    found.delete(target);
    return undefined;
  }
  return hit.event;
}

/** メモリが足りないとき：覚えているものを減らす */
export function trimLoaded(to = 0) {
  while (found.size > to) found.delete(found.keys().next().value as string);
}
onMemoryPressure((level) => trimLoaded(level === "hard" ? 50 : 250));

/**
 * 1 件のイベントを取り寄せる（見つからなければ null）。
 * target は 64 桁の id、note1…・nevent1…・naddr1…（リレーの手がかりも使う）、または「kind:公開鍵:d」。
 * fresh：覚えているもの・いま待っているものを使わずに聞き直す（「もう一度」ボタン）
 */
export function loadEvent(target: string, fresh = false): Promise<NDKEvent | null> {
  if (!fresh) {
    const hit = peekLoaded(target);
    if (hit) return Promise.resolve(hit);
    const waiting = inflight.get(target);
    if (waiting) return waiting.promise;
  }
  const parsed = parseTarget(target);
  // 読めない形は、今までどおり NDK に任せる
  if (!parsed)
    return ndk
      .fetchEvent(target, { cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, groupable: false })
      .then(async (e) => (e && (await verified(e)) ? e : null))
      .catch(() => null);
  let resolve!: (e: NDKEvent | null) => void;
  const promise = new Promise<NDKEvent | null>((r) => (resolve = r));
  const req: Request = { target: parsed, key: target, resolve, promise };
  inflight.set(target, req);
  queue.push(req);
  timer ??= setTimeout(sendQueue, BATCH_MS);
  return promise;
}

function finish(req: Request, event: NDKEvent | null) {
  if (inflight.get(req.key) === req) inflight.delete(req.key);
  if (event) {
    keep(req.key, event);
    // nevent1… で頼んだものも、あとで id だけで頼まれたら使う
    if (req.target.type === "id" && req.key !== req.target.id) keep(req.target.id, event);
  }
  req.resolve(event);
}

function sendQueue() {
  timer = null;
  const batch = queue;
  queue = [];
  // リレーの手がかりごとに分ける（手がかりのないものは、ふだんのリレーとアウトボックスで探す）
  const groups = new Map<string, Request[]>();
  for (const req of batch) {
    const k = [...new Set(req.target.hints)].sort().join(" ");
    const list = groups.get(k);
    if (list) list.push(req);
    else groups.set(k, [req]);
  }
  for (const [hintKey, reqs] of groups) {
    const hints = hintKey ? hintKey.split(" ") : [];
    // 作者がわからない id は、作者で絞らない（NDK はふだんのリレーに聞く）。作者のわかるもの・座標は、作者のリレー（アウトボックス）に聞く。
    // 1 つの購読に混ぜると、作者のない条件まで作者のリレーにしか送られないので分ける
    const plain = reqs.filter((r) => r.target.type === "id" && !r.target.author);
    const scoped = reqs.filter((r) => !(r.target.type === "id" && !r.target.author));
    for (let i = 0; i < plain.length; i += CHUNK) query(plain.slice(i, i + CHUNK), hints);
    for (let i = 0; i < scoped.length; i += CHUNK) query(scoped.slice(i, i + CHUNK), hints);
  }
}

/**
 * 聞く先。手がかりのリレーがあればそこへ（切れていればつなぐ）。NDK の fetchEvent と同じく、手がかりのどれにもつながっていなければ、
 * つながっているリレーも足す。作者のわからない id（authorless）は、手がかりがなくても、つながっているリレー全部ではなく、
 * ふだん読むリレーに聞く（NDK に任せると「使うと決めたリレー」全部＝DM 用リレー・NIP-29 の部屋・検索・フィードのリレーにまで送っていた）
 */
function relaySetFor(hints: string[], authorless: boolean): NDKRelaySet | undefined {
  if (hints.length === 0) return authorless ? readRelaySet("general") : undefined;
  const set = relaySetNow(hints);
  const connected = ndk.pool.connectedRelays();
  if (!connected.some((r) => hints.includes(r.url))) {
    if (!authorless) for (const r of connected) set.addRelay(r);
    else {
      const general = new Set(relaysFor("general"));
      for (const r of connected) if (general.has(r.url)) set.addRelay(r);
    }
  }
  return set;
}

function filtersFor(reqs: Request[]): NDKFilter[] {
  const filters: NDKFilter[] = [];
  const ids: string[] = [];
  const authors = new Set<string>();
  const coords = new Map<string, { kind: number; pubkey: string; ds: Set<string> }>();
  for (const { target: t } of reqs) {
    if (t.type === "id") {
      ids.push(t.id);
      if (t.author) authors.add(t.author);
    } else {
      const k = `${t.kind}:${t.pubkey}`;
      const c = coords.get(k) ?? { kind: t.kind, pubkey: t.pubkey, ds: new Set<string>() };
      c.ds.add(t.d);
      coords.set(k, c);
    }
  }
  if (ids.length > 0) filters.push(authors.size > 0 ? { ids: [...new Set(ids)], authors: [...authors] } : { ids: [...new Set(ids)] });
  for (const c of coords.values()) filters.push({ kinds: [c.kind], authors: [c.pubkey], "#d": [...c.ds] });
  return filters;
}

/** 届いたイベントが、この頼みの答えか */
function answers(t: Target, e: NDKEvent): boolean {
  if (t.type === "id") return e.id === t.id && (!t.author || e.pubkey === t.author) && (t.kind === undefined || e.kind === t.kind);
  return e.kind === t.kind && e.pubkey === t.pubkey && (e.tagValue("d") ?? "") === t.d;
}

function query(reqs: Request[], hints: string[]) {
  const filters = filtersFor(reqs);
  const authorless = filters.every((f) => !f.authors);
  if (filters.length === 0) return;
  const byId = new Map<string, Request[]>();
  const byCoord = new Map<string, Request[]>();
  for (const r of reqs) {
    const t = r.target;
    const map = t.type === "id" ? byId : byCoord;
    const k = t.type === "id" ? t.id : coordKey(t.kind, t.pubkey, t.d);
    const list = map.get(k);
    if (list) list.push(r);
    else map.set(k, [r]);
  }
  /** 置き換え型は、確かめた中でいちばん新しいもの */
  const newest = new Map<string, NDKEvent>();
  /** 確かめている途中のもの（終わる前に「見つからない」にしない） */
  const checking = new Set<Promise<unknown>>();
  /** 署名の合わなかった id（別のリレーから届いた写しを確かめ直す） */
  const failedIds = new Set<string>();
  let done = false;

  const consider = (e: NDKEvent) => {
    if (done) return;
    const idReqs = e.id ? byId.get(e.id) : undefined;
    const coordReqs = byCoord.get(coordKey(e.kind ?? -1, e.pubkey, e.tagValue("d") ?? ""));
    if (!idReqs?.length && !coordReqs?.length) return;
    const p = verified(e).then((ok) => {
      checking.delete(p);
      if (!ok) {
        if (e.id) failedIds.add(e.id);
        return;
      }
      if (idReqs) {
        const left = idReqs.filter((r) => {
          if (!answers(r.target, e)) return true;
          finish(r, e);
          return false;
        });
        if (left.length > 0) byId.set(e.id, left);
        else byId.delete(e.id);
      }
      if (coordReqs) {
        const k = coordKey(e.kind ?? -1, e.pubkey, e.tagValue("d") ?? "");
        const prev = newest.get(k);
        if (!prev || (e.created_at ?? 0) > (prev.created_at ?? 0)) newest.set(k, e);
      }
      if (done) settle();
    });
    checking.add(p);
  };

  /** 終わったあと：置き換え型は、いちばん新しいものを返す。見つからなかったものは null */
  const settle = () => {
    if (checking.size > 0) return;
    for (const [k, list] of byCoord) {
      const e = newest.get(k) ?? null;
      for (const r of list) finish(r, e && answers(r.target, e) ? e : null);
      byCoord.delete(k);
    }
    for (const [id, list] of byId) {
      for (const r of list) finish(r, null);
      byId.delete(id);
    }
  };

  // 端末のキャッシュだけで全部見つかると、NDK は subscribe の中で（返す前に）EOSE を知らせることがある
  let sub: NDKSubscription | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    if (done) return;
    done = true;
    clearTimeout(stopTimer);
    sub?.stop();
    settle();
  };

  sub = ndk.subscribe(filters, {
    closeOnEose: true,
    groupable: false,
    cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
    relaySet: relaySetFor(hints, authorless),
    onEvent: (e: NDKEvent) => consider(e),
    // 先に届いた写しの署名が合わなかったときだけ、ほかのリレーの写しを確かめ直す（偽物 1 つで本物が見つからなくならないように）
    onEventDup: (raw: NDKEvent | NostrEvent, relay: NDKRelay | undefined) => {
      const id = raw.id;
      if (!id || !failedIds.has(id)) return;
      failedIds.delete(id);
      const copy = raw instanceof NDKEvent ? raw : new NDKEvent(ndk, raw);
      if (relay) copy.relay = relay;
      consider(copy);
    },
    onEose: end,
  });
  if (done) sub.stop();
  else stopTimer = setTimeout(end, TIMEOUT_MS);
}
