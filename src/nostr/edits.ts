// 投稿の書き直し（kind 1010、NIP の下書き「Edit short notes」。Amethyst の TextNoteModificationEvent と同じ形）。
// 1010 は ["e", 元の投稿] と、新しい本文を持つ。書いた本人（元の投稿と同じ公開鍵）の、署名を確かめたものだけを効かせる。
// 一覧に出た投稿の id を少しためてから、まとめて 1 つの REQ で聞く（行ごとに購読しない）
import { NDKEvent, NDKKind, NDKRelaySet, NDKSubscriptionCacheUsage, type NDKTag } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo } from "react";
import { create } from "zustand";

import { normalizeMentions, NotSignedInError } from "./actions";
import { ndk } from "./ndk";
import { publishFast, type Delivery } from "./publishFast";
import { relaysFor } from "./relayUse";
import { verified } from "./sigQueue";
import { rideStatsQuery, statsWatching } from "./stats";
import { AccountChangedError, withSignerTimeout } from "./signers";
import { t } from "@/i18n";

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
/** 書き直しを覚えておく投稿の数 */
const MAX_TARGETS = 800;
/** 次にまとめて聞く投稿（id → 書いた人・聞き直すか） */
const queue = new Map<string, { pubkey: string; fresh: boolean }>();
/** 聞いている投稿の書いた人（届いた 1010 が本人のものかを見る） */
const authorOf = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let timerAt = 0;
/** スレッドの主役・書き直しの履歴（すぐ聞く） */
const BATCH_MS = 400;
/**
 * 一覧の行は少し長く待つ。そのあいだに反応の数の問い合わせ（見えている行を聞く）がその投稿を聞けば、
 * 書き直しもそこに相乗りして届くので、別には聞かない（rideStatsQuery）
 */
const ROW_WAIT_MS = 1500;
const CHUNK = 150;
const WAIT_MS = 8000;
/** 書いた人がまだわからない投稿に届いた 1010（行が描かれる前に、反応の数の問い合わせで届いたもの） */
const orphans = new Map<string, NDKEvent[]>();
const MAX_ORPHANS = 300;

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
      // 覚えておく投稿の数に上限（古く覚えたものから忘れる。忘れた投稿は、また出たときに聞き直す）
      const keys = Object.keys(byTarget);
      if (keys.length > MAX_TARGETS) for (const k of keys.slice(0, keys.length - MAX_TARGETS)) {
        delete byTarget[k];
        asked.delete(k);
      }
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
  if (!author) {
    // 書いた人がわかったら（watchEdits）見直す。数に上限を付け、古いものから忘れる
    const list = orphans.get(target) ?? [];
    if (list.length < 4 && !list.some((x) => x.id === e.id)) orphans.set(target, [...list, e]);
    while (orphans.size > MAX_ORPHANS) orphans.delete(orphans.keys().next().value as string);
    return;
  }
  // 書き直せるのは、元の投稿を書いた本人だけ（ほかの人の 1010 は効かせない）
  if (e.pubkey !== author) return;
  void verified(e).then((ok) => {
    if (ok) store(target, e);
  });
}

// 反応の数の問い合わせ（一覧の見えている行）に 1010 も入れてもらう
rideStatsQuery(EDIT_KIND, consider);

function schedule(ms: number) {
  const at = Date.now() + ms;
  if (timer && timerAt <= at) return;
  if (timer) clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(flush, ms);
}

function flush() {
  timer = null;
  // 反応の数の問い合わせで聞いている（聞いた）投稿は、そこに 1010 も届くので別に聞かない
  const batch = [...queue.entries()].filter(([id, q]) => q.fresh || !statsWatching(id));
  queue.clear();
  // スレッドの主役・履歴（fresh）は、書いた人の書き込みリレー（outbox）にも聞く。
  // そのほか（引用・反応の数がまだ聞いていない行）は、ふだん読むリレーにだけ聞く（作者ごとの書き込みリレーに分かれて、
  // 反応の数より多い REQ を送っていた）
  const general = relaysFor("general");
  // ふだん読むリレーは見張り番がつないでおくので、ここではつなぎにいかない
  const rowsRelays = general.length > 0 ? NDKRelaySet.fromRelayUrls(general, ndk, false) : undefined;
  send(batch.filter(([, q]) => q.fresh), undefined);
  send(batch.filter(([, q]) => !q.fresh), rowsRelays);
}

function send(batch: [string, { pubkey: string; fresh: boolean }][], relaySet: NDKRelaySet | undefined) {
  for (let i = 0; i < batch.length; i += CHUNK) {
    const part = batch.slice(i, i + CHUNK);
    const ids = part.map(([id]) => id);
    const authors = [...new Set(part.map(([, q]) => q.pubkey))];
    const sub = ndk.subscribe(
      // 書いた本人の 1010 だけを頼む（ほかの人の 1010 をリレーに送らせない）
      { kinds: [EDIT_KIND], "#e": ids, authors, limit: 500 },
      { closeOnEose: true, cacheUsage: NDKSubscriptionCacheUsage.PARALLEL, relaySet, onEvent: consider },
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
    const early = orphans.get(n.id);
    if (early) {
      orphans.delete(n.id);
      early.forEach(consider);
    }
    if (!fresh && asked.has(n.id)) continue;
    asked.add(n.id);
    queue.set(n.id, { pubkey: n.pubkey, fresh: fresh || !!queue.get(n.id)?.fresh });
  }
  while (asked.size > MAX_ASKED) asked.delete(asked.values().next().value as string);
  while (authorOf.size > MAX_ASKED) authorOf.delete(authorOf.keys().next().value as string);
  if (queue.size > 0) schedule(fresh ? BATCH_MS : ROW_WAIT_MS);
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
// 他人が書いたタグ（空の [] など）でも投げない
const isContentTag = (name: unknown) => typeof name === "string" && (CONTENT_TAGS.has(name) || name.startsWith("noroshi-"));

/** 書き直しを当てたもの。元の投稿の id と kind はそのまま（「もっと見る」・解析した本文を投稿ごとに覚えるため） */
export type EditedView = { id?: string; kind?: number; content: string; tags: NDKTag[] };

/** 書き直しを当てた本文とタグ（書き直しがなければ元のまま） */
export function editedView(event: EditedView, edit: NDKEvent | undefined): EditedView {
  if (!edit) return event;
  const fromEdit = edit.tags.filter((t) => isContentTag(t[0]));
  const replaced = new Set(fromEdit.map((t) => t[0]));
  return { id: event.id, kind: event.kind, content: edit.content, tags: [...event.tags.filter((t) => !replaced.has(t[0])), ...fromEdit] };
}

/** いちばん新しい書き直しを当てた本文（書き直しがなければ元のまま）と、その書き直し */
export function useEditedView(event: NDKEvent | null | undefined, fresh = false): { view: EditedView | null; edit: NDKEvent | undefined; count: number } {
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
  if (!canEditAsModification(original)) throw new Error(t("この種類の投稿は、編集として出せません（消して出し直してください）"));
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
