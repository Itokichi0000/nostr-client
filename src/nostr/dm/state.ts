// DM の置き場（zustand）：会話・既読の位置・グループ・未読の数え方。リレーとは話さない（受信は receive.ts、送信は send.ts）。
// 画面やほかのファイルは store.ts から import する。DmGroup・InboxInfo の形もここ
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { useMutedPubkeys } from "../mute";
import { setMarkedUnread, useConvPrefs } from "./convPrefs";
import type { DmMessage } from "./types";
import { groupKey, isGroupKey } from "./wrap";
import { isQuiet } from "./extras";
import { useDmRequestCheck } from "../shield";
import { t } from "@/i18n";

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

export const groupsKey = (owner: string) => `noroshi.dm.groups.${owner}`;

export function loadGroups(owner: string): Record<string, DmGroup> {
  try {
    const v = JSON.parse(kv.getItem(groupsKey(owner)) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, DmGroup>) : {};
  } catch {
    return {};
  }
}

/** グループを覚える（メッセージから知ったもの・新しく作ったもの）。名前は新しいものだけで上書きする */
export function noteGroup(owner: string, key: string, members: string[], subject?: string, at = 0) {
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

export const lastReadKey = (owner: string) => `sats-os-nostr.dm.lastRead.${owner}`;

export const ALL_READ = "*";

export function group(messages: DmMessage[]): Record<string, DmMessage[]> {
  const out: Record<string, DmMessage[]> = {};
  for (const m of messages) (out[m.peer] ??= []).push(m);
  for (const list of Object.values(out)) list.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}

export function addMessage(m: DmMessage) {
  useDmStore.setState((s) => {
    const list = s.byPeer[m.peer] ?? [];
    if (list.some((x) => x.id === m.id)) return s;
    const next = [...list, m].sort((a, b) => a.createdAt - b.createdAt);
    return { byPeer: { ...s.byPeer, [m.peer]: next } };
  });
}

/** 送っている途中・届かなかったメッセージの状態を変える */
export function patchMessage(peer: string, id: string, patch: Partial<DmMessage>) {
  useDmStore.setState((s) => {
    const list = s.byPeer[peer];
    if (!list?.some((m) => m.id === id)) return s;
    return { byPeer: { ...s.byPeer, [peer]: list.map((m) => (m.id === id ? { ...m, ...patch } : m)) } };
  });
}

export function removeMessage(peer: string, id: string) {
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
