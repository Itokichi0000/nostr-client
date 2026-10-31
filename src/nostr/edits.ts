// 投稿の書き直し（kind 1010、NIP の下書き「Edit short notes」。Amethyst の TextNoteModificationEvent と同じ形）。
// 1010 は ["e", 元の投稿] と、新しい本文を持つ。書いた本人（元の投稿と同じ公開鍵）の、署名を確かめたものだけを効かせる。
// 一覧に出た投稿の id を少しためてから、まとめて 1 つの REQ で聞く（行ごとに購読しない）
import { NDKEvent, NDKKind, NDKSubscriptionCacheUsage, type NDKTag } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo } from "react";
import { create } from "zustand";

import { normalizeMentions, NotSignedInError } from "./actions";
import { ndk } from "./ndk";
import { publishFast, type Delivery } from "./publishFast";
import { verified } from "./sigQueue";
import { AccountChangedError, withSignerTimeout } from "./signers";

export const EDIT_KIND = 1010 as NDKKind;

/** 書き直しを効かせる種類（短い投稿だけ。投票・コメントなどは、消して出し直す） */
export const canEditAsModification = (e: NDKEvent | null | undefined): e is NDKEvent => !!e && e.kind === NDKKind.Text;

type EditsState = {
  /** 元の投稿の id → 確かめた書き直し（古い順） */
  byTarget: Record<string, NDKEvent[]>;
};

export const useEdits = create<EditsState>()(() => ({ byTarget: {} }));

/** もう聞いた投稿（スクロールで戻るたびに聞き直さない）。古いものから忘れる */
const asked = new Set<string>();
const MAX_ASKED = 4000;
/** 次にまとめて聞く投稿（id → 書いた人） */
const queue = new Map<string, string>();
/** 聞いている投稿の書いた人（届いた 1010 が本人のものかを見る） */
const authorOf = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
const BATCH_MS = 400;
const CHUNK = 150;
const WAIT_MS = 8000;

const nowSec = () => Math.floor(Date.now() / 1000);

function expired(e: NDKEvent): boolean {
  const v = Number(e.tags.find((t) => t[0] === "expiration")?.[1]);
  return Number.isFinite(v) && v > 0 && v <= nowSec();
}

/** 1010 が書き直している投稿（最初の e タグ） */
function targetOf(e: NDKEvent): string | undefined {
  const id = e.tags.find((t) => t[0] === "e" && t[1])?.[1];
  return id && /^[0-9a-f]{64}$/.test(id) ? id : undefined;
}

let pending: { target: string; edit: NDKEvent }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** 確かめた書き直しを置き場に入れる（届くたびに書かず、まとめて書く） */
function store(target: string, edit: NDKEvent) {
  pending.push({ target, edit });
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const batch = pending;
    pending = [];
    useEdits.setState((s) => {
      const byTarget = { ...s.byTarget };
      for (const { target: t, edit: e } of batch) {
        const list = byTarget[t] ?? [];
        if (list.some((x) => x.id === e.id)) continue;
        // 時刻の順（同じ秒なら id の順。どの端末でも同じ版を「いちばん新しい」にする）
        byTarget[t] = [...list, e].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0) || (a.id < b.id ? -1 : 1));
      }
      return { byTarget };
    });
  }, 60);
}

/** 届いた 1010 を見て、書いた本人のもので署名が正しければ入れる */
function consider(e: NDKEvent) {
  if (e.kind !== EDIT_KIND || expired(e)) return;
  const target = targetOf(e);
  if (!target) return;
  const author = authorOf.get(target);
  // 書き直せるのは、元の投稿を書いた本人だけ（ほかの人の 1010 は効かせない）
  if (!author || e.pubkey !== author) return;
  void verified(e).then((ok) => {
    if (ok) store(target, e);
  });
}

function flush() {
  timer = null;
  const batch = [...queue.entries()];
  queue.clear();
  for (let i = 0; i < batch.length; i += CHUNK) {
    const part = batch.slice(i, i + CHUNK);
    const ids = part.map(([id]) => id);
    const authors = [...new Set(part.map(([, pk]) => pk))];
    const sub = ndk.subscribe(
      // 書いた本人の 1010 だけを頼む（ほかの人の 1010 をリレーに送らせない）
      { kinds: [EDIT_KIND], "#e": ids, authors, limit: 500 },
      { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, onEvent: consider },
    );
    setTimeout(() => sub.stop(), WAIT_MS);
  }
}

/**
 * この投稿の書き直しを聞く（すぐには聞かず、少しためて 1 つの REQ にまとめる）。
 * fresh：前に聞いた投稿でも聞き直す（スレッドの主役・書き直しの履歴を開いたとき）
 */
export function watchEdits(notes: { id: string; pubkey: string }[], fresh = false) {
  for (const n of notes) {
    if (!/^[0-9a-f]{64}$/.test(n.pubkey)) continue;
    authorOf.set(n.id, n.pubkey);
    if (!fresh && asked.has(n.id)) continue;
    asked.add(n.id);
    queue.set(n.id, n.pubkey);
  }
  while (asked.size > MAX_ASKED) asked.delete(asked.values().next().value as string);
  while (authorOf.size > MAX_ASKED) authorOf.delete(authorOf.keys().next().value as string);
  if (queue.size > 0 && !timer) timer = setTimeout(flush, BATCH_MS);
}

/** この投稿の、確かめた書き直し（古い順。なければ空） */
export function useEditsOf(event: NDKEvent | null | undefined, fresh = false): NDKEvent[] {
  const id = event && canEditAsModification(event) ? event.id : undefined;
  const pubkey = event?.pubkey;
  useEffect(() => {
    if (id && pubkey) watchEdits([{ id, pubkey }], fresh);
  }, [id, pubkey, fresh]);
  const list = useEdits((s) => (id ? s.byTarget[id] : undefined));
  return useMemo(() => (list && pubkey ? list.filter((e) => e.pubkey === pubkey) : []), [list, pubkey]);
}

/** 書き直しで差し替える種類のタグ（書き直しに 1 つでもあれば、元の投稿のその種類を使わない） */
const CONTENT_TAGS = new Set(["emoji", "imeta", "content-warning", "subject"]);
const isContentTag = (name: string) => CONTENT_TAGS.has(name) || name.startsWith("noroshi-");

/** 書き直しを当てた本文とタグ（書き直しがなければ元のまま） */
export function editedView(event: { content: string; tags: NDKTag[] }, edit: NDKEvent | undefined): { content: string; tags: NDKTag[] } {
  if (!edit) return event;
  const fromEdit = edit.tags.filter((t) => isContentTag(t[0]));
  const replaced = new Set(fromEdit.map((t) => t[0]));
  return { content: edit.content, tags: [...event.tags.filter((t) => !replaced.has(t[0])), ...fromEdit] };
}

/** いちばん新しい書き直しを当てた本文（書き直しがなければ元のまま）と、その書き直し */
export function useEditedView(event: NDKEvent | null | undefined, fresh = false): { view: { content: string; tags: NDKTag[] } | null; edit: NDKEvent | undefined; count: number } {
  const edits = useEditsOf(event, fresh);
  const edit = edits.at(-1);
  const view = useMemo(() => (event ? editedView(event, edit) : null), [event, edit]);
  return { view, edit, count: edits.length };
}

/**
 * 自分の投稿を、編集として書き直す（kind 1010）。元の投稿は残るので、いいね・返信・リポストが残る。
 * 編集に対応していないクライアントでは、元の文のまま見える
 */
export async function publishEdit(original: NDKEvent, content: string, extraTags: NDKTag[], onDelivery?: (d: Delivery) => void): Promise<NDKEvent> {
  const signer = ndk.signer;
  if (!signer) throw new NotSignedInError();
  if (!canEditAsModification(original)) throw new Error("この種類の投稿は、編集として出せません（消して出し直してください）");
  const me = (await withSignerTimeout(signer.user())).pubkey;
  // 自分の投稿だけ（ほかの人の投稿の「編集」を出しても、だれのクライアントも効かせない）
  if (me !== original.pubkey) throw new AccountChangedError();
  const hint = original.relay?.url ?? "";
  const event = new NDKEvent(ndk, {
    kind: EDIT_KIND,
    pubkey: me,
    content: normalizeMentions(content.trim()),
    tags: [["e", original.id, hint], ...extraTags.filter((t) => isContentTag(t[0]))],
  });
  // 本文のメンションから p タグを足さない（p は「知らせる人」の意味になる。自分の投稿の編集はだれにも知らせない）
  await withSignerTimeout(event.sign(signer, { skipContentTagging: true }));
  // 送り終わる前に、この画面の中ではすぐ新しい文にする
  authorOf.set(original.id, me);
  store(original.id, event);
  await publishFast(event, { onDelivery });
  return event;
}
