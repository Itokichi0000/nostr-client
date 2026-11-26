// 投稿ごとの反応の数（返信・リポスト・いいね・Zap）。表示中の投稿 ID をまとめて 1 回の購読で数える
import {
  NDKEvent,
  NDKKind,
  NDKRelaySet,
  NDKSubscriptionCacheUsage,
  type NDKRelay,
  type NDKSubscription,
  type NDKSubscriptionOptions,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";
import { create } from "zustand";

import { isMediaUrl } from "@/lib/mediaUrl";
import { isHex64 } from "@/lib/nip19Safe";
import { rapidCount } from "@/lib/play/reactMath";
import { idMatchesContent } from "./eventIdFix";
import { ndk } from "./ndk";
import { relaysFor } from "./relayUse";
import { verified } from "./sigQueue";
import { checkZapRequest, previewZapReceipt, type ZapInfo } from "./zapReceipt";
import { zapRecipientsOf, type ZapVerdict } from "./zapRecipients";
import { noticeEmojis } from "@/lib/play/emojiDexStore";

export type NoteStats = {
  replies: number;
  reposts: number;
  likes: number;
  zapSats: number;
  /**
   * 確かめられなかった Zap の数（受領を書いたのが受け取った人の Zap のサーバーか、聞けなかった・聞かない設定のもの）。
   * 額は zapSats に足さない（だれでも書ける受領の額なので）。画面は「?」として出す
   */
  zapUnverified?: number;
  likedByMe: boolean;
  repostedByMe: boolean;
  /** 自分のリポスト（取り消すときに消すイベント） */
  myRepostId?: string;
  zappedByMe: boolean;
  /**
   * 自分のリアクション：表示の中身（♥ や :shortcode:）ごとに、取り消すときに消すイベントと送った中身。
   * 1 つの投稿にいくつも付けられる（Nostr の kind 7 は 1 つずつのイベントなので、同じ投稿に何個でも出せる）
   */
  mine: Record<string, { id?: string; content: string; n?: number }>;
  /** リアクションの中身ごとの数（+ は ♥ として数える） */
  emojis: Record<string, number>;
  /** カスタム絵文字のリアクション（:shortcode:）の画像（署名を確かめたリアクション・自分のものから。読むときは Object.hasOwn で） */
  emojiUrls: Record<string, string>;
  /** リアクションの中身ごとの、押した人（自分のほか、署名を確かめた 4 人まで）。「押した人の顔」の表示に使う */
  emojiBy: Record<string, string[]>;
  /** 連打リアクション（遊び機能 rapidReact）：中身ごとの、noroshi-count の回数の合計（2 回から。lib/play/reactMath.ts の rapidCount） */
  rapid?: Record<string, number>;
};

const EMPTY: NoteStats = {
  replies: 0,
  reposts: 0,
  likes: 0,
  zapSats: 0,
  likedByMe: false,
  repostedByMe: false,
  zappedByMe: false,
  mine: {},
  emojis: {},
  emojiUrls: {},
  emojiBy: {},
};

/** 自分のリアクションの中身（表示用。新しく付けた順） */
export const myLabels = (s: NoteStats): string[] => Object.keys(s.mine ?? {});

/** 盛り上がりの点（ハイライト・右の列の話題）。Zap は額が大きくても点が伸びすぎないように平方根にする */
export function heat(s: NoteStats | undefined): number {
  if (!s) return 0;
  return s.likes + s.reposts * 2 + s.replies + Math.sqrt(s.zapSats) / 3;
}

/** リアクションの中身を表示用にそろえる（+ と空は ♥、:shortcode: はそのまま） */
export function reactionLabel(content: string): string {
  const c = content.trim();
  if (c === "" || c === "+") return "♥";
  // 他人が書いた中身なので、長すぎるものは切る（:shortcode: と絵文字が入る長さ）
  const chars = [...c];
  return chars.length > 32 ? chars.slice(0, 32).join("") : c;
}

/**
 * 数えるのに使う形がそろっているか（NDK の形の確かめ（isValid）を飛ばした購読に届いたもの。他人が送った形の壊れたもので、
 * 数えるところ・相乗りの受け手が投げないように）
 */
function wellFormed(e: NDKEvent): boolean {
  if (typeof e.kind !== "number" || typeof e.content !== "string" || !isHex64(e.pubkey) || !Array.isArray(e.tags)) return false;
  for (const t of e.tags) if (!Array.isArray(t)) return false;
  return true;
}

/** 数の表に足す（「constructor」などの名前のリアクションで、Object の持ち物を数に混ぜない） */
const countOf = (table: Record<string, number>, key: string) => (Object.hasOwn(table, key) ? table[key] : 0);

/** 押した人を覚えておく数（リアクションの中身ごと） */
const FACES = 4;

type StatsState = { byId: Record<string, NoteStats> };

export const useStatsStore = create<StatsState>()(() => ({ byId: {} }));

export function useNoteStats(id: string): NoteStats {
  return useStatsStore((s) => s.byId[id] ?? EMPTY);
}

/** 自分の操作の結果を先に数へ反映する（送信に失敗したら戻す） */
export function bumpStats(id: string, fn: (s: NoteStats) => NoteStats) {
  // まとめて書く前の反応があれば先に書く（あとから古い下書きで上書きしないように）
  flushNow();
  useStatsStore.setState((st) => ({ byId: { ...st.byId, [id]: fn(st.byId[id] ?? EMPTY) } }));
}

/**
 * 届いた反応は、1 件ずつではなくまとめて書く（人気の投稿では数千件届き、1 件ごとに書くと全部の行が
 * そのたびに描き直されて画面が数秒止まっていた）。
 * 書くのは 0.2 秒に 1 回まで（Amethyst も数の表示を 200ms に 1 回にしている）。前の 60ms では、反応が届き続けると
 * 投稿の下の数の部品が 1 秒に十数回描き直されていた。自分で押したものは bumpStats がすぐ書く
 */
let pending: Record<string, NoteStats> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_MS = 200;

function draft(id: string): NoteStats {
  pending ??= {};
  let cur = pending[id];
  if (!cur) {
    const base = useStatsStore.getState().byId[id] ?? EMPTY;
    cur = { ...base, emojis: { ...base.emojis }, emojiUrls: { ...base.emojiUrls }, emojiBy: { ...base.emojiBy } };
    pending[id] = cur;
  }
  return cur;
}

function flushNow() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  const p = pending;
  pending = null;
  if (p) useStatsStore.setState((st) => ({ byId: { ...st.byId, ...p } }));
}

function scheduleFlush() {
  if (!flushTimer) flushTimer = setTimeout(flushNow, FLUSH_MS);
}

/** 数えている投稿（入れた順）。上限を超えたら古いものから忘れる（一覧から落ちた投稿の数を持ち続けない） */
const watched = new Set<string>();
/** 投稿ごとの、数えた反応の id（同じ反応をいくつものリレーから受け取っても 1 回だけ数える） */
const countedBy = new Map<string, Set<string>>();
/** 自分で送った反応（先に数へ足したもの。あとで届いても数えない） */
const mine = new Set<string>();
/** 数えておく投稿の数の上限。一覧の上限（useNoteFeed の MAX_EVENTS）より十分大きく */
const MAX_WATCHED = 2000;
const FORGET_AT_ONCE = 400;

/** 古い投稿の数を忘れる（数えた反応の記録も一緒に。また出てきたら数え直す） */
function forgetOldest() {
  if (watched.size <= MAX_WATCHED) return;
  const drop: string[] = [];
  for (const id of watched) {
    drop.push(id);
    if (drop.length >= FORGET_AT_ONCE) break;
  }
  forget(drop);
}

/** 投稿の数と、数えた記録を忘れる（また出てきたら数え直す） */
function forget(drop: string[]) {
  if (drop.length === 0) return;
  for (const id of drop) {
    watched.delete(id);
    shallow.delete(id);
    countedBy.delete(id);
    optimisticZaps.delete(id);
    askedAt.delete(id);
    authorOf.delete(id);
    postOf.delete(id);
    zapRecipients.delete(id);
    dropCandidates(id);
    checks.delete(id);
    wanted.delete(id);
  }
  if (pending) for (const id of drop) delete pending[id];
  useStatsStore.setState((st) => {
    const byId = { ...st.byId };
    for (const id of drop) delete byId[id];
    return { byId };
  });
}

/**
 * keep にない投稿の数・数えた記録を忘れる（端末のメモリが足りないとき。lib/memoryTrim.ts の onMemoryPressure から呼ぶ）。
 * 忘れた投稿がまた画面に出たら、数え直す
 */
export function trimStats(keep: Set<string>) {
  forget([...watched].filter((id) => !keep.has(id)));
}

/** 投稿ごとの、最後に数を聞いた時刻（秒）。聞き直すときは、ここから後の分だけを聞く */
const askedAt = new Map<string, number>();
/** 投稿の作者（わかるときだけ。作者の受け取りリレーにも聞く） */
const authorOf = new Map<string, string>();
/**
 * 数えている投稿そのもの（watchStats に投稿を渡したとき）。Zap の受領の受け取った人が、投稿の作者・zap タグの人かを見るため。
 * authorOf（リポストの p タグから作ることもある＝リポストした人が書ける）は使わない
 */
const postOf = new Map<string, NDKEvent>();
/** 投稿の Zap を受け取れる人（作者と zap タグの人。中身から計算した id が合う投稿からだけ作る）。null は投稿が偽物 */
const zapRecipients = new Map<string, string[] | null>();

/** 数え直した回数。前のアカウントのときに始めた購読から遅れて届いた反応は数えない */
let generation = 0;

/** アカウントを切り替えたときに数え直す（「自分がいいね済み」などは人ごとに違う） */
export function resetStats() {
  generation += 1;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  pending = null;
  watched.clear();
  shallow.clear();
  countedBy.clear();
  mine.clear();
  optimisticZaps.clear();
  askedAt.clear();
  authorOf.clear();
  postOf.clear();
  zapRecipients.clear();
  candidates.clear();
  candidateCount = 0;
  checks.clear();
  wanted.clear();
  pumping.clear();
  stopAllStatsSubs();
  useStatsStore.setState({ byId: {} });
}

/** 自分で送った反応を、あとで購読から届いたときに二重に数えないようにする */
export function markCounted(eventId: string) {
  mine.add(eventId);
  // 自分の反応は少ないが、念のため増え続けないようにする
  if (mine.size > 2000) mine.delete(mine.values().next().value as string);
}

/**
 * 自分の Zap で先に足した sats（投稿ごと）。Zap の受領（kind 9735）は相手のウォレットが作るので、
 * 送った時点では id がわからない。あとで自分の受領が届いたら、先に足した分から引いて二重に数えない
 */
const optimisticZaps = new Map<string, number>();

export function bumpZapStats(id: string, sats: number) {
  optimisticZaps.set(id, (optimisticZaps.get(id) ?? 0) + sats);
  bumpStats(id, (s) => ({ ...s, zapSats: s.zapSats + sats, zappedByMe: true }));
}
/**
 * 1 回の問い合わせで数える投稿の数。多いとリレーの返す上限（500 件ほど）で反応が切れて数が減るので、小さく分ける。
 * まとめ（groupable）もしない。NDK が同じ時に出した問い合わせを 1 つにまとめてしまい、分けた意味がなくなるため
 */
const CHUNK = 25;

/**
 * 反応が向いている投稿（数えている投稿のうちの 1 つ）。
 * 返信は reply 印の e タグ（なければ root 印、印がなければ最後の e タグ）。mention 印（古い形式の引用）は返信ではない。
 * リアクション・リポスト・Zap は最後の e タグ
 */
function targetIds(event: NDKEvent): string[] {
  const eTags = event.tags.filter((t) => t[0] === "e" && t[1]);
  let target: string[] | undefined;
  if (event.kind === NDKKind.Text) {
    const marked = eTags.some((t) => t[3]);
    target = marked ? (eTags.find((t) => t[3] === "reply") ?? eTags.find((t) => t[3] === "root")) : eTags.at(-1);
  } else {
    target = eTags.at(-1);
  }
  return target && watched.has(target[1]) ? [target[1]] : [];
}

/**
 * 押した人の顔・カスタム絵文字の画像は、署名を確かめたリアクションからだけ出す（2026-11-03 の点検）。
 * 数える購読は署名を確かめないので、そのまま使うと、リレーひとつで押していない人の顔・名前（「〇〇 ほか」）を出せ、
 * :x: の画像をほかの絵に差し替えられた。顔・画像のもとになりそうなリアクションを投稿ごとに少しだけ取っておき、
 * 画面に出ている投稿（Reactions が wantReactionDetail で知らせる）の分だけ、要る数まで 1 つずつ確かめる
 * （iPhone では 1 件 10ms ほどかかるので、数えた全部は確かめない）
 */
type Candidate = { event: NDKEvent; label: string; url?: string };
const candidates = new Map<string, Candidate[]>();
let candidateCount = 0;
/** 1 つの投稿に取っておく数・全部で取っておく数・1 つの投稿で確かめる回数の上限（偽物をたくさん送られても確かめ続けない） */
const MAX_CANDIDATES = 16;
const MAX_ALL_CANDIDATES = 3000;
const MAX_CHECKS = 24;
const checks = new Map<string, number>();
/** 顔・画像がほしい投稿（true なら顔も） */
const wanted = new Map<string, boolean>();
/** いま確かめている投稿 */
const pumping = new Set<string>();

/** このリアクションを確かめると何が足りるか：check（いま確かめる）・keep（顔が要るようになったら）・drop（もう要らない） */
function needOf(c: Candidate, s: NoteStats, faces: boolean): "check" | "keep" | "drop" {
  const by = Object.hasOwn(s.emojiBy, c.label) ? s.emojiBy[c.label] : [];
  const face = by.length < FACES && !by.includes(c.event.pubkey);
  const image = !!c.url && !Object.hasOwn(s.emojiUrls, c.label);
  if (image || (face && faces)) return "check";
  return face ? "keep" : "drop";
}

/** いまの数（まとめて書く前のものも） */
const peek = (id: string): NoteStats => pending?.[id] ?? useStatsStore.getState().byId[id] ?? EMPTY;

function keepCandidate(id: string, c: Candidate, cur: NoteStats) {
  if (needOf(c, cur, true) === "drop" || candidateCount >= MAX_ALL_CANDIDATES || (checks.get(id) ?? 0) >= MAX_CHECKS) return;
  const list = candidates.get(id) ?? [];
  if (list.length >= MAX_CANDIDATES || list.some((o) => o.label === c.label && o.event.pubkey === c.event.pubkey)) return;
  list.push(c);
  candidates.set(id, list);
  candidateCount += 1;
  if (wanted.has(id)) pump(id);
}

function dropCandidates(id: string) {
  candidateCount -= candidates.get(id)?.length ?? 0;
  candidates.delete(id);
}

/** 取っておいたリアクションを、要るものだけ 1 つずつ確かめて、顔・画像に足す */
function pump(id: string) {
  if (pumping.has(id)) return;
  const gen = generation;
  pumping.add(id);
  const next = () => {
    // 数え直したあとは何もしない（resetStats が pumping を空にした。あとから始めた同じ投稿の確かめを止めない）
    if (gen !== generation) return;
    const list = candidates.get(id);
    if (!watched.has(id) || !list || (checks.get(id) ?? 0) >= MAX_CHECKS) {
      pumping.delete(id);
      return;
    }
    const s = peek(id);
    const faces = wanted.get(id) === true;
    let pick: Candidate | undefined;
    for (let i = 0; i < list.length; ) {
      const need = needOf(list[i], s, faces);
      if (need === "keep") i += 1;
      else {
        const [c] = list.splice(i, 1);
        candidateCount -= 1;
        if (need === "check") {
          pick = c;
          break;
        }
      }
    }
    if (list.length === 0) candidates.delete(id);
    if (!pick) {
      pumping.delete(id);
      return;
    }
    const c = pick;
    checks.set(id, (checks.get(id) ?? 0) + 1);
    // 顔・絵文字の画像は少し遅れて出てもよいので、後回しの列で確かめる（画面に出す投稿の確かめを待たせない）
    void verified(c.event, false).then((ok) => {
      if (ok && gen === generation && watched.has(id)) {
        const cur = draft(id);
        const by = Object.hasOwn(cur.emojiBy, c.label) ? cur.emojiBy[c.label] : [];
        if (by.length < FACES && !by.includes(c.event.pubkey)) cur.emojiBy[c.label] = [...by, c.event.pubkey];
        if (c.url && !Object.hasOwn(cur.emojiUrls, c.label)) cur.emojiUrls[c.label] = c.url;
        scheduleFlush();
        // 絵文字図鑑（遊び機能 emojiDex）：確かめたリアクションのカスタム絵文字
        if (c.url) noticeEmojis(c.event.tags);
      }
      next();
    });
  };
  next();
}

/**
 * 画面に出ている投稿の、押した人の顔（faces）・カスタム絵文字の画像を確かめて出す（NoteRow の Reactions が呼ぶ）。
 * 顔を出さない並べ方では、画像の要るものだけを確かめる
 */
export function wantReactionDetail(id: string, faces: boolean) {
  if (!watched.has(id)) return;
  wanted.set(id, faces || wanted.get(id) === true);
  pump(id);
}

/**
 * Zap の受領を信じてよいか（受領の署名・書いたのが受け取った人の Zap のサーバーか。zapProvider.ts）。
 * zapProvider.ts → wallet.ts → このファイルと読み込みの輪になるので、使うときに読む
 */
function zapReceiptTrusted(event: NDKEvent, recipients: readonly string[] | null): Promise<ZapVerdict> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { zapReceiptVerdict } = require("./zapProvider") as typeof import("./zapProvider");
  return zapReceiptVerdict(event, recipients, false).catch((): ZapVerdict => "bad");
}

/** メモリに覚えている投稿（画面に出したもの・取り寄せたもの）。読み込みの輪にならないよう、使うときに読む */
function knownPost(id: string): NDKEvent | undefined {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { peekNote } = require("./eventCache") as typeof import("./eventCache");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { peekLoaded } = require("./eventLoader") as typeof import("./eventLoader");
  return peekNote(id) ?? peekLoaded(id);
}

/**
 * 投稿 id の Zap を受け取れる人。投稿がまだわからないときは null（その受領は「確かめられない」）。
 * 中身から計算した id が合う投稿の作者だけを使う（id は作者の公開鍵も含めて計算するので、偽の写しで作者を差し替えられない）
 */
function zapRecipientsFor(id: string): string[] | null {
  const held = zapRecipients.get(id);
  if (held !== undefined) return held;
  const post = postOf.get(id) ?? knownPost(id);
  if (!post) return null;
  const list = post.id === id && idMatchesContent(post) ? zapRecipientsOf(post) : null;
  // 偽の写しだったときは覚えない（あとで本物の写しが渡されたら、そちらで作る）
  if (list) zapRecipients.set(id, list);
  return list;
}

function countZap(id: string, zap: ZapInfo, seen: Set<string>, me: string | null) {
  // 同じ Zap リクエストを包み直した受領（id だけ違う）は 1 回だけ数える
  const requestKey = `zapreq:${zap.requestId}`;
  if (seen.has(requestKey)) return;
  seen.add(requestKey);
  const cur = draft(id);
  // 先に「確かめられない」で数えた同じ Zap が、あとで確かめられた
  if (seen.has(`zapunv:${zap.requestId}`) && (cur.zapUnverified ?? 0) > 0) cur.zapUnverified = (cur.zapUnverified ?? 0) - 1;
  const sats = zap.sats;
  const mine = !!me && zap.sender === me;
  const ahead = mine ? (optimisticZaps.get(id) ?? 0) : 0;
  // 先に足しておいた自分の Zap なら、その分は足さない
  if (ahead > 0 && sats <= ahead) optimisticZaps.set(id, ahead - sats);
  else cur.zapSats += sats;
  if (mine) cur.zappedByMe = true;
}

/** 確かめられなかった Zap：額は足さず、数だけ（同じ Zap リクエストは 1 回。あとで確かめられたものとも重ねない） */
function countUnverifiedZap(id: string, zap: ZapInfo, seen: Set<string>) {
  const requestKey = `zapreq:${zap.requestId}`;
  const unverifiedKey = `zapunv:${zap.requestId}`;
  if (seen.has(requestKey) || seen.has(unverifiedKey)) return;
  seen.add(unverifiedKey);
  const cur = draft(id);
  cur.zapUnverified = (cur.zapUnverified ?? 0) + 1;
}

function apply(event: NDKEvent, me: string | null) {
  const targets = targetIds(event);
  if (targets.length === 0 || mine.has(event.id)) return;
  const seen = countedBy.get(targets[0]) ?? new Set<string>();
  if (seen.has(event.id)) return;
  seen.add(event.id);
  countedBy.set(targets[0], seen);

  {
    for (const id of targets) {
      const cur = draft(id);
      switch (event.kind) {
        case NDKKind.Text:
          cur.replies += 1;
          break;
        case NDKKind.Repost:
        case NDKKind.GenericRepost:
          cur.reposts += 1;
          if (event.pubkey === me) {
            cur.repostedByMe = true;
            cur.myRepostId = event.id;
          }
          break;
        case NDKKind.Reaction: {
          if (event.content === "-") break;
          cur.likes += 1;
          const label = reactionLabel(event.content);
          cur.emojis[label] = countOf(cur.emojis, label) + 1;
          if (label === "__proto__") break;
          // 連打リアクションの回数（タグのあるものだけ。数えるのは回数だけで、名前には使わない）
          const taps = rapidCount(event.tags);
          if (taps && taps > 1) cur.rapid = { ...cur.rapid, [label]: (cur.rapid && Object.hasOwn(cur.rapid, label) ? cur.rapid[label] : 0) + taps };
          const custom = event.tags.find((t) => t[0] === "emoji" && `:${t[1]}:` === label && t[2]);
          const url = custom && isMediaUrl(custom[2]) ? custom[2] : undefined;
          if (event.pubkey === me) {
            // 自分のものは確かめてから来る（applyOwn・countLive）
            if (url) cur.emojiUrls[label] = url;
            cur.likedByMe = true;
            cur.mine = { ...cur.mine, [label]: { id: event.id, content: event.content, ...(taps && taps > 1 ? { n: taps } : null) } };
          } else {
            // ほかの人のものは、確かめてから顔・画像に使う（keepCandidate → pump）
            keepCandidate(id, { event, label, url }, cur);
          }
          break;
        }
        case NDKKind.Zap: {
          // 中の Zap リクエストを確かめる（偽の受領で額を水増しされない）。署名は署名の確かめの列で確かめてから数える
          // （人気の投稿には受領が何百とあり、その場で確かめると iPhone で JS が止まっていた。2026-11-26）。
          // 中のリクエストが本物でも、受領そのものはだれでも作れる（自分で署名したリクエストと、払っていない請求書で
          // 「100 万 sats」）。受領の署名と、書いたのが受け取った人の Zap のサーバーかも確かめてから足す（2026-11-27）。
          // どちらも後回しの列・覚えた答えで確かめるので、数は少し遅れて出る
          const pre = previewZapReceipt(event);
          if (!pre) break;
          const gen = generation;
          const live = () => gen === generation && watched.has(id);
          // 受け取った人（p タグ）が、この投稿の作者か zap タグの人かも見る（自分宛ての受領で、ほかの人の投稿に額を足させない）
          void checkZapRequest(pre.request)
            .then((ok): ZapVerdict | Promise<ZapVerdict> => (ok && live() ? zapReceiptTrusted(event, zapRecipientsFor(id)) : "bad"))
            .then((verdict) => {
              if (verdict === "bad" || !live()) return;
              if (verdict === "ok") countZap(id, pre.info, seen, me);
              else countUnverifiedZap(id, pre.info, seen);
              scheduleFlush();
            });
          break;
        }
      }
    }
  }
  scheduleFlush();
}

/**
 * 数える問い合わせは、同時にこの数まで。
 * 引っぱって更新などで一度に何百も出すと、リレーの同時購読の上限（20 ほど）に当たって断られ、終わらない購読が残っていた
 */
const MAX_IN_FLIGHT = 4;
/** 返事がそろわなくても、この時間で問い合わせを閉じる（断ったリレーは EOSE を返さないので、閉じないと残り続ける） */
const STATS_TIMEOUT_MS = 12_000;
/** 1 つの問い合わせで受け取る数の上限 */
const STATS_LIMIT = 2000;
/**
 * リレーは 1 回に返す数を、こちらの limit より小さく切る（strfry は 500、ほかに 100・300 など）。
 * 前は「全部で 1800 件以上届いたら自分の反応を聞き直す」だったが、1 つのリレーが 500 件で切るので一度も働かず、
 * 人気の投稿で数が少なく出て、自分のいいねが「いいね済み」にならないことがあった（Amethyst も、短いページは
 * リレーが切ったものとして扱う）。リレーごとに数え、切られたらしいリレーには、自分の反応を別に聞き、そのリレーにだけ前へさかのぼる
 */
const CAPPED_MIN = 100;
/** 切られたらしい数（ちょうど 50 の倍数。リレーの上限はたいてい切りのよい数） */
const looksCapped = (n: number) => n >= CAPPED_MIN && n % 50 === 0;
/**
 * 1 つのリレーにさかのぼる回数の上限（人気の投稿で読み続けないように）。
 * 一覧（NoteList の見えている行。statsByView）から聞いたものはさかのぼらない（切られていても、そのリレーの 500 件ほどまで）。
 * 前は 4 回までさかのぼり、人気の投稿 1 つで 1 リレーにつき 2,500 件を読み、1 件ごとに id の計算などが走って、
 * iPhone ではスクロールのたびに重くなっていた。自分の反応（いいね済み）は、切られたときも askMine で別に聞く
 */
const MAX_PAGES = 1;
/** 一覧から聞いた投稿（さかのぼらない）。それ以外（スレッド・記事・右の列など）から聞いたものは MAX_PAGES まで */
const shallow = new Set<string>();
type Job = { chunk: string[]; me: string | null; gen: number; relay?: string; until?: number; page?: number; since?: number };

/** ふだんのリレーのほかに足すリレーの数の上限（1 つの問い合わせごと。足しすぎると REQ が何倍にもなる） */
const MAX_EXTRA_RELAYS = 2;
/** 聞き直すとき、前に聞いた時刻よりこれだけ前から聞く（時計のずれ・届く順の入れ違いの分） */
const AGAIN_MARGIN_SEC = 120;

type SeenEvents = { get?: (id: string) => NDKRelay[] | undefined };
type OutboxData = { get?: (pk: string) => { readRelays?: Set<string> } | undefined };

/**
 * 反応の数を聞くリレー：ふだん読むリレー（general）。ふだんのリレーで見かけなかった投稿（フォローの人の書き込みリレーにしかない投稿）
 * があれば、その投稿を見かけたリレーと作者の受け取りリレー（NIP-65 の read）のうち、多く当たるものを 2 つまで足す。
 * 反応は、押した人の書き込みリレーと作者の受け取りリレーに置かれるので、ふだんのリレーにない投稿は数が少なく出ていた。
 * 足すのは、いまつながっているリレーだけ（数を聞くために新しくつながない）
 */
function statsRelays(chunk: string[]): string[] {
  const general = relaysFor("general");
  const generalSet = new Set(general);
  const seen = (ndk.subManager as unknown as { seenEvents?: SeenEvents }).seenEvents;
  const outbox = (ndk as unknown as { outboxTracker?: { data?: OutboxData } }).outboxTracker?.data;
  const votes = new Map<string, number>();
  const vote = (url: string) => {
    if (generalSet.has(url) || !ndk.pool.relays.get(url)?.connected) return;
    votes.set(url, (votes.get(url) ?? 0) + 1);
  };
  for (const id of chunk) {
    const where = (seen?.get?.(id) ?? []).map((r) => r.url);
    if (where.some((u) => generalSet.has(u))) continue;
    for (const url of where) vote(url);
    const author = authorOf.get(id);
    if (author) for (const url of outbox?.get?.(author)?.readRelays ?? []) vote(url);
  }
  const extra = [...votes].sort((a, b) => b[1] - a[1]).slice(0, MAX_EXTRA_RELAYS).map(([u]) => u);
  return [...general, ...extra];
}
const jobs: Job[] = [];
const running = new Set<() => void>();

/**
 * 反応の数の問い合わせに相乗りして受け取る種類（投稿の書き直し kind 1010）。届いたものは数えず、その受け手に渡す。
 * 一覧の行ごとに書き直しを別に聞いていると、作者ごとの書き込みリレーに分かれて REQ が反応の数より多くなっていた
 */
const riders = new Map<number, (event: NDKEvent) => void>();
export function rideStatsQuery(kind: number, onEvent: (event: NDKEvent) => void) {
  riders.set(kind, onEvent);
}
/**
 * 反応の数の問い合わせに届いたイベントを、数えるのとは別に見せてもらう（共同投稿の承認のリポスト。nostr/collab.ts）。
 * 署名も id も確かめていない（skipValidation）ので、受け手が使う前に verified() で確かめる。ここでは数を変えない
 */
const peekers: ((event: NDKEvent | NostrEvent, relay?: NDKRelay) => void)[] = [];
/** 2 つ目からの写し（onEventDup）も渡す（先の写しが署名だけ壊したものでも、本物の写しを受け手が確かめられるように） */
export function peekStatsQuery(onEvent: (event: NDKEvent | NostrEvent, relay?: NDKRelay) => void) {
  peekers.push(onEvent);
}
/** この投稿の反応の数を聞いている（聞いた）か。相乗りする側が、同じ投稿を別に聞かないために見る */
export const statsWatching = (id: string) => watched.has(id);

function stopAllStatsSubs() {
  jobs.length = 0;
  for (const stop of [...running]) stop();
}

function runJobs() {
  while (running.size < MAX_IN_FLIGHT && jobs.length > 0) {
    const job = jobs.shift()!;
    if (job.gen !== generation) continue;
    // 見えている行だけを少しずつ聞くので、待っているあいだに小さな問い合わせがたまる。続けて同じ形のものは 1 つにまとめる
    while (!job.relay && jobs.length > 0) {
      const next = jobs[0];
      if (next.relay || next.me !== job.me || next.gen !== job.gen || (next.since === undefined) !== (job.since === undefined)) break;
      if (job.chunk.length + next.chunk.length > CHUNK) break;
      jobs.shift();
      job.chunk = [...job.chunk, ...next.chunk];
      if (job.since !== undefined && next.since !== undefined) job.since = Math.min(job.since, next.since);
    }
    // 待っているあいだに忘れた投稿は聞かない
    const chunk = job.chunk.filter((id) => watched.has(id));
    if (chunk.length === 0) continue;
    if (!job.relay) {
      const at = Math.floor(Date.now() / 1000);
      for (const id of chunk) askedAt.set(id, at);
    }
    const subs: NDKSubscription[] = [];
    let open = 0;
    let done = false;
    const stop = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const sub of subs) sub.stop();
      running.delete(stop);
      runJobs();
    };
    // 数えるだけの問い合わせは 1 本（リレーに送る REQ を半分にする）。自分の反応は、取り消すときに消すイベントの id になるので、
    // この中に届いたものも 1 件ずつ確かめてから数える（偽物を信じると、押したときに他人の id の削除を署名してしまう）
    /** リレーごとに届いた数と、いちばん古い時刻（ほかのリレーから先に届いた重なりも数える） */
    const perRelay = new Map<string, { n: number; oldest: number }>();
    const countRelay = (event: NDKEvent | NostrEvent, relay?: NDKRelay) => {
      if (!relay) return;
      const cur = perRelay.get(relay.url) ?? { n: 0, oldest: Infinity };
      cur.n += 1;
      cur.oldest = Math.min(cur.oldest, event.created_at ?? Infinity);
      perRelay.set(relay.url, cur);
    };
    let mineAsked = false;
    const ownKinds: number[] = [NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction];
    /**
     * 先に届いた写しが確かめに通らなかった id（署名・id だけ壊した写し）。あとでほかのリレーから届いた写しを確かめ直す
     * （NDK は同じ id の 2 つ目を「重なり」として onEventDup にしか渡さないので、偽物 1 つで本物が数えられなくならないように）
     */
    const recheck = new Set<string>();
    const applyOwn = (event: NDKEvent) => {
      void verified(event).then((ok) => {
        if (ok && job.gen === generation) apply(event, job.me);
        else if (!ok && event.id && recheck.size < 200) recheck.add(event.id);
      });
    };
    const base: NDKSubscriptionOptions = {
      closeOnEose: true,
      groupable: false,
      // 数えるだけの反応は端末のキャッシュに残さず、キャッシュも読まない（iPhone 版の SQLite が
      // 何十万件にふくらみ、読むたびに遅くなっていた）
      cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
      dontSaveToCache: true,
    };
    /** 人気の投稿でリレーが結果を切ったときだけ、自分の反応を別に聞く（「いいね済み」がわかるように） */
    const askMine = () => {
      mineAsked = true;
      open += 1;
      subs.push(
        ndk.subscribe(
          { kinds: ownKinds, authors: [job.me!], "#e": chunk },
          {
            ...base,
            // 自分のものとして数えるので、署名を確かめてから（偽の「自分のいいね」で、押したように見せない）
            onEvent: (event: NDKEvent) => {
              if (event.pubkey === job.me) applyOwn(event);
            },
            onEose: () => {
              open -= 1;
              if (open <= 0) stop();
            },
          },
        ),
      );
    };
    /** 切られたらしいリレーに、そのリレーにだけ前へさかのぼって聞く（一覧から聞いたものだけなら、さかのぼらない） */
    const maxPages = chunk.every((id) => shallow.has(id)) ? 0 : MAX_PAGES;
    const pageCapped = () => {
      let capped = false;
      for (const [url, r] of perRelay) {
        if (!looksCapped(r.n) || !Number.isFinite(r.oldest)) continue;
        capped = true;
        const page = (job.page ?? 0) + 1;
        if (page <= maxPages) jobs.push({ chunk, me: job.me, gen: job.gen, relay: url, until: r.oldest, page, since: job.since });
      }
      return capped;
    };
    subs.push(
      ndk.subscribe(
        {
          kinds: [NDKKind.Text, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Reaction, NDKKind.Zap, ...riders.keys()],
          "#e": chunk,
          limit: STATS_LIMIT,
          ...(job.until !== undefined ? { until: job.until } : {}),
          ...(job.since !== undefined ? { since: job.since } : {}),
        },
        {
          ...base,
          // 反応の数は、ふだん読むリレー（アプリのリレー・自分のリレー一覧）にだけ聞く。DM 用リレー・部屋・検索のリレーには送らない。
          // さかのぼるときは、切ったリレーにだけ。問い合わせのたびにつなぎにいかない（切れているリレーは見張り番がつなぐ。
          // 足すほかのリレーは、つながっているものだけ）
          relaySet: NDKRelaySet.fromRelayUrls(job.relay ? [job.relay] : statsRelays(chunk), ndk, false),
          // 数を数えるだけなので、1 件ずつ署名を確かめない（数千件の確かめで画面が止まっていた。
          // 偽の反応が混ざっても数が多く見えるだけで、投稿・DM などの本体は今までどおり確かめる）
          skipVerification: true,
          // id を中身から計算し直す確かめ（NDK の isValid と eventIdFix.ts のハッシュ）も、1 件ごとには行わない
          // （署名を確かめないので、id の確かめだけ行っても数の確からしさは変わらない）。自分の反応（applyOwn）と
          // 相乗りの書き直し（edits.ts）は、使う前に verified() で id と署名を確かめる。形だけは wellFormed で見る
          skipValidation: true,
          onEvent: (event: NDKEvent, relay?: NDKRelay) => {
            if (job.gen !== generation || !wellFormed(event)) return;
            const rider = riders.get(event.kind ?? -1);
            if (rider) {
              // 相乗りの種類は少ないので、ここで id を中身から確かめる（合わない写しは渡さず、あとの写しを待つ）
              if (!idMatchesContent(event)) {
                if (event.id && recheck.size < 200) recheck.add(event.id);
                return;
              }
              return rider(event);
            }
            countRelay(event, relay);
            for (const peek of peekers) peek(event);
            if (job.me && event.pubkey === job.me && ownKinds.includes(event.kind ?? -1)) applyOwn(event);
            else apply(event, job.me);
          },
          onEventDup: (event: NDKEvent | NostrEvent, relay?: NDKRelay) => {
            const rider = riders.get(event.kind ?? -1);
            if (!rider) countRelay(event, relay);
            if (!rider && job.gen === generation) for (const peek of peekers) peek(event, relay);
            // 先の写しが確かめに通らなかったものだけ、この写しで確かめ直す（自分の反応・相乗りの種類）
            if (!event.id || !recheck.delete(event.id) || job.gen !== generation) return;
            const copy = event instanceof NDKEvent ? event : new NDKEvent(ndk, event);
            if (relay) copy.relay = relay;
            if (!wellFormed(copy)) return;
            if (rider) {
              if (idMatchesContent(copy)) rider(copy);
              else recheck.add(copy.id);
            } else if (job.me && copy.pubkey === job.me && ownKinds.includes(copy.kind ?? -1)) applyOwn(copy);
          },
          onEose: () => {
            open -= 1;
            const capped = pageCapped();
            if (!mineAsked && job.me && capped && !job.relay) return askMine();
            if (open <= 0) stop();
          },
        },
      ),
    );
    open = 1;
    const timer = setTimeout(stop, STATS_TIMEOUT_MS);
    running.add(stop);
  }
}

/**
 * 聞く前に少し待って、まとめて 1 つの問い合わせにする（新着が 1 件ずつ届くたびに REQ を 1 本ずつ送っていた。
 * Amethyst・Coracle（welshman）・Olas も、数の問い合わせは数百ミリ秒ためてから送る）
 */
const BATCH_MS = 300;
let batch: { ids: string[]; me: string | null; gen: number } | null = null;
let batchTimer: ReturnType<typeof setTimeout> | null = null;

function sendBatch() {
  if (batchTimer) clearTimeout(batchTimer);
  batchTimer = null;
  const b = batch;
  batch = null;
  if (!b || b.gen !== generation) return;
  // 前に数えて覚えている投稿（引っぱって更新など）は、前に聞いた時刻から後の分だけを聞く（数えた反応は二重に数えない）
  const again = b.ids.filter((id) => askedAt.has(id));
  const fresh = b.ids.filter((id) => !askedAt.has(id));
  // 一覧の上（新しいもの）から先に聞く
  for (let i = 0; i < fresh.length; i += CHUNK) jobs.push({ chunk: fresh.slice(i, i + CHUNK), me: b.me, gen: b.gen });
  for (let i = 0; i < again.length; i += CHUNK) {
    const chunk = again.slice(i, i + CHUNK);
    const since = Math.min(...chunk.map((id) => askedAt.get(id) ?? 0)) - AGAIN_MARGIN_SEC;
    jobs.push({ chunk, me: b.me, gen: b.gen, since: since > 0 ? since : undefined });
  }
  runJobs();
}

/**
 * まだ数えていない投稿の反応を取りに行く。結果は useNoteStats で読む。
 * authors（投稿の id → 作者）を渡すと、作者の受け取りリレー（つながっているもの）にも聞く
 */
export function watchStats(posts: readonly (string | NDKEvent)[], me: string | null, authors?: ReadonlyMap<string, string>) {
  const ids: string[] = [];
  for (const p of posts) {
    if (typeof p === "string") ids.push(p);
    else if (p?.id) {
      ids.push(p.id);
      // 投稿そのものを渡されたら覚える（Zap の受け取った人を確かめる。同じ投稿の新しい写しで作り直さない）
      if (!zapRecipients.has(p.id)) postOf.set(p.id, p);
    }
  }
  const fresh = ids.filter((id) => !watched.has(id));
  if (fresh.length === 0) return;
  fresh.forEach((id) => watched.add(id));
  // 作者を渡すのは一覧（NoteList の見えている行）だけ。一覧から聞いたものは、切られていてもさかのぼらない
  if (authors) for (const id of fresh) shallow.add(id);
  if (authors) for (const id of fresh) {
    const a = authors.get(id);
    if (a) authorOf.set(id, a);
  }
  // 別のアカウント・数え直しのあとのものは、ためていた分を先に送ってから
  if (batch && (batch.me !== me || batch.gen !== generation)) sendBatch();
  batch ??= { ids: [], me, gen: generation };
  batch.ids.push(...fresh);
  forgetOldest();
  if (batch.ids.length >= CHUNK * MAX_IN_FLIGHT) sendBatch();
  else batchTimer ??= setTimeout(sendBatch, BATCH_MS);
}

/**
 * 開いている画面が自分で聞いている、いま届いた反応（kind 1・6・16・7・9735）を数に足す（広場の吹き出しの投稿など）。
 * 同じイベントは 1 回だけ数える（問い合わせで先に数えたものも）。自分の反応は、取り消すときに消すイベントの id になるので、
 * 署名を確かめてから数える（watchStats の問い合わせと同じ）
 */
export function countLive(event: NDKEvent, me: string | null) {
  if (!wellFormed(event) || mine.has(event.id)) return;
  if (me && event.pubkey === me) {
    const gen = generation;
    void verified(event).then((ok) => {
      if (ok && gen === generation) apply(event, me);
    });
    return;
  }
  apply(event, me);
}

/** 引っぱって更新したときなど：この投稿の数を、次の watchStats で取り直す（数えた反応は二重に数えない） */
export function forgetWatched(ids: string[]) {
  for (const id of ids) watched.delete(id);
}
