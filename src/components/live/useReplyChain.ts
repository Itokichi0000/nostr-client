// 返信のつながりを 1 本の列にして読む（リレー小説・絵しりとり。遊び機能 relayNovel・drawShiritori）。
// 開いた投稿の根（NIP-10 の root）から返信をまとめて取り、署名を確かめたもの・ミュートしていないもの・消していないものだけを並べる。
// 並べ方は lib/play/replyChain.ts（いちばん長い 1 本が本筋、分かれたものは「ほかの続き」）
import { NDKKind, getEventReplyId, getRootEventId, nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useMemo } from "react";

import { isHex64 } from "@/lib/nip19Safe";
import { readChain } from "@/lib/play/replyChain";
import { useNote } from "@/nostr/eventCache";
import { useDeleted } from "@/nostr/hidden";
import { useMuteFilter } from "@/nostr/mute";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";

/** 画面の引数（16 進数の id・note1…・nevent1…）から投稿の id */
export function idFromParam(param: string | undefined): string | null {
  const s = (param ?? "").replace(/^nostr:/, "");
  if (isHex64(s.toLowerCase())) return s.toLowerCase();
  try {
    const d = nip19.decode(s);
    if (d.type === "note") return d.data;
    if (d.type === "nevent") return d.data.id;
  } catch {
    // 読めない形
  }
  return null;
}

export type ReplyChainView = {
  /** 根の投稿（まだ届いていなければ null） */
  root: NDKEvent | null;
  /** 本筋（根から順。根が届いていなければ、根のあとから） */
  main: NDKEvent[];
  /** ほかの続き（本筋の何番目から分かれたか） */
  branches: { from: number; event: NDKEvent }[];
  /** 返信を読み終えたか（はじめの読み込み） */
  ready: boolean;
  /** 開いた投稿が見つからない */
  missing: boolean;
};

export function useReplyChain(param: string | undefined): ReplyChainView {
  const focusId = idFromParam(param);
  const focus = useNote(focusId);
  const tagRoot = focus ? getRootEventId(focus) : undefined;
  const rootId = focus ? (isHex64(tagRoot) ? tagRoot.toLowerCase() : focus.id) : null;
  const rootFetched = useNote(rootId && rootId !== focus?.id ? rootId : null);
  const root = rootId === focus?.id ? (focus ?? null) : (rootFetched ?? null);
  // 返信は時刻でさかのぼる一覧ではないので、まとめて取る（スレッドの画面と同じ）
  const replies = useNoteFeed(rootId ? { kinds: [NDKKind.Text], "#e": [rootId] } : null, `chain:${rootId ?? "none"}`, undefined, { paged: false, limit: 500 });
  // 人の名前の下に出すので、署名を確かめたものだけ
  const checked = useVerifiedOnly(replies.events);
  const visible = useMuteFilter();
  const deleted = useDeleted((s) => s.ids);
  return useMemo(() => {
    if (!rootId) return { root: null, main: [], branches: [], ready: focus === null, missing: focus === null };
    const events = checked.filter((e) => visible(e) && !deleted[e.id]);
    const byId = new Map<string, NDKEvent>(events.map((e) => [e.id, e]));
    if (root) byId.set(root.id, root);
    const chain = readChain(
      rootId,
      events.map((e) => ({ id: e.id, parent: getEventReplyId(e) ?? null, at: e.created_at ?? 0 })),
      // 開いた投稿は必ず通る（分かれた続きから読み直すとき・途中の投稿から開いたとき）
      focusId ?? undefined,
    );
    const main = chain.main.map((id) => byId.get(id)).filter((e): e is NDKEvent => !!e);
    const branches = chain.branches.map((b) => ({ from: b.from, event: byId.get(b.id) })).filter((b): b is { from: number; event: NDKEvent } => !!b.event);
    return { root, main, branches, ready: replies.eose, missing: false };
  }, [rootId, root, focus, focusId, checked, visible, deleted, replies.eose]);
}
