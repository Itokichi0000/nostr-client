// 共同投稿：承認を集める・承認する・断る（タグの形と判定は collabTags.ts、仕様は docs/custom-events.md）。
//
// - 承認は、いっしょに書いた人のリポスト（kind 6）に ["noroshi-collab", "accept"] を付けたもの。
//   投稿と承認のリポストの両方の署名を verified() で確かめ、collabTags.ts の acceptsCollab が通ったものだけを置き場に入れる
// - 承認の読み込みは、noroshi-collab の付いた投稿の分だけ、少しためてまとめて聞く（行ごとに購読しない）。
//   反応の数の問い合わせ（stats.ts）がその投稿を聞くときは、そこに届いた kind 6 を見せてもらう（peekStatsQuery）ので別には聞かない
// - 断るは端末の中だけ（アカウントごと。ログアウトで forgetCollab）
import { NDKEvent, NDKRelaySet, NDKSubscriptionCacheUsage, type NDKRelay, type NostrEvent } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo } from "react";
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { t } from "@/i18n";
import { useAccount } from "./account";
import { repost } from "./actions";
import { acceptsCollab, acceptTarget, collabInvitees, isCollabAccept, orderAccepted, pendingCollaborators, COLLAB_ACCEPT, COLLAB_TAG } from "./collabTags";
import { copyOf } from "./genuineCopies";
import { ndk } from "./ndk";
import { relaysFor } from "./relayUse";
import { verified } from "./sigQueue";
import { peekStatsQuery, statsWatching } from "./stats";

type CollabState = {
  /** 投稿の id → 承認した人（確かめたもの。届いた順） */
  byNote: Record<string, string[]>;
};

export const useCollabStore = create<CollabState>()(() => ({ byNote: {} }));

/** 承認を覚えておく投稿の数（古く覚えたものから忘れる。忘れた投稿は、また出たときに聞き直す） */
const MAX_NOTES = 800;
/** 聞いている投稿（id → 投稿）。承認のリポストが、その投稿の noroshi-collab の人のものかを見るのに使う */
const notes = new Map<string, NDKEvent>();
/** 投稿がまだわからないときに届いた承認（行が描かれる前に、反応の数の問い合わせ・通知で届いたもの） */
const orphans = new Map<string, NDKEvent[]>();
const MAX_ORPHANS = 300;
/** 確かめた（確かめている）承認の「id:署名」。同じものを 2 回確かめない。署名の違う写しは別に確かめる */
const considered = new Set<string>();
const MAX_CONSIDERED = 4000;
/** もう聞いた投稿 */
const asked = new Set<string>();
/** 次にまとめて聞く投稿 */
const queue = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
/**
 * 少し長く待つ。そのあいだに反応の数の問い合わせ（見えている行を聞く）がその投稿を聞けば、
 * 承認のリポストもそこに届くので、別には聞かない（edits.ts と同じ）
 */
const ROW_WAIT_MS = 1500;
const CHUNK = 100;
const WAIT_MS = 8000;

let pending: { note: string; who: string }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** 確かめた承認を置き場に入れる（届くたびに書かず、まとめて書く） */
function store(note: string, who: string) {
  pending.push({ note, who });
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const batch = pending;
    pending = [];
    useCollabStore.setState((s) => {
      const byNote = { ...s.byNote };
      let changed = false;
      for (const { note: id, who: pk } of batch) {
        const list = byNote[id] ?? [];
        if (list.includes(pk)) continue;
        byNote[id] = [...list, pk];
        changed = true;
      }
      if (!changed) return s;
      const keys = Object.keys(byNote);
      if (keys.length > MAX_NOTES) for (const k of keys.slice(0, keys.length - MAX_NOTES)) delete byNote[k];
      return { byNote };
    });
  }, 60);
}

/** 承認のリポストと投稿を確かめてから入れる */
function check(note: NDKEvent, accept: NDKEvent) {
  if (!acceptsCollab(accept, note)) return;
  const key = `${accept.id}:${accept.sig ?? ""}`;
  if (considered.has(key)) return;
  considered.add(key);
  if (considered.size > MAX_CONSIDERED) considered.delete(considered.values().next().value as string);
  void Promise.all([verified(note), verified(accept)]).then(([a, b]) => {
    if (a && b) store(note.id, accept.pubkey);
    // 偽物だったら、あとから届く署名の違う写しを確かめられるよう、印を外す
    else considered.delete(key);
  });
}

/** 届いた kind 6 を見て、共同投稿の承認なら確かめる（通知・反応の数の問い合わせ・自分で聞いたものから呼ぶ） */
export function considerCollabAccept(raw: NDKEvent | NostrEvent, relay?: NDKRelay) {
  // 承認の印のないリポストは、ここで捨てる（反応の数の問い合わせのリポストは全部ここを通るので、NDKEvent を作る前に見る）
  if (!isCollabAccept(raw as { pubkey: string; kind?: number; tags: string[][] })) return;
  const accept = copyOf(raw, relay);
  const target = acceptTarget(accept);
  if (!target) return;
  const note = notes.get(target);
  if (note) return check(note, accept);
  const list = orphans.get(target) ?? [];
  if (list.length < 4 && !list.some((x) => x.id === accept.id && x.sig === accept.sig)) orphans.set(target, [...list, accept]);
  while (orphans.size > MAX_ORPHANS) orphans.delete(orphans.keys().next().value as string);
}

// 反応の数の問い合わせ（一覧の見えている行）に届いた kind 6 も見る
peekStatsQuery(considerCollabAccept);

function flush() {
  timer = null;
  // 反応の数の問い合わせで聞いている（聞いた）投稿は、そこに承認のリポストも届くので別に聞かない
  const ids = [...queue].filter((id) => !statsWatching(id) && notes.has(id));
  queue.clear();
  if (ids.length === 0) return;
  const general = relaysFor("general");
  // ふだん読むリレーは見張り番がつないでおくので、ここではつなぎにいかない
  const relaySet = general.length > 0 ? NDKRelaySet.fromRelayUrls(general, ndk, false) : undefined;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    // 書かれた人のリポストだけを頼む（ほかの人のリポストをリレーに送らせない）
    const authors = [...new Set(part.flatMap((id) => collabInvitees(notes.get(id))))];
    if (authors.length === 0) continue;
    const sub = ndk.subscribe(
      { kinds: [6], "#e": part, authors, limit: 200 },
      {
        closeOnEose: true,
        groupable: false,
        // 使う前に verified() で確かめるので、NDK には 1 件ずつ確かめさせない（数えるだけの購読と同じく、キャッシュにも残さない）
        skipVerification: true,
        dontSaveToCache: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        relaySet,
        onEvent: (e: NDKEvent) => considerCollabAccept(e),
        // 署名の違う写し（先の写しが偽物でも、本物を確かめられるように）
        onEventDup: (e: NDKEvent | NostrEvent, relay?: NDKRelay) => considerCollabAccept(e, relay),
      },
    );
    setTimeout(() => sub.stop(), WAIT_MS);
  }
}

/** この投稿の承認を聞く（noroshi-collab のない投稿は何もしない。少しためて 1 つの REQ にまとめる） */
export function watchCollab(note: NDKEvent) {
  if (collabInvitees(note).length === 0) return;
  if (!notes.has(note.id)) {
    notes.set(note.id, note);
    while (notes.size > MAX_NOTES) {
      const old = notes.keys().next().value as string;
      notes.delete(old);
      asked.delete(old);
    }
    const early = orphans.get(note.id);
    if (early) {
      orphans.delete(note.id);
      for (const a of early) check(note, a);
    }
  }
  if (asked.has(note.id)) return;
  asked.add(note.id);
  queue.add(note.id);
  timer ??= setTimeout(flush, ROW_WAIT_MS);
}

const NONE: string[] = [];

/**
 * この投稿の共同投稿のようす：invitees は書かれた人、accepted は承認した人（書かれた順。確かめたものだけ）、pending は承認待ち。
 * noroshi-collab のない投稿は、置き場を見ずに空を返す（一覧の行ごとに呼んでも軽い）
 */
export function useCollab(note: NDKEvent | null | undefined): { invitees: string[]; accepted: string[]; pending: string[] } {
  const invitees = useMemo(() => (note ? collabInvitees(note) : NONE), [note]);
  const has = invitees.length > 0;
  useEffect(() => {
    if (note && has) watchCollab(note);
  }, [note, has]);
  const raw = useCollabStore((s) => (has && note ? s.byNote[note.id] : undefined));
  return useMemo(() => {
    if (!has || !note) return { invitees: NONE, accepted: NONE, pending: NONE };
    const accepted = raw ? orderAccepted(note, raw) : NONE;
    return { invitees, accepted, pending: pendingCollaborators(note, accepted) };
  }, [has, note, raw, invitees]);
}

// ── 承認する・断る（いっしょに書いた人の側）

type Responses = { owner: string | null; declined: string[]; accepted: string[] };
/** 端末に覚える返事の数（古いものから忘れる） */
const MAX_RESPONSES = 300;
const keyOf = (owner: string) => `noroshi.collab.${owner}`;
const HEX64 = /^[0-9a-f]{64}$/;

export const useCollabResponses = create<Responses>()(() => ({ owner: null, declined: [], accepted: [] }));

function load(owner: string): Responses {
  try {
    const v = JSON.parse(kv.getItem(keyOf(owner)) ?? "{}") as { declined?: unknown; accepted?: unknown };
    const ids = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === "string" && HEX64.test(i)).slice(-MAX_RESPONSES) : []);
    return { owner, declined: ids(v.declined), accepted: ids(v.accepted) };
  } catch {
    return { owner, declined: [], accepted: [] };
  }
}

/** いま使っているアカウントの返事を読む（アカウントが替わったら読み直す） */
function ensureResponses(): Responses {
  const owner = useAccount.getState().pubkey ?? null;
  const cur = useCollabResponses.getState();
  if (cur.owner === owner) return cur;
  const next = owner ? load(owner) : { owner: null, declined: [], accepted: [] };
  useCollabResponses.setState(next);
  return next;
}

function saveResponses(change: (r: Responses) => Responses) {
  const cur = ensureResponses();
  if (!cur.owner) return;
  const next = change(cur);
  const trim = (list: string[]) => list.slice(-MAX_RESPONSES);
  const saved = { ...next, declined: trim(next.declined), accepted: trim(next.accepted) };
  useCollabResponses.setState(saved);
  try {
    kv.setItem(keyOf(cur.owner), JSON.stringify({ declined: saved.declined, accepted: saved.accepted }));
  } catch {
    // 保存できなくても、この画面のあいだは効く
  }
}

/** この投稿への自分の返事（"accepted"・"declined"・undefined） */
export function useCollabResponse(noteId: string | undefined): "accepted" | "declined" | undefined {
  const owner = useAccount((s) => s.pubkey) ?? null;
  const ready = useCollabResponses((s) => s.owner === owner);
  const answer = useCollabResponses((s) => (!noteId ? undefined : s.accepted.includes(noteId) ? "accepted" : s.declined.includes(noteId) ? "declined" : undefined));
  useEffect(() => {
    if (!ready) ensureResponses();
  }, [ready]);
  return ready ? answer : undefined;
}

/** 断った共同投稿の id（通知の一覧から外す） */
export function useDeclinedCollabs(): ReadonlySet<string> {
  const owner = useAccount((s) => s.pubkey) ?? null;
  const ready = useCollabResponses((s) => s.owner === owner);
  const declined = useCollabResponses((s) => s.declined);
  useEffect(() => {
    if (!ready) ensureResponses();
  }, [ready]);
  return useMemo(() => new Set(ready ? declined : NONE), [ready, declined]);
}

/**
 * 共同投稿を承認する：自分のリポスト（kind 6）に ["noroshi-collab", "accept"] を付けて出す。
 * 投稿に自分の名前が書かれているときだけ（ほかの人の投稿に「承認」を出さない）。投稿の署名は repost が確かめる
 */
export async function acceptCollab(note: NDKEvent): Promise<void> {
  const me = useAccount.getState().pubkey;
  if (!me || !collabInvitees(note).includes(me)) throw new Error(t("この投稿には、あなたがいっしょに書いた人として書かれていません"));
  const ev = await repost(note, [[COLLAB_TAG, COLLAB_ACCEPT]]);
  saveResponses((r) => ({ ...r, accepted: [...r.accepted.filter((i) => i !== note.id), note.id], declined: r.declined.filter((i) => i !== note.id) }));
  // 自分の画面では、すぐ「A と自分」にする（自分で署名したものなので、確かめはすぐ通る）
  watchCollab(note);
  considerCollabAccept(ev);
}

/** 共同投稿を断る（端末の中だけ。通知の一覧から外し、相手には何も送らない） */
export function declineCollab(noteId: string) {
  if (!HEX64.test(noteId)) return;
  saveResponses((r) => ({ ...r, declined: [...r.declined.filter((i) => i !== noteId), noteId], accepted: r.accepted.filter((i) => i !== noteId) }));
}

/** 断ったのをやめる（通知に戻す） */
export function undoDeclineCollab(noteId: string) {
  saveResponses((r) => ({ ...r, declined: r.declined.filter((i) => i !== noteId) }));
}

/** ログアウト・アカウントを外すとき（forgetAccount.ts）：そのアカウントの返事を消す */
export function forgetCollab(pubkey: string) {
  try {
    kv.removeItem(keyOf(pubkey));
  } catch {
    // 消せなくても続ける
  }
  if (useCollabResponses.getState().owner === pubkey) useCollabResponses.setState({ owner: null, declined: [], accepted: [] });
}
