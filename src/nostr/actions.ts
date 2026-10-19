// 書き込み系の操作（フェーズ2）。署名は ndk.signer（リモート署名 or Keychain）に任せる
import { NDKEvent, NDKKind, NDKRelayList, normalizeRelayUrl, type NDKTag } from "@nostr-dev-kit/ndk";

import { pubkeyFromInput } from "@/lib/format";
import { ndk } from "./ndk";
import { bumpStats } from "./stats";

export class NotSignedInError extends Error {
  constructor() {
    super("署名方式でログインすると使えます");
  }
}

function requireSigner() {
  if (!ndk.signer) throw new NotSignedInError();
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

/** 新規投稿・返信（kind 1） */
export async function publishNote(content: string, replyTo?: NDKEvent): Promise<NDKEvent> {
  requireSigner();
  const event = replyTo ? replyTo.reply() : new NDKEvent(ndk, { kind: NDKKind.Text });
  event.content = normalizeMentions(content.trim());
  await event.publish();
  if (replyTo) bumpStats(replyTo.id, (s) => ({ ...s, replies: s.replies + 1 }));
  return event;
}

/** いいね（kind 7） */
export async function reactTo(target: NDKEvent, content = "+"): Promise<void> {
  requireSigner();
  bumpStats(target.id, (s) => ({ ...s, likes: s.likes + 1, likedByMe: true }));
  try {
    await target.react(content, true);
  } catch (e) {
    bumpStats(target.id, (s) => ({ ...s, likes: Math.max(0, s.likes - 1), likedByMe: false }));
    throw e;
  }
}

/** リポスト（kind 6） */
export async function repost(target: NDKEvent): Promise<void> {
  requireSigner();
  bumpStats(target.id, (s) => ({ ...s, reposts: s.reposts + 1, repostedByMe: true }));
  try {
    await target.repost(true);
  } catch (e) {
    bumpStats(target.id, (s) => ({ ...s, reposts: Math.max(0, s.reposts - 1), repostedByMe: false }));
    throw e;
  }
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
