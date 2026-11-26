// Marmot のグループ・招待・最後のひとことを、画面に見せる形で持つ置き場。
// 重いライブラリ（marmot-ts）を読み込まずに見られるよう、ここには型と zustand だけを使う
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { isFollowing } from "../myFollows";

export type MarmotGroup = {
  /** MLS のグループの id（16 進数） */
  id: string;
  name: string;
  description: string;
  members: string[];
  admins: string[];
  relays: string[];
  /** active：参加中／removed：外された／disbanded：解散した */
  status: "active" | "removed" | "disbanded";
  /** いまの決まり（Marmot v2）のグループか。古い形のグループは読み書きできない */
  supported: boolean;
  /** 招待（Welcome）がまだ届いていない人 */
  undelivered: string[];
  /** 写真・動画（暗号化メディア v2）を使えるグループか */
  media: boolean;
  /** 消えるメッセージ：これより古いひとことを消す（秒。0 は消さない） */
  retention: number;
  /** グループのアイコン：none なし／blossom 暗号化して置いたもの（読んで復号する）／url 公開の URL */
  image: { kind: "none" } | { kind: "blossom"; key: string } | { kind: "url"; url: string };
  /** 解散できる形のグループか（古い形は、先に解散できる形にする） */
  disbandable: boolean;
  /** リレーの上のグループの番号（kind 445 の h タグ。リレーに公開されている。通知サーバーに渡す） */
  tag: string | null;
};

export type MarmotInvite = {
  id: string;
  /** 招待した人 */
  from: string;
  /** 届いた時刻（ミリ秒） */
  at: number;
  name: string;
  description: string;
  relays: string[];
  /** 招待の宛先の鍵パッケージを、この端末がまだ持っているか（持っていなければ参加できない） */
  joinable: boolean;
  /** 中身（名前・説明・参加できるか）を読んだか。フォローしていない人の招待は、開くまで読まない */
  previewed: boolean;
};

export type MarmotLast = { text: string; at: number; sender: string };

export type MarmotPhase = "off" | "starting" | "ready" | "error";

type State = {
  /** いま動いているアカウント */
  owner: string | null;
  phase: MarmotPhase;
  error: string | null;
  groups: Record<string, MarmotGroup>;
  invites: MarmotInvite[];
  /** グループごとの最後のひとこと（一覧に出す） */
  last: Record<string, MarmotLast>;
  /** グループごとの、まだ読んでいないひとことの数 */
  unread: Record<string, number>;
  /** いま画面で見ているグループ（そこに届いたひとことは、読んだことにする） */
  viewing: string | null;
  /** 自分の鍵パッケージ（ほかの人が自分を招待するのに使う）をリレーに出せたか */
  keyPackage: "unknown" | "publishing" | "published" | "failed";
  /** 鍵パッケージを出せなかったわけ（画面に出す） */
  keyPackageError: string | null;
};

const EMPTY: State = { owner: null, phase: "off", error: null, groups: {}, invites: [], last: {}, unread: {}, viewing: null, keyPackage: "unknown", keyPackageError: null };

export const useMarmot = create<State>()(() => ({ ...EMPTY }));

export function resetMarmotState() {
  useMarmot.setState({ ...EMPTY });
}

// 最後のひとこと・未読の数は端末に覚える（開き直しても、未読の数が合うように）。平文なので、ログアウトで消す
const META_KEY = (owner: string) => `noroshi.marmot.meta.${owner}`;
type Meta = { last: Record<string, MarmotLast>; unread: Record<string, number> };

export function loadMarmotMeta(owner: string): Meta {
  try {
    const raw = kv.getItem(META_KEY(owner));
    const parsed = raw ? (JSON.parse(raw) as Partial<Meta>) : {};
    return { last: parsed.last ?? {}, unread: parsed.unread ?? {} };
  } catch {
    return { last: {}, unread: {} };
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let savedAt = 0;
/** 続けて届くときに、まとめて書く間 */
const SAVE_GAP_MS = 400;

function writeMeta() {
  savedAt = Date.now();
  const { owner, last, unread } = useMarmot.getState();
  if (!owner) return;
  try {
    kv.setItem(META_KEY(owner), JSON.stringify({ last, unread } satisfies Meta));
  } catch {}
}

/**
 * 端末に書く。久しぶりの変化はすぐ書き（届いた直後に閉じても、未読の印が残るように）、
 * 続けて届く分（たまっていたひとことをまとめて読むとき）は、間をあけてまとめて書く
 */
function saveMeta() {
  if (saveTimer) return;
  const wait = SAVE_GAP_MS - (Date.now() - savedAt);
  if (wait <= 0) return writeMeta();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeMeta();
  }, wait);
}

export function forgetMarmotMeta(owner: string) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  try {
    kv.removeItem(META_KEY(owner));
  } catch {}
}

/**
 * 一覧に出す最後のひとことを覚える。incoming：ほかの人から届いたもの（見ていないグループなら、未読に数える）。
 * 未読は時刻でなく数で持つ（時刻は秒までなので、同じ秒に届いたひとことを、読んだものと見分けられない）。
 * 未読に数えたら true
 */
export function noteLast(groupId: string, last: MarmotLast, incoming: boolean): boolean {
  let counted = false;
  useMarmot.setState((s) => {
    const now = s.last[groupId];
    const count = incoming && s.viewing !== groupId && last.sender !== s.owner;
    counted = count;
    return {
      // 同じ時刻なら、あとから届いたものを出す
      ...(now && now.at > last.at ? {} : { last: { ...s.last, [groupId]: { ...last, text: last.text.slice(0, 200) } } }),
      ...(count ? { unread: { ...s.unread, [groupId]: Math.min((s.unread[groupId] ?? 0) + 1, 999) } } : {}),
    };
  });
  saveMeta();
  return counted;
}

/** そのグループを読んだことにする */
export function markMarmotRead(groupId: string) {
  if (!useMarmot.getState().unread[groupId]) return;
  useMarmot.setState((s) => ({ unread: { ...s.unread, [groupId]: 0 } }));
  saveMeta();
}

/** いま画面で見ているグループを伝える（見ているあいだに届いたひとことは、未読に数えない） */
export function setViewingMarmot(groupId: string | null) {
  if (useMarmot.getState().viewing === groupId) return;
  useMarmot.setState({ viewing: groupId });
  if (groupId) markMarmotRead(groupId);
}

export function forgetGroupMeta(groupId: string) {
  useMarmot.setState((s) => {
    const last = { ...s.last };
    const unread = { ...s.unread };
    delete last[groupId];
    delete unread[groupId];
    return { last, unread };
  });
  saveMeta();
}

/** そのグループに、まだ読んでいないひとことがあるか */
export function isGroupUnread(s: Pick<State, "unread">, groupId: string): boolean {
  return (s.unread[groupId] ?? 0) > 0;
}

/** 未読のグループと、まだ答えていない招待の数（DM のタブの数に足す） */
export function useMarmotUnread(): number {
  return useMarmot((s) => {
    // フォローしていない人からの招待は数えない（たたんで出すので、数で呼び出さない）
    let n = s.invites.filter((i) => i.joinable && isFollowing(i.from)).length;
    for (const id of Object.keys(s.groups)) if (s.groups[id].status === "active" && isGroupUnread(s, id)) n += 1;
    return n;
  });
}

/** 通知サーバーに見張ってもらうグループ（参加中のものの、リレーの上の番号とリレー）。中身・名前は渡さない */
export function marmotPushGroups(s: Pick<State, "groups">): { h: string; relays: string[] }[] {
  return Object.values(s.groups)
    .filter((g) => g.status === "active" && g.supported && g.tag)
    .slice(0, 30)
    .map((g) => ({ h: g.tag!, relays: g.relays.slice(0, 4) }));
}
