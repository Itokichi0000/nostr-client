// ミュート一覧（NIP-51 kind 10000）を読み、ほかの端末・クライアントとそろえる。ミュートの判断そのものは mute.ts。
//
// 読む（いつも）：公開の項目（タグ）と、非公開の項目（content を自分あてに暗号化したもの。privateTags.ts）の
//   p（人）・word（言葉）・t（ハッシュタグ）・e（会話）。そろえるがオフでも、一覧に入っているものはミュートとして使う。
//   非公開の項目は版ごとに 1 回だけ開く（リモート署名・ブラウザ拡張では確認が出るので）。
// 書く（そろえるをオンにしたアカウントだけ）：この端末のミュート（prefs の言葉・通知を切った会話・「ずっと」の人）を
//   足したり外したりしたら、一覧にも足す・外す。非公開で書くか公開で書くかを選べる（初期は非公開）。期間つきのミュートは端末の中だけ。
//   ほかの端末で一覧から外したものは、前に見た一覧と比べて、この端末のミュートからも外す。
//   書くときは、リレーから取り直した本物のいちばん新しい一覧（fetchLatestOwn）を土台にし、知らない項目・タグは消さない。
//   書けなかった変更は端末に残して、次に開いたとき・署名者ができたときに書き直す
import { NDKEvent, NDKKind } from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { usePrefs } from "@/lib/prefs";

import { fetchLatestOwn } from "./actions";
import { ndk } from "./ndk";
import { knownPrivateTags, onPrivateTagsSigner, openPrivateTags, PrivateTagsLockedError, rememberPrivateTags, sealPrivateTags, signerPubkey, type Tags } from "./privateTags";
import { verified } from "./sigQueue";
import { signAndPublishReplaceable } from "./signers";
import { t } from "@/i18n";

export type MuteItemType = "p" | "word" | "t" | "e";
export type MuteItem = [MuteItemType, string];
type Op = "add" | "remove";

const HEX64 = /^[0-9a-f]{64}$/;
const LIMIT: Record<MuteItemType, number> = { p: 5000, word: 500, t: 500, e: 1000 };

/** 項目の名前（比べるときの形）。言葉とタグは大文字・小文字を区別しない */
const keyOf = (type: MuteItemType, value: string) => `${type}:${type === "word" || type === "t" ? value.toLowerCase() : value}`;
const itemOfKey = (key: string): MuteItem => [key.slice(0, key.indexOf(":")) as MuteItemType, key.slice(key.indexOf(":") + 1)];

/** タグの並びから、ミュートの項目を読む（形の違うもの・長すぎるものは捨てる） */
function readItem(t: string[]): MuteItem | null {
  const v = typeof t[1] === "string" ? t[1].trim() : "";
  if (!v) return null;
  if ((t[0] === "p" || t[0] === "e") && HEX64.test(v)) return [t[0], v];
  if (t[0] === "word" && v.length <= 100) return ["word", v];
  if (t[0] === "t") {
    const tag = v.replace(/^#/, "").toLowerCase();
    return tag && tag.length <= 100 ? ["t", tag] : null;
  }
  return null;
}

type Parsed = { pubkeys: string[]; words: string[]; hashtags: string[]; threads: string[]; keys: Set<string>; privateKeys: Set<string> };

function parse(pub: Tags, priv: Tags): Parsed {
  const out: Record<MuteItemType, string[]> = { p: [], word: [], t: [], e: [] };
  const keys = new Set<string>();
  const privateKeys = new Set<string>();
  const take = (tags: Tags, isPrivate: boolean) => {
    for (const t of tags) {
      const item = readItem(t);
      if (!item) continue;
      const k = keyOf(...item);
      if (isPrivate) privateKeys.add(k);
      if (keys.has(k) || out[item[0]].length >= LIMIT[item[0]]) continue;
      keys.add(k);
      out[item[0]].push(item[0] === "word" ? item[1].toLowerCase() : item[1]);
    }
  };
  take(pub, false);
  take(priv, true);
  return { pubkeys: out.p, words: out.word, hashtags: out.t, threads: out.e, keys, privateKeys };
}

export type MuteListState = {
  owner: string | null;
  /** いま使っている一覧（署名を確かめた、自分のいちばん新しいもの） */
  event: NDKEvent | null;
  pubkeys: string[];
  pubkeySet: Set<string>;
  /** 小文字 */
  words: string[];
  /** 小文字・# なし */
  hashtags: string[];
  threads: string[];
  /** 一覧のすべての項目（keyOf の形） */
  keys: Set<string>;
  /** 非公開で入っている項目（keyOf の形） */
  privateKeys: Set<string>;
  /** 非公開の項目をまだ開けていない（署名者がない・断られた） */
  locked: boolean;
  /** 開けなかったわけ */
  error: string | null;
};

const EMPTY: Omit<MuteListState, "owner"> = {
  event: null,
  pubkeys: [],
  pubkeySet: new Set(),
  words: [],
  hashtags: [],
  threads: [],
  keys: new Set(),
  privateKeys: new Set(),
  locked: false,
  error: null,
};

/** ミュート一覧（kind 10000）の中身。mute.ts・alerts.ts・設定が読む */
export const useMuteList = create<MuteListState>()(() => ({ owner: null, ...EMPTY }));

/** 一覧で通知を切った会話（alerts.ts の「出さない通知」） */
export const listedThreads = () => useMuteList.getState().threads;
export const useListedThreads = () => useMuteList((s) => s.threads);

// ─── そろえる設定（アカウントごと。端末の中だけ） ─────────────────

type SyncSaved = {
  on: boolean;
  /** 非公開で書く（初期）。false なら公開で書く */
  private: boolean;
  /** 前に見た一覧の項目（ほかの端末で外したものを見つけるため） */
  last: string[] | null;
  /** まだ書けていない変更（項目 → 足す・外す） */
  pending: Record<string, Op>;
};

const syncKey = (owner: string) => `noroshi.muteSync.${owner}`;
/** 前に見た一覧の項目（大きいので別に置き、変わったときだけ書く） */
const lastKey = (owner: string) => `noroshi.muteSync.last.${owner}`;
const MAX_LAST = 8000;

/**
 * 読んだ設定（アカウントごと）。前はミュートの設定・署名者が変わるたびに端末から全部を読み直し（前に見た一覧は最大 8,000 項目）、
 * 版を見るたびに全部を書き直していた（iPhone の端末の保存は同期の SQLite なので、そのあいだ画面が止まる）。
 * 読むのはアカウントごとに 1 回。書くのは、小さな設定（そろえる・非公開・書けていない変更）と、
 * 変わったときだけの前に見た一覧に分ける
 */
const syncCache = new Map<string, SyncSaved>();
/** 端末に書いてある「前に見た一覧」（同じなら書き直さない） */
const lastStored = new Map<string, string[] | null>();

const readLast = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string").slice(0, MAX_LAST) : null);

function readSync(owner: string): SyncSaved {
  const base: SyncSaved = { on: false, private: true, last: null, pending: {} };
  let last: string[] | null = null;
  let lastFromOwnKey = false;
  try {
    const saved = kv.getItem(lastKey(owner));
    if (saved !== null) {
      last = readLast(JSON.parse(saved));
      lastFromOwnKey = true;
    }
  } catch {
    last = null;
  }
  if (lastFromOwnKey) lastStored.set(owner, last);
  try {
    const raw = JSON.parse(kv.getItem(syncKey(owner)) ?? "null") as Partial<SyncSaved> | null;
    if (!raw || typeof raw !== "object") return { ...base, last };
    const pending: Record<string, Op> = {};
    if (raw.pending && typeof raw.pending === "object")
      for (const [k, v] of Object.entries(raw.pending)) if ((v === "add" || v === "remove") && readItem(itemOfKey(k))) pending[k] = v;
    return {
      on: raw.on === true,
      private: raw.private !== false,
      // 以前の版は、前に見た一覧も同じところに書いていた（次に書くときに別のところへ移す）
      last: lastFromOwnKey ? last : readLast(raw.last),
      pending,
    };
  } catch {
    return { ...base, last };
  }
}

/** そろえる設定。返したものを書き換えたら saveSync で書く */
function loadSync(owner: string): SyncSaved {
  const hit = syncCache.get(owner);
  if (hit) return hit;
  const s = readSync(owner);
  syncCache.set(owner, s);
  return s;
}

const sameList = (a: string[] | null | undefined, b: string[] | null) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((k, i) => k === b[i]));

function saveSync(owner: string, s: SyncSaved) {
  syncCache.set(owner, s);
  kv.setItem(syncKey(owner), JSON.stringify({ on: s.on, private: s.private, pending: s.pending }));
  const stored = lastStored.get(owner);
  if (lastStored.has(owner) && sameList(stored, s.last)) return;
  if (s.last) kv.setItem(lastKey(owner), JSON.stringify(s.last));
  else kv.removeItem(lastKey(owner));
  lastStored.set(owner, s.last);
}

/** 設定の画面が読む：そろえるか・非公開で書くか・まだ書けていない変更の数 */
export const useMuteSync = create<{ owner: string | null; on: boolean; private: boolean; pending: number; busy: boolean; error: string | null }>()(() => ({
  owner: null,
  on: false,
  private: true,
  pending: 0,
  busy: false,
  error: null,
}));

function publishSyncState(owner: string, s: SyncSaved) {
  if (useMuteSync.getState().owner !== owner) return;
  useMuteSync.setState({ on: s.on, private: s.private, pending: Object.keys(s.pending).length });
}

// ─── この端末のミュート（prefs）と、その変わり目 ─────────────────

/** この端末のミュートのうち、一覧にも書けるもの（期間つきの人は入れない） */
function localItems(p = usePrefs.getState()): Set<string> {
  const out = new Set<string>();
  for (const w of p.mutedWords) if (w.trim()) out.add(keyOf("word", w.trim()));
  for (const id of p.mutedThreads) out.add(keyOf("e", id));
  for (const pk of p.mutedPubkeys) if (!p.muteUntil[pk]) out.add(keyOf("p", pk));
  return out;
}

let snapshot = new Set<string>();
/** 一覧の変化をこの端末に写しているあいだ（その変化を、また一覧に書き戻さない） */
let suppress = false;

usePrefs.subscribe((s, prev) => {
  if (s.mutedWords === prev.mutedWords && s.mutedThreads === prev.mutedThreads && s.mutedPubkeys === prev.mutedPubkeys && s.muteUntil === prev.muteUntil) return;
  const now = localItems(s);
  const before = snapshot;
  snapshot = now;
  const owner = useMuteList.getState().owner;
  if (suppress || !owner) return;
  const sync = loadSync(owner);
  if (!sync.on) return;
  const changes: [string, Op][] = [];
  for (const k of now) if (!before.has(k)) changes.push([k, "add"]);
  for (const k of before) if (!now.has(k)) changes.push([k, "remove"]);
  if (changes.length === 0) return;
  for (const [k, op] of changes) sync.pending[k] = op;
  saveSync(owner, sync);
  publishSyncState(owner, sync);
  void scheduleFlush(owner).catch(() => {});
});

/** ほかの端末で一覧から外したものを、この端末のミュートからも外す */
function removeLocally(gone: Set<string>) {
  const p = usePrefs.getState();
  suppress = true;
  try {
    const words = p.mutedWords.filter((w) => !gone.has(keyOf("word", w.trim())));
    const threads = p.mutedThreads.filter((id) => gone.has(keyOf("e", id)));
    const pubkeys = p.mutedPubkeys.filter((pk) => !(gone.has(keyOf("p", pk)) && !p.muteUntil[pk]));
    if (words.length !== p.mutedWords.length || pubkeys.length !== p.mutedPubkeys.length) usePrefs.setState({ mutedWords: words, mutedPubkeys: pubkeys });
    if (threads.length > 0) p.setThreadMuted(threads, false);
  } finally {
    suppress = false;
    snapshot = localItems();
  }
}

/**
 * 一覧の版を見た（中身がすべてわかったとき）。そろえるがオンなら、前に見た版にあって今はないものを、この端末からも外す
 * （まだ書けていない「足す」は残す：ほかの端末で外したあとに、この端末で足し直したもの）
 */
function seen(owner: string, keys: Set<string>) {
  const sync = loadSync(owner);
  if (sync.on && sync.last) {
    const gone = new Set(sync.last.filter((k) => !keys.has(k) && sync.pending[k] !== "add"));
    if (gone.size > 0) removeLocally(gone);
  }
  sync.last = [...keys];
  saveSync(owner, sync);
}

// ─── 一覧を読む ───────────────────────────────────

function apply(owner: string, event: NDKEvent, priv: Tags | null) {
  const parsed = parse(event.tags, priv ?? []);
  useMuteList.setState({
    owner,
    event,
    pubkeys: parsed.pubkeys,
    pubkeySet: new Set(parsed.pubkeys),
    words: parsed.words,
    hashtags: parsed.hashtags,
    threads: parsed.threads,
    keys: parsed.keys,
    privateKeys: parsed.privateKeys,
    locked: priv === null,
    error: null,
  });
  if (priv !== null) seen(owner, parsed.keys);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 非公開の項目を開く（版ごとに 1 回。開けなければ、署名者ができたとき・「もう一度読む」で開き直す） */
async function openLocked(owner: string, event: NDKEvent) {
  try {
    const priv = await openPrivateTags(owner, event);
    if (useMuteList.getState().owner !== owner || useMuteList.getState().event?.id !== event.id) return;
    apply(owner, event, priv);
  } catch (e) {
    if (useMuteList.getState().event?.id !== event.id) return;
    useMuteList.setState({ locked: true, error: e instanceof PrivateTagsLockedError ? null : errText(e) });
  }
}

/** Services から：届いた一覧（署名を確かめたもの。なければ null） */
export function takeMuteList(list: NDKEvent | null) {
  const { owner, event: prev } = useMuteList.getState();
  if (!owner) return;
  if (!list || list.pubkey !== owner) {
    if (!list && !prev) useMuteList.setState({ owner, ...EMPTY });
    return;
  }
  // 同じ版・古い版は使わない（自分で書いた直後の版が、あとから届いた古い版で戻らないように）
  if (prev && (prev.id === list.id || (prev.created_at ?? 0) > (list.created_at ?? 0))) return;
  const priv = knownPrivateTags(owner, list);
  apply(owner, list, priv);
  if (priv === null) void openLocked(owner, list);
}

/** 非公開の項目を、もう一度開いてみる（設定の「非公開の項目を読む」） */
export function retryMuteList() {
  const { owner, event, locked } = useMuteList.getState();
  if (owner && event && locked) void openLocked(owner, event);
}

onPrivateTagsSigner(() => {
  const { owner, event, locked, error } = useMuteList.getState();
  // 断られた・形が違ったもの（error）は、勝手に何度も頼まない（「もう一度読む」で）
  if (owner && event && locked && !error && signerPubkey() === owner) void openLocked(owner, event);
  if (owner && signerPubkey() === owner && Object.keys(loadSync(owner).pending).length > 0) void scheduleFlush(owner).catch(() => {});
});

// ─── 一覧に書く ───────────────────────────────────

/** 書くときだけの変更（unmute など、そろえるがオフでも一覧から外すもの。端末には残さない） */
const direct = new Map<string, Op>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushWaiters: { resolve: () => void; reject: (e: unknown) => void }[] = [];
let chain: Promise<void> = Promise.resolve();

/** 少し待ってから（続けて押した変更をまとめて）1 回で書く。書き終わったら（失敗したら）知らせる */
function scheduleFlush(owner: string, wait = 500): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    flushWaiters.push({ resolve, reject });
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushTimer = null;
      const waiters = flushWaiters;
      flushWaiters = [];
      const run = chain.catch(() => {}).then(() => flush(owner));
      chain = run;
      run.then(
        () => waiters.forEach((w) => w.resolve()),
        (e: unknown) => waiters.forEach((w) => w.reject(e)),
      );
    }, wait);
  });
}

async function flush(owner: string) {
  if (useMuteList.getState().owner !== owner) return;
  const sync = loadSync(owner);
  const changes = new Map<string, Op>(sync.on ? Object.entries(sync.pending) : []);
  for (const [k, op] of direct) changes.set(k, op);
  if (changes.size === 0) return;
  if (!ndk.signer || signerPubkey() !== owner) throw new Error(t("ミュート一覧は、署名方式でログインすると書けます"));
  useMuteSync.setState({ busy: true, error: null });
  try {
    await writeMuteList(owner, changes, sync.private);
    // 書いているあいだに足された変更は残す（同じ変更だけ消す）
    const after = loadSync(owner);
    for (const [k, op] of changes) {
      if (after.pending[k] === op) delete after.pending[k];
      if (direct.get(k) === op) direct.delete(k);
    }
    saveSync(owner, after);
    publishSyncState(owner, after);
    useMuteSync.setState({ busy: false });
  } catch (e) {
    useMuteSync.setState({ busy: false, error: errText(e) });
    throw e;
  }
}

const sameItem = (t: string[], key: string) => {
  const item = readItem(t);
  return !!item && keyOf(...item) === key;
};

/** 一覧を書き換える。土台はリレーから取り直した本物のいちばん新しいもの（手元のものが新しければそれ） */
async function writeMuteList(owner: string, changes: Map<string, Op>, writePrivate: boolean) {
  const fetched = await fetchLatestOwn(NDKKind.MuteList, owner);
  const local = useMuteList.getState().event;
  const candidates = [fetched.event, local && local.pubkey === owner && (await verified(local)) ? local : undefined].filter((e): e is NDKEvent => !!e);
  const base = candidates.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  // リレーが答えず、手元にもないときは書かない（どこかにある一覧を、空の一覧で上書きしてしまうので）
  if (!base && !fetched.answered) throw new Error(t("ミュート一覧を取得できませんでした。通信を確かめて、もう一度お試しください"));
  // 非公開の項目が読めないときは書かない（読めないまま書くと、非公開の項目を消してしまう）
  const priv: Tags = base ? (await openPrivateTags(owner, base)).map((t) => [...t]) : [];
  const pub: Tags = (base?.tags ?? []).map((t) => [...t]);
  // 先に、取り直した版で、ほかの端末で外したものを確かめる
  if (base) seen(owner, parse(pub, priv).keys);

  let pubChanged = false;
  let privChanged = false;
  let nextPub = pub;
  let nextPriv = priv;
  for (const [key, op] of changes) {
    if (op === "remove") {
      const p2 = nextPub.filter((t) => !sameItem(t, key));
      const q2 = nextPriv.filter((t) => !sameItem(t, key));
      if (p2.length !== nextPub.length) pubChanged = true;
      if (q2.length !== nextPriv.length) privChanged = true;
      nextPub = p2;
      nextPriv = q2;
    } else if (!nextPub.some((t) => sameItem(t, key)) && !nextPriv.some((t) => sameItem(t, key))) {
      const tag = itemOfKey(key);
      if (writePrivate) {
        nextPriv = [...nextPriv, tag];
        privChanged = true;
      } else {
        nextPub = [...nextPub, tag];
        pubChanged = true;
      }
    }
  }
  if (!pubChanged && !privChanged) return;
  const content = privChanged ? await sealPrivateTags(owner, nextPriv) : (base?.content ?? "");
  // 書き手を決めておく（暗号化・署名を待つあいだにアカウントを切り替えたら、署名しない）
  const next = new NDKEvent(ndk, { kind: NDKKind.MuteList, content, tags: nextPub, pubkey: owner });
  await signAndPublishReplaceable(next, (base?.created_at ?? 0) + 1);
  rememberPrivateTags(owner, next.id, nextPriv);
  if (useMuteList.getState().owner !== owner) return;
  // 自分で書いた版をすぐ使う（リレーから届くのを待たない）
  apply(owner, next, nextPriv);
}

/**
 * 一覧の項目を足す・外す（unmute など。そろえるがオフでも、一覧に入っているものは一覧から外す）。
 * 続けて呼ばれたものは 1 回にまとめて書く
 */
export function changeMuteList(changes: { item: MuteItem; op: Op }[]): Promise<void> {
  const owner = useMuteList.getState().owner;
  if (!owner) return Promise.reject(new Error(t("ログインしてから使ってください")));
  if (!ndk.signer) return Promise.reject(new Error(t("ミュート一覧は、署名方式でログインすると書けます")));
  for (const c of changes) direct.set(keyOf(...c.item), c.op);
  return scheduleFlush(owner, 200);
}

/** この会話（いちばん上の投稿の id）が、一覧で通知を切ってあるか */
export const isThreadListed = (id: string) => useMuteList.getState().threads.includes(id);

// ─── 始める・やめる・設定 ─────────────────────────────

/** Services から：使っているアカウントが変わったとき */
export function startMuteSync(owner: string | null) {
  if (useMuteList.getState().owner === owner) return;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  flushWaiters.forEach((w) => w.reject(new Error(t("アカウントを切り替えました"))));
  flushWaiters = [];
  direct.clear();
  useMuteList.setState({ owner, ...EMPTY });
  snapshot = localItems();
  if (!owner) {
    useMuteSync.setState({ owner: null, on: false, private: true, pending: 0, busy: false, error: null });
    return;
  }
  const sync = loadSync(owner);
  useMuteSync.setState({ owner, busy: false, error: null });
  publishSyncState(owner, sync);
  // 前に書けなかった変更は、少し待って（署名者・一覧がそろってから）書き直す
  if (sync.on && Object.keys(sync.pending).length > 0) setTimeout(() => void scheduleFlush(owner).catch(() => {}), 3000);
}

/**
 * そろえるのオン・オフ。オンにしたら、この端末のミュートのうち一覧にないものを書く（一覧にしかないものは、そのまま一覧で効く）
 */
export function setMuteSyncOn(on: boolean): Promise<void> {
  const owner = useMuteList.getState().owner;
  if (!owner) return Promise.resolve();
  const sync = loadSync(owner);
  sync.on = on;
  if (on) {
    const listed = useMuteList.getState();
    // 非公開の項目をまだ開けていなければ全部を、開けていれば一覧にないものを足す（書くときに開いて、あるものは足さない）
    for (const k of localItems()) if (listed.locked || !listed.keys.has(k)) sync.pending[k] = sync.pending[k] ?? "add";
    // オンにする前の一覧の変化は、この端末に写さない（オフのあいだに外したものを、急に消さない）
    if (!listed.locked && listed.event) sync.last = [...listed.keys];
  } else {
    sync.pending = {};
  }
  saveSync(owner, sync);
  publishSyncState(owner, sync);
  if (!on || Object.keys(sync.pending).length === 0) return Promise.resolve();
  if (!ndk.signer) return Promise.reject(new Error(t("ミュート一覧は、署名方式でログインすると書けます")));
  return scheduleFlush(owner, 100);
}

/** 非公開で書く（true）か、公開で書くか。これから足すものに効く（すでに入っているものは動かさない） */
export function setMuteSyncPrivate(isPrivate: boolean) {
  const owner = useMuteList.getState().owner;
  if (!owner) return;
  const sync = loadSync(owner);
  sync.private = isPrivate;
  saveSync(owner, sync);
  publishSyncState(owner, sync);
}

/** まだ書けていない変更を、いま書く（設定の「いま書く」） */
export function flushMuteSyncNow(): Promise<void> {
  const owner = useMuteList.getState().owner;
  return owner ? scheduleFlush(owner, 0) : Promise.resolve();
}

/** ログアウト・アカウントを外すとき */
export function forgetMuteSync(owner: string) {
  syncCache.delete(owner);
  lastStored.delete(owner);
  kv.removeItem(syncKey(owner));
  kv.removeItem(lastKey(owner));
}
