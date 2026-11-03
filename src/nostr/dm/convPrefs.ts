// 会話ごとの設定（ふつうのメッセージアプリにあるもの）：ピン留め・通知を切る・未読にする・非表示・自分の画面から消す・下書き・会話の上に固定したメッセージ。
// どれもこの端末の中だけのもの（リレーには出さない。相手にも、ほかの端末にも伝わらない）
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { findSecret } from "@/lib/secretText";

type ConvPrefs = {
  owner: string | null;
  /** 上に固定する会話（固定した順） */
  pinned: string[];
  /** 通知・未読の数に入れない会話 */
  muted: string[];
  /** 期限つきで通知を切った会話（会話 → この時刻（UNIX 秒）まで。LINE・WhatsApp の「1 時間」など） */
  mutedUntil: Record<string, number>;
  /** 「未読にする」を押した会話（開いたら消える） */
  unread: string[];
  /** 非表示にした会話と、そのときの時刻（それより新しいメッセージが来たらまた出す） */
  hidden: Record<string, number>;
  /** 自分の画面から消したメッセージの id */
  removed: string[];
  /** 会話の上に固定したメッセージ（会話 → メッセージの id。LINE のアナウンス・Telegram のピン留めと同じ） */
  pinnedMsg: Record<string, string>;
  /** スターを付けたメッセージの id（WhatsApp・LINE の「スター」「Keep」。どの会話のものでも） */
  starred: string[];
};

const EMPTY: ConvPrefs = {
  owner: null,
  pinned: [],
  muted: [],
  mutedUntil: {},
  unread: [],
  hidden: {},
  removed: [],
  pinnedMsg: {},
  starred: [],
};
const keyOf = (owner: string) => `noroshi.dm.convPrefs.${owner}`;
const draftKey = (owner: string, conv: string) => `noroshi.dm.draft.${owner}.${conv}`;
/** 自分の画面から消したメッセージを覚えておく数 */
const MAX_REMOVED = 5000;
/** スターを付けられる数 */
export const MAX_STARRED = 500;

export const useConvPrefs = create<ConvPrefs>()(() => EMPTY);

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 200) : [];
}

/** アカウントが変わったら、その人の設定を読む（DM の受信を始めるときに呼ぶ） */
export function loadConvPrefs(owner: string | null) {
  if (!owner) {
    useConvPrefs.setState(EMPTY);
    return;
  }
  if (useConvPrefs.getState().owner === owner) return;
  let saved: Partial<ConvPrefs> = {};
  try {
    saved = JSON.parse(kv.getItem(keyOf(owner)) ?? "{}") as Partial<ConvPrefs>;
  } catch {
    saved = {};
  }
  const hidden: Record<string, number> = {};
  if (saved.hidden && typeof saved.hidden === "object") {
    for (const [k, v] of Object.entries(saved.hidden)) if (typeof v === "number" && k.length <= 200) hidden[k] = v;
  }
  const mutedUntil: Record<string, number> = {};
  if (saved.mutedUntil && typeof saved.mutedUntil === "object") {
    for (const [k, v] of Object.entries(saved.mutedUntil)) if (typeof v === "number" && Number.isFinite(v) && k.length <= 200) mutedUntil[k] = v;
  }
  const pinnedMsg: Record<string, string> = {};
  if (saved.pinnedMsg && typeof saved.pinnedMsg === "object") {
    for (const [k, v] of Object.entries(saved.pinnedMsg)) if (typeof v === "string" && v.length <= 200 && k.length <= 200) pinnedMsg[k] = v;
  }
  useConvPrefs.setState({
    owner,
    pinnedMsg,
    mutedUntil,
    pinned: strings(saved.pinned),
    muted: strings(saved.muted),
    unread: strings(saved.unread),
    hidden,
    removed: strings(saved.removed).slice(-MAX_REMOVED),
    starred: strings(saved.starred).slice(-MAX_STARRED),
  });
}

function update(fn: (s: ConvPrefs) => Partial<ConvPrefs>) {
  const s = useConvPrefs.getState();
  if (!s.owner) return;
  const next = { ...s, ...fn(s) };
  useConvPrefs.setState(next);
  const { owner, ...rest } = next;
  kv.setItem(keyOf(owner!), JSON.stringify(rest));
}

const toggle = (list: string[], conv: string, on: boolean) => (on ? [...list.filter((x) => x !== conv), conv] : list.filter((x) => x !== conv));

export const setPinned = (conv: string, on: boolean) => update((s) => ({ pinned: toggle(s.pinned, conv, on) }));
/** 会話の通知を切る・入れる。until（UNIX 秒）を渡すと、その時刻にまた入る */
export const setMutedConv = (conv: string, on: boolean, until?: number) =>
  update((s) => {
    const { [conv]: _old, ...rest } = s.mutedUntil;
    return { muted: toggle(s.muted, conv, on), mutedUntil: on && until ? { ...rest, [conv]: until } : rest };
  });

/** 期限の過ぎた「通知を切る」を戻す（Services が 1 分ごとに呼ぶ） */
export function sweepExpiredConvMutes(now = Math.floor(Date.now() / 1000)) {
  const s = useConvPrefs.getState();
  const expired = Object.entries(s.mutedUntil).filter(([, until]) => until <= now).map(([conv]) => conv);
  if (expired.length === 0) return;
  const gone = new Set(expired);
  update((p) => ({
    muted: p.muted.filter((c) => !gone.has(c)),
    mutedUntil: Object.fromEntries(Object.entries(p.mutedUntil).filter(([c]) => !gone.has(c))),
  }));
}
export const setMarkedUnread = (conv: string, on: boolean) => {
  if (!on && !useConvPrefs.getState().unread.includes(conv)) return;
  update((s) => ({ unread: toggle(s.unread, conv, on) }));
};
/** 会話を一覧から外す（at より新しいメッセージが来たら、また出る） */
export const hideConversation = (conv: string, at: number) =>
  update((s) => ({
    hidden: { ...s.hidden, [conv]: at },
    pinned: s.pinned.filter((x) => x !== conv),
    unread: s.unread.filter((x) => x !== conv),
  }));
export const removeForMe = (id: string) =>
  update((s) => ({
    removed: [...s.removed.filter((x) => x !== id), id].slice(-MAX_REMOVED),
  }));

/** 会話の上にメッセージを固定する（id が null なら外す） */
export const setPinnedMessage = (conv: string, id: string | null) =>
  update((s) => {
    const next = { ...s.pinnedMsg };
    if (id) next[conv] = id;
    else delete next[conv];
    return { pinnedMsg: next };
  });

/** メッセージにスターを付ける・外す */
export const setStarred = (id: string, on: boolean) =>
  update((s) => ({ starred: on ? [...s.starred.filter((x) => x !== id), id].slice(-MAX_STARRED) : s.starred.filter((x) => x !== id) }));

/** 通知・未読の数に入れない会話か（store がふだんの状態から読む） */
export const isConvMuted = (conv: string) => useConvPrefs.getState().muted.includes(conv);

/**
 * 下書きの写し（端末の保存の鍵 → 下書き。ない会話は ""）。DM の一覧は行を描くたびに下書きを見るので、そのたびに
 * 端末の保存（iPhone は SQLite を同期で読む）を読まない。書くのは saveDraft だけなので、写しと保存は食い違わない
 */
const MAX_DRAFT_COPIES = 2000;
const drafts = new Map<string, string>();
function keepDraft(key: string, text: string) {
  drafts.delete(key);
  drafts.set(key, text);
  if (drafts.size > MAX_DRAFT_COPIES) drafts.delete(drafts.keys().next().value as string);
}

/** 会話ごとの下書き（開き直しても、書きかけが残る） */
export function loadDraft(conv: string): string {
  const owner = useConvPrefs.getState().owner;
  if (!owner) return "";
  const key = draftKey(owner, conv);
  const hit = drafts.get(key);
  if (hit !== undefined) return hit;
  const text = kv.getItem(key) ?? "";
  keepDraft(key, text);
  return text;
}
export function saveDraft(conv: string, text: string) {
  const owner = useConvPrefs.getState().owner;
  if (!owner) return;
  const key = draftKey(owner, conv);
  if (text.trim()) {
    const kept = text.slice(0, 10_000);
    // 秘密鍵（nsec1…）が入った文は端末に書かない（前に書いた版を残す）。開いているあいだの写しだけ替える
    if (!findSecret(kept)) kv.setItem(key, kept);
    keepDraft(key, kept);
  } else {
    kv.removeItem(key);
    keepDraft(key, "");
  }
}

/** ログアウトのとき：その人の会話の設定を消す（下書きは会話ごとの鍵なので、わかっている会話の分だけ消す） */
export function forgetConvPrefs(owner: string, convs: string[]) {
  kv.removeItem(keyOf(owner));
  for (const c of convs) kv.removeItem(draftKey(owner, c));
  // 写しは、その人の分を全部捨てる（会話の一覧にない下書きも）
  const prefix = draftKey(owner, "");
  for (const k of [...drafts.keys()]) if (k.startsWith(prefix)) drafts.delete(k);
  if (useConvPrefs.getState().owner === owner) useConvPrefs.setState(EMPTY);
}
