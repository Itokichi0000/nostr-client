// 投票（NIP-88）。投票の投稿は kind 1068（content が問い、option タグが選択肢）、答えは kind 1018。
// 答えは投票に書かれたリレー（relay タグ）に集まるので、そこを読む。数えるのは 1 人 1 回（いちばん新しい答え）、締め切りまで
import { NDKEvent, NDKRelaySet, type NDKKind, type NDKTag } from "@nostr-dev-kit/ndk";
import { useSubscribe } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

import { useNow } from "@/lib/clock";
import { useAccount } from "./account";
import { ndk } from "./ndk";
import { publishFast } from "./publishFast";
import { holdRelay, releaseRelay } from "./relayUse";
import { verified } from "./sigQueue";
import { signEvent } from "./signers";
import { useActiveRelays } from "./userRelays";

export const POLL_KIND = 1068;
export const POLL_RESPONSE_KIND = 1018;
/** 選択肢の数（少なすぎ・多すぎを防ぐ） */
export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 8;

export type PollOption = { id: string; label: string };
export type Poll = { options: PollOption[]; multiple: boolean; endsAt?: number; relays: string[] };

/** 投票の投稿を読む。選択肢が 2 つ未満なら投票として扱わない */
export function readPoll(event: NDKEvent): Poll | null {
  if (event.kind !== POLL_KIND) return null;
  const seen = new Set<string>();
  const options: PollOption[] = [];
  for (const t of event.tags) {
    if (t[0] !== "option" || !t[1] || seen.has(t[1])) continue;
    seen.add(t[1]);
    options.push({ id: t[1], label: (t[2] ?? "").slice(0, 200) });
  }
  if (options.length < POLL_MIN_OPTIONS) return null;
  const ends = Number(event.tagValue("endsAt"));
  const relays = event.tags.filter((t) => t[0] === "relay" && /^wss?:\/\//.test(t[1] ?? "")).map((t) => t[1]);
  return {
    options: options.slice(0, 20),
    multiple: event.tagValue("polltype") === "multiplechoice",
    endsAt: Number.isFinite(ends) && ends > 0 ? ends : undefined,
    relays: [...new Set(relays)].slice(0, 6),
  };
}

const optionId = () => Math.random().toString(36).slice(2, 11);

/** 投票を作るときのタグ（選択肢・1 つか複数か・締め切り・答えを集めるリレー） */
export function pollTags(labels: string[], multiple: boolean, endsAt: number | undefined, relays: string[]): NDKTag[] {
  const tags: NDKTag[] = labels.map((l) => ["option", optionId(), l.trim()]);
  tags.push(["polltype", multiple ? "multiplechoice" : "singlechoice"]);
  if (endsAt) tags.push(["endsAt", String(endsAt)]);
  for (const r of relays.slice(0, 4)) tags.push(["relay", r]);
  return tags;
}

/** 自分が入れた票（送った直後から結果に出すため。リレーから届けばそちらを使う） */
const useMyVotes = create<Record<string, string[]>>()(() => ({}));

/** 答えを読むリレー：投票に書かれたリレーと、自分のリレー */
function useResponseRelays(poll: Poll): string[] {
  const mine = useActiveRelays((s) => s.urls);
  return useMemo(() => [...new Set([...poll.relays, ...mine])], [poll.relays, mine]);
}

/** 投票する。1 つだけの投票では最初の 1 つだけを送る */
export async function vote(event: NDKEvent, poll: Poll, optionIds: string[]): Promise<void> {
  const ids = (poll.multiple ? optionIds : optionIds.slice(0, 1)).filter((id) => poll.options.some((o) => o.id === id));
  if (ids.length === 0) throw new Error("選択肢を選んでください");
  if (!ndk.signer) throw new Error("署名方式でログインすると投票できます");
  const response = new NDKEvent(ndk, { kind: POLL_RESPONSE_KIND, content: "" });
  response.tags = [["e", event.id], ...ids.map((id): NDKTag => ["response", id])];
  await signEvent(response);
  const prev = useMyVotes.getState()[event.id];
  useMyVotes.setState({ [event.id]: ids });
  const urls = [...new Set([...poll.relays, ...useActiveRelays.getState().urls])];
  const reason = `poll-vote:${event.id}`;
  for (const u of urls) holdRelay(u, reason);
  try {
    await publishFast(response, { relaySet: urls.length > 0 ? NDKRelaySet.fromRelayUrls(urls, ndk) : undefined });
  } catch (e) {
    useMyVotes.setState({ [event.id]: prev ?? [] });
    throw e;
  } finally {
    // 裏で送り続けているリレーもあるので、少し待ってから手放す
    setTimeout(() => urls.forEach((u) => releaseRelay(u, reason)), 15_000);
  }
}

export type PollResults = {
  counts: Record<string, number>;
  /** 投票した人の数 */
  voters: number;
  /** 自分の票（まだなら null） */
  mine: string[] | null;
  ended: boolean;
};

/** 投票の結果。答えのイベントは署名を確かめてから数える */
export function usePollResults(event: NDKEvent, poll: Poll): PollResults {
  const me = useAccount((s) => s.pubkey);
  const now = useNow();
  const relays = useResponseRelays(poll);
  const relayKey = relays.join(",");
  useEffect(() => {
    const reason = `poll:${event.id}`;
    for (const u of poll.relays) holdRelay(u, reason);
    return () => poll.relays.forEach((u) => releaseRelay(u, reason));
  }, [event.id, poll.relays]);
  const { events } = useSubscribe(
    [{ kinds: [POLL_RESPONSE_KIND as NDKKind], "#e": [event.id] }],
    { closeOnEose: false, relayUrls: relays.length > 0 ? relays : undefined, groupable: false },
    [event.id, relayKey],
  );
  const optimistic = useMyVotes((s) => s[event.id]);
  // 署名を確かめた答えだけを数える（偽の票で結果を動かされないように）
  const [checked, setChecked] = useState<NDKEvent[]>([]);
  useEffect(() => {
    let alive = true;
    Promise.all(events.map(async (e) => ((await verified(e)) ? e : null))).then((list) => {
      if (alive) setChecked(list.filter((e): e is NDKEvent => !!e));
    });
    return () => {
      alive = false;
    };
  }, [events]);

  return useMemo(() => {
    const ended = !!poll.endsAt && poll.endsAt <= now;
    const valid = new Set(poll.options.map((o) => o.id));
    const latest = new Map<string, NDKEvent>();
    for (const e of checked) {
      if (poll.endsAt && (e.created_at ?? 0) > poll.endsAt) continue;
      const prev = latest.get(e.pubkey);
      if (!prev || (prev.created_at ?? 0) < (e.created_at ?? 0)) latest.set(e.pubkey, e);
    }
    const choices = new Map<string, string[]>();
    for (const [pk, e] of latest) {
      let ids = [...new Set(e.tags.filter((t) => t[0] === "response" && valid.has(t[1])).map((t) => t[1]))];
      if (!poll.multiple) ids = ids.slice(0, 1);
      if (ids.length > 0) choices.set(pk, ids);
    }
    // 送ったばかりの自分の票は、リレーから届く前でも数に入れる
    if (me && optimistic && optimistic.length > 0) choices.set(me, optimistic);
    const counts: Record<string, number> = {};
    for (const ids of choices.values()) for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
    return { counts, voters: choices.size, mine: me ? (choices.get(me) ?? null) : null, ended };
  }, [checked, poll, me, optimistic, now]);
}
