// 書き込み系の操作（フェーズ2）。署名は ndk.signer（リモート署名 or Keychain）に任せる
import {
  NDKEvent,
  NDKKind,
  NDKRelayList,
  NDKSubscriptionCacheUsage,
  normalizeRelayUrl,
  type NDKRelay,
  type NDKSigner,
  type NDKTag,
  type NostrEvent,
} from "@nostr-dev-kit/ndk";

import { pubkeyFromInput } from "@/lib/format";
import { useDeleted } from "./hidden";
import { ndk } from "./ndk";
import { noteSignTime } from "./publishTimes";
import { publishFast, type Delivery } from "./publishFast";
import { ownListReadUrls } from "./publishTargets";
import { relaySetNow } from "./relayHealth";
import { copyOf } from "./genuineCopies";
import { lookupNip05 } from "./nip05";
import { replyTags } from "./replyTags";
import { strokesIdsOf } from "./doodleSpec";
import { verified } from "./sigQueue";
import { AccountChangedError, signAndPublishReplaceable, signEvent, withSignerTimeout } from "./signers";
import { bumpStats, markCounted, reactionLabel, useStatsStore } from "./stats";
import { emitPlazaFx } from "@/lib/plazaFx";
// 投稿に使ったアプリの名前（NIP-89 の client タグ。設定 → 投稿 でオンのときだけ NDK が付ける）
import "./clientTag";
import { markReacted } from "@/lib/reactionFx";
import { rapidCount } from "@/lib/play/reactMath";
import { recordPost } from "@/lib/localStats";
// Amethyst・細かい動き（書く）：nostr: のない npub…・note…・naddr… を正しい形に、秘密鍵（nsec）を書いたまま送らない
import { normalizeRefs } from "@/lib/bech32Refs";
import { assertNoSecret } from "@/lib/secretGuard";
import { animateNextLayout } from "@/lib/layoutMotion";
import { emojiTag } from "@/lib/nostrTags";
import { t } from "@/i18n";

export class NotSignedInError extends Error {
  constructor() {
    super(t("署名方式でログインすると使えます"));
  }
}

function requireSigner() {
  if (!ndk.signer) throw new NotSignedInError();
}

const sign = signEvent;

/**
 * NIP-22 のコメント（kind 1111）のタグ。kind 1 以外（コミュニティの投稿 1111・写真 20・投票 1068 など）への返信に使う。
 * 大文字（E / A / I・K・P）はいちばん上（スレッドの元）、小文字（e・k・p）はすぐ上の親。
 * 親がコメント（1111）なら、親の大文字のタグをそのまま写して、スレッドの元を保つ
 */
export function commentTags(parent: NDKEvent): NDKTag[] {
  const hint = parent.relay?.url ?? "";
  const rootScope = parent.kind === NDKKind.GenericReply ? parent.tags.filter((t) => ["A", "E", "I", "K", "P"].includes(t[0]) && t[1]) : [];
  const tags: NDKTag[] =
    rootScope.some((t) => t[0] === "A" || t[0] === "E" || t[0] === "I") && rootScope.some((t) => t[0] === "K")
      ? rootScope.map((t) => [...t])
      : [
          // 親がスレッドの元（またはスレッドの元が読めないコメント）なら、親を元にする
          parent.isParamReplaceable() ? ["A", parent.tagId(), hint, parent.pubkey] : ["E", parent.id, hint, parent.pubkey],
          ["K", String(parent.kind)],
          ["P", parent.pubkey],
        ];
  if (parent.isParamReplaceable()) tags.push(["a", parent.tagId(), hint, parent.pubkey]);
  tags.push(["e", parent.id, hint, parent.pubkey], ["k", String(parent.kind)], ["p", parent.pubkey]);
  return tags;
}

/** kind 1 以外への返信は、NIP-22 のコメント（kind 1111）にする（NIP-10 の kind 1 の返信は kind 1 にだけ使う） */
export const isCommentTarget = (parent: NDKEvent) => parent.kind !== NDKKind.Text;

/** 本文のハッシュタグ（NIP-24 では t タグは小文字にする。NDK は大文字のまま付けるので自分で付ける） */
const HASHTAG = /(?<=\s|^)#([^\s!@#$%^&*()=+./,[{\]};:'"?><]+)/g;
function hashtagTags(content: string): NDKTag[] {
  const set = new Set([...content.matchAll(HASHTAG)].map((m) => m[1].toLowerCase()));
  return [...set].map((t) => ["t", t]);
}

/**
 * 本文中の @npub1… / npub1… を nostr:npub1… に直す（NIP-27）。
 * p タグは NDK が nostr: 参照から自動で付ける。
 */
export function normalizeMentions(content: string): string {
  // 日本語の文のすぐあと・かっこの中・naddr も直す。読めない（チェックサムの合わない）ものは触らない（lib/bech32Refs.ts）
  return normalizeRefs(content);
}

/**
 * 返信・リポスト・リアクションの相手の投稿の署名を確かめる。偽の投稿（ほかの人の名前で書かれたもの）に返信・リアクションすると、
 * その人への返信・いいねとして自分の署名で出してしまう。リポストは偽の投稿の中身ごと自分の署名で配ってしまう
 */
async function assertGenuineTarget(target: NDKEvent, what: "返信" | "リアクション" | "リポスト") {
  if (!(await verified(target))) {
    // i18n-ignore
    const text = what === "返信" ? t("この投稿の署名が確かめられないので、返信しませんでした（偽の投稿かもしれません）") : what === "リアクション" ? t("この投稿の署名が確かめられないので、リアクションしませんでした（偽の投稿かもしれません）") : t("この投稿の署名が確かめられないので、リポストしませんでした（偽の投稿かもしれません）");
    throw new Error(text);
  }
}

/** 投稿がリレーに届いたようす（送り先・届いた・届かなかった） */
export type { Delivery } from "./publishFast";

/**
 * 投稿（kind 1。投票は kind 1068）を組み立てて署名する（送らない）。at を渡すと、その時刻の投稿にする（予約送信）
 */
export async function signNote(
  content: string,
  replyTo?: NDKEvent,
  extraTags: NDKTag[] = [],
  as?: NDKSigner,
  at?: number,
  kind: number = NDKKind.Text,
  /**
   * skipP：返信で、通知を届けない人（返信先の p タグから外す。返信先の作者は外せない）。
   * author：書き手（押したときのアカウント）。いまの署名者がその人でなければ署名しない
   */
  { skipP, author }: { skipP?: ReadonlySet<string>; author?: string } = {},
): Promise<NDKEvent> {
  // 署名者は呼ばれたときに決める（署名するときの ndk.signer を使うと、待っているあいだにアカウントを切り替えたとき、
  // 切り替えた先のアカウントで出してしまう）
  const signer = as ?? ndk.signer;
  if (!signer) throw new NotSignedInError();
  // 秘密鍵（nsec1…・ncryptsec1…）が入っていたら、署名する前に止める（画面の確かめをすり抜けたときの最後の止め）
  // タグの値も全部見る（画像の説明（imeta の alt）・投票の選択肢・閲覧注意のわけ・件名。signEvent と同じ）
  assertNoSecret(content, ...extraTags.flatMap((t) => t.slice(1)));
  const me = (await withSignerTimeout(signer.user())).pubkey;
  if (author && me !== author) throw new AccountChangedError();
  if (replyTo) await assertGenuineTarget(replyTo, "返信"); // i18n-ignore
  const comment = !!replyTo && kind === NDKKind.Text && isCommentTarget(replyTo);
  const event = new NDKEvent(ndk, { kind: comment ? NDKKind.GenericReply : kind });
  event.content = normalizeMentions(content.trim());
  if (at) event.created_at = at;
  if (replyTo) event.tags.push(...(comment ? commentTags(replyTo) : replyTags(replyTo, me, skipP)));
  event.tags.push(...hashtagTags(event.content));
  // カスタム絵文字（NIP-30）や閲覧注意（NIP-36）のタグ
  event.tags.push(...extraTags);
  // メンション（nostr:npub…）の p タグ・引用の q タグは NDK が本文から付ける。ハッシュタグは上で小文字にして付けた
  // 書き手を決めてから署名する（署名アプリが別の鍵で署名したら、signCheck.ts が止める）
  event.pubkey = me;
  const t0 = Date.now();
  await withSignerTimeout(event.sign(signer, { filters: { excludeTypes: ["hashtag"] } }));
  noteSignTime(event.id, Date.now() - t0);
  return event;
}

/** 新規投稿・返信（kind 1）。onDelivery で、リレーごとに届いたかを順に知らせる */
export async function publishNote(
  content: string,
  replyTo?: NDKEvent,
  extraTags: NDKTag[] = [],
  onDelivery?: (d: Delivery) => void,
  /** いま使っていないアカウントで投稿するときの署名者（省略するといまのアカウント） */
  as?: NDKSigner,
  kind: number = NDKKind.Text,
  /** skipP・author：signNote */
  options: { skipP?: ReadonlySet<string>; author?: string } = {},
): Promise<NDKEvent> {
  const event = await signNote(content, replyTo, extraTags, as, undefined, kind, options);
  await publishSigned(event, replyTo, onDelivery);
  return event;
}

/** 署名済みの投稿を上げる（送信の取り消しを待ったあとなど） */
export async function publishSigned(event: NDKEvent, replyTo?: NDKEvent, onDelivery?: (d: Delivery) => void): Promise<void> {
  // 返信の数は先に 1 足すので、購読から同じ返信が届いても数えない（いいね・リポストと同じ）
  if (replyTo) markCounted(event.id);
  // 送り先は NDK が決める（自分の書き込みリレー、返信先・メンションした人の読み込みリレーなど）。
  // 1 つ目のリレーが受け取ったら返す（残りは裏で送り続け、届き方は onDelivery で知らせる）
  await publishFast(event, { onDelivery });
  // 端末内の統計（連続投稿日数など。lib/localStats.ts）：リレーが受け取った自分の投稿を数える
  if (event.kind === NDKKind.Text) recordPost(event.pubkey, event.id);
  if (replyTo) bumpStats(replyTo.id, (s) => ({ ...s, replies: s.replies + 1 }));
}

const addEmoji = (emojis: Record<string, number>, label: string, n: number) => {
  const next = { ...emojis, [label]: Math.max(0, (emojis[label] ?? 0) + n) };
  if (next[label] === 0) delete next[label];
  return next;
};

/** 1 つの投稿に付けられる自分のリアクションの数（押しまちがいで並べすぎないように） */
export const MAX_MY_REACTIONS = 12;

const withoutKey = <T,>(table: Record<string, T>, key: string) => {
  const next = { ...table };
  delete next[key];
  return next;
};

/**
 * いいね・絵文字のリアクション（kind 7）。content は + か絵文字。カスタム絵文字は :shortcode: と画像の URL。
 * 1 つの投稿にいくつも付けられる（同じ中身は 1 つだけ。もう付けていれば何もしない）
 */
export async function reactTo(target: NDKEvent, content = "+", emoji?: { shortcode: string; url: string; set?: string }, extraTags?: string[][]): Promise<void> {
  requireSigner();
  const label = reactionLabel(content);
  const before = useStatsStore.getState().byId[target.id];
  if (before && Object.hasOwn(before.mine ?? {}, label)) return;
  await assertGenuineTarget(target, "リアクション"); // i18n-ignore
  if (before && Object.keys(before.mine ?? {}).length >= MAX_MY_REACTIONS) throw new Error(t("1 つの投稿に付けられるのは {n} 個までです", { n: MAX_MY_REACTIONS }));
  markReacted(target.id);
  // 連打リアクション（遊び機能）：noroshi-count の回数も先に足す（自分のものは、リレーから戻ってきても数え直さない）
  const taps = rapidCount(extraTags) ?? 0;
  const bumpTaps = (r: Record<string, number> | undefined, n: number) => (taps > 1 ? { ...r, [label]: Math.max(0, (r && Object.hasOwn(r, label) ? r[label] : 0) + n) } : r);
  bumpStats(target.id, (s) => ({
    ...s,
    likes: s.likes + 1,
    likedByMe: true,
    mine: { ...s.mine, [label]: { content, ...(taps > 1 ? { n: taps } : null) } },
    emojis: addEmoji(s.emojis, label, 1),
    rapid: bumpTaps(s.rapid, taps),
  }));
  try {
    const reaction = await target.react(content, false);
    // 絵文字パックから選んだものは、4 つ目にパックの座標を入れる（NIP-30。見た人がそのパックを開けるように）
    if (emoji) reaction.tags.push(emojiTag(emoji.shortcode, emoji.url, emoji.set));
    for (const tag of extraTags ?? []) reaction.tags.push(tag);
    await sign(reaction);
    await publishFast(reaction);
    markCounted(reaction.id);
    bumpStats(target.id, (s) => ({
      ...s,
      mine: Object.hasOwn(s.mine, label) ? { ...s.mine, [label]: { id: reaction.id, content, ...(taps > 1 ? { n: taps } : null) } } : s.mine,
      emojiUrls: emoji ? { ...s.emojiUrls, [label]: emoji.url } : s.emojiUrls,
    }));
    // リレーが受け取ってから、広場に♥を出す（失敗したときは出さない）
    emitPlazaFx({ kind: "react", eventId: target.id, pubkey: target.pubkey, label, at: Date.now() });
  } catch (e) {
    bumpStats(target.id, (s) => {
      const mine = withoutKey(s.mine, label);
      return { ...s, likes: Math.max(0, s.likes - 1), mine, likedByMe: Object.keys(mine).length > 0, emojis: addEmoji(s.emojis, label, -1), rapid: bumpTaps(s.rapid, -taps) };
    });
    throw e;
  }
}

/**
 * 自分のリアクションを取り消す（NIP-09 の削除依頼 kind 5）。label を渡すとその 1 つ、渡さなければ自分のものを全部
 */
export async function unreact(target: NDKEvent, label?: string): Promise<void> {
  requireSigner();
  const before = useStatsStore.getState().byId[target.id];
  const mine = before?.mine ?? {};
  const labels = label ? (Object.hasOwn(mine, label) ? [label] : []) : Object.keys(mine);
  const ids = labels.map((l) => mine[l].id).filter((id): id is string => !!id);
  if (labels.length === 0) return;
  if (ids.length < labels.length) throw new Error(t("取り消すリアクションが見つかりません。少し待ってからもう一度お試しください"));
  bumpStats(target.id, (s) => {
    let next = s.mine;
    let emojis = s.emojis;
    let rapid = s.rapid;
    for (const l of labels) {
      // 連打リアクションなら、その回数も引く
      const n = Object.hasOwn(s.mine, l) ? (s.mine[l].n ?? 0) : 0;
      if (n > 1 && rapid && Object.hasOwn(rapid, l)) rapid = { ...rapid, [l]: Math.max(0, rapid[l] - n) };
      next = withoutKey(next, l);
      emojis = addEmoji(emojis, l, -1);
    }
    return { ...s, likes: Math.max(0, s.likes - labels.length), mine: next, likedByMe: Object.keys(next).length > 0, emojis, rapid };
  });
  try {
    const deletion = new NDKEvent(ndk, {
      kind: NDKKind.EventDeletion,
      content: "",
      tags: [...ids.map((id) => ["e", id]), ["k", String(NDKKind.Reaction)]],
    });
    await sign(deletion);
    await publishFast(deletion);
  } catch (e) {
    if (before) bumpStats(target.id, () => before);
    throw e;
  }
}

/** この端末で消した投稿（一覧からすぐ隠す） */
export { useDeleted } from "./hidden";

/** 自分の投稿を消す（NIP-09）。リレーによっては消えないこともある */
export async function deleteNote(event: NDKEvent): Promise<void> {
  requireSigner();
  if (event.pubkey !== ndk.signer?.pubkey && event.pubkey !== ndk.activeUser?.pubkey) {
    throw new Error(t("自分の投稿だけ削除できます"));
  }
  const deletion = await event.delete(undefined, false);
  // 落書きの描き順のイベント（kind 2773。docs/doodle.md）も一緒に消す
  for (const id of strokesIdsOf(event.tags)) deletion.tags.push(["e", id]);
  await sign(deletion);
  await publishFast(deletion);
  // 一覧の行は、ぱっと消さずにまわりの行がすっと詰まる（iPhone。lib/layoutMotion.ts）
  animateNextLayout();
  useDeleted.setState((s) => ({ ids: { ...s.ids, [event.id]: true } }));
}

/** リポスト（kind 6） */
export async function repost(target: NDKEvent, extraTags?: NDKTag[]): Promise<NDKEvent> {
  requireSigner();
  await assertGenuineTarget(target, "リポスト"); // i18n-ignore
  markReacted(target.id);
  bumpStats(target.id, (s) => ({ ...s, reposts: s.reposts + 1, repostedByMe: true }));
  try {
    const ev = await target.repost(false);
    // 共同投稿の承認の印（nostr/collab.ts）など
    if (extraTags) ev.tags.push(...extraTags);
    await sign(ev);
    await publishFast(ev);
    markCounted(ev.id);
    bumpStats(target.id, (s) => ({ ...s, myRepostId: ev.id }));
    return ev;
  } catch (e) {
    bumpStats(target.id, (s) => ({ ...s, reposts: Math.max(0, s.reposts - 1), repostedByMe: false }));
    throw e;
  }
}

/** 自分のリポストを取り消す（NIP-09） */
export async function unrepost(target: NDKEvent): Promise<void> {
  requireSigner();
  const before = useStatsStore.getState().byId[target.id];
  const id = before?.myRepostId;
  if (!id) throw new Error(t("取り消すリポストが見つかりません。少し待ってからもう一度お試しください"));
  bumpStats(target.id, (s) => ({
    ...s,
    reposts: Math.max(0, s.reposts - 1),
    repostedByMe: false,
    myRepostId: undefined,
  }));
  try {
    const deletion = new NDKEvent(ndk, {
      kind: NDKKind.EventDeletion,
      content: "",
      tags: [
        ["e", id],
        // kind 1 以外（記事など）のリポストは NIP-18 の汎用リポスト（kind 16）になる
        ["k", String(target.kind === NDKKind.Text ? NDKKind.Repost : NDKKind.GenericRepost)],
      ],
    });
    await sign(deletion);
    await publishFast(deletion);
    useDeleted.setState((s) => ({ ids: { ...s.ids, [id]: true } }));
  } catch (e) {
    if (before) bumpStats(target.id, () => before);
    throw e;
  }
}

export type ReportReason = "spam" | "nudity" | "impersonation" | "illegal" | "profanity" | "other";

/** 通報（NIP-56 kind 1984）。公開されるので、理由だけを付ける */
export async function report(target: NDKEvent, reason: ReportReason): Promise<void> {
  requireSigner();
  const ev = new NDKEvent(ndk, {
    kind: NDKKind.Report,
    content: "",
    tags: [
      ["e", target.id, reason],
      ["p", target.pubkey, reason],
    ],
  });
  await sign(ev);
  await publishFast(ev);
}

/** フォロー一覧を書き換える順番待ち（続けて押したとき、前の変更を土台にする） */
let followQueue: Promise<unknown> = Promise.resolve();
/** このアプリで最後に公開したフォロー一覧（リレーから戻ってくる前でも土台にする） */
let lastContacts: NDKEvent | undefined;

const newest = (events: (NDKEvent | null | undefined)[]) =>
  events.filter((e): e is NDKEvent => !!e).sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];

/** 一覧の土台にしてよいものだけ残す（署名が本物で、自分のもの）。偽物を土台にすると、それを署名して広めてしまう */
async function genuine(events: (NDKEvent | null | undefined)[], me: string): Promise<NDKEvent[]> {
  const out: NDKEvent[] = [];
  for (const e of events) if (e && e.pubkey === me && (await verified(e))) out.push(e);
  return out;
}

/**
 * リレーから自分の置き換え型のイベント（kind 0・3・10000 番台など）のいちばん新しい本物を取る（届かなければ数秒であきらめる）。
 * answered は「リレーが答えた（なかった）」か「時間切れ」かの区別。
 * いちばん新しいものが偽物（署名が合わない）ということがあるので、いくつか取って、本物のうちいちばん新しいものを使う
 * （NDK の fetchEvent・fetchEvents は置き換え型をいちばん新しい 1 つにまとめてしまうので、購読で全部受け取る）
 */
export async function fetchLatestOwn(kind: number, me: string, ms = 6000): Promise<{ event?: NDKEvent; answered: boolean }> {
  const fetch = new Promise<NDKEvent[]>((resolve) => {
    // 写しは id と署名ごとに持つ。署名だけ壊した写しが先に届くと、NDK は本物の写しを onEventDup にしか渡さないので、
    // そちらも受け取る（受け取らないと、いちばん新しい本物を見落として、古い版を土台に書き直してしまう）
    const got = new Map<string, NDKEvent>();
    const take = (e: NDKEvent | NostrEvent, relay?: NDKRelay) => {
      if (!e.id || got.size >= 20) return;
      const key = `${e.id}:${e.sig ?? ""}`;
      if (!got.has(key)) got.set(key, copyOf(e, relay));
    };
    // 聞くのは自分の書き込みリレーとふだんのリレーだけ（publishTargets.ts の ownListReadUrls）。わからなければ NDK に任せる
    const urls = ownListReadUrls(me);
    ndk.subscribe(
      { kinds: [kind], authors: [me], limit: 5 },
      {
        ...(urls.length > 0 ? { relaySet: relaySetNow(urls) } : {}),
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        groupable: false,
        closeOnEose: true,
        onEvent: (e, relay) => take(e, relay),
        onEventDup: (e, relay) => take(e, relay),
        onEose: () => resolve([...got.values()]),
      },
    );
  })
    .then(async (list) => ({ event: newest(await genuine(list, me)), answered: true }))
    .catch(() => ({ event: undefined, answered: false }));
  const timeout = new Promise<{ event?: NDKEvent; answered: boolean }>((r) => setTimeout(() => r({ answered: false }), ms));
  return Promise.race([fetch, timeout]);
}

const fetchLatestContacts = (me: string) => fetchLatestOwn(NDKKind.Contacts, me);

/** 作ったばかりのアカウントの kind 3 など、このアプリで書いたフォロー一覧を覚えておく（リレーに届く前でも土台にする） */
export function rememberContacts(event: NDKEvent) {
  lastContacts = event;
}

/** このアプリで作ったばかりで、まだだれもフォローしていないアカウントか（ホームでフォロー一覧を待たずに案内を出す） */
export function knownEmptyContacts(pubkey: string | null | undefined): boolean {
  return !!pubkey && lastContacts?.pubkey === pubkey && !lastContacts.tags.some((t) => t[0] === "p");
}

/** リレーが答えたのに、フォロー一覧（kind 3）がどこにもなかった（まだ誰もフォローしていないアカウント） */
export class NoContactsError extends Error {
  constructor() {
    super(t("フォロー一覧（kind 3）がリレーに見つかりませんでした"));
  }
}

/**
 * フォロー・フォロー解除（kind 3）。最新の kind 3 をもとに p タグだけを足し引きし、
 * 他のタグや content（古いクライアントのリレー情報）はそのまま残す。
 * 書く直前にリレーから取り直し、手元・リレー・前回このアプリで書いたもののうち一番新しいものを土台にする
 * （ほかのアプリでのフォローや、続けて押したフォローを消さないため）。
 * kind 3 がどこにも見つからないときは、一覧を消してしまわないよう何もしない。
 */
export function setFollow(
  current: NDKEvent | undefined,
  /** 1 人か、まとめて（はじめての人のおすすめから選んだ人など。署名は 1 回） */
  target: string | string[],
  follow: boolean,
  /** フォロー一覧がどこにもないとき、空から作る（NoContactsError のあと、本人が「作る」と答えたとき） */
  { startEmpty = false }: { startEmpty?: boolean } = {},
): Promise<void> {
  const run = followQueue.catch(() => {}).then(async () => {
    requireSigner();
    const me = ndk.signer?.pubkey;
    if (!me) throw new NotSignedInError();
    const fetched = await fetchLatestContacts(me);
    let base = newest(await genuine([current, lastContacts, fetched.event], me));
    if (!base && follow && startEmpty) base = new NDKEvent(ndk, { kind: NDKKind.Contacts, content: "", tags: [], created_at: 0 });
    if (!base && follow && fetched.answered) throw new NoContactsError();
    if (!base) throw new Error(t("フォロー一覧（kind 3）を取得できませんでした。通信を確かめて、もう一度お試しください"));
    const targets = new Set(Array.isArray(target) ? target : [target]);
    const tags: NDKTag[] = base.tags.filter((t) => !(t[0] === "p" && targets.has(t[1])));
    if (follow) for (const pk of targets) tags.push(["p", pk]);
    // 書き手を決めておく（取り直しのあいだにアカウントを切り替えたら、署名しない。signers.ts の signEvent）
    const next = new NDKEvent(ndk, { kind: NDKKind.Contacts, content: base.content, tags, pubkey: me });
    await signAndPublishReplaceable(next, (base.created_at ?? 0) + 1);
    lastContacts = next;
  });
  followQueue = run;
  return run;
}

/**
 * ミュート一覧（NIP-51 kind 10000、ほかのアプリと共有）から人を外す。最新の一覧をもとに、その人の p タグだけを消す。
 * ほかのタグや、暗号化された非公開の部分（content）はそのまま残す
 */
export async function removeFromMuteList(current: NDKEvent | null | undefined, target: string): Promise<void> {
  requireSigner();
  const me = ndk.signer?.pubkey;
  if (!me) throw new NotSignedInError();
  const fetched = await fetchLatestOwn(NDKKind.MuteList, me);
  const base = newest(await genuine([current, fetched.event], me));
  if (!base) return;
  const tags = base.tags.filter((t) => !(t[0] === "p" && t[1] === target));
  if (tags.length === base.tags.length) return;
  const next = new NDKEvent(ndk, { kind: NDKKind.MuteList, content: base.content, tags, pubkey: me });
  await signAndPublishReplaceable(next, (base.created_at ?? 0) + 1);
}

export type RelayMarker = "read" | "write" | "both";

/**
 * 置き換え型の一覧を書く前に、リレーにもっと新しいものがないか確かめる。
 * 画面に出ていた一覧（basedOn はその時刻。読み込めていなければ undefined）より新しいものがあれば、
 * 古い一覧で上書きして消してしまわないよう、書かずに知らせる
 */
async function assertLatest(kind: NDKKind, basedOn: number | undefined): Promise<string> {
  const me = ndk.signer?.pubkey;
  if (!me) throw new NotSignedInError();
  // 署名の正しいもののうちいちばん新しいものと比べる（偽の新しい版 1 つで、本物の新しい版を見落とさない）
  const latest = (await fetchLatestOwn(kind, me)).event;
  if (latest && (latest.created_at ?? 0) > (basedOn ?? 0)) {
    throw new Error(t("ほかのアプリで更新された新しい一覧があります。上書きして消さないよう、公開をやめました。設定を開き直して、最新の一覧で直してください"));
  }
  return me;
}

/** 自分のリレー一覧（NIP-65 kind 10002）を書き換えて公開する。basedOn は編集の元にした一覧の時刻 */
export async function publishRelayList(relays: { url: string; marker: RelayMarker }[], basedOn?: number): Promise<void> {
  requireSigner();
  const me = await assertLatest(NDKKind.RelayList, basedOn);
  const list = new NDKRelayList(ndk);
  list.pubkey = me;
  list.tags = relays.map(({ url, marker }) =>
    marker === "both" ? ["r", normalizeRelayUrl(url)] : ["r", normalizeRelayUrl(url), marker],
  );
  await signAndPublishReplaceable(list, (basedOn ?? 0) + 1);
}

/** DM を受け取るリレーの一覧（NIP-17 kind 10050）を公開する。basedOn は編集の元にした一覧の時刻 */
export async function publishDmRelayList(relays: string[], basedOn?: number): Promise<void> {
  requireSigner();
  const me = await assertLatest(NDKKind.DirectMessageReceiveRelayList, basedOn);
  const event = new NDKEvent(ndk, {
    kind: NDKKind.DirectMessageReceiveRelayList,
    pubkey: me,
    content: "",
    tags: relays.map((url) => ["relay", normalizeRelayUrl(url)]),
  });
  await signAndPublishReplaceable(event, (basedOn ?? 0) + 1);
}

/**
 * name@domain か domain（NIP-05）に見えるか。空白なし・@ は 1 つまで・ドメインに . がある（端ではない）。
 * 前は /^[^@\s]+\.[^@\s]+$/ で、"." が続く長い入力で 2 乗の時間がかかった
 */
function looksLikeNip05(s: string): boolean {
  if (s.length > 320 || /\s/.test(s)) return false;
  const parts = s.split("@");
  if (parts.length > 2 || parts.some((p) => !p)) return false;
  const domain = parts[parts.length - 1];
  const dot = domain.indexOf(".");
  return dot > 0 && dot < domain.length - 1;
}

/** 入力（npub / nprofile / hex / NIP-05）から公開鍵を得る */
export async function resolvePubkey(input: string): Promise<string | null> {
  const direct = pubkeyFromInput(input);
  if (direct) return direct;
  const s = input.trim();
  if (looksLikeNip05(s)) {
    // NDK の getUserFromNip05 は、Zap のための fetch（ndk.httpFetch）で nostr.json を捨ててしまうので、自分で読む（nip05.ts）
    return (await lookupNip05(s).catch(() => null))?.pubkey ?? null;
  }
  return null;
}
