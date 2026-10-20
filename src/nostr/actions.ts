// 書き込み系の操作（フェーズ2）。署名は ndk.signer（リモート署名 or Keychain）に任せる
import {
  calculateRelaySetFromEvent,
  NDKEvent,
  NDKKind,
  NDKRelayList,
  normalizeRelayUrl,
  type NDKRelay,
  type NDKTag,
} from "@nostr-dev-kit/ndk";

import { create } from "zustand";

import { pubkeyFromInput } from "@/lib/format";
import { ndk } from "./ndk";
import { withSignerTimeout } from "./signers";
import { bumpStats, markCounted, reactionLabel, useStatsStore } from "./stats";

export class NotSignedInError extends Error {
  constructor() {
    super("署名方式でログインすると使えます");
  }
}

function requireSigner() {
  if (!ndk.signer) throw new NotSignedInError();
}

/** 署名する（署名アプリが返事をしないときは待ち続けずに知らせる） */
async function sign(event: NDKEvent): Promise<void> {
  await withSignerTimeout(event.sign());
}

/**
 * 本文中の @npub1… / npub1… を nostr:npub1… に直す（NIP-27）。
 * p タグは NDK が nostr: 参照から自動で付ける。
 */
export function normalizeMentions(content: string): string {
  return content.replace(/(^|[\s(])@?((?:npub1|nprofile1|note1|nevent1)[02-9ac-hj-np-z]+)/g, (_m, pre, ref) => {
    return `${pre}nostr:${ref}`;
  });
}

/** 投稿がリレーに届いたようす（送り先・届いた・届かなかった） */
export type Delivery = { targets: string[]; ok: string[]; failed: string[] };

/** 新規投稿・返信（kind 1）。onDelivery で、リレーごとに届いたかを順に知らせる */
export async function publishNote(
  content: string,
  replyTo?: NDKEvent,
  extraTags: NDKTag[] = [],
  onDelivery?: (d: Delivery) => void,
): Promise<NDKEvent> {
  requireSigner();
  const event = replyTo ? replyTo.reply() : new NDKEvent(ndk, { kind: NDKKind.Text });
  event.content = normalizeMentions(content.trim());
  // カスタム絵文字（NIP-30）や閲覧注意（NIP-36）のタグ
  event.tags.push(...extraTags);
  await sign(event);
  // 送り先は NDK が決める（自分の書き込みリレー、返信先・メンションした人の読み込みリレーなど）
  const relaySet = await calculateRelaySetFromEvent(ndk, event);
  const targets = [...relaySet.relays].map((r) => r.url);
  const ok = new Set<string>();
  const failed = new Set<string>();
  const report = () => onDelivery?.({ targets, ok: [...ok], failed: [...failed] });
  event.on("relay:published", (r: NDKRelay) => {
    ok.add(r.url);
    report();
  });
  event.on("relay:publish:failed", (r: NDKRelay) => {
    failed.add(r.url);
    report();
  });
  report();
  await event.publish(relaySet);
  if (replyTo) bumpStats(replyTo.id, (s) => ({ ...s, replies: s.replies + 1 }));
  return event;
}

const addEmoji = (emojis: Record<string, number>, label: string, n: number) => {
  const next = { ...emojis, [label]: Math.max(0, (emojis[label] ?? 0) + n) };
  if (next[label] === 0) delete next[label];
  return next;
};

/** いいね・絵文字のリアクション（kind 7）。content は + か絵文字。カスタム絵文字は :shortcode: と画像の URL */
export async function reactTo(target: NDKEvent, content = "+", emoji?: { shortcode: string; url: string }): Promise<void> {
  requireSigner();
  const label = reactionLabel(content);
  bumpStats(target.id, (s) => ({
    ...s,
    likes: s.likes + 1,
    likedByMe: true,
    myReaction: content,
    emojis: addEmoji(s.emojis, label, 1),
  }));
  try {
    const reaction = await target.react(content, false);
    if (emoji) reaction.tags.push(["emoji", emoji.shortcode, emoji.url]);
    await sign(reaction);
    await reaction.publish();
    markCounted(reaction.id);
    bumpStats(target.id, (s) => ({
      ...s,
      myReactionId: reaction.id,
      emojiUrls: emoji ? { ...s.emojiUrls, [label]: emoji.url } : s.emojiUrls,
    }));
  } catch (e) {
    bumpStats(target.id, (s) => ({
      ...s,
      likes: Math.max(0, s.likes - 1),
      likedByMe: false,
      myReaction: undefined,
      emojis: addEmoji(s.emojis, label, -1),
    }));
    throw e;
  }
}

/** 自分のリアクションを取り消す（NIP-09 の削除依頼 kind 5） */
export async function unreact(target: NDKEvent): Promise<void> {
  requireSigner();
  const before = useStatsStore.getState().byId[target.id];
  const id = before?.myReactionId;
  if (!id) throw new Error("取り消すリアクションが見つかりません。少し待ってからもう一度お試しください");
  bumpStats(target.id, (s) => ({
    ...s,
    likes: Math.max(0, s.likes - 1),
    likedByMe: false,
    myReactionId: undefined,
    myReaction: undefined,
    emojis: addEmoji(s.emojis, reactionLabel(s.myReaction ?? "+"), -1),
  }));
  try {
    const deletion = new NDKEvent(ndk, {
      kind: NDKKind.EventDeletion,
      content: "",
      tags: [
        ["e", id],
        ["k", String(NDKKind.Reaction)],
      ],
    });
    await sign(deletion);
    await deletion.publish();
  } catch (e) {
    if (before) bumpStats(target.id, () => before);
    throw e;
  }
}

/** この端末で消した投稿（一覧からすぐ隠す） */
export const useDeleted = create<{ ids: Record<string, true> }>()(() => ({ ids: {} }));

/** 自分の投稿を消す（NIP-09）。リレーによっては消えないこともある */
export async function deleteNote(event: NDKEvent): Promise<void> {
  requireSigner();
  if (event.pubkey !== ndk.signer?.pubkey && event.pubkey !== ndk.activeUser?.pubkey) {
    throw new Error("自分の投稿だけ削除できます");
  }
  await event.delete(undefined, true);
  useDeleted.setState((s) => ({ ids: { ...s.ids, [event.id]: true } }));
}

/** リポスト（kind 6） */
export async function repost(target: NDKEvent): Promise<void> {
  requireSigner();
  bumpStats(target.id, (s) => ({ ...s, reposts: s.reposts + 1, repostedByMe: true }));
  try {
    const ev = await target.repost(false);
    await sign(ev);
    await ev.publish();
    markCounted(ev.id);
    bumpStats(target.id, (s) => ({ ...s, myRepostId: ev.id }));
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
  if (!id) throw new Error("取り消すリポストが見つかりません。少し待ってからもう一度お試しください");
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
    await deletion.publish();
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
      ["p", target.pubkey],
    ],
  });
  await ev.publish();
}

/**
 * フォロー・フォロー解除（kind 3）。最新の kind 3 をもとに p タグだけを足し引きし、
 * 他のタグや content（古いクライアントのリレー情報）はそのまま残す。
 * kind 3 がまだ届いていないときは、一覧を消してしまわないよう何もしない。
 */
export async function setFollow(current: NDKEvent | undefined, target: string, follow: boolean): Promise<void> {
  requireSigner();
  if (!current) throw new Error("フォロー一覧（kind 3）をまだ取得できていません。少し待ってからもう一度お試しください");
  const tags: NDKTag[] = current.tags.filter((t) => !(t[0] === "p" && t[1] === target));
  if (follow) tags.push(["p", target]);
  const next = new NDKEvent(ndk, { kind: NDKKind.Contacts, content: current.content, tags });
  await next.publishReplaceable();
}

export type RelayMarker = "read" | "write" | "both";

/** 自分のリレー一覧（NIP-65 kind 10002）を書き換えて公開する */
export async function publishRelayList(relays: { url: string; marker: RelayMarker }[]): Promise<void> {
  requireSigner();
  const list = new NDKRelayList(ndk);
  list.tags = relays.map(({ url, marker }) =>
    marker === "both" ? ["r", normalizeRelayUrl(url)] : ["r", normalizeRelayUrl(url), marker],
  );
  await list.publishReplaceable();
}

/** DM を受け取るリレーの一覧（NIP-17 kind 10050）を公開する */
export async function publishDmRelayList(relays: string[]): Promise<void> {
  requireSigner();
  const event = new NDKEvent(ndk, {
    kind: NDKKind.DirectMessageReceiveRelayList,
    content: "",
    tags: relays.map((url) => ["relay", normalizeRelayUrl(url)]),
  });
  await event.publishReplaceable();
}

/** 入力（npub / nprofile / hex / NIP-05）から公開鍵を得る */
export async function resolvePubkey(input: string): Promise<string | null> {
  const direct = pubkeyFromInput(input);
  if (direct) return direct;
  const s = input.trim();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) || /^[^@\s]+\.[^@\s]+$/.test(s)) {
    const user = await ndk.getUserFromNip05(s).catch(() => undefined);
    return user?.pubkey ?? null;
  }
  return null;
}
