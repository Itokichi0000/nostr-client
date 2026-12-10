// Kemuri（ストーリー）のコメント・リアクション・ステッカーの答え。形は storyCommentMath.ts と docs/custom-events.md の「Kemuri（ストーリー）」。
//   - みんなの Kemuri（noroshi-comments が everyone）：公開の NIP-22 コメント（kind 1111）・リアクション（kind 7）。だれでも読める
//   - 「自分にだけ」（author）・封をした Kemuri：同じ形の rumor を、上げた人にだけ封をして送る（DM と同じ deliver。自分宛ての控えは送らない）。
//     受け取りは DM の受信（dm/store.ts の decryptOne）が receiveStoryResponse に渡す。DM の一覧には出さない
//   - 読むのは useStoryComments・useStoryReactions・useStickerResults。1 つの Kemuri につき購読は 1 本（#E と #e。使う画面が数える）。
//     届いたものは verified() を通してから置く（同じ id の偽の写しが先に届いても、本物を通す：genuineGate）。
//     出すときにミュート・安全の設定（useShield("reply")）・消したもの（useDeleted）を通す
//   - 封をして届いたもの・自分が封をして送ったものは、端末に覚える（DM の封筒は一度開けたら開け直さないので、覚えないと開き直したときに消える）。
//     ログアウトで forgetStoryResponses（stories.ts の forgetStories が呼ぶ）
import { NDKEvent, NDKSubscriptionCacheUsage, type NDKSubscription } from "@nostr-dev-kit/ndk";
import { useEffect, useMemo } from "react";
import { create } from "zustand";

import { t } from "@/i18n";
import { kv } from "@/lib/kv";
import { assertNoSecret } from "@/lib/secretGuard";

import { sendFootprint } from "./dm/store";
import { genuineGate } from "./genuineCopies";
import { useDeleted } from "./hidden";
import { isMuted, useMutedPubkeys } from "./mute";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { subscribeRole } from "./relayUse";
import { useShield, type ShieldVerdict } from "./shield";
import { signEvent } from "./signers";
import {
  classifyResponse,
  isStoryResponseRumor,
  responseTarget,
  storyAnswerTags,
  storyCommentTags,
  storyReactionTags,
  tallyReactions,
  toAnswer,
  STORY_COMMENT_KIND,
  STORY_REACTION_KIND,
  type CommentParent,
  type ResponseEvent,
  type StoryResponseKind,
} from "./storyCommentMath";
import { answerContent, answerTag, tallySticker, type StickerResult, type StorySticker } from "./storyStickers";

const HEX64 = /^[0-9a-f]{64}$/;
const nowSec = () => Math.floor(Date.now() / 1000);
/** これより先の時刻のものは受け取らない */
const FUTURE_GRACE = 900;

/** Kemuri へのコメント・リアクションを送る先（stories.ts の Story から要るところだけ） */
export type StoryTarget = { id: string; pubkey: string; kind?: number; close?: boolean; comments?: "everyone" | "author" };

/** 置き場の 1 件 */
export type StoryResponse = {
  id: string;
  pubkey: string;
  createdAt: number;
  kind: number;
  content: string;
  tags: string[][];
  /** 封をして届いた・封をして送った（上げた人にしか見えない）もの */
  sealed: boolean;
  /** 公開のものの署名（コメントにハートを付けるとき、確かめたイベントとして渡す）。封をしたものにはない */
  sig?: string;
  what: StoryResponseKind;
};

type ResponsesState = {
  owner: string | null;
  /** Kemuri の id → 1 件の id → 1 件 */
  byStory: Record<string, Record<string, StoryResponse>>;
};

export const useStoryResponses = create<ResponsesState>()(() => ({ owner: null, byStory: {} }));

/** 1 つの Kemuri に置く数・覚える Kemuri の数・封をしたものを端末に覚える長さと数 */
const MAX_PER_STORY = 2000;
const MAX_STORIES = 120;
const SEALED_KEEP_SEC = 30 * 86400;
const SEALED_MAX = 3000;
const sealedKey = (owner: string) => `noroshi.stories.responses.${owner}`;

/** 封をして送る（「自分にだけ」・封をした Kemuri） */
export const sealsResponses = (s: StoryTarget) => !!s.close || s.comments === "author";

function put(storyId: string, items: StoryResponse[]) {
  if (items.length === 0) return;
  useStoryResponses.setState((st) => {
    const prev = st.byStory[storyId] ?? {};
    let next = prev;
    for (const it of items) {
      if (Object.hasOwn(next, it.id)) continue;
      if (next === prev) next = { ...prev };
      next[it.id] = it;
    }
    if (next === prev) return st;
    // 多すぎたら古いものから落とす
    const ids = Object.keys(next);
    if (ids.length > MAX_PER_STORY) {
      const keep = ids.sort((a, b) => next[b].createdAt - next[a].createdAt).slice(0, MAX_PER_STORY);
      next = Object.fromEntries(keep.map((k) => [k, next[k]]));
    }
    let byStory = { ...st.byStory, [storyId]: next };
    const stories = Object.keys(byStory);
    if (stories.length > MAX_STORIES) {
      const latest = (k: string) => Math.max(0, ...Object.values(byStory[k]).map((r) => r.createdAt));
      const keep = stories.sort((a, b) => latest(b) - latest(a)).slice(0, MAX_STORIES);
      byStory = Object.fromEntries(keep.map((k) => [k, byStory[k]]));
    }
    return { byStory };
  });
}

function makeItem(storyId: string, ev: ResponseEvent & { id: string }, sealed: boolean): StoryResponse | null {
  const what = classifyResponse(storyId, ev);
  if (!what) return null;
  const now = nowSec();
  return {
    id: ev.id,
    pubkey: ev.pubkey,
    createdAt: Math.min(ev.created_at ?? now, now + FUTURE_GRACE),
    kind: ev.kind ?? 0,
    content: ev.content,
    tags: ev.tags,
    sealed,
    ...(!sealed && typeof ev.sig === "string" ? { sig: ev.sig } : null),
    what,
  };
}

// ─── 封をしたもの（端末に覚える） ───────────────────────────

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveSealedSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const { owner, byStory } = useStoryResponses.getState();
    if (!owner) return;
    const floor = nowSec() - SEALED_KEEP_SEC;
    const list: { s: string; r: Omit<StoryResponse, "what"> }[] = [];
    for (const [s, items] of Object.entries(byStory))
      for (const r of Object.values(items)) {
        if (!r.sealed || r.createdAt < floor) continue;
        const { what: _w, ...rest } = r;
        list.push({ s, r: rest });
      }
    list.sort((a, b) => b.r.createdAt - a.r.createdAt);
    try {
      kv.setItem(sealedKey(owner), JSON.stringify(list.slice(0, SEALED_MAX)));
    } catch {}
  }, 800);
}

/** アカウントが替わったら置き場を替える（覚えた封をしたものを読む） */
function ensureOwner(owner: string) {
  if (useStoryResponses.getState().owner === owner) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  useStoryResponses.setState({ owner, byStory: {} });
  let raw: unknown = [];
  try {
    raw = JSON.parse(kv.getItem(sealedKey(owner)) ?? "[]");
  } catch {}
  if (!Array.isArray(raw)) return;
  const groups = new Map<string, StoryResponse[]>();
  for (const x of raw as { s?: unknown; r?: Record<string, unknown> }[]) {
    const s = x?.s;
    const r = x?.r;
    if (typeof s !== "string" || !HEX64.test(s) || !r || typeof r.id !== "string" || typeof r.pubkey !== "string") continue;
    if (!Array.isArray(r.tags) || typeof r.content !== "string") continue;
    const item = makeItem(s, { id: r.id, pubkey: r.pubkey, kind: Number(r.kind), content: r.content, tags: r.tags as string[][], created_at: Number(r.createdAt) }, true);
    if (!item) continue;
    const list = groups.get(s) ?? [];
    list.push(item);
    groups.set(s, list);
  }
  for (const [s, list] of groups) put(s, list);
}

const currentOwner = () => ndk.signer?.pubkey ?? ndk.activeUser?.pubkey ?? null;

/**
 * DM の受信から：封をして届いた rumor のうち、Kemuri へのコメント・答え・リアクション（dm/store.ts の decryptOne が渡す）。
 * 差出人は封（seal）の署名で確かめた rumor.pubkey。宛先（p）に自分のいないもの・ミュートした人のもの・自分のものは置かない。
 * 置いたら true（DM の一覧には入れない）
 */
export function receiveStoryResponse(owner: string, rumor: ResponseEvent & { id: string }): boolean {
  if (!isStoryResponseRumor(rumor)) return false;
  // Kemuri へのものとわかったら、置かなくても DM には入れない
  if (rumor.pubkey === owner || isMuted(rumor.pubkey)) return true;
  if (!rumor.tags.some((t) => t[0] === "p" && t[1] === owner)) return true;
  const storyId = responseTarget(rumor);
  if (!storyId) return true;
  ensureOwner(owner);
  const item = makeItem(storyId, rumor, true);
  if (!item) return true;
  put(storyId, [item]);
  saveSealedSoon();
  return true;
}

/** ログアウトで、覚えた封をしたコメント・答え・リアクションを消す */
export function forgetStoryResponses(owner: string) {
  if (useStoryResponses.getState().owner === owner) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    useStoryResponses.setState({ owner: null, byStory: {} });
  }
  kv.removeItem(sealedKey(owner));
}

// ─── 購読（1 つの Kemuri に 1 本。使う画面が数える） ─────────────────────

type Watch = { refs: number; sub: NDKSubscription | null; stopTimer: ReturnType<typeof setTimeout> | null };
const watches = new Map<string, Watch>();

function startWatch(story: StoryTarget): Watch {
  const w: Watch = { refs: 0, sub: null, stopTimer: null };
  const gate = genuineGate((e) => {
    if (!e.id || e.pubkey === undefined) return;
    if ((e.created_at ?? 0) > nowSec() + FUTURE_GRACE) return;
    const item = makeItem(story.id, e.rawEvent() as ResponseEvent & { id: string }, false);
    if (item) put(story.id, [item]);
  }, MAX_PER_STORY);
  w.sub = subscribeRole(
    [
      { kinds: [STORY_COMMENT_KIND], "#E": [story.id], limit: 500 },
      { kinds: [STORY_REACTION_KIND], "#e": [story.id], limit: 500 },
    ],
    {
      closeOnEose: false,
      cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
      // 確かめるのは genuineGate（verified()）。確かめていないものを端末のキャッシュに入れない
      skipVerification: true,
      dontSaveToCache: true,
      onEvent: (e, relay) => {
        // 形の合わないものは、署名を確かめる前に落とす
        if (!classifyResponse(story.id, e.rawEvent() as ResponseEvent)) return;
        gate.event(e, relay);
      },
      onEventDup: (e, relay) => gate.dup(e, relay),
    },
    "general",
  );
  return w;
}

/** 1 つの Kemuri の公開のコメント・リアクションを聞く（封をする Kemuri では聞かない）。返す関数で止める */
export function watchStoryResponses(story: StoryTarget | null | undefined): () => void {
  if (!story || !HEX64.test(story.id) || sealsResponses(story)) return () => {};
  const owner = currentOwner();
  if (owner) ensureOwner(owner);
  let w = watches.get(story.id);
  if (!w) {
    w = startWatch(story);
    watches.set(story.id, w);
  }
  if (w.stopTimer) {
    clearTimeout(w.stopTimer);
    w.stopTimer = null;
  }
  const watch = w;
  watch.refs += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    watch.refs -= 1;
    if (watch.refs > 0) return;
    // 同じ画面のほかの部品・次の Kemuri への切り替えで、すぐ呼び直されたときは止めない
    watch.stopTimer = setTimeout(() => {
      if (watch.refs > 0 || watches.get(story.id) !== watch) return;
      watches.delete(story.id);
      watch.sub?.stop();
    }, 1500);
  };
}

function useWatch(story: StoryTarget | null | undefined) {
  const id = story?.id;
  const sealed = story ? sealsResponses(story) : true;
  useEffect(() => {
    if (!story) return;
    return watchStoryResponses(story);
    // 同じ Kemuri なら作り直さない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, sealed]);
}

// ─── 読む ───────────────────────────────────────────

const EMPTY: Record<string, StoryResponse> = {};

/** 出してよいか（ミュート・消したもの）。自分のものはいつも出す */
function visible(r: StoryResponse, me: string | null, muted: Set<string>, deleted: Record<string, true>, author: string): boolean {
  if (deleted[r.id]) return false;
  // 封をして届いたもの（「自分にだけ」）は、自分の Kemuri のものだけ出す。宛先の Kemuri（E・e）は送った人が好きに書けるので、
  // 他人の Kemuri の id を書いて、その Kemuri のコメント・答えに見せかけられていた
  if (r.sealed && r.pubkey !== me && author !== me) return false;
  if (r.pubkey === me) return true;
  return !muted.has(r.pubkey);
}

export type StoryComment = {
  id: string;
  pubkey: string;
  createdAt: number;
  text: string;
  /** 返信先のコメントの id（Kemuri への直接のコメントは null） */
  parent: string | null;
  sealed: boolean;
  /** 安全の設定でたたむもの（押すと見える）。null は出す */
  folded: string[] | null;
  /** 返信を送るとき・安全の設定に渡す形 */
  event: NDKEvent;
};

/**
 * Kemuri のコメント（答えは除く。古い順）。ミュート・安全の設定（useShield("reply")）・消したものを通す。
 * 「自分にだけ」・封をした Kemuri では、上げた人には届いたもの、ほかの人には自分が送ったものだけ
 */
export function useStoryComments(story: StoryTarget | null | undefined): StoryComment[] {
  useWatch(story);
  const items = useStoryResponses((s) => (story ? (s.byStory[story.id] ?? EMPTY) : EMPTY));
  const owner = useStoryResponses((s) => s.owner);
  const muted = useMutedPubkeys();
  const deleted = useDeleted((s) => s.ids);
  const author = story?.pubkey ?? "";
  const shield = useShield("reply");
  return useMemo(() => {
    const out: StoryComment[] = [];
    for (const r of Object.values(items)) {
      if (r.what.type !== "comment" || !visible(r, owner, muted, deleted, author)) continue;
      const event = new NDKEvent(undefined, { id: r.id, pubkey: r.pubkey, kind: r.kind, content: r.content, tags: r.tags, created_at: r.createdAt, sig: r.sig ?? "" });
      const verdict: ShieldVerdict = r.pubkey === owner ? null : shield(event);
      if (verdict?.mode === "hide") continue;
      out.push({ id: r.id, pubkey: r.pubkey, createdAt: r.createdAt, text: r.what.text, parent: r.what.parent, sealed: r.sealed, folded: verdict ? verdict.reasons : null, event });
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  }, [items, owner, muted, deleted, author, shield]);
}

export type StoryReactions = {
  /** 中身（絵文字・:shortcode:・+）ごとの数 */
  counts: Record<string, number>;
  /** カスタム絵文字の画像（中身 → https の URL） */
  urls: Record<string, string>;
  total: number;
  people: number;
  /** 自分が付けた中身 */
  mine: string[];
  /** 新しい順（反応が流れる演出・一覧に使う）。人の名前と一緒に出すので、確かめたもの・ミュートしていない人だけ */
  recent: { id: string; pubkey: string; content: string; emojiUrl: string | null; createdAt: number }[];
};

/** Kemuri のリアクション（1 人につき同じ中身は 1 つ） */
export function useStoryReactions(story: StoryTarget | null | undefined): StoryReactions {
  useWatch(story);
  const items = useStoryResponses((s) => (story ? (s.byStory[story.id] ?? EMPTY) : EMPTY));
  const owner = useStoryResponses((s) => s.owner);
  const muted = useMutedPubkeys();
  const deleted = useDeleted((s) => s.ids);
  const author = story?.pubkey ?? "";
  return useMemo(() => {
    const list: StoryReactions["recent"] = [];
    for (const r of Object.values(items)) {
      if (r.what.type !== "reaction" || !visible(r, owner, muted, deleted, author)) continue;
      list.push({ id: r.id, pubkey: r.pubkey, content: r.what.content, emojiUrl: r.what.emojiUrl, createdAt: r.createdAt });
    }
    list.sort((a, b) => b.createdAt - a.createdAt);
    const tally = tallyReactions(list, owner);
    return { ...tally, recent: list.slice(0, 50) };
  }, [items, owner, muted, deleted, author]);
}

/** ステッカーの答えの集計（1 人いちばん新しいもの）。「自分にだけ」の Kemuri では、ほかの人には自分の答えしか見えない */
export function useStickerResults(story: StoryTarget | null | undefined, sticker: StorySticker | null | undefined): StickerResult {
  useWatch(story);
  const items = useStoryResponses((s) => (story ? (s.byStory[story.id] ?? EMPTY) : EMPTY));
  const owner = useStoryResponses((s) => s.owner);
  const muted = useMutedPubkeys();
  const deleted = useDeleted((s) => s.ids);
  const author = story?.pubkey ?? "";
  return useMemo(() => {
    if (!sticker) return { type: "none" } as const;
    const answers = [];
    for (const r of Object.values(items)) {
      if (r.what.type !== "answer" || r.what.sticker !== sticker.id || !visible(r, owner, muted, deleted, author)) continue;
      answers.push(toAnswer(r, r.what));
    }
    return tallySticker(sticker, answers, owner);
  }, [items, owner, muted, deleted, author, sticker]);
}

// ─── 送る ───────────────────────────────────────────

/** 送る中身（rumor・公開のイベント）を作って、公開か封をするかで送る。送れたら置き場にも置く */
async function send(story: StoryTarget, kind: number, content: string, tags: string[][]): Promise<void> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new Error(t("署名方式でログインすると使えます"));
  if (!HEX64.test(story.id) || !HEX64.test(story.pubkey)) throw new Error(t("この Kemuri には送れません"));
  // 秘密鍵の入った文は送らない（封をする rumor は signEvent を通らないので、ここで止める）
  assertNoSecret(content, ...tags.flatMap((x) => x.slice(1)));
  ensureOwner(me);
  const at = nowSec();
  if (sealsResponses(story)) {
    if (story.pubkey === me) throw new Error(t("自分の Kemuri には、ここから送れません"));
    const rumor = new NDKEvent(ndk, { kind, content, tags, created_at: at, pubkey: me });
    rumor.id = rumor.getEventHash();
    const ok = await sendFootprint(rumor, story.pubkey, []);
    if (!ok) throw new Error(t("届けられませんでした。少し待ってからもう一度お試しください"));
    const item = makeItem(story.id, { ...rumor.rawEvent(), id: rumor.id }, true);
    if (item) {
      put(story.id, [item]);
      saveSealedSoon();
    }
    return;
  }
  const ev = new NDKEvent(ndk, { kind, content, tags, created_at: at, pubkey: me });
  await signEvent(ev);
  await publishFast(ev);
  const item = makeItem(story.id, { ...ev.rawEvent(), id: ev.id }, false);
  if (item) put(story.id, [item]);
}

/** Kemuri にコメントする（parent を渡すと、そのコメントへの返信） */
export async function commentOnStory(story: StoryTarget, text: string, parent?: CommentParent | null): Promise<void> {
  const body = text.trim();
  if (!body) throw new Error(t("コメントを入力してください"));
  await send(story, STORY_COMMENT_KIND, body.slice(0, 1000), storyCommentTags(story, parent ?? null));
}

/** Kemuri にリアクションする（content は絵文字。カスタム絵文字は :shortcode: と画像の URL）。同じ中身を付けていれば何もしない */
export async function reactToStory(story: StoryTarget, content: string, emoji?: { shortcode: string; url: string }): Promise<void> {
  const me = ndk.signer?.pubkey;
  const label = content.trim() || "+";
  const items = useStoryResponses.getState().byStory[story.id] ?? EMPTY;
  if (me && Object.values(items).some((r) => r.pubkey === me && r.what.type === "reaction" && r.what.content === label)) return;
  const tags = storyReactionTags(story);
  if (emoji && /^[A-Za-z0-9_-]{1,64}$/.test(emoji.shortcode) && /^https:\/\//.test(emoji.url)) tags.push(["emoji", emoji.shortcode, emoji.url]);
  await send(story, STORY_REACTION_KIND, label, tags);
}

/** ステッカーに答える（poll・quiz は選んだ番号、slider は 0〜100、question は答えの文） */
export async function answerSticker(story: StoryTarget, sticker: StorySticker, value: number | string): Promise<void> {
  const tag = answerTag(sticker, value);
  if (!tag) throw new Error(t("この答えは送れません"));
  const content = answerContent(sticker, value);
  if (sticker.type === "question" && !content) throw new Error(t("答えを入力してください"));
  await send(story, STORY_COMMENT_KIND, content, storyAnswerTags(story, tag));
}
